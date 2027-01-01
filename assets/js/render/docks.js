/*
 * The docks (world/ports.js) as 3D models (dockmodels.js). They neither turn
 * nor move, so each part is drawn once, as the map is seen, into its cell
 * of the stops' atlas; and both parts of a dock are put together, on the
 * beach, as one model for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIAG } from "../world/map.js";
import { DOCK_CELLS, docksOf } from "../world/ports.js";
import { DOCK_MODELS } from "./dockmodels.js";
import { houseCovers, mirroredPicture, movedFaces, shownAt, stillPicture, withPictures } from "./still.js";
import { onModel } from "../world/camera.js";

export const dockViewMethods = {};

/* The parts, in the order of DOCK_CELLS. */
const PARTS = ["shore0", "shore1", "shore2", "shore3", "pierX", "pierY"];
export const dockFaces = (k) => facesOf(PARTS[k]);
const facesOf = (part) => DOCK_MODELS.models[DOCK_MODELS.types.indexOf(part)];

/* The picture of part `k` (dockPart() in ports.js), drawn once. */
const pictures = [];
export function dockPicture(k) {
  return pictures[k] || (pictures[k] = stillPicture(DOCK_MODELS, facesOf(PARTS[k]), ...DOCK_CELLS[k].slice(2)));
}

/* Part `k` mirrored in the sea, `squash` of its height, in its cell made
 * `tall`. */
export function mirroredDockPicture(k, tall, squash) {
  const [, , w, , left, top] = DOCK_CELLS[k];
  return mirroredPicture(DOCK_MODELS, facesOf(PARTS[k]), w, tall, left, top, squash);
}

/* The stops' atlas `image`, with every part of the docks in its cell. */
export const withDockModels = (image) => withPictures(image, DOCK_CELLS.map((cell, k) => [cell, dockPicture(k)]));

/* The whole docks, by the way they face (DIAG), as drawModel() takes them,
 * the middle of their two tiles at the origin. */
export const DOCKS = {
  ...DOCK_MODELS, middle: 10,
  models: DIAG.map(([dx, dy], d) => {
    const mx = 8 + dx * 8, my = 8 + dy * 8;
    const at = (part, x, y) => movedFaces(facesOf(part), ...onModel(x - mx, y - my));
    return [...at(`bed${d}`, 0, 0), ...at(PARTS[d], 0, 0), ...at(PARTS[4 + (d & 1)], dx * 16, dy * 16)];
  }),
};

/* The dock at canvas pixel (px, py), not behind a house, one of docksOf(), or
 * null; and as { kind, type }. */
dockViewMethods.dockUnder = function (px, py) {
  const w = this.world;
  return docksOf(w).find((p) => [[p.x, p.y], p.pier].some(([x, y]) => {
    const [e] = w.dockSprites(x, y, w.slope(x, y)[1]);
    if (!e) return false;
    return shownAt(this, e, dockPicture(w.dockPart(x, y)), px, py) && !houseCovers(this, px, py, x, y);
  })) || null;
};
dockViewMethods.dockAt = function (px, py) {
  const hit = this.dockUnder(px, py);
  return hit ? { kind: "dock", type: hit.d } : null;
};
