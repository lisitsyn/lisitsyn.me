/*
 * The towns' buildings as 3D models (housemodels.js). They neither turn nor
 * move, so each is drawn once, as the map is seen, into its sprite's cell of
 * the towns' atlas; its garden stays as OpenGFX drew it. For the vehicle
 * window it stands on a plain one.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { TOWN_DATA } from "../world/towndata.js";
import { HOUSE_MODELS } from "./housemodels.js";
import { PARK_IDS, parkPicture } from "./parks.js";
import { mirroredPicture, movedFaces, pixelOn, stillPicture, withPictures } from "./still.js";
import { onModel } from "../world/camera.js";

export const houseViewMethods = {};

/* The models by the number of the sprite (TOWN_DATA.sprites) each is drawn for,
   some with the colour of their walls. parks.js has the parks. */
export const HOUSE_OF_SPRITE = {
  39: ["joined blocks"], 40: ["gabled blocks", "red"], 41: ["gabled blocks", "white"], 42: ["gabled blocks", "blue"],
  44: ["dormered blocks", "red"], 45: ["dormered blocks", "white"], 46: ["dormered blocks", "blue"], 47: ["dormered blocks", "brown"],
  49: ["flats"], 51: ["church", "orange"], 52: ["church", "red"], 53: ["church", "stone"], 55: ["town house"], 57: ["bungalow"],
  59: ["statue"], 60: ["fountain"], 64: ["offices", "red"], 65: ["offices", "white"], 66: ["offices", "bright"], 67: ["offices", "stone"],
  68: ["warehouse"], 69: ["white blocks"], 71: ["straw house"], 73: ["tall house"], 75: ["red house"], 77: ["garage house"],
  79: ["corner flats"], 81: ["rendered flats"], 83: ["glass tower"], 85: ["tower"], 87: ["shops"], 89: ["theatre"], 91: ["cinema"],
  93: ["old house"], 95: ["stone house"], 97: ["plain house"], 99: ["stone lodge"], 101: ["cottage"], 103: ["stone annexe"],
  105: ["stone annexe"], 107: ["slate cottage"], 109: ["slate cottage"], 111: ["brick bungalow"], 113: ["pale house"], 115: ["chimney house"],
  117: ["manor"], 118: ["manor"], 119: ["manor"], 120: ["manor"], 122: ["brick manor"], 123: ["brick manor"], 124: ["brick manor"], 125: ["brick manor"],
};
export const HOUSE_IDS = Object.keys(HOUSE_OF_SPRITE).map(Number);

/* The faces of the building `name`, its paint (the materials "Wall" and "Ledge") of `colour`. */
export function houseFaces(name, colour) {
  const { names, types, models } = HOUSE_MODELS;
  const paint = new Map(colour ? ["Wall", "Ledge"].map((m) => [names.indexOf(m), names.indexOf(`${m} ${colour}`)]) : []);
  return models[types.indexOf(name)].map((face) => [paint.get(face[0]) ?? face[0], ...face.slice(1)]);
}

/* The picture of the building or the park for sprite `id`, in its cell, drawn once. */
const pictures = new Map();
export function housePicture(id) {
  if (!pictures.has(id)) pictures.set(id, PARK_IDS.includes(id) ? parkPicture(id) : stillPicture(HOUSE_MODELS, houseFaces(...HOUSE_OF_SPRITE[id]), ...TOWN_DATA.sprites[id].slice(2)));
  return pictures.get(id);
}

/* The quays' cells, { sprite id: its cell }, and the picture of one there,
 * or as the sea mirrors it, `squash` of its height, in its cell made `tall`. */
const SLOPE_OF_QUAY = Object.fromEntries(Object.entries(TOWN_DATA.foundations).map(([slope, id]) => [id, slope]));
export const QUAY_CELLS = Object.fromEntries(Object.keys(SLOPE_OF_QUAY).map((id) => [id, TOWN_DATA.sprites[id]]));
const quayFaces = (id) => houseFaces(`quay ${SLOPE_OF_QUAY[id]}`);
export const quayPicture = (id) => stillPicture(HOUSE_MODELS, quayFaces(id), ...QUAY_CELLS[id].slice(2));
export function mirroredQuayPicture(id, tall, squash) {
  const [, , w, , left, top] = QUAY_CELLS[id];
  return mirroredPicture(HOUSE_MODELS, quayFaces(id), w, tall, left, top, squash);
}

