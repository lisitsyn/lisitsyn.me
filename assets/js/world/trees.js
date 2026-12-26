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
import { ATLAS_TREES, GROUND_GRASS, GROUND_ROCKS, GROUND_ROUGH, GROUND_SEA, GROUND_SHORE, MAP_HEIGHT_LIMIT, MAP_LOG, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_STEEP, SLOPE_W, scaleBySize } from "./map.js";

export const treeMethods = {};

export const NO_TREE = 255;
const TREE_COUNT_TEMPERATE = 12;
const TREE_GROWN = 3, TREE_DEAD = 6;
const DEFAULT_TREE_STEPS = 1000;
const GROVE_SEGMENTS = 16, GROVE_RADIUS = 16;
const MAP_HEIGHT_LIMIT_ORIGINAL = 15;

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

/* PlaceTree(): type, count and growth come from the random bits. */
treeMethods.placeTree = function (x, y, r) {
  const t = x + y * this.size;
  this.treeType[t] = ((r >>> 24) & 0xFF) * TREE_COUNT_TEMPERATE >> 8;
  this.treeCount[t] = ((r >>> 22) & 3) + 1;
  this.treeGrowth[t] = Math.min((r >>> 16) & 7, TREE_DEAD);
  /* Rerandomise the ground to grass or rough, except on the shore. */
  if (this.ground[t] !== GROUND_SHORE) this.ground[t] = (r >>> 28) & 1 ? GROUND_ROUGH : GROUND_GRASS;
};

/* CreateRandomStarShapedPolygon(): the outline of a tree group. */
function randomGrove(rnd) {
  const PHASE_DIVISOR = 2147483647 / Math.PI * 2;
  const harmonics = [
    [GROVE_RADIUS / 2, rnd.next() / PHASE_DIVISOR, 1],
    [GROVE_RADIUS / 4, rnd.next() / PHASE_DIVISOR, 2],
    [GROVE_RADIUS / 8, rnd.next() / PHASE_DIVISOR, 3],
    [GROVE_RADIUS / 16, rnd.next() / PHASE_DIVISOR, 4],
  ];
  let shape = [], theta = 0, step = Math.PI * 2 / GROVE_SEGMENTS;
  for (let i = 0; i < GROVE_SEGMENTS; i++) {
    let deviation = 0;
    for (const harmonic of harmonics) {
      deviation += Math.sin((theta + harmonic[1]) * harmonic[2]) * harmonic[0];
    }
    const radius = GROVE_RADIUS / 2 + deviation / 2;
    shape.push([Math.trunc(Math.cos(theta) * radius), Math.trunc(Math.sin(theta) * radius)]);
    theta += step;
  }
  return shape;
}

/* IsPointInTriangle() */
function inTriangle(x, y, v1, v2, v3) {
  const s = (v1[0] - v3[0]) * (y - v3[1]) - (v1[1] - v3[1]) * (x - v3[0]);
  const t = (v2[0] - v1[0]) * (y - v1[1]) - (v2[1] - v1[1]) * (x - v1[0]);
  if ((s < 0) !== (t < 0) && s !== 0 && t !== 0) return false;
  const d = (v3[0] - v2[0]) * (y - v2[1]) - (v3[1] - v2[1]) * (x - v2[0]);
  return (d < 0) === (s + t <= 0);
}

/* IsPointInStarShapedPolygon() */
function inGrove(x, y, shape) {
  for (let i = 0; i < shape.length; i++) {
    if (inTriangle(x, y, shape[i], shape[(i + 1) % shape.length], [0, 0])) return true;
  }
  return false;
}

/* PlaceTreeGroups() */
treeMethods.placeTreeGroups = function (rnd, groups) {
  /* On the island, not out at sea. */
  const mask = this.island.size - 1, o = this.island.x;
  do {
    const c = rnd.next();
    const cx = o + (c & mask), cy = o + ((c >>> MAP_LOG) & mask);
    const grove = randomGrove(rnd);
    for (let i = 0; i < DEFAULT_TREE_STEPS; i++) {
      const r = rnd.next();
      const dx = (r & 31) - GROVE_RADIUS, dy = ((r >>> 8) & 31) - GROVE_RADIUS;
      if (!this.canPlantTree(cx + dx, cy + dy) || !inGrove(dx, dy, grove)) continue;
      this.placeTree(cx + dx, cy + dy, r);
    }
  } while (--groups);
};

/* PlaceTreeAtSameHeight() */
treeMethods.placeTreeAtSameHeight = function (rnd, x, y, height) {
  for (let i = 0; i < DEFAULT_TREE_STEPS; i++) {
    const r = rnd.next();
    const dx = (r & 31) - 16, dy = ((r >>> 8) & 31) - 16;
    if (Math.abs(dx) + Math.abs(dy) > 16) continue;
    if (!this.canPlantTree(x + dx, y + dy)) continue;
    if (Math.abs(this.slope(x + dx, y + dy)[1] - height) > 2) continue;
    this.placeTree(x + dx, y + dy, r);
    break;
  }
};

/* PlaceTreesRandomly() with the "Improved" tree placer. */
treeMethods.placeTreesRandomly = function (rnd) {
  const mask = this.island.size - 1, o = this.island.x;
  let i = scaleBySize(DEFAULT_TREE_STEPS);
  do {
    const r = rnd.next();
    const x = o + (r & mask), y = o + ((r >>> MAP_LOG) & mask);
    if (!this.canPlantTree(x, y)) continue;
    this.placeTree(x, y, r);
    const ht = this.slope(x, y)[1];
    let j = Math.trunc(ht * 2 * MAP_HEIGHT_LIMIT_ORIGINAL / MAP_HEIGHT_LIMIT);
    while (j--) this.placeTreeAtSameHeight(rnd, x, y, ht);
  } while (--i);
};

