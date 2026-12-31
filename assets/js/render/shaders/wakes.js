/*
 * The shaders that make the ships' wakes (vehicles/wakes.js) in a layer as
 * large as the sea, a pixel per sprite pixel: Kelvin's ship waves, as
 * slopes for the sea shader to add to its own, and foam.
 *
 * A ship sends out waves every way. In deep water only those that keep up
 * with it stay: running at angle a to its course, they have the
 * wavenumber k0 / cos(a)^2, k0 being that of the waves right behind it.
 * Where they add up, `behind` and `off` its track, tan(a) = T solves
 * 2 t T^2 - T + t = 0, t = off / behind: two waves, one across the track
 * and one running out from it, which meet at the edge of the V, t =
 * 1 / sqrt(8), 19.5 degrees off, where they are highest.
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
/* The waves right behind the ship are WAVE_LENGTH world units long, and
 * the wake is drawn EDGE beyond its V, and EDGE_MORE world units, for them
 * to die down in. */
const WAVE_LENGTH = 7, EDGE = 1.25, EDGE_MORE = 2;
/* Their slopes: at the V's edge, across the track and running out inside
 * it, at first; they lessen as they spread from NEAR behind on. */
const EDGE_SLOPE = 0.55, ACROSS_SLOPE = 0.1, OUT_SLOPE = 0.16, NEAR = 22;
/* The bow's waves break into foam for about BREAKS world units behind it. */
const BREAKS = 14;
/* The churned water reaches CHURN_WIDTH either side of the track, and
 * CHURN_WIDENS more for each unit behind. */
const CHURN_WIDTH = 2.2, CHURN_WIDENS = 0.03;

/* How far off the track a wake is drawn, in world units. */
export function wakeReach(behind) { return WAKE_SPREAD * EDGE * behind + EDGE_MORE; }

/* Each span of a wake an instance, laid out as the vehicles' are
 * (VEHICLE_FIELDS): aFrom and aTo its ends, each the layer's pixel, the way
 * the ship faced, as an angle in the world, and how far behind it is; aMeta
 * how strong the wake is at either, less than 0 for churned water. vPlace
 * is how far behind and off the track, vWay the way faced. */
export const WAKE_VERTEX_SHADER = glsl`#version 300 es
${glslConsts({ CHURN_WIDENS, CHURN_WIDTH, EDGE, EDGE_MORE, WAKE_SPREAD })}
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
  float wide = mix(WAKE_SPREAD * EDGE * end.w + EDGE_MORE, CHURN_WIDTH + CHURN_WIDENS * end.w, churned);
  vec2 way = vec2(cos(end.z), sin(end.z)), off = vec2(-way.y, way.x) * side * wide;
  vec2 at = end.xy + screenOf(vec3(off, 0.0));
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
  vPlace = vec4(end.w, side * wide, abs(strong), churned * side);
  vWay = way;
}`;

/* Red and green the waves' slope along the world's x and y, blue the
 * churned water, alpha the foam; all added up where wakes cross. */
export const WAKE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ ACROSS_SLOPE, BREAKS, EDGE_SLOPE, NEAR, OUT_SLOPE, WAKE_SPREAD, WAVE_LENGTH })}
uniform vec2 uSize;
in vec4 vPlace;
in vec2 vWay;
out vec4 fragColor;
/* The slope, along the course and out from it, of the wave whose tan(a)
 * is T, and in z its height, 1 at a crest. */
vec3 waveOf(float behind, float off, float T, float turn) {
  float sec = sqrt(1.0 + T * T), phase = 6.2831853 / WAVE_LENGTH * sec * (behind - off * T) + turn;
  return vec3(vec2(1.0, T) / sec * sin(phase), cos(phase));
}
void main() {
  if (abs(vPlace.w) > 0.0) {
    fragColor = vec4(0.0, 0.0, vPlace.z * (1.0 - vPlace.w * vPlace.w), 0.0);
    return;
  }
  float behind = max(vPlace.x, 0.5), off = abs(vPlace.y), side = vPlace.y < 0.0 ? -1.0 : 1.0;
  float t = clamp(off / behind, 0.001, WAKE_SPREAD), root = sqrt(max(1.0 - 8.0 * t * t, 0.0));
  float spread = sqrt(NEAR / (NEAR + behind));
  /* How near the V's edge, in wavelengths: inside it, and beyond. */
  float inside = (WAKE_SPREAD * behind - off) / WAVE_LENGTH;
  float edge = inside > 0.0 ? exp(-inside * inside * 2.5) : exp(-inside * inside * 14.0);
  float within = smoothstep(-0.3, 0.3, inside);
  float T = (1.0 + root) / (4.0 * t);
  vec3 across = waveOf(behind, off, (1.0 - root) / (4.0 * t), 0.785), outward = waveOf(behind, off, T, -0.785);
  /* The shorter the waves, the sooner they are gone. */
  float shorter = exp(-1.2 * max(T - 0.7071, 0.0));
  float a = (ACROSS_SLOPE * within + 0.5 * EDGE_SLOPE * edge) * spread, b = (OUT_SLOPE * within + 0.5 * EDGE_SLOPE * edge) * shorter * spread;
  vec2 s = (across.xy * a + outward.xy * b) * vPlace.z;
  vec2 way = normalize(vWay);
  float foam = smoothstep(0.2, 0.9, outward.z) * edge * exp(-behind / BREAKS) * vPlace.z;
  fragColor = vec4(way * s.x + vec2(-way.y, way.x) * side * s.y, 0.0, foam);
}`;
