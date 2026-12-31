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
 * from anywhere: along it, screenOf() stays the same. viewerUp() is how much
 * of that is up. */
export const CAMERA_GLSL = `uniform vec2 uTurn;
uniform vec4 uView;
vec2 seenWay(vec2 w) { return vec2(uTurn.x * w.x - uTurn.y * w.y, uTurn.y * w.x + uTurn.x * w.y); }
vec2 worldWay(vec2 s) { return vec2(uTurn.x * s.x + uTurn.y * s.y, uTurn.x * s.y - uTurn.y * s.x); }
vec2 screenOf(vec3 w) {
  vec2 s = seenWay(w.xy);
  return vec2(2.0 * (s.y - s.x), (s.x + s.y) * uView.y - w.z * uView.z) * uView.x;
}
vec2 groundUnder(vec2 at, float z) {
  float across = at.x / uView.x * 0.5, down = (at.y / uView.x + z * uView.z) / uView.y;
  return worldWay(vec2(down - across, down + across) * 0.5);
}
float nearness(vec2 w) {
  vec2 s = seenWay(w);
  return s.x + s.y;
}
bool isTurned() { return uView.w > 0.5; }
float viewerUp() { return 2.0 * uView.y / sqrt(2.0 * uView.z * uView.z + 4.0 * uView.y * uView.y); }
vec3 toViewer() { return normalize(vec3(worldWay(vec2(uView.z)), 2.0 * uView.y)); }
`;
