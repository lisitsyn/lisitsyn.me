/*
 * The towns' parks as 3D models: a pond or a hill with its path and bench
 * (housemodels.js), and trees like the forests' (treepictures.js), drawn
 * once into their sprites' cells of the towns' atlas (houses.js), and for
 * the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { TOWN_DATA } from "../world/towndata.js";
import { HOUSE_MODELS } from "./housemodels.js";
import { movedFaces, stillPicture } from "./still.js";
import { treeFaces, treeLeaves } from "./treepictures.js";
import { TREE_MODELS } from "./treemodels.js";
import { onModel } from "../world/camera.js";

/* The parks by the number of their sprite: the model of the ground, and the
 * trees on it: each its kind, stage of growth (world/forest.js) and world point. */
const PARKS_OF_SPRITE = {
  62: ["park pond", [[12, 3, 2.2, 1.6], [0, 3, 13.4, 4.5]]],
  63: ["park hill", [[7, 3, 2.4, 11], [8, 0, 13, 2.8]]],
};
export const PARK_IDS = Object.keys(PARKS_OF_SPRITE).map(Number);

/* The trees' materials come after the buildings'. */
const FIRST = HOUSE_MODELS.materials.length, HILL = HOUSE_MODELS.names.indexOf("Hill");
const groundFaces = (name) => HOUSE_MODELS.models[HOUSE_MODELS.types.indexOf(name)];
function parkFaces(id) {
  const [ground, trees] = PARKS_OF_SPRITE[id];
  return [...groundFaces(ground), ...trees.flatMap(([kind, stage, x, y]) => (
    movedFaces(treeFaces(kind, stage), ...onModel(x, y)).map(([material, ...at]) => [material + FIRST, ...at])))];
}
const parkLeaves = (id) => Object.assign({}, ...PARKS_OF_SPRITE[id][1].map(([kind, stage]) => (
  Object.fromEntries(Object.entries(treeLeaves(kind, stage)).map(([material, leaves]) => [Number(material) + FIRST, leaves])))));

/* In the trees' light, so they look as the forests' do. */
const set = {
  light: TREE_MODELS.light, materials: [...HOUSE_MODELS.materials, ...TREE_MODELS.materials], names: [...HOUSE_MODELS.names, ...TREE_MODELS.names],
};
const smooth = [HILL, ...TREE_MODELS.names.flatMap((name, k) => (name.startsWith("Leaf") ? [k + FIRST] : []))];
export const parkModel = (id) => ({ set: { ...set, smooth }, faces: parkFaces(id), leaves: parkLeaves(id) });
export const parkPicture = (id) => stillPicture({ ...set, smooth, leaves: [parkLeaves(id)] }, parkFaces(id), ...TOWN_DATA.sprites[id].slice(2));

/* Each park on its lawn, about its middle, as drawModel() takes them. */
export const PARKS = {
  ...set, smooth, middle: 20, leaves: PARK_IDS.map(parkLeaves),
  models: PARK_IDS.map((id) => movedFaces([...groundFaces("garden"), ...parkFaces(id)], 0, 32)),
};
