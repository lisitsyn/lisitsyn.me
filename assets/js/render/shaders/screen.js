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
import { MODE_NIGHT } from "../../page/settings.js";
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

/* GLSL, after EFFECTS_GLSL and P3_GLSL: night(shown), colour
 * `shown` as the canvas has it, at night under the moon: as dark as
 * NIGHT_LIGHT of the day's light, bluer, and with NIGHT_SATURATION of its
 * colour, as eyes see little colour in the dark. By day as it is. */
const NIGHT_LIGHT = "vec3(0.11, 0.15, 0.27)", NIGHT_SATURATION = "0.45";
export const NIGHT_GLSL = `vec3 night(vec3 shown) {
  if (!effect(${MODE_NIGHT})) return shown;
  vec3 l = p3Linear(max(shown, 0.0));
  float y = dot(l, vec3(0.2126, 0.7152, 0.0722));
  return p3Encode(mix(vec3(y), l, ${NIGHT_SATURATION}) * ${NIGHT_LIGHT});
}`;
