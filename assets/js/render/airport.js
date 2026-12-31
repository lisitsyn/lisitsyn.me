/*
 * The airport's 3D models as the map and the vehicle window show them: each
 * part drawn into the airport's atlas (PART_CELLS in world/airport.js), and
 * all of them put together, on their ground, as one model to turn.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { drawModel } from "./model.js";
import { ATLAS_HEIGHT, ATLAS_WIDE, PART_CELLS, PART_SHIFT, airportPlan } from "../world/airport.js";
import { AIRPORT_MODELS } from "../world/airportmodels.js";
import { penOf } from "./pen.js";
import { MAP_TILT, onModel, screenOf } from "../world/camera.js";

export const airportViewMethods = {};

/* The airport's middle, world units from its north corner, and how high
 * above the ground it turns about, in sprite pixels. */
const CENTRE = 48, MIDDLE = 14;

/* Part `part` as the map shows it, { data, width, height }, RGBA, drawn once. */
const pictures = {};
export function partPicture(part) {
  if (!pictures[part]) {
    const [, , width, height, left, top] = PART_CELLS[part];
    pictures[part] = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    drawModel(pictures[part], AIRPORT_MODELS, AIRPORT_MODELS.types.indexOf(part), 0, MAP_TILT, 1, PART_SHIFT - left, -top);
  }
  return pictures[part];
}

/* The airport's atlas, a canvas, with every part in its cell. */
export function airportAtlas() {
  const c = document.createElement("canvas");
  c.width = ATLAS_WIDE;
  c.height = ATLAS_HEIGHT;
  const ctx = penOf(c);
  for (const part in PART_CELLS) {
    const pic = partPicture(part), cell = ctx.createImageData(pic.width, pic.height);
    cell.data.set(pic.data);
    ctx.putImageData(cell, PART_CELLS[part][0], PART_CELLS[part][1]);
  }
  return c;
}

/* The whole airport as one model, for drawModel(), its middle at the
 * origin. */
function wholeAirport() {
  const { types, models } = AIRPORT_MODELS;
  return [["field", 0, 0], ...airportPlan()].flatMap(([part, x, y]) => {
    const [dx, away] = onModel(x, y), dy = 4 * CENTRE + away;
    return models[types.indexOf(part)].map((face) => face.map((v, i) => i === 0 ? v : i % 3 === 1 ? v + dx : i % 3 === 2 ? v + dy : v));
  });
}
export const AIRPORT = { ...AIRPORT_MODELS, middle: MIDDLE, models: [wholeAirport()] };

/* Whether canvas pixel (px, py) is on a building or mast of the airport,
 * not its fences. */
airportViewMethods.hitsAirportBuilding = function (px, py) {
  const c = this.airportCorner();
  if (!c) return false;
  const s = this.scale, o = this.originAt(c[0], c[1]);
  return airportPlan().some(([part, x, y]) => {
    if (part.startsWith("fence")) return false;
    const [, , w, h, left, top] = PART_CELLS[part], [u, v] = screenOf(c[0] + x, c[1] + y, c[2]);
    const i = Math.floor((px - o[0]) / s - u - left), j = Math.floor((py - o[1]) / s - v - top);
    return i >= 0 && j >= 0 && i < w && j < h && partPicture(part).data[(j * w + i) * 4 + 3] > 0;
  });
};
