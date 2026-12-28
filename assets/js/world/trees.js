/*
 * Trees (tree_cmd.cpp): placement at map generation and their sprites.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TREES, GROUND_GRASS, GROUND_ROCKS, GROUND_ROUGH, GROUND_SEA, GROUND_SHORE, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_STEEP, SLOPE_W } from "./map.js";
import { DEAD, TILE_TREES, growForest, stageOf } from "./forest.js";

export const treeMethods = {};

export const NO_TREE = 255;

/* CanPlantTreesOnTile(): clear land without rocks, or coast that is not a
 * single raised corner. */
treeMethods.canPlantTree = function (x, y) {
  if (!this.isInner(x, y)) return false;
  const t = x + y * this.size;
  if (this.treeType[t] !== NO_TREE || this.road[t] || this.house[t] >= 0 || this.lawn?.[t] || this.rail[t] || this.isAirport(t) || this.isApproach(t) || this.isFactory(t)) return false;
  switch (this.ground[t]) {
    case GROUND_ROCKS: case GROUND_SEA: return false;
    case GROUND_SHORE:
      const slope = this.slope(x, y)[0];
      return slope !== SLOPE_N && slope !== SLOPE_E && slope !== SLOPE_S && slope !== SLOPE_W;
    default: return true;
  }
};

/* Grow the forests (forest.js) on the island. Per tile, treeCount trees
 * stand on it, treeType is the kind of the oldest, a row of the atlas, and
 * trees has all of them (packTree()), TILE_TREES places a tile. */
treeMethods.generateTrees = function (rnd) {
  const n = this.size * this.size, o = this.island;
  this.treeType = new Uint8Array(n).fill(NO_TREE);
  this.treeCount = new Uint8Array(n);
  this.trees = new Uint16Array(n * TILE_TREES);
  const forest = growForest(rnd, o.size, (x, y) => this.canPlantTree(o.x + x, o.y + y), (x, y) => this.tileHeight(o.x + x, o.y + y));
  /* The oldest first, as they were thinned. */
  forest.forEach((tree) => {
    const x = o.x + Math.floor(tree.x), y = o.y + Math.floor(tree.y), t = x + y * this.size;
    if (!this.treeCount[t]) {
      this.treeType[t] = tree.kind;
      /* Rerandomise the ground to grass or rough, except on the shore, as PlaceTree() does. */
      if (this.ground[t] !== GROUND_SHORE) this.ground[t] = rnd.next() >>> 31 ? GROUND_ROUGH : GROUND_GRASS;
    }
    this.trees[t * TILE_TREES + this.treeCount[t]++] = packTree(tree);
  });
};

/* A tree in 16 bits: where it stands on its tile, in the world units
 * TREE_SPAN of which the tile has for trunks, each way, its kind and its
 * stage of growth. */
const TREE_SPAN = 11;
function packTree(tree) {
  const at = (v) => Math.floor((v - Math.floor(v)) * TREE_SPAN);
  return at(tree.x) | at(tree.y) << 4 | tree.kind << 8 | stageOf(tree) << 13;
}

/* No yellow trees: those whose leaves turn yellow or orange with age stay
 * at the last stage of growth before (LAST_GREEN) till they die. */
const LAST_GREEN = { 0: 4, 1: 4, 8: 4, 14: 3, 15: 4, 16: 3, 18: 4 };
function greenGrowth(row, growth) {
  return growth === DEAD ? growth : Math.min(growth, LAST_GREEN[row] ?? growth);
}

/* Per tree atlas row, the OpenGFX sprite [w, h, xoffs, yoffs]; printed by
 * tools/build_opengfx_trees.py. */
const TREE_VIEWS = [[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[35,80,-19,-73],[35,80,-19,-73],[35,80,-19,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73]];
const TREE_CELL_W = 48, TREE_CELL_H = 80;

/* DrawTile_Trees(): the tree sprites on a tile, back to front, as
 * sprite entries (see treeMethods.groundSprite). */
treeMethods.treeSprites = function (x, y, slope, z) {
  const t = x + y * this.size, count = this.treeCount[t];
  if (!count) return [];
  /* GetSlopeMaxPixelZ() / 2 */
  const pz = z * 8 + (slope === SLOPE_FLAT ? 0 : slope & SLOPE_STEEP ? 16 : 8) / 2;
  const list = Array.from(this.trees.subarray(t * TILE_TREES, t * TILE_TREES + count), (p) => ({ x: p & 15, y: p >> 4 & 15, kind: p >> 8 & 31, growth: p >> 13 }));
  return list.sort((a, b) => a.x + a.y - b.x - b.y).map((e) => {
    const v = TREE_VIEWS[e.kind], wx = x * 16 + e.x, wy = y * 16 + e.y;
    return [ATLAS_TREES, greenGrowth(e.kind, e.growth) * TREE_CELL_W, e.kind * TREE_CELL_H, v[0], v[1], (wy - wx) * 2 + v[2], wx + wy - pz + v[3]];
  });
};
