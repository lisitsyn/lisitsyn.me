/*
 * Going round: off one edge and on at the opposite one, as the map does.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* `v`, 0 to under `n`, by as many whole `n` as it takes. One that is there
 * already stays exactly as it is, so what rests does not creep. */
export function wrap(v, n) {
  const left = v % n;
  return left > 0 ? left : (left + n) % n;
}
