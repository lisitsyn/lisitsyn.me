/*
 * OpenTTD's TerraGenesis Perlin heightmap generator (tgp.cpp) with its coast lines.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { MAP_LOG, MAP_SIZE, MAX_HEIGHT_LEVEL, SMOOTHNESS, WATER_PERCENT } from "./map.js";
import { clamp } from "./clamp.js";

const HEIGHT_DECIMAL_BITS = 4;
const AMPLITUDE_DECIMAL_BITS = 10;
const MAX_TGP_FREQUENCIES = 10;
const WATER_PERCENT_FACTOR = 1024;
const AMPLITUDES = [
  [16000, 5600, 1968, 688, 240, 16, 16],
  [24000, 12800, 6400, 2700, 1024, 128, 16],
  [32000, 19200, 12800, 8000, 3200, 256, 64],
  [48000, 24000, 19200, 16000, 8000, 512, 320],
];
const EXTRAPOLATION_FACTORS = [3.3, 2.8, 2.3, 1.8];

export function I2H(i) { return i << HEIGHT_DECIMAL_BITS; }
export function H2I(i) { return i >> HEIGHT_DECIMAL_BITS; }
function A2H(i) { return i >> (AMPLITUDE_DECIMAL_BITS - HEIGHT_DECIMAL_BITS); }

function getAmplitude(frequency) {
  const table = AMPLITUDES[SMOOTHNESS];
  let index = frequency - MAX_TGP_FREQUENCIES + table.length;
  let amplitude = table[Math.max(0, index)];
  if (index >= 0) return amplitude;

  let heightRange = I2H(16);
  do {
    amplitude = Math.trunc(EXTRAPOLATION_FACTORS[SMOOTHNESS] * amplitude);
    heightRange <<= 1;
    index++;
  } while (index < 0);
  const scale = Math.trunc((I2H(MAX_HEIGHT_LEVEL) - heightRange) / heightRange);
  return clamp(scale, 0, 1) * amplitude;
}

export function generateHeightMap(rnd) {
  const size = MAP_SIZE, dim = size + 1;
  const h = new Int16Array(dim * dim);
  function randomHeight(rMax) { return A2H(rnd.range(2 * rMax + 1) - rMax); }

  const start = Math.max(MAX_TGP_FREQUENCIES - MAP_LOG, 0);
  let first = true;
  for (let frequency = start; frequency < MAX_TGP_FREQUENCIES; frequency++) {
    const amplitude = getAmplitude(frequency);
    if (amplitude === 0) continue;

    const step = 1 << (MAX_TGP_FREQUENCIES - frequency - 1);
    let x, y;
    if (first) {
      for (y = 0; y <= size; y += step) {
        for (x = 0; x <= size; x += step) h[x + y * dim] = randomHeight(amplitude);
      }
      first = false;
      continue;
    }
    for (y = 0; y <= size; y += 2 * step) {
      for (x = 0; x <= size - 2 * step; x += 2 * step) {
        h[x + step + y * dim] = Math.trunc((h[x + y * dim] + h[x + 2 * step + y * dim]) / 2);
      }
    }
    for (y = 0; y <= size - 2 * step; y += 2 * step) {
      for (x = 0; x <= size; x += step) {
        h[x + (y + step) * dim] = Math.trunc((h[x + y * dim] + h[x + (y + 2 * step) * dim]) / 2);
      }
    }
    for (y = 0; y <= size; y += step) {
      for (x = 0; x <= size; x += step) h[x + y * dim] += randomHeight(amplitude);
    }
  }
  return h;
}

export function adjustWaterLevel(h, hMaxNew) {
  let hMin = Infinity, hMax = -Infinity, i;
  for (i = 0; i < h.length; i++) {
    if (h[i] < hMin) hMin = h[i];
    if (h[i] > hMax) hMax = h[i];
  }
  const hist = new Int32Array(hMax - hMin + 1);
  for (i = 0; i < h.length; i++) hist[h[i] - hMin]++;

  const desired = WATER_PERCENT * MAP_SIZE * MAP_SIZE / WATER_PERCENT_FACTOR;
  let level = hMin, tiles = 0;
  for (; level < hMax; level++) {
    tiles += hist[level - hMin];
    if (tiles >= desired) break;
  }
  for (i = 0; i < h.length; i++) {
    let v = Math.trunc(hMaxNew * (h[i] - level) / (hMax - level)) + I2H(1);
    if (v < 0) v = I2H(0);
    if (v >= hMaxNew) v = hMaxNew - 1;
    h[i] = v;
  }
}

export function smoothSlopes(h, dhMax) {
  let size = MAP_SIZE, dim = size + 1, x, y, limit;
  for (y = 0; y <= size; y++) {
    for (x = 0; x <= size; x++) {
      limit = Math.min(h[(x > 0 ? x - 1 : x) + y * dim], h[x + (y > 0 ? y - 1 : y) * dim]) + dhMax;
      if (h[x + y * dim] > limit) h[x + y * dim] = limit;
    }
  }
  for (y = size; y >= 0; y--) {
    for (x = size; x >= 0; x--) {
      limit = Math.min(h[(x < size ? x + 1 : x) + y * dim], h[x + (y < size ? y + 1 : y) * dim]) + dhMax;
      if (h[x + y * dim] > limit) h[x + y * dim] = limit;
    }
  }
}

/* SineTransformNormal(), used for temperate maps. */
export function sineTransform(h, hMin, hMax) {
  for (let i = 0; i < h.length; i++) {
    if (h[i] < hMin) continue;
    let f = (h[i] - hMin) / (hMax - hMin);
    f = 0.5 * (Math.sin((2 * f - 1) * Math.PI / 2) + 1);
    let v = Math.trunc(f * (hMax - hMin) + hMin);
    if (v < 0) v = I2H(0);
    if (v >= hMax) v = hMax - 1;
    h[i] = v;
  }
}

