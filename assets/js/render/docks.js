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
import { ATLAS_TOWN, DIAG } from "../world/map.js";
import { DOCK_CELLS, docksOf } from "../world/ports.js";
import { DOCK_MODELS } from "./dockmodels.js";
import { mirroredPicture, movedFaces, stillPicture } from "./still.js";

export const dockViewMethods = {};

/* The parts, in the order of DOCK_CELLS. */
const PARTS = ["shore0", "shore1", "shore2", "shore3", "pierX", "pierY"];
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
export function withDockModels(image) {
  const c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(image, 0, 0);
  DOCK_CELLS.forEach(([x, y, w, h], k) => {
    const img = ctx.createImageData(w, h);
    img.data.set(dockPicture(k).data);
    ctx.putImageData(img, x, y);
  });
  return c;
}

/* The whole docks, by the way they face (DIAG), as drawModel() takes them,
 * the middle of their two tiles at the origin. */
export const DOCKS = {
  ...DOCK_MODELS, middle: 10,
  models: DIAG.map(([dx, dy], d) => {
    const mx = 8 + dx * 8, my = 8 + dy * 8;
    const at = (part, x, y) => movedFaces(facesOf(part), 2 * (y - my - x + mx), -2 * (x - mx + y - my));
    return [...at(`bed${d}`, 0, 0), ...at(PARTS[d], 0, 0), ...at(PARTS[4 + (d & 1)], dx * 16, dy * 16)];
  }),
};

/* Whether a house nearer the viewer than tile (x, y) covers canvas pixel
 * (px, py): one up to HOUSE_REACH tiles in front, as the tallest are. */
const HOUSE_REACH = 9;
function houseCovers(view, px, py, x, y) {
  const w = view.world;
  for (let j = -HOUSE_REACH; j <= HOUSE_REACH; j++) {
    for (let i = Math.max(-HOUSE_REACH, 1 - j); i <= HOUSE_REACH; i++) {
      if (!w.isInner(x + i, y + j)) continue;
      for (const e of w.houseSprites(x + i, y + j, w.slope(x + i, y + j)[1])) {
        const [col, row] = pixelOn(view, e, px, py);
        if (col >= 0 && row >= 0 && col < e[3] && row < e[4] && drawnAt(view.atlases[ATLAS_TOWN], e[1] + col, e[2] + row)) return true;
      }
    }
  }
  return false;
}

/* The pixel of sprite `e` (atlasSprite() in world/map.js) at canvas pixel (px, py). */
function pixelOn(view, e, px, py) {
  const o = view.originAtScreen(e[5], e[6]);
  return [Math.floor((px - o[0]) / view.scale - e[5]), Math.floor((py - o[1]) / view.scale - e[6])];
}

/* Whether pixel (x, y) of `image` is not transparent. */
let one = null;
function drawnAt(image, x, y) {
  if (!one) {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    one = c.getContext("2d", { willReadFrequently: true });
  }
  one.clearRect(0, 0, 1, 1);
  one.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
  return one.getImageData(0, 0, 1, 1).data[3] > 0;
}

/* The dock at canvas pixel (px, py), not behind a house, as { kind, type },
 * or null. */
dockViewMethods.dockAt = function (px, py) {
  const w = this.world;
  const hit = docksOf(w).find((p) => [[p.x, p.y], p.pier].some(([x, y]) => {
    const [e] = w.dockSprites(x, y, w.slope(x, y)[1]);
    if (!e) return false;
    const [i, j] = pixelOn(this, e, px, py);
    if (i < 0 || j < 0 || i >= e[3] || j >= e[4] || !dockPicture(w.dockPart(x, y)).data[(j * e[3] + i) * 4 + 3]) return false;
    return !houseCovers(this, px, py, x, y);
  }));
  return hit ? { kind: "dock", type: hit.d } : null;
};
