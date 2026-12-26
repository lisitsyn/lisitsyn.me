/*
 * Farmland: patches of fields round the towns and out in the country, each
 * field a rectangle of one crop with a hedge, a fence or a wall round it
 * (OpenTTD's farm fields, clear_cmd.cpp DrawClearLandFence(), without the
 * farms).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TERRAIN, CELL_H, CELL_W, GROUND_GRASS, GROUND_ROUGH, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_STEEP, SLOPE_TO_SPRITE, SLOPE_W, SPRITE_H, SPRITE_Y, atlasSprite } from "./map.js";
import { NO_TREE } from "./trees.js";
import { makeRandom } from "./random.js";

export const fieldMethods = {};

/* The fields' sheet goes below the terrain's four rows of its atlas
 * (withFields()): a row a stage, FIELD_STAGES of them, then the fences. */
export const FIELD_TOP = 4 * CELL_H, FIELD_STAGES = 9, FENCE_TOP = FIELD_TOP + FIELD_STAGES * CELL_H;
/* Fences as [w, h, xoffs, yoffs], FENCE_W apart: FENCE_KINDS kinds of six,
 * along the tile's south-west and south-east edges when level, when they
 * fall and when they rise towards the viewer. Printed by
 * tools/build_opengfx_fields.py. */
const FENCE_SPRITES = [[33,20,-30,12],[33,20,0,11],[33,28,-30,4],[33,28,0,3],[33,12,-30,20],[33,12,0,19],[33,20,-30,11],[33,20,0,11],[33,28,-30,4],[33,28,0,3],[33,12,-30,19],[33,12,0,19],[32,20,-31,11],[32,20,1,11],[33,28,-31,3],[33,28,1,3],[33,10,-31,20],[33,10,1,20],[33,20,-30,12],[33,20,0,11],[33,28,-30,3],[33,28,0,2],[33,12,-30,19],[33,12,0,19],[33,20,-30,12],[33,20,0,11],[33,28,-30,3],[33,28,0,3],[33,12,-30,19],[33,12,0,19],[33,20,-30,12],[33,20,0,11],[33,28,-30,4],[33,28,0,3],[33,12,-30,20],[33,12,0,19]];
const FENCE_W = 33, FENCE_LEVEL = 0, FENCE_FALLS = 2, FENCE_RISES = 4;
/* Kinds of fence, the more often the more there are: 0 and 3 to 4 hedges,
 * 1 rails in a hedge, 2 rails, 5 a stone wall. */
const FENCES = [0, 0, 3, 3, 4, 4, 1, 2, 5];
/* One edge in GATE_EVERY is left open, as a gateway. */
const GATE_EVERY = 14;

/* What grows: the stage it is drawn as and its colour (withFields()), the
 * more often the more there are: ploughed earth, seedlings, greens, hay,
 * barley, ripe wheat, and stubble with bales. */
const CROPS = [
  { stage: 0, colour: [82, 60, 42], often: 2 },
  { stage: 1, colour: [80, 78, 42], often: 2 },
  { stage: 2, colour: [50, 88, 24], often: 3 },
  { stage: 3, colour: [66, 104, 32], often: 3 },
  { stage: 4, colour: [104, 116, 46], often: 2 },
  { stage: 5, colour: [140, 126, 66], often: 1 },
  { stage: 6, colour: [158, 132, 70], often: 2 },
  { stage: 7, colour: [128, 108, 72], often: 1 },
  { stage: 8, colour: [122, 102, 62], often: 1 },
];
const CROP_DRAW = CROPS.flatMap((c, i) => Array(c.often).fill(i));

/* Up to FARMS patches on a map, FARM_GAP tiles apart at least, each
 * FARM_REACH tiles or so across each way from its middle, where the most
 * of the land round it is free and level: FARM_LEAST of it at least.
 * Near a town, from TOWN_NEAR to TOWN_FAR tiles past its edge, is
 * TOWN_BONUS better. */
const FARMS = 13, FARM_GAP = 17, FARM_REACH = 9, FARM_LEAST = 0.5, TOWN_NEAR = 3, TOWN_FAR = 16, TOWN_BONUS = 0.25;
/* A patch is halved, again and again, a little off the middle, until its
 * pieces are at most FIELD_LONG tiles long and FIELD_AREA in all; those
 * with FIELD_LEAST of their tiles free, FIELD_LEVEL of them level and at
 * most FIELD_TREES of them with trees, to be cleared, are fields. */
