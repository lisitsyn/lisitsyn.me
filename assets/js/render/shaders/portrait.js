/*
 * The manager's portrait, brighter than white (render/portrait.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { P3_GLSL } from "./screen.js";
import { glsl, glslConsts } from "./source.js";

/* A pixel shines by how white it is, its least channel, from
 * PORTRAIT_WHITE up: up to 1 + uHdrBoost times as bright as white,
 * growing with the square of the smoothstep, as hdrBoost() in screen.js.
 * Its brightest channel, as hdrBoost() goes by, would light up the
 * warm skin as much as the shirt. One canvas pixel per portrait pixel;
 * gl_FragCoord runs down from the canvas's top, as the portrait's rows
 * do (see render/glsl.js). */
const PORTRAIT_WHITE = 0.5;
export const PORTRAIT_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ PORTRAIT_WHITE })}
uniform sampler2D uPortrait;
uniform bool uP3;
out vec4 fragColor;
${P3_GLSL}
void main() {
  vec3 c = texelFetch(uPortrait, ivec2(gl_FragCoord.xy), 0).rgb;
  float k = smoothstep(PORTRAIT_WHITE, 1.0, min(min(c.r, c.g), c.b));
  fragColor = vec4(p3Encode(p3Linear(toDisplay(c, uP3)) * (1.0 + uHdrBoost * k * k)), 1.0);
}`;