/* GenerateTrees() for a temperate map with the "Improved" tree placer. */
treeMethods.generateTrees = function (rnd) {
  const n = this.size * this.size;
  this.treeType = new Uint8Array(n).fill(NO_TREE);
  this.treeCount = new Uint8Array(n);
  this.treeGrowth = new Uint8Array(n);
  this.placeTreeGroups(rnd, scaleBySize((rnd.next() & 31) + 25));
  for (let i = 2; i; i--) this.placeTreesRandomly(rnd);
};

/* tree_land.h _tree_layout_xy */
const TREE_LAYOUT_XY = [
  [[9, 3], [1, 8], [0, 0], [8, 9]],
  [[4, 4], [9, 1], [6, 9], [0, 9]],
  [[9, 1], [0, 9], [6, 6], [3, 0]],
  [[3, 9], [8, 2], [9, 9], [1, 5]],
];

/* tree_land.h _tree_layout_sprite for the temperate tree types, as rows of
 * the tree atlas (sprite 1576 + 7 * row). */
const TREE_LAYOUT_SPRITE = [
  [6,7,8,9], [6,9,10,11], [6,10,7,11], [6,6,8,10],
  [8,9,7,6], [8,11,8,8], [8,6,6,10], [8,11,9,7],
  [11,8,11,11], [11,7,6,6], [11,10,6,6], [11,9,7,9],
  [0,6,8,1], [0,2,11,4], [0,6,3,10], [0,9,4,6],
  [4,7,8,0], [4,5,7,2], [4,11,6,3], [4,3,10,6],
  [2,2,0,2], [2,3,2,2], [2,5,2,2], [2,2,2,2],
  [5,0,1,2], [5,3,4,2], [5,2,3,0], [5,5,2,3],
  [1,4,4,2], [1,1,2,0], [1,5,2,2], [1,2,1,2],
  [12,11,13,12], [12,17,12,7], [12,12,12,18], [12,15,10,14],
  [14,14,16,14], [14,16,13,14], [14,12,15,14], [14,13,18,17],
  [16,14,16,6], [16,16,8,9], [16,12,18,16], [16,16,16,15],
  [18,18,12,8], [18,17,18,6], [18,12,18,15], [18,15,17,18],
];

/* No yellow trees: of the rows of the atlas, the two that are yellow all
 * their lives are drawn as green ones much their shape (GREEN_ROW), and
 * those whose leaves turn yellow or orange with age stay at the last stage
 * of growth before (LAST_GREEN) till they die. */
const GREEN_ROW = { 10: 16, 11: 17 };
const LAST_GREEN = { 0: 4, 1: 4, 8: 4, 14: 3, 15: 4, 16: 3, 18: 4 };
function greenGrowth(row, growth) {
  return growth === TREE_DEAD ? growth : Math.min(growth, LAST_GREEN[row] ?? growth);
}

/* Per tree atlas row, the OpenGFX sprite [w, h, xoffs, yoffs]; printed by
 * tools/build_opengfx_trees.py. */
const TREE_VIEWS = [[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[35,80,-19,-73],[35,80,-19,-73],[35,80,-19,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73]];
const TREE_CELL_W = 48, TREE_CELL_H = 80;

function countBits(v) {
  let n = 0;
  for (; v; v &= v - 1) n++;
  return n;
}

/* DrawTile_Trees(): the tree sprites on a tile, back to front, as
 * sprite entries (see treeMethods.groundSprite). */
treeMethods.treeSprites = function (x, y, slope, z) {
  const t = x + y * this.size;
  if (this.treeType[t] === NO_TREE) return [];
  const tmp = countBits((y << MAP_LOG | x) + x * 16 + y * 16);
  const s = TREE_LAYOUT_SPRITE[(tmp & 3) + (this.treeType[t] << 2)];
  const d = TREE_LAYOUT_XY[(tmp >> 2) & 3];
  let trees = this.treeCount[t], list = [], i;
  for (i = 0; i < trees; i++) {
    const row = GREEN_ROW[s[i]] ?? s[i];
    list.push({ row, growth: greenGrowth(row, i === trees - 1 ? this.treeGrowth[t] : TREE_GROWN), x: d[i][0], y: d[i][1] });
  }
  /* GetSlopeMaxPixelZ() / 2 */
  const pz = z * 8 + (slope === SLOPE_FLAT ? 0 : slope & SLOPE_STEEP ? 16 : 8) / 2;
  const out = [];
  for (; trees > 0; trees--) {
    let mi = 0;
    for (i = 1; i < trees; i++) {
      if (list[i].x + list[i].y < list[mi].x + list[mi].y) mi = i;
    }
    const e = list[mi], v = TREE_VIEWS[e.row];
    const wx = x * 16 + e.x, wy = y * 16 + e.y;
    out.push([ATLAS_TREES, e.growth * TREE_CELL_W, e.row * TREE_CELL_H, v[0], v[1], (wy - wx) * 2 + v[2], wx + wy - pz + v[3]]);
    list[mi] = list[trees - 1];
  }
  return out;
};