const FIELD_LONG = 6, FIELD_AREA = 22, FIELD_LEAST = 0.7, FIELD_LEVEL = 0.5, FIELD_TREES = 0.4;

/* this.field: the number of the field each tile is in, from 1, or 0; and
 * this.fields: [{ crop, fence }] by number less 1. After all else, by
 * random numbers of its own, so the rest of the map is as it would be
 * without them, but for the odd tree cleared out of a field. */
fieldMethods.generateFields = function () {
  this.field = new Uint16Array(this.size * this.size);
  this.fields = [];
  const rnd = makeRandom(this.seed ^ 0x51F1E1D5), farms = [];
  for (const s of this.farmSites()) {
    if (farms.length >= FARMS) break;
    if (farms.some((f) => Math.hypot(f.x - s.x, f.y - s.y) < FARM_GAP)) continue;
    farms.push(s);
    this.layFields(rnd, s, s.x - FARM_REACH, s.y - FARM_REACH, 2 * FARM_REACH, 2 * FARM_REACH);
  }
};

/* Whether tile (x, y) could be a field's. */
fieldMethods.mayFarm = function (x, y) {
  if (!this.isClear(x, y)) return false;
  const t = x + y * this.size, g = this.ground[t];
  return (g === GROUND_GRASS || g === GROUND_ROUGH) && !this.road[t] && this.house[t] < 0 && !this.lawn[t] && !this.rail[t]
    && !(this.station[t] >= 0) && !this.rollTile?.[t] && !(this.dockTile?.[t] >= 0) && !(this.slope(x, y)[0] & SLOPE_STEEP);
};

/* Where farms may be, the best first, as { x, y, score }. */
fieldMethods.farmSites = function () {
  const size = this.size, dim = size + 1, free = new Float32Array(dim * dim), out = [], span = 2 * FARM_REACH;
  /* Sums of the free tiles before each, a sloping one counting half and
   * one with trees nothing. */
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = this.mayFarm(x, y) && this.treeType[x + y * size] === NO_TREE ? this.slope(x, y)[0] === SLOPE_FLAT ? 1 : 0.5 : 0;
      free[x + 1 + (y + 1) * dim] = v + free[x + (y + 1) * dim] + free[x + 1 + y * dim] - free[x + y * dim];
    }
  }
  for (let y = FARM_REACH; y < size - FARM_REACH; y += 2) {
    for (let x = FARM_REACH; x < size - FARM_REACH; x += 2) {
      const a = x - FARM_REACH, b = y - FARM_REACH;
      const share = (free[a + span + (b + span) * dim] - free[a + (b + span) * dim] - free[a + span + b * dim] + free[a + b * dim]) / (span * span);
      if (share < FARM_LEAST) continue;
      const near = this.towns.some((t) => {
        const d = Math.hypot(t.x - x, t.y - y) - Math.sqrt(t.radii[0]);
        return d > TOWN_NEAR && d < TOWN_FAR;
      });
      out.push({ x, y, score: share + (near ? TOWN_BONUS : 0) });
    }
  }
  return out.sort((p, q) => q.score - p.score || p.y - q.y || p.x - q.x);
};

/* The w by h tiles from (x, y) of `farm` as fields. */
fieldMethods.layFields = function (rnd, farm, x, y, w, h) {
  const long = Math.max(w, h);
  if (long > FIELD_LONG || w * h > FIELD_AREA) {
    const cut = Math.min(Math.max(Math.round(long * (0.35 + rnd.range(31) / 100)), 2), long - 2);
    if (w >= h) {
      this.layFields(rnd, farm, x, y, cut, h);
      this.layFields(rnd, farm, x + cut, y, w - cut, h);
    } else {
      this.layFields(rnd, farm, x, y, w, cut);
      this.layFields(rnd, farm, x, y + cut, w, h - cut);
    }
    return;
  }
  /* Ragged round the outside. */
  const far = Math.hypot(x + w / 2 - farm.x, y + h / 2 - farm.y), crop = CROP_DRAW[rnd.range(CROP_DRAW.length)], fence = FENCES[rnd.range(FENCES.length)];
  if (far > FARM_REACH * (0.75 + rnd.range(40) / 100)) return;
  const tiles = [];
  let level = 0, wooded = 0;
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) {
      if (!this.mayFarm(i, j) || this.field[i + j * this.size]) continue;
      tiles.push(i + j * this.size);
      if (this.slope(i, j)[0] === SLOPE_FLAT) level++;
      if (this.treeType[i + j * this.size] !== NO_TREE) wooded++;
    }
  }
  if (tiles.length < FIELD_LEAST * w * h || level < FIELD_LEVEL * tiles.length || wooded > FIELD_TREES * tiles.length) return;
  this.fields.push({ crop, fence });
  tiles.forEach((t) => {
    this.field[t] = this.fields.length;
    this.clearTrees(t);
  });
};