/* The row of a quay's cell where the sea is at its column `col`, at the
 * foot of its walls: along the two edges of its tile nearest the viewer. */
export function quayWaterline(id, col) {
  const [, , , , left, top] = QUAY_CELLS[id];
  return 32 - Math.ceil(Math.abs(left + col) / 2) - top;
}

/* The towns' atlas `image`, with the buildings, the parks and
 * the quays, in their cells. */
export function withHouseModels(image) {
  return withPictures(image, [...[...HOUSE_IDS, ...PARK_IDS].map((id) => [TOWN_DATA.sprites[id], housePicture(id)]), ...Object.keys(QUAY_CELLS).map((id) => [QUAY_CELLS[id], quayPicture(id)])]);
}

/* Every building whole, on its garden or its square, as drawModel() takes
 * them, in the order of HOUSE_IDS, about its middle; and what OpenTTD calls it. */
const PAVED = 58, PAVED_LOTS = new Set(["TALL_OFFICE_BLOCK_1", "OFFICE_BLOCK_1", "TALL_OFFICE_BLOCK_2", "SHOPS_AND_OFFICES_3", "THEATER_1", "CINEMA_1"]);
const wholes = HOUSE_IDS.map((id) => {
  const { name, tiles } = TOWN_DATA.houses.find((house) => house.tiles.some((tile) => tile[1] === id));
  const [ground, , dx, dy] = tiles.find((tile) => tile[1] === id), [model, colour] = HOUSE_OF_SPRITE[id];
  const faces = movedFaces(houseFaces(model, colour), ...onModel(dx, dy));
  const lot = houseFaces(ground === PAVED || PAVED_LOTS.has(name) ? "square" : "garden");
  const top = Math.max(...faces.map((face) => Math.max(...face.filter((_, i) => i && i % 3 === 0))));
  const centred = movedFaces([...lot, ...faces], 0, 32).map((face) => face.map((v, i) => (i && i % 3 === 0 ? v - top / 2 : v)));
  const title = name.replace(/_\d+$/, "").toLowerCase().split("_").map((word) => (/^(of|and)$/.test(word) ? word : word[0].toUpperCase() + word.slice(1))).join(" ");
  return { faces: centred, title };
});
export const HOUSES = { ...HOUSE_MODELS, middle: 0, models: wholes.map((whole) => whole.faces) };
export const HOUSE_NAMES = wholes.map((whole) => whole.title);

/* The building at canvas pixel (px, py), the nearest to the viewer, as
 * { kind, type }, or null; or the park. */
houseViewMethods.houseAt = function (px, py) {
  const w = this.world;
  if (!w.houseParts) w.houseParts = partsOf(w);
  for (const { id, e } of w.houseParts) {
    const [i, j] = pixelOn(this, e, px, py);
    if (i < 0 || j < 0 || i >= e[3] || j >= e[4]) continue;
    if (housePicture(id).data[(j * e[3] + i) * 4 + 3]) return PARK_IDS.includes(id) ? { kind: "park", type: PARK_IDS.indexOf(id) } : { kind: "house", type: HOUSE_IDS.indexOf(id) };
  }
  return null;
};

/* The buildings and parks of world w, their sprites `id`, as `e`, the nearest to the viewer first. */
function partsOf(w) {
  const out = [];
  for (let t = 0; t < w.size * w.size; t++) {
    const x = t % w.size, y = (t - x) / w.size, id = w.house[t] < 0 ? -1 : w.houseTile(x, y)[1];
    if (HOUSE_OF_SPRITE[id] || PARK_IDS.includes(id)) w.houseSprites(x, y, w.slope(x, y)[1]).forEach((e) => { out.push({ id, e, depth: x + y }); });
  }
  return out.sort((a, b) => b.depth - a.depth);
}
