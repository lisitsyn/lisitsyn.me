/*
 * The sun's light on the land and on what stands there, and the sky's: soft
 * shadows, from how high everything is (render/stands.js), towards where the
 * sun is by the map's clock (sunNow() in page/daylight.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { STEEP } from "../../world/camera.js";
import { ORDER_BASE } from "./sprites.js";
import { glsl, glslConsts } from "./source.js";

/* In the shade there is only the sky's light, SHADE of the sun's and bluer.
 * A shadow's edge is SHARP sprite pixels soft at what casts it and SPREAD
 * more a world unit from it, as in hazy air. SUN_STEPS looks are taken towards the sun, the
 * first FIRST_STEP world units on, each STEP_GROWS further than the last; none
 * is above HIGHEST. A wall square to the sun is FACING lighter. */
const SHADE = [0.5, 0.57, 0.7], SHARP = 3, SPREAD = 0.35, SUN_STEPS = 26, FIRST_STEP = 2, STEP_GROWS = 1.1, HIGHEST = 330, FACING = 0.14;
/* What is round a point hides up to SKY_SHADE of the sky's light there,
 * looking SKY_REACH world units round it. */
const SKY_SHADE = 0.35, SKY_REACH = 13;
/* A wall is up to FOOT_SHADE darker at its foot, easing off to FOOT_REACH
 * sprite pixels up: all of that where it is FOOT_TALL high, and none where it
 * is under FOOT_LOW, as a fountain's or a hedge's. */
const FOOT_SHADE = 0.4, FOOT_REACH = 14, FOOT_LOW = 8, FOOT_TALL = 18;
/* The light on the ground is worked out once for the whole map, in cells
 * SHADE_CELL world units across, and looked up, smoothly between them
 * (SHADE_GLSL): it is too soft to need more. */
export const SHADE_CELL = 4;

/* GLSL, after a uPeriod uniform, CAMERA_GLSL and heightAt() (HEIGHT_GLSL in land.js):
 * sunAndSky(p), what each channel of the colour at the point p of the
 * ground is multiplied by; and standingLight(at, order), the same for what
 * stands there, drawn in `order`, that sprite pixel `at` shows, at
 * standingPoint(at, order). uSun is the way to the sun along the ground, how far up it
 * is a world unit, and how strong. */
export const SUN_GLSL = glsl`${glslConsts({ FACING, FIRST_STEP, FOOT_LOW, FOOT_REACH, FOOT_SHADE, FOOT_TALL, HIGHEST, SHADE, SHARP, SKY_REACH, SKY_SHADE, SPREAD, STEEP, STEP_GROWS }, { SUN_STEPS })}
uniform sampler2D uStands;
uniform vec4 uSun;
float topAt(vec2 w) { return heightAt(w) + textureLod(uStands, w / uPeriod, 0.0).r * 255.0; }
float sunOn(vec3 p) {
  float lit = 1.0, far = FIRST_STEP, pace = FIRST_STEP;
  for (int i = 0; i < SUN_STEPS; i++) {
    float ray = p.z + uSun.z * far;
    if (ray > HIGHEST || lit <= 0.0) break;
    lit = min(lit, 0.5 + (ray - topAt(p.xy + uSun.xy * far)) / (SHARP + SPREAD * far));
    pace *= STEP_GROWS;
    far += pace;
  }
  lit = clamp(lit, 0.0, 1.0);
  return lit * lit * (3.0 - 2.0 * lit);
}
float skyOn(vec3 p) {
  float hidden = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = 2.399963 * float(i), r = SKY_REACH * sqrt((float(i) + 0.7) / 12.0);
    hidden += clamp((topAt(p.xy + r * vec2(cos(a), sin(a))) - p.z) * STEEP / r - 0.15, 0.0, 1.0);
  }
  return 1.0 - SKY_SHADE * min(hidden / 8.0, 1.0);
}
vec3 sunAndSky(vec3 p) {
  return mix(vec3(1.0), mix(SHADE, vec3(1.0), uSun.w > 0.0 ? sunOn(p) : 1.0), uSun.w) * skyOn(p);
}
/* The point that sprite pixel at shows, so near the viewer. With the map
 * smaller, a pixel is too much of it to tell how high that is: the top there. */
vec3 standingAt(vec2 at, float near) {
  float across = at.x / uView.x * 0.25;
  vec2 w = worldWay(vec2(near * 0.5 - across, near * 0.5 + across));
  return vec3(w, uView.x < 1.0 ? topAt(w) : near - at.y);
}
/* Looked for along the line of sight over its tile, from the viewer's side. */
vec3 standingPoint(vec2 at, float order) {
  float nearest = order - ${ORDER_BASE}.0 + 32.0;
  /* On a turned map the order says how near it is. */
  if (isTurned()) return standingAt(at, nearest - 32.0);
  vec3 p = vec3(0.0);
  for (int i = 0; i < 30; i++) {
    float sum = nearest - 1.5 * float(i);
    p = standingAt(at, sum);
    if (topAt(p.xy) >= p.z) return p;
  }
  return standingAt(at, nearest - 16.0);
}
/* As sunAndSky(), of what stands there: a wall is lit from a little before it,
 * where it falls away to (a roof hardly does), so one turned from the sun is
 * in its own building's shade. */
vec3 standingLight(vec2 at, float order) {
  vec3 p = standingPoint(at, order);
  vec2 falls = -vec2(topAt(p.xy + vec2(3.0, 0.0)) - topAt(p.xy - vec2(3.0, 0.0)), topAt(p.xy + vec2(0.0, 3.0)) - topAt(p.xy - vec2(0.0, 3.0))) * STEEP / 6.0;
  float steep = length(falls);
  vec2 side = steep > 0.01 ? falls / steep : vec2(0.0);
  float wall = smoothstep(0.4, 1.5, steep);
  vec2 inside = p.xy - side * 3.0;
  float ground = heightAt(p.xy), foot = 1.0 - clamp((p.z - ground) / FOOT_REACH, 0.0, 1.0);
  foot *= foot * wall * smoothstep(FOOT_LOW, FOOT_TALL, topAt(inside) - ground);
  vec3 q = vec3(p.xy + side * 2.0 * wall, p.z + 2.0);
  float lit = uSun.w > 0.0 ? sunOn(q) : 1.0;
  return mix(vec3(1.0), mix(SHADE, vec3(1.0 + FACING * wall * max(dot(side, uSun.xy), 0.0)), lit), uSun.w) * mix(1.0, skyOn(q), 0.5) * (1.0 - FOOT_SHADE * foot);
}
`;

/* GLSL, after a uPeriod uniform: shadeAt(w), sunAndSky() at world point w of
 * the ground, from the map's (SHADE_SHADER in land.js). */
export const SHADE_GLSL = glsl`uniform sampler2D uShade;
vec3 shadeAt(vec2 w) { return textureLod(uShade, w / uPeriod, 0.0).rgb; }
`;
