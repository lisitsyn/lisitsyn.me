/*
 * How high what stands on the map is, as seen from straight above, from its
 * 3D models: the buildings, the works, the stations, the airport and the
 * trees, for the sun's shadows and the sky's light (shaders/sun.js). It is in
 * the map's own directions, so it holds whichever way that is looked at.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { PART_CELLS } from "../world/airport.js";
import { AIRPORT_MODELS } from "../world/airportmodels.js";
import { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_STOPS, ATLAS_TOWN, ATLAS_TREES } from "../world/map.js";
import { STATION_CELLS } from "../world/rails.js";
import { STOP_CELLS } from "../world/stops.js";
import { SPRITE_FIELDS } from "../world/tiles.js";
import { TOWN_DATA } from "../world/towndata.js";
import { TREE_CELL, TREE_STAGES, TREE_TURNS } from "../world/trees.js";
import { HOUSE_OF_SPRITE, houseFaces } from "./houses.js";
import { stationPart } from "./stations.js";
import { TREES, TREE_ROWS, typeOf } from "./treepictures.js";
import { WORKS_CELLS, worksFaces } from "./works.js";
import { COS_VIEW, groundOf, isoUnder } from "../world/camera.js";
import { wrap } from "../world/wrap.js";

/* A texel is STANDS_CELL world units across, and a level of it one of
 * height, up to 255. A model's sprite pixel
 * up is COS_VIEW of those. */
export const STANDS_CELL = 2;

/* `faces`, a model's, from above, as { x, y, w, h, high }: high[j * w + i]
 * the height of the highest over the texel (x + i, y + j) from its origin,
 * or 0. */
export function stampOf(faces) {
  const shapes = faces.map((face) => {
    const points = [];
    for (let i = 1; i < face.length; i += 3) points.push([...groundOf(face[i], face[i + 1]).map((c) => c / STANDS_CELL), face[i + 2] * COS_VIEW]);
    return points;
  });
  const all = shapes.flat(), low = [0, 1].map((k) => Math.floor(Math.min(...all.map((p) => p[k])))), top = [0, 1].map((k) => Math.ceil(Math.max(...all.map((p) => p[k]))));
  const w = Math.max(top[0] - low[0], 1), h = Math.max(top[1] - low[1], 1), high = new Float32Array(w * h);
  shapes.forEach((points) => {
    for (let k = 1; k < points.length - 1; k++) fill(points[0], points[k], points[k + 1]);
  });
  return { x: low[0], y: low[1], w, h, high };

  function fill(a, b, c) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-6) return;
    for (let j = Math.max(Math.floor(Math.min(a[1], b[1], c[1])) - low[1], 0); j < Math.min(Math.ceil(Math.max(a[1], b[1], c[1])) - low[1], h); j++) {
      for (let i = Math.max(Math.floor(Math.min(a[0], b[0], c[0])) - low[0], 0); i < Math.min(Math.ceil(Math.max(a[0], b[0], c[0])) - low[0], w); i++) {
        const x = low[0] + i + 0.5 - a[0], y = low[1] + j + 0.5 - a[1];
        const s = (x * (c[1] - a[1]) - y * (c[0] - a[0])) / area, t = (y * (b[0] - a[0]) - x * (b[1] - a[1])) / area;
        if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
        high[j * w + i] = Math.max(high[j * w + i], a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]));
      }
    }
  }
}

/* The stamp of what is drawn from cell (x, y) of an atlas, by "atlas x y",
 * each as a function making it once. */
