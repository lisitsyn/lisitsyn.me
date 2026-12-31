/*
 * The bus and truck stations and the towns' bus stops (world/stops.js), and
 * the railway stations (world/rails.js), as 3D models (stationmodels.js).
 * They neither turn nor move, so each part is drawn once, as the map is
 * seen, into its sprite's cell of the stops' or the railway's atlas; the
 * flat ground stays as OpenGFX drew it. A station's parts are put together
 * on their ground as one model for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { PLATFORM_LENGTH, STATION_CELLS } from "../world/rails.js";
import { BUS_THROUGH, STOP_CELLS } from "../world/stops.js";
import { STATION_MODELS } from "./stationmodels.js";
import { houseCovers, movedFaces, shownAt, stillPicture, withPictures } from "./still.js";
import { COS_VIEW, groundOf, onModel, tileOrder } from "../world/camera.js";

export const stationViewMethods = {};

/* Where a part's point s along its edge and d into its tile is in the tile,
 * per edge, all 16 long; two of them mirror it. */
const EDGES = {
  y0: { at: (s, d) => [s, d], mirrors: false },
  y16: { at: (s, d) => [s, 16 - d], mirrors: true },
  x0: { at: (s, d) => [d, s], mirrors: true },
  x16: { at: (s, d) => [16 - d, s], mirrors: false },
};

/* Per sprite of a part, the model it is drawn from, the edge it stands on,
 * and whether it is the other way round along it. */
const PARTS = {
  2696: ["palings", "y0"], 2700: ["shelter", "x16"], 2704: ["shelter", "y16", true],
  2697: ["palings", "x0"], 2701: ["shelter", "y0"], 2705: ["shelter", "x16"],
  2698: ["palings", "y16"], 2702: ["shelter", "x0", true], 2706: ["shelter", "y0"],
  2699: ["palings", "x16"], 2703: ["shelter", "y16", true], 2707: ["shelter", "x0", true],
  2712: ["goods", "y16", true], 2716: ["depot", "x16"], 2720: ["fence", "y0"],
  2713: ["goods", "x16"], 2717: ["depot", "y0"], 2721: ["fence", "x0", true],
  2714: ["goods", "y0"], 2718: ["depot", "x0", true], 2722: ["fence", "y16", true],
  2715: ["goods", "x0", true], 2719: ["depot", "y16", true], 2723: ["fence", "x16"],
  3000: ["shelter", "x16"], 3001: ["shelter", "x0", true], 3002: ["shelter", "y0"], 3003: ["shelter", "y16", true],
  1069: ["front", "x16"], 1070: ["rear", "y0"], 1071: ["rear", "x0"], 1072: ["front", "y16"],
  1073: ["house", "y0"], 1074: ["house", "x0"],
};
const modelOf = (name) => STATION_MODELS.models[STATION_MODELS.types.indexOf(name)];

/* `faces` with to(x, y) in the tile, in world units, for each corner's (x, y),
 * which are sprite pixels to the right and away from the viewer. */
function reshaped(faces, to, mirrors) {
  return faces.map(([material, ...at]) => {
    const corners = [];
    for (let i = 0; i < at.length; i += 3) {
      const [x, y] = to(...groundOf(at[i], at[i + 1]));
      corners.push([...onModel(x, y), at[i + 2]]);
    }
    return [material, ...(mirrors ? corners.reverse() : corners).flat()];
  });
}

/* The part drawn for sprite `id`, on its tile. */
export function stationPart(id) {
  const [name, edge, back] = PARTS[id], { at, mirrors } = EDGES[edge];
  return reshaped(modelOf(name), (s, d) => at(back ? 16 - s : s, d), mirrors !== Boolean(back));
}

/* Where the bulbs of the part for sprite `id` are on its tile, [x, y, z] in
 * world units: a box of BULB_FACES faces of Lamp each. */
const BULB_FACES = 5, LAMP = STATION_MODELS.names.indexOf("Lamp"), bulbs = new Map();
export function partBulbs(id) {
  if (bulbs.has(id)) return bulbs.get(id);
  const faces = stationPart(id).filter(([material]) => material === LAMP), out = [];
  for (let i = 0; i < faces.length; i += BULB_FACES) {
    const corners = faces.slice(i, i + BULB_FACES).flatMap(([, ...at]) => Array.from({ length: at.length / 3 }, (_, k) => [...groundOf(at[k * 3], at[k * 3 + 1]), at[k * 3 + 2] * COS_VIEW]));
    out.push([0, 1, 2].map((k) => { const v = corners.map((c) => c[k]); return (Math.min(...v) + Math.max(...v)) / 2; }));
  }
  bulbs.set(id, out);
  return out;
}

