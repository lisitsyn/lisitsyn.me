/*
 * The lie of the land: one smooth surface through the hills instead of
 * tiles with flat faces, with low rises and dips of its own on open
 * ground. What is built or ploughed keeps the heights it had, so roads,
 * tracks, buildings, fields and shores stay where they are.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { faceHeight } from "./drape.js";
import { makeRandom } from "./random.js";
import { wrap } from "./wrap.js";
import { clamp, smoothstep } from "./clamp.js";

export const landMethods = {};

/* The surface is kept at LAND_STEPS points a tile each way: how far it is
 * from the tiles' own faces, LAND_LIFT steps a world unit, and how steep
 * it is, for its light, LAND_SLOPE steps for a slope of 1; a byte each,
 * from LAND_LEVEL, which is none. */
export const LAND_STEPS = 2, LAND_LIFT = 8, LAND_SLOPE = 100, LAND_LEVEL = 128, LAND_FIELDS = 4;
/* The rises and dips on open ground, [how far apart, how high] in world
 * units, and how far each way a slope is taken over, in points: the
 * hills' broadly, so their light turns gently, the rises' closely. */
const RISES = [[58, 6.5], [23, 1.9]];
const HILL_REACH = 2, RISE_REACH = 1;

/* Is tile (x, y) open ground, with nothing built or ploughed on it? */
landMethods.isOpen = function (x, y) {
  const t = x + y * this.size;
  return this.isClear(x, y) && !this.road[t] && !this.rail[t] && this.house[t] < 0 && !this.lawn[t] && !this.field[t]
    && !(this.station[t] >= 0) && !this.rollTile?.[t] && !(this.dockTile?.[t] >= 0);
};

/* How much each of the four corners in a row counts at f of the way from
 * the second to the third, for a smooth curve by them (a cubic B-spline). */
function splineWeights(f) {
  return [(1 - f)**3 / 6, (3 * f**3 - 6 * f * f + 4) / 6, (-3 * f**3 + 3 * f * f + 3 * f + 1) / 6, f**3 / 6];
}

/* Smooth random rises and dips about `apart` across, some -1 to 1 high. */
function makeRises(rnd, apart, span) {
  const n = Math.ceil(span / apart) + 2, gx = new Float32Array(n * n), gy = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const a = rnd.range(4096) / 4096 * 2 * Math.PI;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  return (x, y) => {
    const px = x / apart, py = y / apart, i = Math.floor(px), j = Math.floor(py), fx = px - i, fy = py - j, k = i + j * n;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = gx[k] * fx + gy[k] * fy, b = gx[k + 1] * (fx - 1) + gy[k + 1] * fy;
    const c = gx[k + n] * fx + gy[k + n] * (fy - 1), d = gx[k + n + 1] * (fx - 1) + gy[k + n + 1] * (fy - 1);
    return (a + (b - a) * ux + (c - a + (a - b - c + d) * ux) * uy) * 1.4;
  };
}

/* Work out the land, once everything is built: this.land, LAND_FIELDS
 * bytes a point, LAND_STEPS points a tile, how far the surface is above
 * the tiles' faces, its slopes along x and y, and 255. */
