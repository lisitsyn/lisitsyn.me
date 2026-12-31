/*
 * How the map is seen, for the shaders, as world/camera.js has it.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* GLSL: seenWay(w), worldWay(s), screenOf(w), groundUnder(at, z) and
 * nearness(w) as in world/camera.js; isTurned(), whether the map is; and toViewer(), the way to the viewer
 * from anywhere: along it, screenOf() stays the same. VIEWER_UP is how much
 * of that is up. */
export const CAMERA_GLSL = `const float VIEWER_UP = 0.8164966;
uniform vec2 uTurn;
vec2 seenWay(vec2 w) { return vec2(uTurn.x * w.x - uTurn.y * w.y, uTurn.y * w.x + uTurn.x * w.y); }
vec2 worldWay(vec2 s) { return vec2(uTurn.x * s.x + uTurn.y * s.y, uTurn.x * s.y - uTurn.y * s.x); }
vec2 screenOf(vec3 w) {
  vec2 s = seenWay(w.xy);
  return vec2(2.0 * (s.y - s.x), s.x + s.y - w.z);
}
vec2 groundUnder(vec2 at, float z) { return worldWay(vec2(at.y + z - at.x * 0.5, at.y + z + at.x * 0.5) * 0.5); }
float nearness(vec2 w) {
  vec2 s = seenWay(w);
  return s.x + s.y;
}
bool isTurned() { return uTurn.x < 1.0; }
vec3 toViewer() { return vec3(worldWay(vec2(0.4082483)), VIEWER_UP); }
`;