/* The ground sprite of a field's tile (see World.groundSprite), or null. */
fieldMethods.fieldGroundSprite = function (x, y, slope, u, v) {
  const f = this.field[x + y * this.size];
  if (!f) return null;
  const col = SLOPE_TO_SPRITE[slope];
  return [ATLAS_TERRAIN, col * CELL_W, FIELD_TOP + CROPS[this.fields[f - 1].crop].stage * CELL_H, CELL_W, SPRITE_H[col], u - 31, v + SPRITE_Y[col]];
};

/* DrawClearLandFence(): the fences along the tile's two edges nearer the
 * viewer, where the fields either side differ, of the older field's kind. */
fieldMethods.fenceSprites = function (x, y) {
  const size = this.size, t = x + y * size, out = [];
  if (!this.isInner(x + 1, y + 1)) return out;
  [[t + 1, this.height[t + 1], 0], [t + size, this.height[t + size], 1]].forEach(([next, top, side]) => {
    const a = this.field[t], b = this.field[next];
    if (a === b || (t * 7 + side * 5 + (t >> 5)) % GATE_EVERY === 0) return;
    const { fence } = this.fields[(a && b ? Math.min(a, b) : a || b) - 1], foot = this.height[t + size + 1];
    const i = fence * 6 + side + (top > foot ? FENCE_FALLS : top < foot ? FENCE_RISES : FENCE_LEVEL), [w, h, xo, yo] = FENCE_SPRITES[i];
    out.push(atlasSprite(ATLAS_TERRAIN, [i * FENCE_W, FENCE_TOP, w, h, xo, yo], x * 16, y * 16, foot * 8));
  });
  return out;
};

/* The terrain's atlas with the crops below it, a row a stage, on every
 * slope but the steep, and then the fences. OpenGFX draws the furrows and
 * the light on each slope its own way, which would cut the fields up into
 * tiles, so the crops are its level ones, each brought to its colour
 * (toneCrop()) and draped over the slopes (drapeCrop()), but for the
 * bales, which would lie squashed: BARE is drawn there instead. The shader
 * lights the slopes (GRASS_SHADER in shaders/land.js). */
const BARE = 0;
export function withFields(terrain, sheet) {
  const c = document.createElement("canvas");
  c.width = Math.max(terrain.width, sheet.width);
  c.height = FENCE_TOP + sheet.height - SPRITE_H[0];
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(terrain, 0, 0);
  ctx.drawImage(sheet, 0, SPRITE_H[0], sheet.width, sheet.height - SPRITE_H[0], 0, FENCE_TOP, sheet.width, sheet.height - SPRITE_H[0]);
  CROPS.forEach(({ stage, colour }) => {
    const y = FIELD_TOP + stage * CELL_H, [level, bare] = [stage, BARE].map((i) => {
      ctx.clearRect(0, y, CELL_W, CELL_H);
      ctx.drawImage(sheet, i * CELL_W, 0, CELL_W, SPRITE_H[0], 0, y, CELL_W, SPRITE_H[0]);
      const img = ctx.getImageData(0, y, CELL_W, CELL_H);
      toneCrop(img.data, colour);
      return img;
    });
    ctx.putImageData(level, 0, y);
    for (let slope = 1; slope < SLOPE_STEEP - 1; slope++) {
      const out = ctx.createImageData(CELL_W, CELL_H), col = SLOPE_TO_SPRITE[slope];
      drapeCrop(stage === FIELD_STAGES - 1 ? bare.data : level.data, out.data, slope, ctx.getImageData(col * CELL_W, 0, CELL_W, CELL_H).data);
      ctx.putImageData(out, col * CELL_W, y);
    }
  });
  return c;
}

