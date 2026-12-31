/*
 * What stands still on the map, by the cell of the atlases its picture is in:
 * the 3D model it is drawn from, for drawing it from another side when the map
 * is turned (turned.js), and for where on it a light or a smoking mouth is.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { AIRPORT_BUILDINGS, PART_CELLS, PART_SHIFT } from "../world/airport.js";
import { AIRPORT_MODELS } from "../world/airportmodels.js";
import { COS_VIEW, MAP_TILT, SIN_VIEW, camera, groundOf, nearness, screenOf } from "../world/camera.js";
import { BALE_CELL, BALE_TOP, BALE_TURNS, FENCE_CELL, FENCE_KINDS, FENCE_TOP, FENCE_VARIANTS, FENCE_VIEWS } from "../world/fields.js";
import { HELIPORT_SPRITE } from "../world/heliport.js";
import { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_STOPS, ATLAS_TERRAIN, ATLAS_TOWN, ATLAS_TREES, CELL_H, ROW_ROCKS } from "../world/map.js";
import { RIG_SPRITES, RIG_THIRDS } from "../world/oilrigs.js";
import { DOCK_CELLS } from "../world/ports.js";
import { POWER_TILE } from "../world/power.js";
import { STATION_BUILDINGS, STATION_CELLS } from "../world/rails.js";
import { REFINERY_OFFICE_PART, REFINERY_TILE, refineryPart } from "../world/refineries.js";
import { ROCK_CELL, ROCK_KINDS, ROCK_TURNS } from "../world/rocks.js";
import { DEPOT_CELLS, STOP_CELLS } from "../world/stops.js";
import { TOWN_DATA } from "../world/towndata.js";
import { TREE_CELL, TREE_STAGES, TREE_TURNS } from "../world/trees.js";
import { DOCK_MODELS } from "./dockmodels.js";
import { dockFaces } from "./docks.js";
import { BALE, FENCES_3D, baleFaces, baleTurn, fenceFaces, fenceTurn } from "./fences.js";
import { HOUSE_MODELS } from "./housemodels.js";
import { HOUSE_IDS, HOUSE_OF_SPRITE, QUAY_CELLS, houseFaces, quayFaces } from "./houses.js";
import { INDUSTRY_MODELS } from "./industrymodels.js";
import { drawModel } from "./model.js";
import { PARK_IDS, parkModel } from "./parks.js";
import { ROCKS, rockTurn } from "./rocks.js";
import { STATION_MODELS } from "./stationmodels.js";
import { stationPart } from "./stations.js";
import { AIRPORT_LIT, NIGHT_SHIFT_LIT, WORKS_LIT } from "./shaders/sprites.js";
import { TREES, TREE_ROWS, typeOf } from "./treepictures.js";
import { WORKS_CELLS, worksFaces } from "./works.js";

/* A model's glass: none lit, its panes, or only those with another by them (markPanes()). */
export const NO_PANES = 0, PANES = 1, JOINED_PANES = 2;

/* By "atlas x y" of the cell: { set, faces, leaves, turn, box, shift, from,
 * panes, lit }: `faces` of a model of `set`, made when asked for, and turned
 * `turn`; its cell's [w, h, left, top], left and top from the model's origin,
 * which is `shift` pixels right in it; that origin, world units from where the
 * sprite is placed; which of its glass is windows, `lit` of whose rooms are
 * lit all night; `spare` where another cell's picture has all of it; and
 * `small`, trees, rocks and bales. */
