/*
 * What the ground's shaders share (water.js): where water is, the ground
 * at one pixel per sprite pixel, the noise and swell the sea and the
 * beaches move with, and how the vehicles' layer marks what is on it.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { glsl, glslConsts } from "./source.js";
import { mapCells } from "../../world/map.js";

/* What water becomes in the terrain atlas (recolouredAtlas() in
 * water.js): MARK for the shader to find, a colour no OpenGFX sprite uses. */
export const MARK = [255, 0, 200];

/* How fast the swell's phase grows out to sea (surfAt()), which puts
 * crests about half a tile apart at the shore and two tiles apart four
 * tiles out. */
const SWELL_K = 13;

/* Noise: octaves of gradient noise computed in the shader, in x, y and
 * time, which focus light on the seabed (caustics) and tear the foam:
 * per octave, its cells across the map and its cells per loop in time
 * (how fast it changes). Whole numbers of cells, so the noise repeats
 * with the map and the loop. */
/* Cells across the map (mapCells() in map.js), and a loop. */
export const RIPPLE_OCTAVES = [[mapCells(256), 70], [mapCells(512), 110], [mapCells(1024), 170]];

/* Is colour c (0 to 1) the MARK the ground is drawn with where water is? */
export const MARK_TEST = glsl`bool isWater(vec3 c) {
  return all(lessThan(abs(floor(c * 255.0 + 0.5) - vec3(${MARK.map((v) => v.toFixed(1)).join(", ")})), vec3(0.5)));
}`;

/* Gradient noise for the sea and the swash on the beaches: ripple(uv, o)
 * is octave o of the ripples at map point uv, moving with uLoop, which
 * the shader declares. */
export const NOISE_GLSL = glsl`${glslConsts({ SWELL_K })}
/* A random gradient for lattice point c, repeating every n cells. */
vec3 gradientAt(vec3 c, vec3 n) {
  uvec3 v = uvec3(mod(c, n)) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v & 1023u) / 511.5 - 1.0;
}
/* Gradient noise repeating every n cells, with its derivatives in x
 * and y (Inigo Quilez's analytic form): (value, d/dx, d/dy). */
vec3 noise(vec3 p, vec3 n) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec3 ga = gradientAt(i, n), gb = gradientAt(i + vec3(1, 0, 0), n), gc = gradientAt(i + vec3(0, 1, 0), n), gd = gradientAt(i + vec3(1, 1, 0), n);
  vec3 ge = gradientAt(i + vec3(0, 0, 1), n), gf = gradientAt(i + vec3(1, 0, 1), n), gg = gradientAt(i + vec3(0, 1, 1), n), gh = gradientAt(i + vec3(1, 1, 1), n);
  float va = dot(ga, f), vb = dot(gb, f - vec3(1, 0, 0)), vc = dot(gc, f - vec3(0, 1, 0)), vd = dot(gd, f - vec3(1, 1, 0));
  float ve = dot(ge, f - vec3(0, 0, 1)), vf = dot(gf, f - vec3(1, 0, 1)), vg = dot(gg, f - vec3(0, 1, 1)), vh = dot(gh, f - vec3(1, 1, 1));
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.z * (ve - va) + u.x * u.y * (va - vb - vc + vd) + u.y * u.z * (va - vc - ve + vg) + u.z * u.x * (va - vb - ve + vf) + u.x * u.y * u.z * (-va + vb + vc - vd + ve - vf - vg + vh);
  vec3 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga) + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf) + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
    + du * (vec3(vb - va, vc - va, ve - va) + u.yzx * vec3(va - vb - vc + vd, va - vc - ve + vg, va - vb - ve + vf) + u.zxy * vec3(va - vb - ve + vf, va - vb - vc + vd, va - vc - ve + vg) + u.yzx * u.zxy * (-va + vb + vc - vd + ve - vf - vg + vh));
  return vec3(v, d.xy);
}
/* Octave o of the ripples at map point uv. */
vec3 ripple(vec2 uv, vec3 o) {
  vec3 n = vec3(o.x, o.x, o.y);
  return noise(vec3(uv * o.x, uLoop * o.y), n);
}
/* The phase of the swell 'tiles' from the shore at map point uv, for
 * uSurf, which the shader declares, going up a turn per wave: crests,
 * where it is a whole number of turns, run in to the shore parallel to
 * it, closing up and slowing as the water gets shallow (their spacing
 * goes as the square root of the distance out, as shallow-water waves'
 * speed goes as the square root of the depth), bent by a slow noise. */
float surfAt(float tiles, vec2 uv) {
  return SWELL_K * sqrt(tiles + 0.3) + uSurf + ripple(uv, vec3(${mapCells(40).toFixed(1)}, 12.0, 0.0)).x * 6.0;
}`;

