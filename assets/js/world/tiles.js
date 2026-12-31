/*
 * The list of the sprites that make up the map, for the view
 * (render/viewport.js). The worker (worker.js) makes it with the world.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { camera, eachTileBackToFront, isoOf, screenOf, tileOrder } from "./camera.js";
import { farPoint } from "./map.js";

/* Numbers to a sprite in the list; the last is the order of its tile
 * (tileOrder()), or, for what lies on the ground, ON_GROUND, below any. On a
 * map that is turned, what covers a tile has instead the tile and its corners'
 * heights, further below (laidOn()): its picture is where it would be on the
 * unturned map, and the shader (SPRITE_VERTEX_SHADER) lays it on the tile. */
export const SPRITE_FIELDS = 8, ON_GROUND = -8192;

/* Sprite e, of tile (x, y), laid on it, the heights of its corners n, w, e and
 * s, in levels, and `tall` pixels over them. Its last number is, less
 * ON_GROUND: x, y, the lowest corner, `tall`, and how many levels each corner
 * is over the lowest, in threes. */
function laidOn(e, x, y, corners, tall) {
  const [u, v] = isoOf(x * 16, y * 16), [fu, fv] = farPoint(x, y, 0), low = Math.min(...corners);
  const over = corners.reduceRight((sum, h) => sum * 3 + h - low, 0);
  return [...e.slice(0, 5), e[5] + u - fu, e[6] + v - fv, ON_GROUND - 1 - (x | y << 8 | low << 16 | tall << 20 | over << 23)];
}

/* The screen rectangle sprite e is in, [left, top, right, bottom]. */
function boxOf(e) {
  if (!(e[7] < ON_GROUND)) return [e[5], e[6], e[5] + e[3], e[6] + e[4]];
  const k = ON_GROUND - 1 - e[7], x = k & 255, y = k >> 8 & 255, low = (k >> 16 & 15) * 8;
  const at = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => screenOf((x + a) * 16, (y + b) * 16, low));
  /* Up to two levels and a crop above that. */
  return [Math.min(...at.map((p) => p[0])), Math.min(...at.map((p) => p[1])) - 24, Math.max(...at.map((p) => p[0])), Math.max(...at.map((p) => p[1]))];
}

/* Precompute every sprite to draw: each tile's ground sprite, then the
 * quays' tops, station platforms, airport buildings, crops, fences, rocks, trees and buildings standing on the tiles, all back
 * to front. parentStart and parentEnd hold where each tile's trees and
 * buildings are in sprites, for drawing them again over vehicles behind
 * them; groundEnd is where the ground sprites end, and bounds is the
 * screen rectangle all sprites fit in, from the map origin at 1x. On a turned
 * map seen(e), if given, is what stands there as it is seen, or null (turnedScenery()
 * in render/turned.js), and each tile's is in the order of its middle. */
export function tileSprites(w, seen = null) {
  const n = w.size - 1;
  const ground = [], parents = [];
  const start = new Int32Array(w.size * w.size), end = new Int32Array(w.size * w.size);
  eachTileBackToFront(n, (x, y) => {
    const sz = w.slope(x, y);
    const quay = w.isQuay(x, y), t = x + y * w.size, corners = [t, t + 1, t + w.size, t + w.size + 1].map((c) => w.height[c]);
    /* Laid on the tile, `high` levels up all over or as high as the ground, if the map is turned. */
    const lay = (list, high, tall = 0) => (camera.turn ? list.map((e) => laidOn(e, x, y, high === undefined ? corners : corners.map(() => high), tall)) : list);
    const under = [w.groundSprite(x, y, sz[0], sz[1])];
    /* But a quay's walls stand. */
    ground.push(...(quay ? (seen ? under.map((e) => seen(e).e) : under) : lay(under)));
    start[x + y * w.size] = parents.length;
    parents.push(...lay(w.quaySprites(x, y, sz[1]), sz[1] + 1));
    parents.push(...w.airportFlatSprites(x, y, sz[1]));
    parents.push(...w.stationFrontSprites(x, y));
    parents.push(...w.stationRearSprites(x, y, sz[1]));
    /* Before the airport's and the factories', as those at the front edge of a stop are behind them. */
    parents.push(...w.stopSprites(x, y, sz[1]));
    parents.push(...w.airportSprites(x, y, sz[1]));
    parents.push(...w.heliportSprites(x, y, sz[1]));
    parents.push(...w.factorySprites(x, y, sz[1]));
    parents.push(...w.dockSprites(x, y, sz[1]));
    parents.push(...w.rigSprites(x, y));
    parents.push(...w.rollSprites(x, y));
    parents.push(...lay(w.cropSprites(x, y, sz[0], sz[1]), undefined, w.cropHeight(x, y)));
    parents.push(...w.baleSprites(x, y));
    parents.push(...w.fenceSprites(x, y));
    parents.push(...w.rockSprites(x, y));
    parents.push(...w.treeSprites(x, y));
    parents.push(...w.gardenSprites(x, y, sz[1]));
    parents.push(...w.houseSprites(x, y, sz[1]));
    if (seen) {
      const own = parents.splice(start[t]).map((e) => (e[7] < ON_GROUND ? { e, middle: -Infinity } : seen(e))).filter(Boolean);
      parents.push(...own.sort((a, b) => (a.middle === b.middle ? 0 : a.middle - b.middle)).map((s) => s.e));
    }
    end[t] = parents.length;
  });
  const sprites = new Int32Array((ground.length + parents.length) * SPRITE_FIELDS);
  const orderOf = new Int32Array(parents.length);
  for (let t = 0; t < w.size * w.size; t++) {
    for (let i = start[t]; i < end[t]; i++) orderOf[i] = tileOrder(t % w.size, Math.floor(t / w.size));
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  ground.concat(parents).forEach((e, i) => {
    sprites.set(e, i * SPRITE_FIELDS);
    sprites[i * SPRITE_FIELDS + 7] = i < ground.length ? e[7] ?? ON_GROUND : e[7] ?? orderOf[i - ground.length];
    const box = boxOf(e);
    left = Math.min(left, box[0]);
    top = Math.min(top, box[1]);
    right = Math.max(right, box[2]);
    bottom = Math.max(bottom, box[3]);
  });
  return {
    sprites,
    groundEnd: ground.length * SPRITE_FIELDS,
    bounds: [left, top, right - left, bottom - top],
    parentStart: start.map((i) => (ground.length + i) * SPRITE_FIELDS),
    parentEnd: end.map((i) => (ground.length + i) * SPRITE_FIELDS),
  };
}
