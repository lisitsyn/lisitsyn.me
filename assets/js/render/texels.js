/*
 * What the pictures of the ground as seen from above are painted with: the
 * roads' and the railway's (ways.js) and the rest's (grounds.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clamp } from "../world/clamp.js";

/* World units in a tile; a tile's picture is WAY_TEXELS points across, each
 * way, RGBA; and world units in a point. */
export const TILE = 16, WAY_TEXELS = 64, POINT = TILE / WAY_TEXELS;
/* Points to a grain of ballast, of tarmac or of soil, each way; and how
 * many patterns of them there are, so a plain stretch does not show one repeat. */
export const GRAIN_POINTS = 2, GRAINS = 4;

/* A random number, 0 to 1, for the grain at (x, y). */
export function speck(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/* The same for point (i, j) of a picture in pattern `grain` of GRAINS. */
export function grainAt(grain, i, j) { return speck(grain * WAY_TEXELS + Math.floor(i / GRAIN_POINTS), Math.floor(j / GRAIN_POINTS)); }

/* How much of a point is within `half` of a line `off` from it. */
export function covered(off, half) { return clamp((half - Math.abs(off)) / POINT + 0.5, 0, 1); }

export function mixed(a, b, f) { return f ? [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f] : a; }
export function grey(v) { return [v, v, v]; }

/* A pavement's kerb, and its slabs KERB_FADE world units from it; tarmac at
 * its edges, and how much lighter for each unit further in; how much both
 * vary from point to point; and the lines painted on them. */
export const TARMAC = 50, TARMAC_WORN = 12, KERB = 146, SLABS = 102, KERB_FADE = 3, GRAIN = 34, DASH = 255;
