/*
 * Keeping a number between two others, and easing from one to the other, as
 * clamp() and smoothstep() do in the shaders.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* `v`, but no less than `lo` and no more than `hi`. */
export function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), hi); }

/* 0 with `v` at `a` or before it, 1 at `b` or beyond, and easing in and out between. */
export function smoothstep(a, b, v) {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
