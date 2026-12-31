/*
 * The swell: the sea's long waves, which lift and lower its surface, for
 * the sea shader (shaders/sea.js) to draw it where it is and the ships
 * (vehicles/ships.js) to ride on it; and how far the sea is from land.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { WORLD_SIZE } from "../world/map.js";
import { GRAVITY, LOOP_SECONDS, WIND_ANGLE } from "./shaders/waves.js";
import { wrap } from "../world/wrap.js";

/* How far from land the sea knows how far it is, in tiles. */
export const DEPTH_TILES = 16;

/* The waves, each [how long, how far off the wind's way it runs in
 * radians, how high above the middle its crest is], in world units. A few
 * of nearly one length run in groups, as at sea. Near the shore
 * the sea is flat: they rise from the first of SHELTER tiles off it to the
 * second. */
const WAVES = [[74, -0.24, 1.5], [58, 0.16, 1.4], [44, -0.05, 0.8], [33, 0.5, 0.4]];
export const SHELTER = [10, 15];

/* As the shader has them, SWELL_FIELDS each: whole waves across the map
 * along x and y and whole cycles a loop, so the swell repeats with both,
 * and their height. They run at their speed in deep water, as the rest
 * (waves.js). */
const PERIOD = (WORLD_SIZE - 1) * 16;
export const SWELL = WAVES.map(([length, off, high]) => {
  const k = PERIOD / length, x = Math.round(k * Math.cos(WIND_ANGLE + off)), y = Math.round(k * Math.sin(WIND_ANGLE + off));
  return [x, y, Math.round(Math.sqrt(GRAVITY * 2 * Math.PI * Math.hypot(x, y) / PERIOD) * LOOP_SECONDS / (2 * Math.PI)), high];
});

/* Distance from each sea tile's middle to the nearest middle of a tile
 * with land on it, the map wrapping round, as 0 (at land) to 255
 * (DEPTH_TILES or more), one byte per tile. Made once a world: the WebGL
 * and WebGPU renderers share it.
 *
 * Found in two passes, as a Euclidean distance transform is: first, along
 * each row, how far the nearest land is (row, capped past DEPTH_TILES);
 * then for each tile the nearest of those in the rows DEPTH_TILES above
 * and below, dy² + row². Exact, and some 17 looks a tile rather than up
 * to 200 for a search outwards. */
const depthFields = new WeakMap();
export function depthField(world) {
  if (depthFields.has(world)) return depthFields.get(world);
  const n = world.size - 1, R = DEPTH_TILES, far = R + 1, out = new Uint8Array(n * n), row = new Uint8Array(n * n);
  const sea = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) sea[x + y * n] = world.isSea(x, y) ? 1 : 0;
  }
  for (let y = 0; y < n; y++) {
    const o = y * n;
    for (let x = 0; x < n; x++) {
      let d = 0;
      if (sea[o + x]) {
        for (d = 1; d <= R; d++) {
          if (!sea[o + (x + d) % n] || !sea[o + (x - d + n) % n]) break;
        }
      }
      row[o + x] = d;
    }
  }
  /* The distance for each whole dy² + dx², rounded as it always was. */
  const level = [];
  for (let d2 = 0; d2 <= R * R; d2++) level.push(Math.round(Math.sqrt(d2) / R * 255));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!sea[x + y * n]) continue;
      let best = R * R + 1;
      for (let dy = -R; dy <= R; dy++) {
        const d = row[x + ((y + dy + n) % n) * n];
        if (d < far) best = Math.min(best, dy * dy + d * d);
      }
      out[x + y * n] = best > R * R ? 255 : level[best];
    }
  }
  depthFields.set(world, out);
  return out;
}

/* How far world point (x, y) is from the shore, in tiles, up to
 * DEPTH_TILES, as tilesAt() in the sea shader. */
function tilesAt(world, x, y) {
  const field = depthField(world), n = world.size - 1;
  const px = x / 16 - 0.5, py = y / 16 - 0.5, i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j;
  const at = (a, b) => field[wrap(a, n) + wrap(b, n) * n];
  return ((at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v) / 255 * DEPTH_TILES;
}

/* How high the swell is at world point (x, y), `seconds` into the sea's
 * time, in world units: swellAt() in the sea shader. */
export function swellHeight(world, x, y, seconds) {
  const loop = seconds % LOOP_SECONDS / LOOP_SECONDS, f = Math.min(Math.max((tilesAt(world, x, y) - SHELTER[0]) / (SHELTER[1] - SHELTER[0]), 0), 1);
  return f * f * (3 - 2 * f) * SWELL.reduce((sum, [kx, ky, cycles, high]) => sum + high * Math.cos(2 * Math.PI * ((kx * x + ky * y) / PERIOD - cycles * loop)), 0);
}
