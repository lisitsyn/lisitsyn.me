/*
 * The factories' smoke, the power stations' steam and the refineries'
 * flames: puffs, drawn one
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
import { glsl, glslConsts } from "./source.js";

/* Each puff an instance of a quad: aPuff its middle and radius in canvas
 * pixels and how much of what is behind it it hides, 0 to 1; aLook how
 * white it is and a number that makes its shape its own. uUp turns it the
 * right way up: -1 for a WebGL canvas, whose rows go up the screen, 1 for
 * WebGPU.
 *
 * One less white than nothing is a flame instead (flamePuff() in
 * render/flares.js): aPuff has the time in seconds last, and aLook how far
 * its tip leans to the right, in flames' lengths, less FLAME_MARK. */
export const PUFF_FIELDS = 6, FLAME_MARK = 3;
/* Where in its quad, from the middle, -1 to 1 down the screen, a flame's
 * foot is, and how long it is there on average. */
export const FLAME_FOOT = 0.45, FLAME_LENGTH = 0.8;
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
${glslConsts({ FLAME_MARK, FLAME_FOOT, FLAME_LENGTH })}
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
/* Turbulence at p, 0 to 1, in three octaves. */
float flameNoise(vec2 p) {
  return 0.55 * puffNoise(p) + 0.3 * puffNoise(p * 2.1 + 3.7) + 0.15 * puffNoise(p * 4.3 + 9.1);
}
/* A gas flare: burning gas shoots up from the pipe, leans with the wind,
 * and breaks into tongues that tear off and burn out. Turbulence carried
 * up through it (faster than it is wide, so the tongues are long) eats
 * into it, more the higher; what is left of the heat gives its colour, as
 * soot glows: nearly white inside, then yellow, orange and a dull red at
 * the edges. It lights the air round it by night. */
vec4 flame() {
  float t = vPuff.w, own = vLook.y * 40.0, lean = vLook.x + FLAME_MARK;
  float gust = puffNoise(vec2(t * 1.3, own)) - 0.5, breath = 0.8 + 0.4 * puffNoise(vec2(t * 2.7, own + 5.0));
  float up = (FLAME_FOOT - vAt.y) / FLAME_LENGTH, y = up / breath;
  float bent = max(up, 0.0);
  float x = vAt.x / FLAME_LENGTH - (lean + 0.3 * gust) * bent * sqrt(bent);
  x += (puffNoise(vec2(own + 11.0, up * 3.0 - t * 3.2)) - 0.5) * 0.34 * bent + (puffNoise(vec2(own + 23.0, up * 8.0 - t * 7.5)) - 0.5) * 0.14 * bent;
  float wide = 0.035 + 0.24 * smoothstep(-0.02, 0.45, y) * (1.0 - 0.3 * smoothstep(0.5, 1.1, y));
  float eaten = flameNoise(vec2(x * 9.0 + own, up * 4.2 - t * 4.6));
  float heat = 1.0 - abs(x) / wide - eaten * (0.3 + 1.5 * max(y, 0.0)) + 0.3 * (1.0 - y) - 0.7 * smoothstep(0.85, 1.35, y);
  heat *= smoothstep(-0.03, 0.03, up);
  float body = smoothstep(0.0, 0.28, heat);
  vec3 c = mix(vec3(0.75, 0.13, 0.02), vec3(1.0, 0.42, 0.05), smoothstep(0.05, 0.35, heat));
  c = mix(c, vec3(1.0, 0.8, 0.3), smoothstep(0.3, 0.65, heat));
  c = mix(c, vec3(1.0, 0.97, 0.8), smoothstep(0.6, 1.0, heat));
  vec3 e = toDisplay(c, uP3);
  e = p3Encode(p3Linear(e) * (1.0 + uHdrBoost * smoothstep(0.15, 0.8, heat)));
  /* Its light in the air: none by day. */
  vec2 mid = vec2(vAt.x - (lean + 0.3 * gust) * 0.25, vAt.y - FLAME_FOOT + 0.45 * FLAME_LENGTH);
  float far = max(0.0, 1.0 - length(mid) / 0.62), night = 1.0 - smoothstep(0.1, 0.7, dot(uLight.rgb, vec3(0.2126, 0.7152, 0.0722)));
  vec3 halo = vec3(1.0, 0.45, 0.12) * (0.3 * far * far * night * breath);
  return vec4(e * body + halo * (1.0 - body), body);
}
void main() {
  if (vLook.x < 0.0) {
    fragColor = flame();
    return;
  }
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
