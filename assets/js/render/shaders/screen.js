/*
 * What the shaders that draw to the screen share: a triangle to draw on,
 * the canvas's colours, which effects are on, and night.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { glsl, glslConsts } from "./source.js";

/* One triangle covering the whole target. */
export const VERTEX_SHADER = glsl`#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

/* The shaders work in sRGB, as the sprites are; toDisplay(c, p3) turns
 * their final sRGB colour c into the canvas's: as it is, or, on a P3
 * canvas (useDisplayP3() in gl.js), the same colour in P3, then made
 * VIVIDNESS times as colourful, which takes the most colourful past what
 * sRGB can show. */
const VIVIDNESS = 1.18;
export const P3_GLSL = glsl`${glslConsts({ VIVIDNESS })}
vec3 p3Linear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 p3Encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
/* On a screen that shows brighter than white, drawn with WebGPU
 * (watergpu.js), colour e as the canvas has it, brightened by up to
 * 1 + uHdrBoost where it is nearly white already: the sun's glitter,
 * foam, sunlit cloud. hdrBoostAs(e, ref) brightens e as much as
 * colour ref would be. WebGL leaves uHdrBoost 0. */
uniform float uHdrBoost;
vec3 hdrBoostAs(vec3 e, vec3 ref) {
  if (uHdrBoost <= 0.0) return e;
  float peak = max(max(ref.r, ref.g), ref.b);
  float k = smoothstep(0.65, 1.0, peak);
  return p3Encode(p3Linear(e) * (1.0 + uHdrBoost * k * k));
}
vec3 hdrBoost(vec3 e) { return hdrBoostAs(e, e); }
vec3 toDisplay(vec3 c, bool p3) {
  if (!p3) return c;
  /* Linear sRGB to linear Display P3: the same white, D65. */
  vec3 l = mat3(0.8224621, 0.0331941, 0.0170827, 0.1775380, 0.9668058, 0.0723974, 0.0, 0.0, 0.9105199) * p3Linear(clamp(c, 0.0, 1.0));
  float y = dot(l, vec3(0.2289746, 0.6917385, 0.0792869));
  l = max(y + (l - y) * VIVIDNESS, 0.0);
  return p3Encode(min(l, 1.0));
}`;

/* GLSL for every shader with a part in an effect, before anything that
 * uses it: effect(bit), whether that effect is on. */
export const EFFECTS_GLSL = `uniform int uEffects;
bool effect(int bit) { return (uEffects & bit) != 0; }`;

/* GLSL, after P3_GLSL: graded(shown), colour `shown` as the canvas has
 * it, as a camera would take it, under the light of the hour (uLight,
 * lightNow() in page/daylight.js: its colour, linear, and how colourful
 * it leaves things; at night the moon's, dim, blue and grey, as eyes see
 * little colour in the dark). The camera takes the sprites' bright paint
 * with LOOK_SATURATION of its colour, a touch more contrast (LOOK_CONTRAST,
 * an S-curve from black to white; brighter than white, HDR, as it is),
 * the shadows a little cool (LOOK_SHADOW) and the light a little warm
 * (LOOK_LIGHT). */
const LOOK_SATURATION = 0.86, LOOK_CONTRAST = 0.22, LOOK_SHADOW = [0.94, 0.98, 1.07], LOOK_LIGHT = [1.04, 1, 0.95];
export const GRADE_GLSL = glsl`${glslConsts({ LOOK_SATURATION, LOOK_CONTRAST, LOOK_SHADOW, LOOK_LIGHT })}
uniform vec4 uLight;
vec3 graded(vec3 shown) {
  vec3 e = max(shown, 0.0), s = e * e * (3.0 - 2.0 * e);
  e = mix(e, mix(e, s, LOOK_CONTRAST), step(e, vec3(1.0)));
  vec3 l = p3Linear(e);
  float y = dot(l, vec3(0.2126, 0.7152, 0.0722));
  l = mix(vec3(y), l, LOOK_SATURATION * uLight.a) * mix(LOOK_SHADOW, LOOK_LIGHT, smoothstep(0.02, 0.4, y));
  return p3Encode(l * uLight.rgb);
}`;
