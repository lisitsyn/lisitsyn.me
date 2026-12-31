/*
 * The airport's approach chart (vehicles/aircraft.js), over the ground and
 * what is on it, and under the aircraft.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { P3_GLSL } from "./screen.js";
import { glsl, glslConsts } from "./source.js";

/* Its picture uChart, whose colours are multiplied by their alpha, as they are
 * blended, uChartSize canvas pixels, from uChartAt on the canvas.
 *
 * The white of its lines and names is 1 + uHdrBoost times as bright as white;
 * their glow, which lets more than 1 - CHART_SOLID of what is under it through,
 * is left as it is, or it would drown them, and their shadows stay dark. It has
 * only greys, the same in sRGB and P3. */
const CHART_SOLID = 0.5;
export const CHART_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ CHART_SOLID })}
uniform sampler2D uChart;
uniform vec2 uSize;
uniform vec2 uChartAt;
uniform vec2 uChartSize;
out vec4 fragColor;
${P3_GLSL}
void main() {
  vec2 at = floor(vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) - uChartAt);
  if (at.x < 0.0 || at.y < 0.0 || at.x >= uChartSize.x || at.y >= uChartSize.y) discard;
  vec4 c = texelFetch(uChart, ivec2(at), 0);
  if (c.a == 0.0) discard;
  vec3 grey = c.rgb / c.a;
  float k = smoothstep(0.5, 1.0, grey.g);
  fragColor = vec4(p3Encode(p3Linear(grey) * (1.0 + uHdrBoost * k * k * smoothstep(CHART_SOLID, 0.9, c.a))) * c.a, c.a);
}`;