/* Draw the level tile in `level`, a cell's RGBA, into `out` as it lies on
 * `slope`: each pixel that `grass`, the grass's sprite for the slope, has is the level one's at the point
 * of the tile seen there, found along the line of sight as groundPoint()
 * in shaders/land.js does. */
export function drapeCrop(level, out, slope, grass) {
  const top = SPRITE_Y[SLOPE_TO_SPRITE[slope]], h = SPRITE_H[SLOPE_TO_SPRITE[slope]];
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < CELL_W; px++) {
      const q = (py * CELL_W + px) * 4;
      if (!grass[q + 3]) continue;
      const u = (px - 31) / 32, v = (py + top + 0.5) / 16;
      let z = 0, fx, fy;
      for (let i = 0; i < 8; i++) {
        fx = (v + z - u) / 2;
        fy = (v + z + u) / 2;
        z = slopeHeight(slope, Math.min(Math.max(fx, 0), 1), Math.min(Math.max(fy, 0), 1)) / 2;
      }
      /* The sprites' edges are stepped: past the level one's, the nearest
       * it has towards its middle. */
      let p;
      for (let i = 0; i <= INWARD; i++) {
        const k = i / INWARD, x = fx + (0.5 - fx) * k, y = fy + (0.5 - fy) * k, col = Math.round((y - x) * 32 + 31), row = Math.floor((x + y) * 16);
        p = (row * CELL_W + col) * 4;
        if (row >= 0 && col >= 0 && col < CELL_W && level[p + 3]) break;
      }
      for (let k = 0; k < 4; k++) out[q + k] = level[p + k];
    }
  }
}
const INWARD = 24;

/* How high the ground is at (fx, fy), 0 to 1 each way across a tile of
 * `slope`, in levels: its two faces are hillFace()'s (shaders/grass.js). */
function slopeHeight(slope, fx, fy) {
  const [n, w, e, s] = [SLOPE_N, SLOPE_W, SLOPE_E, SLOPE_S].map((c) => (slope & c ? 1 : 0));
  if (n === s && (w !== e || n < w)) return fx > fy ? n + (w - n) * fx + (s - w) * fy : n + (s - e) * fx + (e - n) * fy;
  if (fx + fy < 1) return n + (w - n) * fx + (e - n) * fy;
  return s + (s - e) * (fx - 1) + (s - w) * (fy - 1);
}

/* Bring the crop in d, a cell's RGBA, to `colour` on average, but for what
 * is as light as a bale of hay, and hide its EDGE pixels at each end of a
 * row. */
const BALE = 330, EDGE = 3;
export function toneCrop(d, colour) {
  const sum = [0, 0, 0], isCrop = (p) => d[p + 3] !== 0 && d[p] + d[p + 1] + d[p + 2] < BALE;
  let count = 0;
  for (let p = 0; p < d.length; p += 4) {
    if (!isCrop(p)) continue;
    for (let k = 0; k < 3; k++) sum[k] += d[p + k];
    count++;
  }
  for (let p = 0; p < d.length; p += 4) {
    if (isCrop(p)) for (let k = 0; k < 3; k++) d[p + k] = Math.min(Math.round(d[p + k] * colour[k] * count / sum[k]), 255);
  }
  for (let y = 0; y < CELL_H; y++) {
    let from = 0, to = CELL_W - 1;
    while (from < CELL_W && !d[(y * CELL_W + from) * 4 + 3]) from++;
    while (to > from && !d[(y * CELL_W + to) * 4 + 3]) to--;
    if (to - from + 1 < 4 * EDGE) continue;
    for (let j = 0; j < EDGE; j++) {
      for (const [at, step] of [[from, 1], [to, -1]]) {
        const p = (y * CELL_W + at + step * j) * 4, q = (y * CELL_W + at + step * (2 * EDGE - 1 - j)) * 4;
        for (let k = 0; k < 3; k++) d[p + k] = d[q + k];
      }
    }
  }
}