let made = null;
export function stillCells() {
  if (made) return made;
  made = new Map();
  const add = (atlas, [x, y, ...box], set, faces, more = {}) => { made.set(`${atlas} ${x} ${y}`, { set, faces, turn: 0, box, shift: PART_SHIFT, from: [0, 0], panes: NO_PANES, lit: 0, ...more }); };
  HOUSE_IDS.forEach((id) => { add(ATLAS_TOWN, TOWN_DATA.sprites[id], HOUSE_MODELS, () => houseFaces(...HOUSE_OF_SPRITE[id]), { panes: PANES }); });
  PARK_IDS.forEach((id) => {
    const { set, faces, leaves } = parkModel(id);
    add(ATLAS_TOWN, TOWN_DATA.sprites[id], set, () => faces, { leaves });
  });
  Object.entries(QUAY_CELLS).forEach(([id, cell]) => { add(ATLAS_TOWN, cell, HOUSE_MODELS, () => quayFaces(id)); });
  WORKS_CELLS.forEach(({ cell, part, colour, k }) => {
    if (part === "rig") return;
    const panes = k >= REFINERY_TILE ? (refineryPart(k) === REFINERY_OFFICE_PART ? PANES : NO_PANES) : k < POWER_TILE && k % 4 < 3 ? JOINED_PANES : NO_PANES;
    add(ATLAS_FACTORY, cell, INDUSTRY_MODELS, () => worksFaces(part, colour), { panes, lit: k >= REFINERY_TILE ? 1 : WORKS_LIT });
  });
  /* What is small keeps its picture till the map gets smaller. */
  const small = (atlas, at, set, faces, more) => { add(atlas, [...at, 0, 0, 0, 0], set, faces, { shift: 0, small: true, ...more }); };
  /* The rig is one model, over three tiles. */
  RIG_THIRDS.forEach((cell, k) => {
    const own = Object.values(RIG_SPRITES).find((s) => s[0] === cell[0] && s[1] === cell[1]), u = own[4] - cell[4], v = own[5] - cell[5];
    add(ATLAS_FACTORY, cell, INDUSTRY_MODELS, () => worksFaces("rig", null), { panes: PANES, lit: NIGHT_SHIFT_LIT, spare: k !== 1, from: [(v - u / 2) / 2, (v + u / 2) / 2] });
  });
  const holds = (cells, cell) => cells.some((c) => c[0] === cell[0] && c[1] === cell[1]);
  Object.entries(STOP_CELLS).forEach(([id, cell]) => { add(ATLAS_STOPS, cell, STATION_MODELS, () => stationPart(id), { panes: holds(DEPOT_CELLS, cell) ? PANES : NO_PANES, lit: 1 }); });
  DOCK_CELLS.forEach((cell, k) => { add(ATLAS_STOPS, cell, DOCK_MODELS, () => dockFaces(k)); });
  Object.entries(STATION_CELLS).forEach(([id, cell]) => { add(ATLAS_RAIL, cell, STATION_MODELS, () => stationPart(id), { panes: holds(STATION_BUILDINGS, cell) ? PANES : NO_PANES, lit: NIGHT_SHIFT_LIT }); });
  Object.entries(PART_CELLS).forEach(([part, cell]) => {
    add(ATLAS_AIRPORT, cell, AIRPORT_MODELS, () => AIRPORT_MODELS.models[AIRPORT_MODELS.types.indexOf(part)], { panes: holds(AIRPORT_BUILDINGS, cell) ? PANES : NO_PANES, lit: AIRPORT_LIT });
  });
  add(ATLAS_AIRPORT, HELIPORT_SPRITE, HOUSE_MODELS, () => houseFaces("heliport"), { panes: PANES, lit: AIRPORT_LIT });
  const [w, h, cx, cy] = FENCE_CELL;
  for (let type = 0; type < FENCE_KINDS * FENCE_VARIANTS; type++) {
    for (let view = 0; view < FENCE_VIEWS; view++) {
      add(ATLAS_TERRAIN, [(type % FENCE_VARIANTS * FENCE_VIEWS + view) * w, FENCE_TOP + Math.floor(type / FENCE_VARIANTS) * h, w, h, -cx, -cy], FENCES_3D,
        () => fenceFaces(type, view), { leaves: FENCES_3D.leaves[type], turn: fenceTurn(view), shift: 0 });
    }
  }
  for (let view = 0; view < BALE_TURNS; view++) small(ATLAS_TERRAIN, [view * BALE_CELL[0], BALE_TOP], FENCES_3D, baleFaces, { leaves: FENCES_3D.leaves[BALE], turn: baleTurn(view) });
  for (let k = 0; k < ROCK_KINDS * ROCK_TURNS; k++) {
    const kind = Math.floor(k / ROCK_TURNS);
    small(ATLAS_TERRAIN, [k * ROCK_CELL[0], ROW_ROCKS * CELL_H], ROCKS, () => ROCKS.models[kind], { leaves: ROCKS.leaves[kind], turn: rockTurn(k % ROCK_TURNS) });
  }
  for (const kind of TREE_ROWS) {
    for (let k = 0; k < TREE_STAGES * TREE_TURNS; k++) {
      const type = typeOf(kind, k % TREE_STAGES);
      small(ATLAS_TREES, [k * TREE_CELL[0], kind * TREE_CELL[1]], TREES, () => TREES.models[type], { leaves: TREES.leaves[type], turn: Math.floor(k / TREE_STAGES) * 2 * Math.PI / TREE_TURNS });
    }
  }
  return made;
}
/* The cell of sprite `e`, for the map as `look` sees it, or undefined. */
export function cellOf(e, look = camera) {
  const cell = stillCells().get(`${e[0]} ${e[1]} ${e[2]}`);
  return cell?.small && look.zoom === 1 ? undefined : cell;
}