/* The ground is drawn at one pixel per sprite pixel, as sprites are
 * scaled by whole pixels and sampled nearest, so each sprite pixel is a
 * block of uScale by uScale screen pixels that are all the same: the
 * ground, the distances to the water and the grass are worked out once
 * per block, not once per screen pixel. Ground pixel (i, j) is the block
 * whose top left is at screen (gridX + (i - 1) scale, gridY + (j - 1)
 * scale), where grid is the map origin modulo the scale, so the blocks
 * line up with the sprites (lowGround() in render/frame.js). groundUV(q)
 * is where the ground texture has screen point q. */
export const GROUND_GLSL = glsl`uniform vec4 uGroundGrid;
uniform vec2 uGroundSize;
vec2 groundUV(vec2 q) { return (floor((q - uGroundGrid.xy) / uGroundGrid.z) + 1.5) / uGroundSize; }`;

/* The Swiss roll (swissroll.js), drawn ball by ball into the vehicles'
 * layer (BALL_SHADER), marked there with alpha ROLL_MARK. In HDR the
 * composite shader makes its colours ROLL_VIVIDNESS times as saturated
 * and its light up to 1 + HDR_BOOST times as bright: ROLL_GLOW of that
 * everywhere, the rest growing with the square of its brightness, so
 * highlights shine most. */
export const ROLL_MARK = 0.5, ROLL_VIVIDNESS = 1.3, ROLL_GLOW = 0.45;
/* The money text, drawn with the vehicles (see VEHICLE_SHADER): GLOW in
 * its instances, of order OVER_ALL so nothing covers it, and alpha
 * TEXT_MARK in their layer, for the composite shader to show it as
 * bright as HDR goes. Shadows of what flies (aircraft.js, helicopter.js)
 * are SHADOW in their instances, of order OVER_ALL too, and alpha
 * SHADOW_MARK in the layer: the composite and upscale shaders darken
 * the land and sea under them by the layer's red, as black at that alpha
 * would. Their instances say how soft their edge is, SHADOW_SOFT more than
 * SHADOW for each sprite pixel, and how dark they are, as much over OVER_ALL
 * (vehicleInstances() in water.js). */
export const GLOW = 2, OVER_ALL = 65535, TEXT_MARK = 0.75, SHADOW = 3, SHADOW_MARK = 0.25, SHADOW_SOFT = 0.05;
/* How much nearer the viewer a vehicle is for each sprite pixel to the right,
 * MOST_ORDER_LEAN at most, is the fraction of its order, over ORDER_LEANS and
 * from a half; none for a whole one. */
export const MOST_ORDER_LEAN = 1.5, ORDER_LEANS = 4;
/* GLSL: the order of a vehicle, `order` in its instance, `across` sprite pixels
 * right of its middle; and that what stands somewhere was drawn in, `o` being
 * uOrder there. */
export const ORDER_GLSL = `float orderAt(float order, float across) {
  float lean = fract(order);
  return floor(order) + (lean > 0.0 ? (lean - 0.5) * ${ORDER_LEANS}.0 * across : 0.0);
}
float orderIn(vec4 o) { return floor(o.r * 255.0 + 0.5) * 256.0 + floor(o.g * 255.0 + 0.5); }
`;
/* What stands tall or flies rather than runs on the ground (the cat,
 * and what goes over everything: the helicopter, low aircraft, signs)
 * is STANDING in its instances and alpha STANDING_MARK in the layer, so
 * the composite shader leaves it out of the headlights' beams, which
 * pass under it as under buildings. */
export const STANDING = 4, STANDING_MARK = 0.93;

/* A reflection sheet's pixel of alpha REFLECT_GLOW_ALPHA (of 255) is a
 * window's reflection (keepWindow() in waterfront.js), which has in fives,
 * as a canvas keeps those exactly at that alpha, how faded it is, and its
 * window's number and how light its glass is (REFLECT_GLASS at the
 * darkest), REFLECT_IDS numbers and REFLECT_TONES tones at a time.
 * REFLECTION_SHADER puts a lit one into the reflection layer as light
 * alone, over no alpha, which no premultiplied colour is, so the sea
 * shader tells it apart, and passes it on for UPSCALE_SHADER to add after
 * the night. */
export const REFLECT_GLOW_ALPHA = 51, REFLECT_IDS = 50, REFLECT_TONES = 20, REFLECT_GLASS = 7;
