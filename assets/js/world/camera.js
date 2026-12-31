/*
 * How the map is seen: where a point of the world is on screen, and back.
 * Nothing else works that out itself; render/shaders/camera.js has the same
 * for the shaders.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* World x runs down to the left, y down to the right and z up, as
 * OpenTTD's RemapCoords() has it: two sprite pixels across and one down a
 * world unit along the ground, and one up a unit of height. */

/* World point (x, y, z) in sprite pixels from the map's origin, [u, v],
 * v down. A direction goes the same way. */
export function screenOf(x, y, z = 0) { return [(y - x) * 2, x + y - z]; }

/* The world point [x, y], z up, that is seen at (u, v): screenOf()'s inverse. */
export function groundUnder(u, v, z = 0) { return [(v + z - u / 2) / 2, (v + z + u / 2) / 2]; }

/* The 3D models are made as the map is seen: 30 degrees from above, right
 * and away from the viewer along the ground, in sprite pixels. So a model's
 * height shows as COS_VIEW of it, and its depth on the ground as SIN_VIEW. */
export const MAP_TILT = Math.PI / 6, SIN_VIEW = 0.5, COS_VIEW = Math.sqrt(3) / 2;

/* A sprite pixel up, against a world unit along the ground (GROUND in vehicles/poses.js). */
export const STEEP = 0.408;

/* World point (x, y) of the ground as a model has it, [right, away], and back. */
export function onModel(x, y) { return [2 * (y - x), -2 * (x + y)]; }
export function groundOf(right, away) { return [(-away - right) / 4, (right - away) / 4]; }
