/*
 * The hedges, rails, walls and gates round the fields and the bales in them
 * (fenceSprites() and baleSprites() in world/fields.js) as 3D models (fencemodels.js), drawn once into their
 * cells of the terrain atlas, and for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { BALE_CELL, BALE_TOP, BALE_TURNS, FENCE_CELL, FENCE_FALLS, FENCE_KINDS, FENCE_RISES, FENCE_TOP, FENCE_VARIANTS, FENCE_VIEWS } from "../world/fields.js";
import { FENCE_MODELS } from "./fencemodels.js";
import { drawModel } from "./model.js";
import { standingAt } from "./still.js";
import { penOf } from "./pen.js";
import { MAP_TILT } from "../world/camera.js";

export const fenceViewMethods = {};

/* Leaves and stones, as leafShader() has them (leaves.js): a hedge's leaves
 * with gaps that show its dark inside, some of them dry or, on a hawthorn,
 * in blossom; a wall's stones and a bale's straw without. */
const LEAF = 1.5, LEAF_COVER = 1.5, LEAF_DEPTH = 0.8, DRY = 0.07, BLOSSOM = 0.06, STONE = 2.1, STONE_DEPTH = 0.9, STRAW = 1.1, STRAW_DEPTH = 0.45, BRICKS = 0.9, BRICKS_DEPTH = 0.4;
const material = (name) => FENCE_MODELS.names.indexOf(name), inkOf = (name) => FENCE_MODELS.materials[material(name)];
export const FENCE_NAMES = FENCE_MODELS.models.map((_, type) => FENCE_MODELS.types[Math.floor(type / FENCE_VARIANTS)]);
export const FENCES_3D = {
  ...FENCE_MODELS,
  leaves: FENCE_NAMES.map((name) => ({
    [material("Leaves")]: { size: LEAF, cover: LEAF_COVER, depth: LEAF_DEPTH, mixed: [[inkOf("Dry"), DRY], [inkOf("Blossom"), name === "Hawthorn Hedge" ? BLOSSOM : 0]] },
    ...Object.fromEntries(["Straw", "Bale End", "Bale Core"].map((k) => [material(k), { size: STRAW, depth: STRAW_DEPTH, solid: true, mixed: [] }])),
    [material("Wall")]: { size: STONE, depth: STONE_DEPTH, solid: true, mixed: [] },
    [material("Bricks")]: { size: BRICKS, depth: BRICKS_DEPTH, solid: true, mixed: [] },
  })),
};

/* The models, by type: each kind's variants, and last the bale. */
export const BALE = FENCE_KINDS * FENCE_VARIANTS;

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
export const fenceTurn = (view) => turnOf(view);
const turnOf = (view) => (view & 1 ? 1 : -1) * Math.PI / 4;

/* The picture of a fence in its cell, FENCE_CELL, and of the bale, turned `view`
 * of BALE_TURNS halfway round, in BALE_CELL. */
export const baleTurn = (view) => (view + 0.5) * Math.PI / BALE_TURNS;
export const baleFaces = () => FENCE_MODELS.models[BALE];
const kept = new Map();
export function fencePicture(type, view) {
  const key = type * FENCE_VIEWS + view;
  if (!kept.has(key)) {
    const bale = type === BALE, [width, height, x, y] = bale ? BALE_CELL : FENCE_CELL, out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    drawModel(out, { ...FENCES_3D, middle: 0, models: { [type]: bale ? FENCE_MODELS.models[type] : fenceFaces(type, view) } }, type, bale ? baleTurn(view) : turnOf(view), MAP_TILT, 1, x, y);
    kept.set(key, out);
  }
  return kept.get(key);
}

/* Draw them into the terrain atlas `atlas`, a canvas, which it returns. */
export function withFences(atlas) {
  const ctx = penOf(atlas), [w, h] = FENCE_CELL;
  const put = ({ data, width, height }, x, y) => {
    const img = ctx.createImageData(width, height);
    img.data.set(data);
    ctx.putImageData(img, x, y);
  };
  for (let type = 0; type < BALE; type++) {
    for (let view = 0; view < FENCE_VIEWS; view++) put(fencePicture(type, view), (type % FENCE_VARIANTS * FENCE_VIEWS + view) * w, FENCE_TOP + Math.floor(type / FENCE_VARIANTS) * h);
  }
  for (let view = 0; view < BALE_TURNS; view++) put(fencePicture(BALE, view), view * BALE_CELL[0], BALE_TOP);
  return atlas;
}

/* The fence or the bale at canvas pixel (px, py), not behind a house, as { kind, type,
 * turn } for the window, or null. */
const FENCE_REACH = 4;
function cellOf(e) {
  if (e[2] >= BALE_TOP) return [BALE, e[1] / BALE_CELL[0]];
  const column = e[1] / FENCE_CELL[0];
  return [(e[2] - FENCE_TOP) / FENCE_CELL[1] * FENCE_VARIANTS + Math.floor(column / FENCE_VIEWS), column % FENCE_VIEWS];
}
fenceViewMethods.fenceAt = function (px, py) {
  const e = standingAt(this, px, py, FENCE_REACH, (w, x, y) => [...w.baleSprites(x, y), ...w.gardenSprites(x, y, w.slope(x, y)[1]), ...w.fenceSprites(x, y)], (s) => fencePicture(...cellOf(s)));
  if (!e) return null;
  const [type, view] = cellOf(e);
  return { kind: "fence", type, turn: type === BALE ? baleTurn(view) : turnOf(view) };
};
