/*
 * The city lights' GLSL: the mark lit windows have, and the road
 * vehicles' headlights.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
/* The alpha of the buildings' window pixels (markWindows() in
 * render/citylights.js), by which the shaders find them. */
export const WINDOW_ALPHA = 0.8;

/* Road vehicles' headlights: up to MAX_HEADLIGHTS on or near the screen,
 * those on it first, light the ground ahead of them (headlightUniforms() in trucks.js),
 * each as (x, y) where its lights are and its direction (dx, dy), as
 * long as its lights are strong. A beam reaches BEAM_LENGTH world units,
 * BEAM_START wide at the vehicle and BEAM_SPREAD more for each unit on,
 * soft at its sides, and fading. */
export const MAX_HEADLIGHTS = 64;
const BEAM_LENGTH = 24, BEAM_START = 3, BEAM_SPREAD = 0.45;
export const HEADLIGHT_GLSL = `const int MAX_HEADLIGHTS = ${MAX_HEADLIGHTS};
uniform vec4 uHeadlights[MAX_HEADLIGHTS];
uniform int uHeadlightCount;
float headlightsAt(vec2 g) {
  float sum = 0.0;
  for (int k = 0; k < uHeadlightCount; k++) {
    vec4 h = uHeadlights[k];
    float strength = length(h.zw);
    vec2 d = h.zw / strength, r = g - h.xy;
    float along = dot(r, d);
    if (along <= 0.0 || along >= ${BEAM_LENGTH.toFixed(1)}) continue;
    float across = abs(r.x * d.y - r.y * d.x), width = ${BEAM_START.toFixed(1)} + along * ${BEAM_SPREAD};
    sum += strength * pow(1.0 - along / ${BEAM_LENGTH.toFixed(1)}, 1.5) * (1.0 - smoothstep(width * 0.6, width, across));
  }
  return min(sum, 1.5);
}`;
