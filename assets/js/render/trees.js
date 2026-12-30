/*
 * The forests' trees on the page: their atlas, drawn from models
 * (treepictures.js) in a worker (treeworker.js) since before this script
 * arrived, or here where that fails; and which of them is pressed.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { SHOW_TREES, isOn } from "../page/settings.js";
import { nextTask, workerAnswer } from "../page/tasks.js";
import { TREE_CELL, TREE_STAGES, TREE_TURNS } from "../world/trees.js";
import { standingAt } from "./still.js";
import { treeAtlas, treePicture, typeOf } from "./treepictures.js";
import { penOf } from "./pen.js";

export const treeViewMethods = {};

/* The trees' atlas, as a canvas. `made` is a promise of the worker's answer,
 * or of null if it failed, or null without a worker, waited for `patience`
 * ms at most: drawing them here takes less, a moment for each kind. */
const TREES_PATIENCE_MS = 1000;
export async function treeCanvas(made, patience = TREES_PATIENCE_MS) {
  const { data, width, height } = await workerAnswer(made, Promise.resolve(), patience) || await treeAtlas(nextTask), c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = penOf(c), img = ctx.createImageData(width, height);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  return c;
}

/* The tree at canvas pixel (px, py), the nearest to the viewer, not behind a
 * house, as { kind, type, turn }, or null. */
const TREE_REACH = 9;
treeViewMethods.treeAt = function (px, py) {
  if (!isOn(SHOW_TREES)) return null;
  const e = standingAt(this, px, py, TREE_REACH, (w, x, y) => w.treeSprites(x, y), (s) => treePicture(...cellOf(s)));
  if (!e) return null;
  const [kind, stage, turn] = cellOf(e);
  return { kind: "tree", type: typeOf(kind, stage), turn: turn * 2 * Math.PI / TREE_TURNS };
};
/* The kind, stage and turn that sprite `e` shows. */
function cellOf(e) {
  const column = e[1] / TREE_CELL[0];
  return [e[2] / TREE_CELL[1], column % TREE_STAGES, Math.floor(column / TREE_STAGES)];
}
