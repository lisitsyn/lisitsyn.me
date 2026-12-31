/*
 * Which point of a tile is under each pixel of its ground sprite, for
 * drawing ground of our own over the slopes: the crops (fields.js) and
 * the railway track (track.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { SLOPE_E, SLOPE_N, SLOPE_S, SLOPE_TO_SPRITE, SLOPE_W, SPRITE_Y } from "./map.js";
import { clamp } from "./clamp.js";

/* The point of a tile of `slope` seen at (px, py) of its ground sprite,
 * in pixels from its top left, as [fx, fy], 0 to 1 each way across the
 * tile, a little past that at its edges: along the line of sight, as
 * groundPoint() in render/shaders/land.js finds it. */
export function tilePoint(slope, px, py) {
  const u = (px - 31) / 32, v = (py + SPRITE_Y[SLOPE_TO_SPRITE[slope]]) / 16;
  let z = 0, fx, fy;
  for (let i = 0; i < 8; i++) {
    fx = (v + z - u) / 2;
    fy = (v + z + u) / 2;
    if (!slope) break;
    z = slopeHeight(slope, clamp(fx, 0, 1), clamp(fy, 0, 1)) / 2;
  }
  return [fx, fy];
}

/* How high the ground is at (fx, fy) of a tile of `slope`, in levels. For
 * every pixel of the crops and the track, so without making an array. */
function slopeHeight(slope, fx, fy) {
  return faceHeight(slope & SLOPE_N ? 1 : 0, slope & SLOPE_W ? 1 : 0, slope & SLOPE_E ? 1 : 0, slope & SLOPE_S ? 1 : 0, fx, fy);
}

/* How high a tile's own faces are at (fx, fy) of it, 0 to 1 each way, its
 * corners being n, w, e and s high: hillFace()'s (render/shaders/grass.js). */
export function faceHeight(n, w, e, s, fx, fy) {
  if (n === s && (w !== e || n < w)) return fx > fy ? n + (w - n) * fx + (s - w) * fy : n + (s - e) * fx + (e - n) * fy;
  if (fx + fy < 1) return n + (w - n) * fx + (e - n) * fy;
  return s + (s - e) * (fx - 1) + (s - w) * (fy - 1);
}