landMethods.generateLand = function () {
  const n = this.size - 1, m = n * LAND_STEPS;
  /* A corner may move where all four tiles round it are open. */
  const open = new Uint8Array(n * n), free = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) open[x + y * n] = this.isOpen(x, y) ? 1 : 0;
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) free[x + y * n] = open[x + y * n] & open[wrap(x - 1, n) + y * n] & open[x + wrap(y - 1, n) * n] & open[wrap(x - 1, n) + wrap(y - 1, n) * n];
  }
  const rnd = makeRandom(this.seed ^ 0x1a4d), rises = RISES.map(([apart, high]) => [makeRises(rnd, apart, n * 16), high]);
  const steps = Array.from({ length: LAND_STEPS }, (_, i) => i / LAND_STEPS), weights = steps.map(splineWeights), eased = steps.map((f) => smoothstep(0, 1, f));
  /* The hills, how high the rises are on them, and how far both are off the faces. */
  const hill = new Float32Array(m * m), rise = new Float32Array(m * m), lift = new Float32Array(m * m);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const near = [];
      for (let j = -1; j <= 2; j++) {
        for (let i = -1; i <= 2; i++) near.push(this.tileHeight(wrap(x + i, n), wrap(y + j, n)) * 8);
      }
      const [hn, hw, he, hs] = [near[5], near[6], near[9], near[10]];
      const [fn, fw, fe, fs] = [free[x + y * n], free[wrap(x + 1, n) + y * n], free[x + wrap(y + 1, n) * n], free[wrap(x + 1, n) + wrap(y + 1, n) * n]], moves = fn | fw | fe | fs;
      if (!moves && !hn && !hw && !he && !hs) continue;
      for (let j = 0; j < LAND_STEPS; j++) {
        for (let i = 0; i < LAND_STEPS; i++) {
          const fx = steps[i], fy = steps[j], k = x * LAND_STEPS + i + (y * LAND_STEPS + j) * m;
          const plain = hn * (1 - fx) * (1 - fy) + hw * fx * (1 - fy) + he * (1 - fx) * fy + hs * fx * fy;
          hill[k] = plain;
          if (!moves) continue;
          const ex = eased[i], ey = eased[j], much = fn * (1 - ex) * (1 - ey) + fw * ex * (1 - ey) + fe * (1 - ex) * ey + fs * ex * ey;
          let smooth = 0;
          for (let c = 0; c < 16; c++) smooth += near[c] * weights[i][c & 3] * weights[j][c >> 2];
          rise[k] = much * rises.reduce((sum, [at, high]) => sum + at((x + fx) * 16, (y + fy) * 16) * high, 0);
          hill[k] = plain + (smooth - plain) * much;
          lift[k] = (smooth - faceHeight(hn, hw, he, hs, fx, fy)) * much + rise[k];
        }
      }
    }
  }
  this.land = new Uint8Array(m * m * LAND_FIELDS).fill(LAND_LEVEL);
  const byte = (v) => clamp(Math.round(v) + LAND_LEVEL, 0, 255);
  const slopeOf = (h, x, y, dx, dy, reach) => {
    let sum = 0;
    for (let o = -reach; o <= reach; o += reach) {
      const ax = x + dx * reach + dy * o, ay = y + dy * reach + dx * o, bx = x - dx * reach + dy * o, by = y - dy * reach + dx * o;
      sum += h[wrap(ax, m) + wrap(ay, m) * m] - h[wrap(bx, m) + wrap(by, m) * m];
    }
    return sum / (3 * 2 * reach * 16 / LAND_STEPS);
  };
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < m; x++) {
      const k = x + y * m, o = k * LAND_FIELDS, tx = Math.floor(x / LAND_STEPS), ty = Math.floor(y / LAND_STEPS);
      this.land[o + 3] = 255;
      /* The open sea is level. */
      if (!this.isInner(tx, ty) || this.isLevel(tx, ty, open)) continue;
      this.land[o] = byte(lift[k] * LAND_LIFT);
      this.land[o + 1] = byte((slopeOf(hill, x, y, 1, 0, HILL_REACH) + slopeOf(rise, x, y, 1, 0, RISE_REACH)) * LAND_SLOPE);
      this.land[o + 2] = byte((slopeOf(hill, x, y, 0, 1, HILL_REACH) + slopeOf(rise, x, y, 0, 1, RISE_REACH)) * LAND_SLOPE);
    }
  }
};

/* Is the ground at tile (x, y) and round it all as low as the sea, with
 * none of it open? */
landMethods.isLevel = function (x, y, open) {
  const n = this.size - 1;
  for (let j = -1; j <= 2; j++) {
    for (let i = -1; i <= 2; i++) {
      const cx = wrap(x + i, n), cy = wrap(y + j, n);
      if (this.tileHeight(cx, cy) || open[cx + cy * n]) return false;
    }
  }
  return true;
};

/* How far the surface is above the tiles' faces at tile (tx, ty), (fx, fy)
 * of the way across it, in world units, as the shaders have it. */
landMethods.landLift = function (tx, ty, fx, fy) {
  if (!this.land) return 0;
  const m = (this.size - 1) * LAND_STEPS, px = (tx + fx) * LAND_STEPS, py = (ty + fy) * LAND_STEPS;
  const i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j, at = (a, b) => this.land[(a % m + b % m * m) * LAND_FIELDS];
  return (at(i, j) * (1 - u) * (1 - v) + at(i + 1, j) * u * (1 - v) + at(i, j + 1) * (1 - u) * v + at(i + 1, j + 1) * u * v - LAND_LEVEL) / LAND_LIFT;
};