/* --- Coast lines (tgp.cpp) ------------------------------------------- */

/* IntNoise(): only the low 31 bits of the result matter, so 32-bit
 * arithmetic gives the same values as OpenTTD's 64-bit longs. */
function intNoise(x, y, prime, seed) {
  let n = (x + Math.imul(y, prime) + seed) | 0;
  n = (n << 13) ^ n;
  const v = (Math.imul(n, (Math.imul(Math.imul(n, n), 15731) + 789221) | 0) + 1376312589) & 0x7fffffff;
  return 1 - v / 1073741824;
}

/* InterpolatedNoise() */
function interpolatedNoise(x, y, prime, seed) {
  const ix = Math.trunc(x), iy = Math.trunc(y);
  const fx = x - ix, fy = y - iy;
  const v1 = intNoise(ix, iy, prime, seed), v2 = intNoise(ix + 1, iy, prime, seed);
  const v3 = intNoise(ix, iy + 1, prime, seed), v4 = intNoise(ix + 1, iy + 1, prime, seed);
  const i1 = v1 + fx * (v2 - v1), i2 = v3 + fx * (v4 - v3);
  return i1 + fy * (i2 - i1);
}

/* PerlinCoastNoise2D() */
function perlinCoastNoise(x, y, p, prime, seed) {
  const OCTAVES = 6;
  let total = 0, maxValue = 0, frequency = 1 / (1 << OCTAVES), amplitude = 1;
  for (let i = 0; i < OCTAVES; i++) {
    total += interpolatedNoise(x * frequency, y * frequency, prime, seed) * amplitude;
    maxValue += amplitude;
    frequency *= 2;
    amplitude *= p;
  }
  return total / maxValue;
}

/* HeightMapCoastLines() with water on all four borders: sink a ragged
 * strip along every edge to sea level. */
export function coastLines(h, seed) {
  let size = MAP_SIZE, dim = size + 1, x, y, d;
  const jagged = Math.min(12 + Math.trunc(size * size / 4096) + 1, 64);
  const smooth = Math.min(Math.trunc(size / 32), 32);
  function depth(x, p1, p2, p3) {
    return 2
      + smooth * (1 + perlinCoastNoise(x, x, 0.2, p1, seed))
      + jagged * Math.abs(perlinCoastNoise(x, x, 0.5, p2, seed))
      + 8 * Math.abs(perlinCoastNoise(x, x, 0.8, p3, seed));
  }
  for (y = 0; y <= size; y++) {
    d = depth(y, 67, 179, 53);
    for (x = 0; x < d; x++) h[x + y * dim] = 0;
    d = depth(y, 199, 67, 101);
    for (x = size; x > size - 1 - d; x--) h[x + y * dim] = 0;
  }
  for (x = 0; x <= size; x++) {
    d = depth(x, 179, 211, 167);
    for (y = 0; y < d; y++) h[x + y * dim] = 0;
    d = depth(x, 101, 193, 71);
    for (y = size; y > size - 1 - d; y--) h[x + y * dim] = 0;
  }
}

/* HeightMapSmoothCoastInDirection(): find the coast going inland from
 * the edge and let the land rise gently from it. */
function smoothCoastInDirection(h, orgX, orgY, dirX, dirY) {
  const size = MAP_SIZE, dim = size + 1;
  const MAX_COAST_DIST_FROM_EDGE = 100, MAX_COAST_SMOOTH_DEPTH = 35;
  function valid(x, y) { return x >= 0 && x < size && y >= 0 && y < size; }
  let x = orgX, y = orgY, ed = 0, depth;
  for (; valid(x, y) && ed < MAX_COAST_DIST_FROM_EDGE; x += dirX, y += dirY, ed++) {
    if (h[x + y * dim] >= I2H(1)) break;
    if (valid(x + dirY, y + dirX) && h[x + dirY + (y + dirX) * dim] > 0) break;
    if (valid(x - dirY, y - dirX) && h[x - dirY + (y - dirX) * dim] > 0) break;
  }
  let prev = I2H(1);
  for (depth = 0; valid(x, y) && depth <= MAX_COAST_SMOOTH_DEPTH; depth++, x += dirX, y += dirY) {
    const v = Math.min(h[x + y * dim], prev + 4 + depth);
    h[x + y * dim] = v;
    prev = v;
  }
}

/* HeightMapSmoothCoasts() with water on all four borders. */
export function smoothCoasts(h) {
  let size = MAP_SIZE, i;
  for (i = 0; i < size; i++) {
    smoothCoastInDirection(h, i, 0, 0, 1);
    smoothCoastInDirection(h, i, size - 1, 0, -1);
  }
  for (i = 0; i < size; i++) {
    smoothCoastInDirection(h, 0, i, 1, 0);
    smoothCoastInDirection(h, size - 1, i, -1, 0);
  }
}
