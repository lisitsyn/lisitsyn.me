/*
 * The shaders that make the ships' wakes (vehicles/wakes.js) in a layer as
 * large as the sea, a pixel per sprite pixel: a V that stands still behind
 * the ship, as slopes for the sea shader to draw instead of the sea's own
 * waves, and the churned water down the middle. It opens at Kelvin's angle,
 * 19.5 degrees off the track, where a ship's waves add up and are highest.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { glslConsts, glsl } from "./source.js";
import { CAMERA_GLSL } from "./camera.js";

/* The V's edge, as `off` per `behind`: Kelvin's angle. */
export const WAKE_SPREAD = Math.tan(Math.asin(1 / 3));
/* The V is a ridge RIDGE wide, its sides V_SLOPE steep. Its arms
 * curve in by CURVE the further out, and waver by WAVER, always in the same places. The
 * wake is drawn EDGE_MORE beyond it. */
const RIDGE = 1.5, V_SLOPE = 0.6, CURVE = 0.014, WAVER = 0.9, EDGE_MORE = 4;
/* Its foam, CREST_FOAM at the bow, over 1 being whiter than churned water, is gone by e for each
 * FOAM_LASTS behind, in a line CREST_WIDE wide, wider by CREST_WIDENS for each unit behind. */
const CREST_FOAM = 2.2, FOAM_LASTS = 75, CREST_WIDE = 0.8, CREST_WIDENS = 0.014;
/* Inside it the sea's own waves are gone, until the wake is down to FLAT_UNTIL of its strength. */
const FLAT_UNTIL = 0.6;
/* The churned water reaches CHURN_WIDTH either side of the track, and
 * CHURN_WIDENS more for each unit behind. */
const CHURN_WIDTH = 2.2, CHURN_WIDENS = 0.03;

/* How far off the track a wake is drawn, in world units. */
export function wakeReach(behind) { return WAKE_SPREAD * behind + EDGE_MORE; }

/* Each span of a wake an instance, laid out as the vehicles' are
 * (VEHICLE_FIELDS): aFrom and aTo its ends, each the layer's pixel, the way
 * the ship faced, as an angle in the world, and how far behind it is; aMeta
 * how strong the wake is at either, less than 0 for churned water. vPlace
 * is how far behind and off the track, vWay the way faced. */
export const WAKE_VERTEX_SHADER = glsl`#version 300 es
${glslConsts({ CHURN_WIDENS, CHURN_WIDTH, EDGE_MORE, WAKE_SPREAD })}
in vec4 aFrom;
in vec4 aTo;
in vec2 aMeta;
uniform vec2 uSize;
out vec4 vPlace;
out vec2 vWay;
${CAMERA_GLSL}
void main() {
  int v = gl_VertexID;
  float side = v == 1 || v == 2 || v == 4 ? 1.0 : -1.0, back = v == 2 || v == 4 || v == 5 ? 1.0 : 0.0;
  vec4 end = mix(aFrom, aTo, back);
  float strong = mix(aMeta.x, aMeta.y, back), churned = aMeta.x + aMeta.y < 0.0 ? 1.0 : 0.0;
  float wide = mix(WAKE_SPREAD * end.w + EDGE_MORE, CHURN_WIDTH + CHURN_WIDENS * end.w, churned);
  vec2 way = vec2(cos(end.z), sin(end.z)), off = vec2(-way.y, way.x) * side * wide;
  vec2 at = end.xy + screenOf(vec3(off, 0.0));
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
  vPlace = vec4(end.w, side * wide, abs(strong), churned * side);
  vWay = way;
}`;

/* Red and green the V's slope along the world's x and y, blue the churned
 * water and the V's foam, alpha how far the sea's own waves are
 * gone; all added up where wakes cross. */
export const WAKE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ CREST_FOAM, CREST_WIDE, CREST_WIDENS, CURVE, FLAT_UNTIL, FOAM_LASTS, RIDGE, V_SLOPE, WAKE_SPREAD, WAVER })}
uniform vec2 uSize;
in vec4 vPlace;
in vec2 vWay;
out vec4 fragColor;
void main() {
  if (abs(vPlace.w) > 0.0) {
    fragColor = vec4(0.0, 0.0, vPlace.z * (1.0 - vPlace.w * vPlace.w), 0.0);
    return;
  }
  float behind = vPlace.x, off = abs(vPlace.y), side = vPlace.y < 0.0 ? -1.0 : 1.0, strong = vPlace.z;
  /* How far this is behind the V along the track, and straight in from its crest. */
  float into = behind - off / WAKE_SPREAD * (1.0 + CURVE * off) + WAVER * (sin(behind * 0.21 + side * 1.7) + 0.6 * sin(behind * 0.47 - side));
  float across = WAKE_SPREAD / sqrt(1.0 + WAKE_SPREAD * WAKE_SPREAD), deep = into * across;
  float within = smoothstep(-2.5, 1.0, deep);
  /* A bell's side is steepest, 0.429, at 0.707. */
  float up = deep / RIDGE, s = -up * exp(-up * up) / 0.429 * V_SLOPE * strong;
  vec2 way = normalize(vWay), inward = -(way * across + vec2(-way.y, way.x) * side * sqrt(1.0 - across * across));
  float d = deep / (CREST_WIDE + CREST_WIDENS * behind);
  float foam = exp(-d * d) * CREST_FOAM * exp(-behind / FOAM_LASTS) * strong;
  fragColor = vec4(inward * s, foam, within * smoothstep(0.0, FLAT_UNTIL, strong));
}`;
