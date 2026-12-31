/*
 * The ground sprites, trees and buildings, drawn from a list of them kept
 * on the GPU.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { EFFECTS_GLSL } from "./screen.js";
import { SHOW_TREES } from "../../page/settings.js";
import { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_ROLL, ATLAS_STOPS, ATLAS_TERRAIN, ATLAS_TOWN, ATLAS_TREES } from "../../world/map.js";
import { ON_GROUND } from "../../world/tiles.js";
import { RIG_ROW } from "../../world/oilrigs.js";
import { REFINERY_ROW } from "../../world/refineries.js";
import { glsl, glslConsts } from "./source.js";
import { WINDOW_ALPHA, WINDOW_FIRST, WINDOW_ROOM_GLSL } from "./citylights.js";
import { CAMERA_GLSL } from "./camera.js";
import { CROP_ALPHA } from "./grass.js";
import { FENCE_TOP, FIELD_TOP } from "../../world/fields.js";

/* The ground: each ground sprite, then each tree and building, of every
 * copy of the map in view, as Viewport.prototype.drawGround() draws them
 * into a canvas, but from a list of them kept on the GPU (the viewport's
 * sprites, see world/tiles.js), so moving the camera only moves where they
 * are drawn from. Each sprite is two triangles, six vertices; its pixels
 * are fetched from its atlas as they are, as OpenGFX sprites are either
 * opaque or clear. Rows are as in a canvas: row 0 at the top. Each pixel
 * also keeps the order of the tile its tree or building is drawn with
 * (aDepth, tileOrder() in world/camera.js, past uDepthBase for its copy of the map), for the
 * vehicles (see VEHICLE_SHADER), in world units: ORDER_BASE more, as two bytes, or 0
 * under the ground alone; and in the third, for the windows at night
 * (windowLight() in citylights.js), the share of its rooms lit all night, where
 * people work through it: WORKS_LIT in the factories, AIRPORT_LIT in
 * the airport, more glass than wall, NIGHT_SHIFT_LIT in the stations and
 * on the oil rigs (RIG_ROW down the factories' atlas), and all of the
 * refineries' few (REFINERY_ROW down it) and the truck stations'; 0 for a town's house, whose
 * rooms go by the hour. And in the fourth, which of the rooms this
 * window is (windowRoom() in citylights.js). */
export const WORKS_LIT = 0.3, AIRPORT_LIT = 0.16;
export const NIGHT_SHIFT_LIT = 0.55;
export const SPRITE_FIELDS = 8, ORDER_BASE = 32768;
/* On a turned map what has a model is a picture of its own (render/turned.js),
 * its atlas's number with TURNED: to the right of it, as wide, is how near the
 * viewer each pixel of it is, from its origin's, in NEAR_STEPs of a world
 * unit from NEAR_MIDDLE, and the share of its rooms lit all night. */