/* The picture of the model of `cell` (stillCells()), turned `turn`, w by h
 * with its top left (left, top) from the model's origin: { data, width,
 * height, near }, near how far towards the viewer each pixel of it is, in
 * sprite pixels, -Infinity where there is none; seen from `tilt` up, `size`
 * pixels to a sprite pixel. */
export function pictureOf(cell, turn, [w, h, left, top], tilt = MAP_TILT, size = 1) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4), near: new Float32Array(w * h) };
  cell.made = cell.made || cell.faces();
  drawModel(out, { ...cell.set, middle: 0, models: [cell.made], leaves: cell.leaves && [cell.leaves] }, 0, turn, tilt, size, cell.shift * size - left, -top);
  return out;
}

/* How far away from the viewer, along the ground, a point of a picture is,
 * `up` it and `near`, in sprite pixels from the model's origin, seen from as
 * high as `sin` and `cos` are of. */
export function awayOf(up, near, { sin, cos } = { sin: SIN_VIEW, cos: COS_VIEW }) { return up * sin - near * cos; }

/* Where pixel (x, y) of the picture of sprite e, unturned, is seen, as { u, v,
 * near }: in screen pixels from the map origin at 1x, and how near the viewer
 * (nearness()). On a turned map, the point of the model there, or as near as
 * the pixel closest to it. */
const SPOT_REACH = 12;
export function spotOn(e, [x, y]) {
  const cell = camera.redrawn ? cellOf(e) : null;
  if (!cell) return { u: e[5] + x, v: e[6] + y, near: 0 };
  const [w, h, left, top] = cell.box, { near } = cell.plain = cell.plain || pictureOf(cell, cell.turn, cell.box);
  let least = Infinity, from = 0;
  for (let j = Math.max(Math.floor(y) - SPOT_REACH, 0); j < Math.min(y + SPOT_REACH, h); j++) {
    for (let i = Math.max(Math.floor(x) - SPOT_REACH, 0); i < Math.min(x + SPOT_REACH, w); i++) {
      const far = Math.hypot(i - x, j - y), there = near[j * w + i];
      if (there === -Infinity || far >= least) continue;
      least = far;
      from = there;
    }
  }
  const right = x + left - cell.shift, up = -(y + top), away = awayOf(up, from);
  /* The model as it stands on the unturned map. */
  const [dx, dy] = groundOf(right, away), wx = e.stands[0] + cell.from[0] + dx, wy = e.stands[1] + cell.from[1] + dy;
  const [u, v] = screenOf(wx, wy, e.stands[2] + (up * COS_VIEW + from * SIN_VIEW) * COS_VIEW);
  return { u: u + cell.shift * camera.zoom, v, near: nearness(wx, wy) };
}