/* The picture of the part for sprite `id`, in cell [x, y, w, h, left, top], drawn once. */
const pictures = new Map(), CELLS = { ...STOP_CELLS, ...STATION_CELLS };
export function stationPicture(id) {
  if (!pictures.has(id)) pictures.set(id, stillPicture(STATION_MODELS, stationPart(id), ...CELLS[id].slice(2)));
  return pictures.get(id);
}

/* The stops' atlas and the railway's, with the parts in their cells. */
const withParts = (image, cells) => withPictures(image, Object.keys(cells).map((id) => [cells[id], stationPicture(id)]));
export const withStopModels = (image) => withParts(image, STOP_CELLS);
export const withStationModels = (image) => withParts(image, STATION_CELLS);

/* A quarter turn of a tile, `n` times. */
const turned = (faces, n) => n ? turned(reshaped(faces, (x, y) => [y, 16 - x], false), n - 1) : faces;
const ground = (name, alongY) => reshaped(modelOf(name), (x, y) => alongY ? [y, x] : [x, y], alongY);
/* Faces on tile (x, y), about the point (mx, my) in world units. */
const placed = (faces, x, y, mx, my) => movedFaces(faces, ...onModel(x * 16 - mx, y * 16 - my));

/* The whole stations by kind, as drawModel() takes them: the bus and truck
 * stations by the way out of them (ROAD_DIRS in towns.js), as stopTile has
 * them, the bus stops along x and y, and the railway stations likewise. */
const whole = (models, middle) => ({ ...STATION_MODELS, middle, models });
const bays = (ids) => ids.map((parts, d) => placed([...turned(modelOf("yard"), 3 - d), ...parts.flatMap(stationPart)], 0, 0, 8, 8));
export const STATIONS = {
  busstation: whole(bays([[2699, 2703, 2707], [2698, 2702, 2706], [2697, 2701, 2705], [2696, 2700, 2704]]), 3),
  truckstation: whole(bays([[2715, 2719, 2723], [2714, 2718, 2722], [2713, 2717, 2721], [2712, 2716, 2720]]), 5),
  busstop: whole([[3002, 3003], [3000, 3001]].map((parts, y) => placed([...ground("road", y), ...parts.flatMap(stationPart)], 0, 0, 8, 8)), 4),
  railstation: whole([[1070, 1072, 1073], [1071, 1069, 1074]].map(([rear, front, house], y) => Array.from({ length: PLATFORM_LENGTH }, (_, i) => {
    const faces = [...ground("track", y), ...stationPart(i === PLATFORM_LENGTH >> 1 ? house : rear), ...stationPart(front)];
    return placed(faces, y ? 0 : i, y ? i : 0, y ? 8 : PLATFORM_LENGTH * 8, y ? PLATFORM_LENGTH * 8 : 8);
  }).flat()), 8),
};

/* The station at canvas pixel (px, py), its buildings or its yard, not
 * behind a house, as { kind, type }, or null. */
stationViewMethods.stationAt = function (px, py) {
  const w = this.world;
  if (!w.stationParts) w.stationParts = partsOf(w);
  let best = null;
  w.stationParts.forEach(({ id, e, x, y, kind, type }) => {
    const depth = tileOrder(x, y);
    if (best && best.depth > depth) return;
    if (shownAt(this, e, stationPicture(id), px, py)) best = { kind, type, x, y, depth };
  });
  return best && !houseCovers(this, px, py, best.x, best.y) ? { kind: best.kind, type: best.type } : null;
};

/* Every part of every station of world w: its sprite `id`, as `e`, and the
 * tile (x, y) and the `kind` and `type` of its station. */
function partsOf(w) {
  const out = [];
  for (let t = 0; t < w.size * w.size; t++) {
    const x = t % w.size, y = (t - x) / w.size, stop = w.stopTile ? w.stopTile[t] : -1, station = w.station ? w.station[t] : -1;
    const add = (parts, kind, type) => { parts.forEach(({ id, e }) => { out.push({ id, e, x, y, kind, type }); }); };
    if (stop >= 0) add(w.stopPartsAt(x, y), stop >= BUS_THROUGH ? "busstop" : stop >= 4 ? "truckstation" : "busstation", stop >= BUS_THROUGH ? stop - BUS_THROUGH : stop % 4);
    if (station >= 0) add(w.stationPartsAt(x, y), "railstation", station % 2);
  }
  return out;
}