let stamps = null;
function stampsByCell() {
  if (stamps) return stamps;
  const out = stamps = new Map(), add = (atlas, [x, y], faces) => { out.set(`${atlas} ${x} ${y}`, once(() => stampOf(faces()))); };
  Object.entries(HOUSE_OF_SPRITE).forEach(([id, house]) => { add(ATLAS_TOWN, TOWN_DATA.sprites[id], () => houseFaces(...house)); });
  WORKS_CELLS.forEach(({ cell, part, colour }) => { if (part !== "rig") add(ATLAS_FACTORY, cell, () => worksFaces(part, colour)); });
  Object.entries(STOP_CELLS).forEach(([id, cell]) => { add(ATLAS_STOPS, cell, () => stationPart(id)); });
  Object.entries(STATION_CELLS).forEach(([id, cell]) => { add(ATLAS_RAIL, cell, () => stationPart(id)); });
  Object.entries(PART_CELLS).forEach(([part, cell]) => { add(ATLAS_AIRPORT, cell, () => AIRPORT_MODELS.models[AIRPORT_MODELS.types.indexOf(part)]); });
  TREE_ROWS.forEach((kind) => {
    /* Turned, a tree is as wide. */
    const stages = Array.from({ length: TREE_STAGES }, (_, stage) => once(() => stampOf(TREES.models[typeOf(kind, stage)])));
    for (let k = 0; k < TREE_STAGES * TREE_TURNS; k++) out.set(`${ATLAS_TREES} ${k * TREE_CELL[0]} ${kind * TREE_CELL[1]}`, stages[k % TREE_STAGES]);
  });
  return out;
}
function once(make) {
  let made = null;
  return () => made || (made = make());
}

/* Make them all ahead of standsOf(), whatever the world is, as functions
 * that make some of them each. */
const STAMPS_A_STEP = 40;
export function stampSteps() {
  const all = [...stampsByCell().values()];
  return Array.from({ length: Math.ceil(all.length / STAMPS_A_STEP) }, (_, k) => () => { all.slice(k * STAMPS_A_STEP, (k + 1) * STAMPS_A_STEP).forEach((make) => { make(); }); });
}

/* The heights over the ground of all that stands on `world`, whose sprites
 * are `sprites` (tileSprites(), of the unturned map) from index `from`: { data, n }, n by n, a
 * byte each, from the map's north corner. */
export function standsOf(world, sprites, from) {
  const n = (world.size - 1) * 16 / STANDS_CELL, data = new Uint8Array(n * n), cells = stampsByCell();
  for (let i = from; i < sprites.length; i += SPRITE_FIELDS) {
    const stamp = cells.get(`${sprites[i]} ${sprites[i + 1]} ${sprites[i + 2]}`)?.();
    if (!stamp) continue;
    const [left, top] = originIn(sprites[i], sprites[i + 1], sprites[i + 2]);
    const u = sprites[i + 5] - left, v = sprites[i + 6] - top;
    /* Where on the ground it stands: down the line of sight, as landPoint() in shaders/grass.js. */
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 6; k++) {
      [x, y] = isoUnder(u, v, z);
      z = world.pixelZ(x + 0.01, y + 0.01);
    }
    const x0 = Math.round(x / STANDS_CELL) + stamp.x, y0 = Math.round(y / STANDS_CELL) + stamp.y;
    for (let b = 0; b < stamp.h; b++) {
      for (let a = 0; a < stamp.w; a++) {
        const high = stamp.high[b * stamp.w + a];
        if (high <= 0) continue;
        const at = wrap(x0 + a, n) + wrap(y0 + b, n) * n;
        data[at] = Math.max(data[at], Math.min(Math.round(high), 255));
      }
    }
  }
  return { data, n };
}

/* The left and top of the cell (x, y) of `atlas`, from the origin of what it shows. */
let origins = null;
function originIn(atlas, x, y) {
  if (atlas === ATLAS_TREES) return TREE_CELL.slice(2);
  if (!origins) {
    origins = new Map();
    [[ATLAS_TOWN, Object.values(TOWN_DATA.sprites)], [ATLAS_FACTORY, WORKS_CELLS.map((c) => c.cell)], [ATLAS_STOPS, Object.values(STOP_CELLS)],
      [ATLAS_RAIL, Object.values(STATION_CELLS)], [ATLAS_AIRPORT, Object.values(PART_CELLS)]].forEach(([k, list]) => {
      list.forEach((cell) => { origins.set(`${k} ${cell[0]} ${cell[1]}`, cell.slice(4)); });
    });
  }
  return origins.get(`${atlas} ${x} ${y}`);
}
