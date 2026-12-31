/*
 * The forests' trees (world/trees.js) as 3D models (treemodels.js): each
 * stage of growth made from the grown tree of its kind and drawn, as the map
 * is seen, turned TREE_TURNS ways, into the trees' atlas. A worker
 * (treeworker.js) draws it, so nothing here needs the page.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DEAD, GROWN } from "../world/forest.js";
import { TREE_CELL, TREE_STAGES, TREE_TURNS, greenGrowth } from "../world/trees.js";
import { drawModel } from "./model.js";
import { TREE_MODELS } from "./treemodels.js";
import { MAP_TILT } from "../world/camera.js";

const { names, trees } = TREE_MODELS, BROWN = names.indexOf("Leaf brown");
const isLeaf = names.map((name) => name.startsWith("Leaf"));
/* With leaves on less of it than this, a crown is seen through: no shade in it. */
const SHADY = 0.55;

/* The faces of a round part of a crown, as Tree.round() in
 * models/build_trees.py but simpler: of SIDES sides, WIDER so that it is as
 * big as with ten, and a clump, of CLUMP rings there, without the middle one,
 * those beside it as wide as halfway to it. */
const SIDES = 7, WIDER = 1.035, CLUMP = 5, ROUND = Array.from({ length: SIDES }, (_, i) => [WIDER * Math.cos(2 * Math.PI * i / SIDES), WIDER * Math.sin(2 * Math.PI * i / SIDES)]);
function simpler(profile) {
  if (profile.length !== 2 * CLUMP) return profile;
  const [z0, r0, z1, r1, , r2, z3, r3, z4, r4] = profile;
  return [z0, r0, z1, (r1 + r2) / 2, z3, (r3 + r2) / 2, z4, r4];
}
/* What is round is one smooth surface over the wider turns between so few sides. */
const TREE_SMOOTH = 80 * Math.PI / 180;
function roundFaces([material, x, y, ...drawn]) {
  const profile = simpler(drawn);
  const rings = Array.from({ length: profile.length / 2 }, (_, k) => ROUND.map(([c, s]) => [x + profile[k * 2 + 1] * c, y + profile[k * 2 + 1] * s, profile[k * 2]]));
  const sides = rings.slice(1).flatMap((top, k) => ROUND.map((_, i) => {
    const j = (i + 1) % SIDES;
    return [material, ...rings[k][i], ...rings[k][j], ...top[j], ...top[i]];
  }));
  return [...sides, [material, ...[...rings[0]].reverse().flat()], [material, ...rings[rings.length - 1].flat()]];
}

/* The faces of a tree of kind `kind` at stage of growth `stage`, and its
 * leaves, by the crown's material, as leafShader() takes them: the clumps as
 * wide at every age. */
export function treeFaces(kind, stage) {
  const { faces, rounds, stages } = trees[kind], [across, high, share] = stages[stage];
  const crown = rounds.filter(([material]) => share > (isLeaf[material] ? 0 : SHADY)).flatMap(roundFaces);
  /* The leaves last, as most behind the rest need no shading then. */
  const shown = [...faces, ...crown.filter(([k]) => !isLeaf[k]), ...crown.filter(([k]) => isLeaf[k])];
  return shown.map((face) => face.map((v, i) => i === 0 ? v : v * (i % 3 === 0 ? high : across)));
}
export function treeLeaves(kind, stage) {
  const [size, cover, mixed] = trees[kind].leaves, [, , share, brown] = trees[kind].stages[stage];
  const crown = trees[kind].rounds.find(([material]) => isLeaf[material])[0];
  return { [crown]: { size, cover: cover * share, mixed: [[BROWN, brown], ...mixed.map(([k, part]) => [k, part * (1 - brown)])].map(([k, part]) => [TREE_MODELS.materials[k], part]) } };
}

/* The trees, as drawModel() takes them: a type for each kind and stage. */
export const TREE_ROWS = Object.keys(trees).map(Number);
export const typeOf = (kind, stage) => TREE_ROWS.indexOf(kind) * TREE_STAGES + stage;
const ofEach = (make) => TREE_ROWS.flatMap((kind) => Array.from({ length: TREE_STAGES }, (_, stage) => make(kind, stage)));
const leafy = names.map((_, k) => k).filter((k) => isLeaf[k]);
export const TREES = { ...TREE_MODELS, middle: 26, smooth: leafy, smoothAngle: TREE_SMOOTH, models: ofEach(treeFaces), leaves: ofEach(treeLeaves) };
export const TREE_NAMES = ofEach((kind, stage) => `${stage < GROWN ? "Young " : stage === DEAD ? "Dead " : ""}${trees[kind].name}`);

/* The picture of a tree, turned `turn` of TREE_TURNS. Its foot is a little
 * nearer the viewer than the point it stands at, as the sprites' was. In
 * `cell`, as TREE_CELL. */
const FOOT = 4;
export function treePicture(kind, stage, turn, cell = TREE_CELL) {
  const [w, h, left, top] = cell, out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  drawModel(out, { ...TREES, middle: 0 }, typeOf(kind, stage), turn * 2 * Math.PI / TREE_TURNS, MAP_TILT, 1, -left, FOOT - top);
  return out;
}

/* The trees' atlas, as { data, width, height }, RGBA: a row for each kind,
 * and in it, for each turn, a cell for each stage. It is a lot to draw, so
 * `pause` is awaited after each kind, for the page to go on, if given. */
export async function treeAtlas(pause = null) {
  const [w, h] = TREE_CELL, width = w * TREE_STAGES * TREE_TURNS, height = h * (Math.max(...TREE_ROWS) + 1), data = new Uint8ClampedArray(width * height * 4);
  for (const kind of TREE_ROWS) {
    for (let stage = 0; stage < TREE_STAGES; stage++) {
      if (greenGrowth(kind, stage) !== stage) continue;
      for (let turn = 0; turn < TREE_TURNS; turn++) {
        const picture = treePicture(kind, stage, turn).data, left = (turn * TREE_STAGES + stage) * w;
        for (let y = 0; y < h; y++) data.set(picture.subarray(y * w * 4, (y + 1) * w * 4), ((kind * h + y) * width + left) * 4);
      }
    }
    if (pause) await pause();
  }
  return { data, width, height };
}
