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
/* Numbers to a sprite in the list. */
export const SPRITE_FIELDS = 8;

/* Precompute every sprite to draw: each tile's ground sprite, then the
 * quays' tops, station platforms, airport buildings, crops, fences, rocks, trees and buildings standing on the tiles, all back
 * to front. parentStart and parentEnd hold where each tile's trees and
 * buildings are in sprites, for drawing them again over vehicles behind
 * them; groundEnd is where the ground sprites end, and bounds is the
 * screen rectangle all sprites fit in, from the map origin at 1x. */
export function tileSprites(w) {
  const n = w.size - 1;
  const ground = [], parents = [];
  const start = new Int32Array(w.size * w.size), end = new Int32Array(w.size * w.size);
  /* Back to front: increasing x + y. */
  for (let sum = 0; sum <= 2 * (n - 1); sum++) {
    for (let x = Math.max(0, sum - (n - 1)); x <= Math.min(sum, n - 1); x++) {
      const y = sum - x;
      const sz = w.slope(x, y);
      ground.push(w.groundSprite(x, y, sz[0], sz[1]));
      start[x + y * w.size] = parents.length;
      parents.push(...w.quaySprites(x, y, sz[1]));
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
      parents.push(...w.cropSprites(x, y, sz[0], sz[1]));
      parents.push(...w.baleSprites(x, y));
      parents.push(...w.fenceSprites(x, y));
      parents.push(...w.rockSprites(x, y));
      parents.push(...w.treeSprites(x, y));
      parents.push(...w.gardenSprites(x, y, sz[1]));
      parents.push(...w.houseSprites(x, y, sz[1]));
      end[x + y * w.size] = parents.length;
    }
  }
  const sprites = new Int32Array((ground.length + parents.length) * SPRITE_FIELDS);
  const tileOf = new Int32Array(parents.length);
  for (let t = 0; t < w.size * w.size; t++) {
    for (let i = start[t]; i < end[t]; i++) tileOf[i] = t % w.size + Math.floor(t / w.size);
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  ground.concat(parents).forEach((e, i) => {
    sprites.set(e, i * SPRITE_FIELDS);
    sprites[i * SPRITE_FIELDS + 7] = i < ground.length ? -1 : e[7] ?? tileOf[i - ground.length];
    left = Math.min(left, e[5]);
    top = Math.min(top, e[6]);
    right = Math.max(right, e[5] + e[3]);
    bottom = Math.max(bottom, e[6] + e[4]);
  });
  return {
    sprites,
    groundEnd: ground.length * SPRITE_FIELDS,
    bounds: [left, top, right - left, bottom - top],
    parentStart: start.map((i) => (ground.length + i) * SPRITE_FIELDS),
    parentEnd: end.map((i) => (ground.length + i) * SPRITE_FIELDS),
  };
}
