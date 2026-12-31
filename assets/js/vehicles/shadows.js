/*
 * Where the shadow of what flies falls: on the ground where the sun's light
 * through it lands (sunNow() in page/daylight.js), softer and so fainter the
 * higher it is.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { sunNow } from "../page/daylight.js";

/* The share of the light it takes on the ground, half that HALVED up and less
 * the higher it is, as more light comes round it, and MOONLIT of that by night.
 * Its edge is SOFTER sprite pixels softer for each up, to SOFTEST. */
const SHADE = 0.42, MOONLIT = 0.3, HALVED = 80, SOFTER = 0.07, SOFTEST = 9;

/* The shadow of what is at world point (x, y, z), as { x, y, z, soft, shade }:
 * the point it falls at, on `surface(x, y)`, the height there, how many
 * sprite pixels its edge is soft, and how much of the light it takes. */
export function shadowOf(x, y, z, surface) {
  const [sx, sy, rise, strength] = sunNow();
  let far = 0, at = [x, y], ground = surface(x, y);
  /* Along the ray to the ground, which may be higher or lower there. */
  for (let i = 0; i < 8; i++) {
    far = Math.max(z - ground, 0) / rise;
    at = [x - sx * far, y - sy * far];
    ground = surface(...at);
  }
  const up = Math.max(z - ground, 0);
  return { x: at[0], y: at[1], z: ground, soft: Math.min(up * SOFTER, SOFTEST), shade: SHADE / (1 + up / HALVED) * (MOONLIT + (1 - MOONLIT) * strength) };
}

/* Sprite `e`, or null, of `shadow` (shadowOf()): marked with it, as `cast`, for drawing it. */
export function castBy(e, shadow) {
  if (e) e.cast = shadow;
  return e;
}
