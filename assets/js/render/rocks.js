/*
 * The rocks (world/rocks.js) as 3D models (rockmodels.js), drawn once into
 * their cells of the terrain atlas, and for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CELL_H, ROW_ROCKS } from "../world/map.js";
import { ROCK_CELL, ROCK_KINDS, ROCK_TURNS } from "../world/rocks.js";
import { drawModel } from "./model.js";
import { ROCK_MODELS } from "./rockmodels.js";
import { standingAt } from "./still.js";
import { penOf } from "./pen.js";
import { MAP_TILT } from "../world/camera.js";

export const rockViewMethods = {};

/* The grain of the stone, drawn as leaves are (leafShader() in leaves.js):
 * specks GRAIN wide, all over it, LICHEN of them grown over. */
const GRAIN = 1.7, GRAIN_DEPTH = 0.5, LICHEN = 0.13;
const stone = ROCK_MODELS.names.indexOf("Stone"), lichen = ROCK_MODELS.materials[ROCK_MODELS.names.indexOf("Lichen")];
export const ROCKS = { ...ROCK_MODELS, leaves: ROCK_MODELS.models.map(() => ({ [stone]: { size: GRAIN, mixed: [[lichen, LICHEN]], depth: GRAIN_DEPTH, solid: true } })) };
export const ROCK_NAMES = ROCK_MODELS.types;

/* The picture of a rock, turned `turn` of ROCK_TURNS, in `cell`, as ROCK_CELL. */
export const rockTurn = (turn) => turn * 2 * Math.PI / ROCK_TURNS;
const kept = new Map();
export function rockPicture(kind, turn, cell = ROCK_CELL) {
  const key = [kind, turn, ...cell].join();
  if (!kept.has(key)) {
    const [width, height, left, top] = cell, out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    drawModel(out, { ...ROCKS, middle: 0 }, kind, rockTurn(turn), MAP_TILT, 1, -left, -top);
    kept.set(key, out);
  }
  return kept.get(key);
}

/* Draw them into the terrain atlas `atlas`, a canvas, which it returns. */
export function withRocks(atlas) {
  const ctx = penOf(atlas), [w, h] = ROCK_CELL;
  for (let k = 0; k < ROCK_KINDS * ROCK_TURNS; k++) {
    const img = ctx.createImageData(w, h);
    img.data.set(rockPicture(Math.floor(k / ROCK_TURNS), k % ROCK_TURNS).data);
    ctx.putImageData(img, k * w, ROW_ROCKS * CELL_H);
  }
  return atlas;
}

/* The rock at canvas pixel (px, py), not behind a house, as { kind, type,
 * turn } for the window, or null. */
const ROCK_REACH = 5, cellOf = (e) => [Math.floor(e[1] / ROCK_CELL[0] / ROCK_TURNS), e[1] / ROCK_CELL[0] % ROCK_TURNS];
rockViewMethods.rockAt = function (px, py) {
  const e = standingAt(this, px, py, ROCK_REACH, (w, x, y) => w.rockSprites(x, y), (s) => rockPicture(...cellOf(s)));
  return e && { kind: "rock", type: cellOf(e)[0], turn: rockTurn(cellOf(e)[1]) };
};