export const TURNED = 16, NEAR_MIDDLE = 128, NEAR_STEP = 0.5;
/* How much of a tile's picture is laid on it, from its middle, on a turned map. */
const LAID_INSIDE = 0.94;
export const SPRITE_VERTEX_SHADER = glsl`#version 300 es
${glslConsts({ LAID_INSIDE }, { ON_GROUND, ORDER_BASE })}
in ivec3 aSource;
in ivec4 aRect;
in int aDepth;
uniform vec2 uOrigin;
uniform float uScale;
uniform vec2 uSize;
uniform int uDepthBase;
${CAMERA_GLSL}
flat out ivec3 vSource;
flat out vec4 vRect;
flat out int vOrder;
out vec2 vAt;
int levelsOver(int over, vec2 corner) {
  int shift = (corner.x > 0.5 ? 1 : 0) + (corner.y > 0.5 ? 2 : 0);
  return (over / (shift == 0 ? 1 : shift == 1 ? 3 : shift == 2 ? 9 : 27)) % 3;
}
void main() {
  int v = gl_VertexID;
  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);
  vec2 size = vec2(aRect.xy);
  vec2 at = uOrigin + (vec2(aRect.zw) + corner * size) * uScale;
  vAt = corner * size;
  /* Laid on its tile (laidOn() in world/tiles.js): the tile's corners where
   * they are seen, and in the picture where they are on the unturned map, a
   * little inside its jagged edges. Halved as hillFace() (grass.js) has it. */
  if (aDepth < ON_GROUND) {
    int k = ON_GROUND - 1 - aDepth, over = k >> 23;
    int n = levelsOver(over, vec2(0.0)), w = levelsOver(over, vec2(1.0, 0.0)), e = levelsOver(over, vec2(0.0, 1.0)), s = levelsOver(over, vec2(1.0));
    if (!(n == s && (w != e || n < w))) corner.y = 1.0 - corner.y;
    vec2 tile = vec2(float(k & 255), float((k >> 8) & 255));
    float z = float(((k >> 16) & 15) + levelsOver(over, corner)) * 8.0 + float((k >> 20) & 7);
    at = uOrigin + screenOf(vec3((tile + corner) * 16.0, z)) * uScale;
    vec3 inside = vec3((tile + 0.5 + (corner - 0.5) * LAID_INSIDE) * 16.0, z);
    vAt = vec2((inside.y - inside.x) * 2.0 + 1.0, inside.x + inside.y - inside.z - 0.5) - vec2(aRect.zw);
  }
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
  vSource = aSource;
  vRect = vec4(aRect);
  vOrder = aDepth <= ON_GROUND ? 0 : aDepth + uDepthBase + ORDER_BASE;
}`;
export const SPRITE_SHADER = glsl`#version 300 es
precision highp float;
precision highp int;
${glslConsts({ AIRPORT_LIT, NEAR_MIDDLE, NEAR_STEP, CROP_ALPHA, NIGHT_SHIFT_LIT, WINDOW_ALPHA, WINDOW_FIRST, WORKS_LIT }, { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_ROLL, ATLAS_STOPS, ATLAS_TERRAIN, ATLAS_TOWN, ATLAS_TREES, FENCE_TOP, FIELD_TOP, REFINERY_ROW, RIG_ROW, SHOW_TREES, TURNED })}
uniform highp sampler2D uAtlas[8];
${EFFECTS_GLSL}
flat in ivec3 vSource;
flat in vec4 vRect;
flat in int vOrder;
in vec2 vAt;
layout(location = 0) out vec4 fragColor;
layout(location = 2) out vec4 order;
/* Trees, for the composite shader to sway (see TREE_SWAY): 1, how
 * far up the sprite (0 at its foot, 1 at its top), a random phase
 * from where the sprite is, the same on every copy of the map. */
layout(location = 1) out vec4 treeMask;
${WINDOW_ROOM_GLSL}
void main() {
  ivec2 p = vSource.yz + ivec2(clamp(floor(vAt), vec2(0.0), vRect.xy - 1.0));
  int atlas = vSource.x % TURNED;
  bool own = vSource.x >= TURNED;
  vec4 c, beside = vec4(0.0);
  if (atlas == ATLAS_TERRAIN) {
    c = texelFetch(uAtlas[${ATLAS_TERRAIN}], p, 0);
    if (own) beside = texelFetch(uAtlas[${ATLAS_TERRAIN}], p + ivec2(int(vRect.x), 0), 0);
  }
  else if (atlas == ATLAS_TREES) {
    c = texelFetch(uAtlas[${ATLAS_TREES}], p, 0);
    if (own) beside = texelFetch(uAtlas[${ATLAS_TREES}], p + ivec2(int(vRect.x), 0), 0);
  }
  else if (atlas == ATLAS_TOWN) {
    c = texelFetch(uAtlas[${ATLAS_TOWN}], p, 0);
    if (own) beside = texelFetch(uAtlas[${ATLAS_TOWN}], p + ivec2(int(vRect.x), 0), 0);
  }
  else if (atlas == ATLAS_RAIL) {
    c = texelFetch(uAtlas[${ATLAS_RAIL}], p, 0);
    if (own) beside = texelFetch(uAtlas[${ATLAS_RAIL}], p + ivec2(int(vRect.x), 0), 0);
  }
  else if (atlas == ATLAS_AIRPORT) {
    c = texelFetch(uAtlas[${ATLAS_AIRPORT}], p, 0);
    if (own) beside = texelFetch(uAtlas[${ATLAS_AIRPORT}], p + ivec2(int(vRect.x), 0), 0);
  }
  else if (atlas == ATLAS_FACTORY) {
    c = texelFetch(uAtlas[${ATLAS_FACTORY}], p, 0);
    if (own) beside = texelFetch(uAtlas[${ATLAS_FACTORY}], p + ivec2(int(vRect.x), 0), 0);
  }
  else if (atlas == ATLAS_STOPS) {
    c = texelFetch(uAtlas[${ATLAS_STOPS}], p, 0);
    if (own) beside = texelFetch(uAtlas[${ATLAS_STOPS}], p + ivec2(int(vRect.x), 0), 0);
  }
  else c = vec4(0.0);
  /* The Swiss roll is drawn with the vehicles (BALL_SHADER) here. */
  if (c.a < 0.5 || atlas == ATLAS_ROLL || (atlas == ATLAS_TREES && !effect(SHOW_TREES))) discard;
  /* A window (markWindows() and the like in citylights.js). */
  bool window = (atlas == ATLAS_TOWN || atlas == ATLAS_FACTORY || atlas == ATLAS_AIRPORT || atlas == ATLAS_RAIL || atlas == ATLAS_STOPS) && c.a < 0.98;
  fragColor = vec4(c.rgb, window ? WINDOW_ALPHA : 1.0);
  /* A crop's, for the grass shader to light as the hills are. */
  if (!own && atlas == ATLAS_TERRAIN && vSource.z >= FIELD_TOP && vSource.z < FENCE_TOP) fragColor.a = CROP_ALPHA;
  float lit = NIGHT_SHIFT_LIT;
  if (atlas == ATLAS_TOWN) lit = 0.0;
  else if (atlas == ATLAS_STOPS) lit = 1.0;
  else if (atlas == ATLAS_AIRPORT) lit = AIRPORT_LIT;
  else if (atlas == ATLAS_FACTORY) lit = vSource.z >= REFINERY_ROW ? 1.0 : vSource.z >= RIG_ROW ? NIGHT_SHIFT_LIT : WORKS_LIT;
  if (own) lit = beside.g;
  float room = window ? windowRoom(floor(c.a * 255.0 + 0.5) - WINDOW_FIRST, vRect.zw, atlas == ATLAS_TOWN) : 0.0;
  int near = vOrder;
  if (own && near > 0) near += int(floor((beside.r * 255.0 - NEAR_MIDDLE) * NEAR_STEP + 0.5));
  order = vec4(float(near >> 8) / 255.0, float(near & 255) / 255.0, lit, room);
  treeMask = vec4(0.0, 0.0, 0.0, 1.0);
  if (atlas == ATLAS_TREES) treeMask = vec4(1.0, 1.0 - vAt.y / vRect.y, fract(sin(dot(vRect.zw, vec2(12.9898, 78.233))) * 43758.5453), 1.0);
}`;
