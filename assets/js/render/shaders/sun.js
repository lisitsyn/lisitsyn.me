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
import { ORDER_BASE } from "./sprites.js";
import { glsl, glslConsts } from "./source.js";

/* In the shade there is only the sky's light, SHADE of the sun's and bluer.
 * A shadow's edge is SHARP sprite pixels soft at what casts it and SPREAD
 * more a world unit from it. SUN_STEPS looks are taken towards the sun, the
 * first FIRST_STEP world units on, each STEP_GROWS further than the last; none
 * is above HIGHEST. A wall square to the sun is FACING lighter. */
const SHADE = [0.5, 0.57, 0.7], SHARP = 3, SPREAD = 0.16, SUN_STEPS = 40, FIRST_STEP = 1.6, STEP_GROWS = 1.06, HIGHEST = 330, FACING = 0.14;
/* What is round a point hides up to SKY_SHADE of the sky's light there,
 * looking SKY_REACH world units round it. */
const SKY_SHADE = 0.35, SKY_REACH = 13;
/* A sprite pixel up, against a world unit along the ground (GROUND in vehicles/poses.js). */
const STEEP = 0.408;

/* GLSL, after a uPeriod uniform and heightAt() (HEIGHT_GLSL in land.js):
 * sunAndSky(p, up), what each channel of the colour at the point p of the
 * ground is multiplied by; and standingLight(at, order), the same for what
 * stands there, drawn in `order`, that sprite pixel `at` shows, at
 * standingPoint(at, order). uSun is the way to the sun along the ground, how far up it
 * is a world unit, and how strong. */
export const SUN_GLSL = glsl`${glslConsts({ FACING, FIRST_STEP, HIGHEST, SHADE, SHARP, SKY_REACH, SKY_SHADE, SPREAD, STEEP, STEP_GROWS }, { SUN_STEPS })}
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
/* Looked for along the line of sight over its tile, from the viewer's side. */
vec3 standingPoint(vec2 at, float order) {
  float nearest = 16.0 * (order - ${ORDER_BASE}.0 + 2.0);
  vec3 p = vec3(0.0);
  for (int i = 0; i < 30; i++) {
    float sum = nearest - 1.5 * float(i);
    p = vec3(sum * 0.5 - at.x * 0.25, sum * 0.5 + at.x * 0.25, sum - at.y);
    if (topAt(p.xy) >= p.z) return p;
  }
  float sum = nearest - 16.0;
  return vec3(sum * 0.5 - at.x * 0.25, sum * 0.5 + at.x * 0.25, sum - at.y);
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
  vec3 q = vec3(p.xy + side * 2.0 * wall, p.z + 2.0);
  float lit = uSun.w > 0.0 ? sunOn(q) : 1.0;
  return mix(vec3(1.0), mix(SHADE, vec3(1.0 + FACING * wall * max(dot(side, uSun.xy), 0.0)), lit), uSun.w) * mix(1.0, skyOn(q), 0.5);
}
`;
