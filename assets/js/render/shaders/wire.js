/*
 * The wireframe (MODE_WIREFRAME in page/settings.js): the land's and the
 * sea's surfaces as the grid they are made of, dark between its lines.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { MODE_WIREFRAME } from "../../page/settings.js";
import { glsl, glslConsts } from "./source.js";

/* What is left of a colour between the lines, and of it and of white on them;
 * model.js draws the models' edges so too. */
export const WIRE_FILL = 0.28, WIRE_EDGE = 0.65, WIRE_WHITE = 0.35;

/* GLSL: wired(c, w, cell), colour c at world point w with the lines every
 * `cell` world units, about a sprite pixel wide; the tiles' edges the
 * brightest. */
export const WIRE_GLSL = glsl`${glslConsts({ WIRE_EDGE, WIRE_FILL, WIRE_WHITE }, { MODE_WIREFRAME })}
float wireLine(vec2 w, float cell) {
  vec2 d = abs(w / cell - floor(w / cell + 0.5)) * cell;
  return 1.0 - smoothstep(0.15, 0.4, min(d.x, d.y));
}
vec3 wired(vec3 c, vec2 w, float cell) {
  float line = max(0.55 * wireLine(w, cell), wireLine(w, 16.0));
  return mix(c * WIRE_FILL, c * WIRE_EDGE + WIRE_WHITE, line);
}
`;
