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
import { RIG_ROW } from "../../world/oilrigs.js";
import { REFINERY_ROW } from "../../world/refineries.js";
import { glsl, glslConsts } from "./source.js";
import { WINDOW_ALPHA, WINDOW_FIRST } from "./citylights.js";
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
 * (aDepth, x + y, past uDepthBase for its copy of the map), for the
 * vehicles (see VEHICLE_SHADER): ORDER_BASE more, as two bytes, or 0
 * under the ground alone; and in the third, for the windows at night
 * (windowLight() in citylights.js), the share of its rooms lit all night, where
 * people work through it: WORKS_LIT in the factories, AIRPORT_LIT in
 * the airport, more glass than wall, NIGHT_SHIFT_LIT in the stations and
 * on the oil rigs (RIG_ROW down the factories' atlas), and all of the
 * refineries' few (REFINERY_ROW down it); 0 for a town's house, whose
 * rooms go by the hour, from HOUSE_LEAST to HOUSE_MOST times that share
 * by the house, so some are all but dark. And in the fourth, which of
 * the rooms this window is: it is lit while that is below the share. */
const WORKS_LIT = 0.3, AIRPORT_LIT = 0.16, NIGHT_SHIFT_LIT = 0.55, HOUSE_LEAST = 0.25, HOUSE_MOST = 1.45;
export const SPRITE_FIELDS = 8, ORDER_BASE = 2048;
export const SPRITE_VERTEX_SHADER = glsl`#version 300 es
${glslConsts({}, { ORDER_BASE })}
in ivec3 aSource;
in ivec4 aRect;
in int aDepth;
uniform vec2 uOrigin;
uniform float uScale;
uniform vec2 uSize;
uniform int uDepthBase;
flat out ivec3 vSource;
flat out vec4 vRect;
flat out int vOrder;
out vec2 vAt;
void main() {
  int v = gl_VertexID;
  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);
  vec2 size = vec2(aRect.xy);
  vec2 at = uOrigin + (vec2(aRect.zw) + corner * size) * uScale;
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
  vAt = corner * size;
  vSource = aSource;
  vRect = vec4(aRect);
  vOrder = aDepth < 0 ? 0 : aDepth + uDepthBase + ORDER_BASE;
}`;
export const SPRITE_SHADER = glsl`#version 300 es
precision highp float;
precision highp int;
${glslConsts({ AIRPORT_LIT, CROP_ALPHA, HOUSE_LEAST, HOUSE_MOST, NIGHT_SHIFT_LIT, WINDOW_ALPHA, WINDOW_FIRST, WORKS_LIT }, { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_ROLL, ATLAS_STOPS, ATLAS_TERRAIN, ATLAS_TOWN, ATLAS_TREES, FENCE_TOP, FIELD_TOP, REFINERY_ROW, RIG_ROW, SHOW_TREES })}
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
float random(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  ivec2 p = vSource.yz + ivec2(floor(vAt));
  vec4 c;
  if (vSource.x == ATLAS_TERRAIN) c = texelFetch(uAtlas[${ATLAS_TERRAIN}], p, 0);
  else if (vSource.x == ATLAS_TREES) c = texelFetch(uAtlas[${ATLAS_TREES}], p, 0);
  else if (vSource.x == ATLAS_TOWN) c = texelFetch(uAtlas[${ATLAS_TOWN}], p, 0);
  else if (vSource.x == ATLAS_RAIL) c = texelFetch(uAtlas[${ATLAS_RAIL}], p, 0);
  else if (vSource.x == ATLAS_AIRPORT) c = texelFetch(uAtlas[${ATLAS_AIRPORT}], p, 0);
  else if (vSource.x == ATLAS_FACTORY) c = texelFetch(uAtlas[${ATLAS_FACTORY}], p, 0);
  else if (vSource.x == ATLAS_STOPS) c = texelFetch(uAtlas[${ATLAS_STOPS}], p, 0);
  else c = vec4(0.0);
  /* The Swiss roll is drawn with the vehicles (BALL_SHADER) here. */
  if (c.a < 0.5 || vSource.x == ATLAS_ROLL || (vSource.x == ATLAS_TREES && !effect(SHOW_TREES))) discard;
  /* A window (markWindows() and the like in citylights.js). */
  bool window = (vSource.x == ATLAS_TOWN || vSource.x == ATLAS_FACTORY || vSource.x == ATLAS_AIRPORT || vSource.x == ATLAS_RAIL) && c.a < 0.98;
  fragColor = vec4(c.rgb, window ? WINDOW_ALPHA : 1.0);
  /* A crop's, for the grass shader to light as the hills are. */
  if (vSource.x == ATLAS_TERRAIN && vSource.z >= FIELD_TOP && vSource.z < FENCE_TOP) fragColor.a = CROP_ALPHA;
  float lit = NIGHT_SHIFT_LIT;
  if (vSource.x == ATLAS_TOWN) lit = 0.0;
  else if (vSource.x == ATLAS_AIRPORT) lit = AIRPORT_LIT;
  else if (vSource.x == ATLAS_FACTORY) lit = vSource.z >= REFINERY_ROW ? 1.0 : vSource.z >= RIG_ROW ? NIGHT_SHIFT_LIT : WORKS_LIT;
  /* The same on every copy of the map. */
  float room = window ? random(vec3(floor(c.a * 255.0 + 0.5) - WINDOW_FIRST, vRect.zw)) : 0.0;
  if (vSource.x == ATLAS_TOWN) room /= mix(HOUSE_LEAST, HOUSE_MOST, random(vec3(vRect.zw, 1.0)));
  order = vec4(float(vOrder >> 8) / 255.0, float(vOrder & 255) / 255.0, lit, min(room, 0.99));
  treeMask = vec4(0.0, 0.0, 0.0, 1.0);
  if (vSource.x == ATLAS_TREES) treeMask = vec4(1.0, 1.0 - vAt.y / vRect.y, fract(sin(dot(vRect.zw, vec2(12.9898, 78.233))) * 43758.5453), 1.0);
}`;
