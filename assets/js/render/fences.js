/*
 * The hedges, rails and walls round the fields (fenceSprites() in
 * world/fields.js) as 3D models (fencemodels.js), drawn once into their
 * cells of the terrain atlas, and for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { FENCE_CELL, FENCE_FALLS, FENCE_KINDS, FENCE_RISES, FENCE_TOP, FENCE_VARIANTS, FENCE_VIEWS } from "../world/fields.js";
import { FENCE_MODELS } from "./fencemodels.js";
import { drawModel } from "./model.js";
import { standingAt } from "./still.js";

export const fenceViewMethods = {};

/* Leaves and stones, as leafShader() has them (leaves.js): a hedge's leaves
 * with gaps that show its dark inside, some of them dry or, on a hawthorn,
 * in blossom; a wall's stones without. */
const LEAF = 1.5, LEAF_COVER = 1.5, LEAF_DEPTH = 0.8, DRY = 0.07, BLOSSOM = 0.06, STONE = 2.1, STONE_DEPTH = 0.9, MAP_TILT = Math.PI / 6;
const material = (name) => FENCE_MODELS.names.indexOf(name), inkOf = (name) => FENCE_MODELS.materials[material(name)];
export const FENCE_NAMES = FENCE_MODELS.models.map((_, type) => FENCE_MODELS.types[Math.floor(type / FENCE_VARIANTS)]);
export const FENCES_3D = {
  ...FENCE_MODELS,
  leaves: FENCE_NAMES.map((name) => ({
    [material("Leaves")]: { size: LEAF, cover: LEAF_COVER, depth: LEAF_DEPTH, mixed: [[inkOf("Dry"), DRY], [inkOf("Blossom"), name === "Hawthorn Hedge" ? BLOSSOM : 0]] },
    [material("Wall")]: { size: STONE, depth: STONE_DEPTH, solid: true, mixed: [] },
  })),
};

/* A tile's edge, in the models' pixels, and a level of height. */
const EDGE = 32 * Math.SQRT2, LEVEL = 8 / Math.cos(MAP_TILT);

/* The faces of `type` as they stand in `view`, one of FENCE_VIEWS: upright, on
 * ground that goes a level up or down from the end nearer the viewer. */
export function fenceFaces(type, view) {
  const faces = FENCE_MODELS.models[type], side = view & 1, slope = view - side;
  if (slope !== FENCE_FALLS && slope !== FENCE_RISES) return faces;
  const rise = slope === FENCE_FALLS ? LEVEL : -LEVEL, near = side ? -1 : 1;
  return faces.map((face) => face.map((v, i) => (i && i % 3 === 0 ? v + rise * (0.5 - near * face[i - 2] / EDGE) : v)));
}

/* Which way a fence runs: the one on the tile's left towards the viewer, to
 * the right, and the one on its right away. */
const turnOf = (view) => (view & 1 ? 1 : -1) * Math.PI / 4;

/* The picture of a fence in its cell, FENCE_CELL. */
const kept = new Map();
export function fencePicture(type, view) {
  const key = type * FENCE_VIEWS + view;
  if (!kept.has(key)) {
    const [width, height, x, y] = FENCE_CELL, out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    drawModel(out, { ...FENCES_3D, middle: 0, models: { [type]: fenceFaces(type, view) } }, type, turnOf(view), MAP_TILT, 1, x, y);
    kept.set(key, out);
  }
  return kept.get(key);
}

/* Draw them into the terrain atlas `atlas`, a canvas, which it returns. */
export function withFences(atlas) {
  const ctx = atlas.getContext("2d"), [w, h] = FENCE_CELL;
  for (let type = 0; type < FENCE_KINDS * FENCE_VARIANTS; type++) {
    for (let view = 0; view < FENCE_VIEWS; view++) {
      const img = ctx.createImageData(w, h);
      img.data.set(fencePicture(type, view).data);
      ctx.putImageData(img, (type % FENCE_VARIANTS * FENCE_VIEWS + view) * w, FENCE_TOP + Math.floor(type / FENCE_VARIANTS) * h);
    }
  }
  return atlas;
}

/* The fence at canvas pixel (px, py), not behind a house, as { kind, type,
 * turn } for the window, or null. */
const FENCE_REACH = 4;
function cellOf(e) {
  const column = e[1] / FENCE_CELL[0];
  return [(e[2] - FENCE_TOP) / FENCE_CELL[1] * FENCE_VARIANTS + Math.floor(column / FENCE_VIEWS), column % FENCE_VIEWS];
}
fenceViewMethods.fenceAt = function (px, py) {
  const e = standingAt(this, px, py, FENCE_REACH, (w, x, y) => w.fenceSprites(x, y), (s) => fencePicture(...cellOf(s)));
  return e && { kind: "fence", type: cellOf(e)[0], turn: turnOf(cellOf(e)[1]) };
};
