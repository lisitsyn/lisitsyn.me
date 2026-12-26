/*
 * The factories' smoke and the power stations' steam: puffs, drawn one
 * over another into plumes, over everything on the ground and under the
 * clouds. Where the puffs are is worked out in render/smoke.js.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { GRADE_GLSL, P3_GLSL } from "./screen.js";
import { glsl } from "./source.js";

/* Each puff an instance of a quad: aPuff its middle and radius in canvas
 * pixels and how much of what is behind it it hides, 0 to 1; aLook how
 * white it is and a number that makes its shape its own. uUp turns it the
 * right way up: -1 for a WebGL canvas, whose rows go up the screen, 1 for
 * WebGPU. */
export const PUFF_FIELDS = 6;
export const PUFF_VERTEX_SHADER = glsl`#version 300 es
in vec4 aPuff;
in vec2 aLook;
uniform vec2 uSize;
uniform float uUp;
flat out vec4 vPuff;
flat out vec2 vLook;
out vec2 vAt;
void main() {
  int v = gl_VertexID;
  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : -1.0, v == 2 || v == 4 || v == 5 ? 1.0 : -1.0);
  vec2 clip = (aPuff.xy + corner * aPuff.z) / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, clip.y * uUp, 0.0, 1.0);
  vAt = corner;
  vPuff = aPuff;
  vLook = aLook;
}`;

/* A ragged ball, its edge eaten by noise, lit from the upper left as the
 * clouds are (SUN in shaders/clouds.js, on the screen), under the hour's
 * light. Alpha premultiplied, to blend. */
export const PUFF_SHADER = glsl`#version 300 es
precision highp float;
uniform bool uP3;
flat in vec4 vPuff;
flat in vec2 vLook;
in vec2 vAt;
out vec4 fragColor;
${P3_GLSL}
${GRADE_GLSL}
float puffRandom(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
float puffNoise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(puffRandom(i), puffRandom(i + vec2(1.0, 0.0)), f.x), mix(puffRandom(i + vec2(0.0, 1.0)), puffRandom(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float rr = dot(vAt, vAt);
  if (rr >= 1.0) discard;
  vec2 n = vAt * 2.2 + vec2(vLook.y * 37.0, vLook.y * 91.0);
  float noise = 0.65 * puffNoise(n) + 0.35 * puffNoise(n * 2.3 + 7.7);
  float body = (1.0 - smoothstep(0.15, 1.0, sqrt(rr) + (noise - 0.5) * 0.8)) * smoothstep(0.0, 0.2, 1.0 - rr);
  float lit = max(0.0, dot(vec3(vAt, sqrt(1.0 - rr)), vec3(-0.5, -0.66, 0.56)));
  vec3 c = vec3(vLook.x) * (0.66 + 0.3 * lit + 0.14 * noise) * vec3(0.99, 1.0, 1.02);
  float alpha = vPuff.w * body;
  fragColor = vec4(graded(toDisplay(min(c, 1.0), uP3)) * alpha, alpha);
}`;
