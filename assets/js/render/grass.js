/*
 * Grass with a surface: patches of lush and dry grass, tufts lit from the
 * sun's side with shadow between them, and blades. The shaders are in
 * shaders/grass.js; here are the sprites' grass marked for them, and the
 * wind.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CELL_H, ROW_GRASS, ROW_WATER } from "../world/map.js";
import { GRASS_COLOURS, GUST_CELLS, GUST_SECONDS, MARK_B, MARK_R, WIND_TILES_PER_SECOND } from "./shaders/grass.js";

/* Mark the grass in the grass, rough land, rocks and shore rows of
 * terrain atlas canvas c, in place. */
export function markGrass(c) {
  const top = ROW_GRASS * CELL_H;
  markCell(c, [0, top, c.width, (ROW_WATER + 1) * CELL_H - top], GRASS_COLOURS);
}

/* Mark the grass beside a track or a road in its tiles' cells [x, y, w, h]
 * of atlas canvas c, in place, or they show as flat diamonds in the grass
 * around them. Only what is green: the ballast has the browner of the
 * grass's colours too. */
export function markVerges(c, cells) {
  const green = GRASS_COLOURS.map((g) => (g[1] > g[0] && g[1] > g[2] ? g : null));
  cells.forEach((cell) => { markCell(c, cell, green); });
}

/* Mark the pixels of `colours`, GRASS_COLOURS or null for those to leave,
 * in cell [x, y, w, h] of canvas c. */
function markCell(c, [x, y, w, h], colours) {
  const key = {};
  colours.forEach((g, i) => { if (g) key[(g[0] << 16) | (g[1] << 8) | g[2]] = i + 1; });
  const ctx = c.getContext("2d");
  const img = ctx.getImageData(x, y, w, h), d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    const i = key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]];
    if (!i || d[p + 3] === 0) continue;
    d[p] = MARK_R;
    d[p + 1] = i;
    d[p + 2] = MARK_B;
  }
  ctx.putImageData(img, x, y);
}

/* The uniform uGrassWind, picked anew on each load: how far the gusts
 * drift per loop of loopSeconds, in gust cells, whole numbers so they
 * meet up across the map's edges after a loop; how many times they come
 * and go per loop, whole too; and 0. */
export function grassWind(period, loopSeconds) {
  const a = Math.random() * 2 * Math.PI, cell = period / GUST_CELLS;
  const cells = WIND_TILES_PER_SECOND * 16 * loopSeconds / cell;
  return [Math.round(cells * Math.cos(a)), Math.round(cells * Math.sin(a)), Math.round(loopSeconds / GUST_SECONDS), 0];
}
