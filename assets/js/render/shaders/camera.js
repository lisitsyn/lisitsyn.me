/*
 * How the map is seen, for the shaders, as world/camera.js has it.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* A sprite pixel up, against a world unit along the ground (GROUND in vehicles/poses.js). */
export const STEEP = 0.408;

/* GLSL: screenOf(w) and groundUnder(at, z) as in world/camera.js; and
 * TO_VIEWER, the way to the viewer from anywhere: along it, screenOf() stays
 * the same. */
export const CAMERA_GLSL = `const vec3 TO_VIEWER = vec3(0.4082483, 0.4082483, 0.8164966);
vec2 screenOf(vec3 w) { return vec2(2.0 * (w.y - w.x), w.x + w.y - w.z); }
vec2 groundUnder(vec2 at, float z) { return vec2(at.y + z - at.x * 0.5, at.y + z + at.x * 0.5) * 0.5; }
`;
