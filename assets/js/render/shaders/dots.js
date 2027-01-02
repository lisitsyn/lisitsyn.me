/*
 * The dots along the sea lanes (extras/sealanes.js), on the water under every vehicle.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { P3_GLSL } from "./screen.js";
import { glsl, glslConsts } from "./source.js";

/* Each dot an instance of a quad: aDot its middle and which of LANE_COLOURS it has, in canvas pixels from uDotsAt, which is all
 * that changes as the map scrolls; uDotRadius is in canvas pixels too, and uUp as in smoke.js. */
export const DOT_FIELDS = 3;
export const DOT_VERTEX_SHADER = glsl`#version 300 es
in vec3 aDot;
uniform vec2 uSize;
uniform vec2 uDotsAt;
uniform float uDotRadius;
uniform float uUp;
out vec2 vFrom;
flat out float vKind;
void main() {
  int v = gl_VertexID;
  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : -1.0, v == 2 || v == 4 || v == 5 ? 1.0 : -1.0) * (uDotRadius + 1.0);
  vec2 clip = (uDotsAt + aDot.xy + corner) / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, clip.y * uUp, 0.0, 1.0);
  vFrom = corner;
  vKind = aDot.z;
}`;

/* White, as bright as HDR goes, or the oil's amber, the passengers' pink or the airways' blue, which would lose their colour so. Alpha premultiplied, to blend. */
export const LANE_COLOURS = [[1, 1, 1], [1, 0.72, 0.25], [1, 0.45, 0.78], [0.45, 0.82, 1]];
const [, OIL_COLOUR, CREW_COLOUR, AIR_COLOUR] = LANE_COLOURS;
export const DOT_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ OIL_COLOUR, CREW_COLOUR, AIR_COLOUR })}
uniform bool uP3;
uniform float uDotRadius;
in vec2 vFrom;
flat in float vKind;
out vec4 fragColor;
${P3_GLSL}
void main() {
  float alpha = clamp(uDotRadius + 0.5 - length(vFrom), 0.0, 1.0);
  if (alpha == 0.0) discard;
  fragColor = vec4(p3Encode(p3Linear(toDisplay(vKind < 0.5 ? vec3(1.0) : vKind < 1.5 ? OIL_COLOUR : vKind < 2.5 ? CREW_COLOUR : AIR_COLOUR, uP3)) * (1.0 + (vKind < 0.5 ? uHdrBoost : 0.0))) * alpha, alpha);
}`;
