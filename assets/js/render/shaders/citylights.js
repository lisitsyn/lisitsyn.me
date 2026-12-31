/*
 * The city lights' GLSL: the marks windows have, their light and the glow
 * round them, and the road vehicles' headlights.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { glsl, glslConsts } from "./source.js";

/* The alpha of the buildings' window pixels on the ground, by which the
 * shaders find them. In the atlases (markPanes() in render/citylights.js)
 * it is WINDOW_FIRST, of 255, and the window's number, one of WINDOW_IDS,
 * so each is lit whole. */
export const WINDOW_ALPHA = 0.8, WINDOW_FIRST = 150, WINDOW_IDS = 96;

/* GLSL: the light of a window whose glass has colour `glass`, or none if
 * its room is dark: `order` is what the sprite shader (sprites.js) keeps
 * there, the share of the rooms lit all night or 0 for the hour's share,
 * `rooms` (roomsLitNow() in page/daylight.js), and which of them this is.
 * Each has its own colour, from a bulb's (WINDOW_WARM) to a brighter
 * lamp's (WINDOW_PALE), or, WINDOW_COOL_SHARE of them, a screen's or a
 * tube's (WINDOW_COOL), and brightness, WINDOW_DIM at least. */
const WINDOW_WARM = [1, 0.79, 0.45], WINDOW_PALE = [1, 0.94, 0.76], WINDOW_COOL = [0.82, 0.92, 1], WINDOW_COOL_SHARE = 0.08, WINDOW_DIM = 0.82;
export const WINDOW_LIGHT_GLSL = glsl`${glslConsts({ WINDOW_COOL, WINDOW_COOL_SHARE, WINDOW_DIM, WINDOW_PALE, WINDOW_WARM })}
vec3 windowLight(vec3 glass, vec4 order, float rooms) {
  if (order.a >= (order.b > 0.0 ? order.b : rooms)) return vec3(0.0);
  float kind = fract(order.a * 263.0);
  vec3 light = kind < WINDOW_COOL_SHARE ? WINDOW_COOL : mix(WINDOW_WARM, WINDOW_PALE, kind);
  return min(light * (0.92 + 0.3 * dot(glass, vec3(0.3, 0.3, 0.4))) * mix(WINDOW_DIM, 1.0, fract(order.a * 97.0)), 1.0);
}`;

/* GLSL: which of the rooms window `id` is of a sprite drawn `at` sprite
 * pixels from the map's origin, the same on every copy of the map, for
 * windowLight(): lit while that is below the share. A `house` has from
 * HOUSE_LEAST to HOUSE_MOST times the hour's share, so some are all but
 * dark. In 255ths, as the ground keeps it, so a window's reflection
 * (REFLECTION_SHADER) comes to the same. */
const HOUSE_LEAST = 0.25, HOUSE_MOST = 1.45;
export const WINDOW_ROOM_GLSL = glsl`${glslConsts({ HOUSE_LEAST, HOUSE_MOST })}
float roomRandom(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float windowRoom(float id, vec2 at, bool house) {
  float room = roomRandom(vec3(id, at));
  if (house) room /= mix(HOUSE_LEAST, HOUSE_MOST, roomRandom(vec3(at, 1.0)));
  return floor(min(room, 0.99) * 255.0 + 0.5) / 255.0;
}`;

/* The glow round the lit windows, at one pixel per sprite pixel: their
 * light blurred, along the rows and then the columns, as a bell curve
 * GLOW_WIDTH sprite pixels wide does, cut off at GLOW_REACH, less the smaller the map is. Its square
 * root is kept, for smoother steps where it is faint. Drawn again only
 * with the ground, or as rooms light up. */
const GLOW_WIDTH = 5, GLOW_REACH = 14;
function glowShader(uniforms, light) {
  return glsl`#version 300 es
precision highp float;
${glslConsts({ GLOW_WIDTH, WINDOW_ALPHA }, { GLOW_REACH })}
${uniforms}
uniform vec4 uView;
out vec4 fragColor;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), size = textureSize(uGround, 0);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int k = -GLOW_REACH; k <= GLOW_REACH; k++) {
    float near = exp(-0.5 * float(k * k) / (GLOW_WIDTH * GLOW_WIDTH * uView.x));
    total += near;
    ${light}
  }
  fragColor = vec4(sqrt(sum / total), 1.0);
}`;
}
export const GLOW_ROWS_SHADER = glowShader(glsl`uniform sampler2D uGround;
uniform sampler2D uOrder;
uniform float uRoomsLit;
${WINDOW_LIGHT_GLSL}`, `ivec2 p = ivec2(i.x + k, i.y);
    if (p.x < 0 || p.x >= size.x) continue;
    vec4 ground = texelFetch(uGround, p, 0);
    if (abs(ground.a - WINDOW_ALPHA) < 0.02) sum += near * windowLight(ground.rgb, texelFetch(uOrder, p, 0), uRoomsLit);`);
export const GLOW_COLUMNS_SHADER = glowShader("uniform sampler2D uGround;", `ivec2 p = ivec2(i.x, i.y + k);
    if (p.y < 0 || p.y >= size.y) continue;
    vec3 row = texelFetch(uGround, p, 0).rgb;
    sum += near * row * row;`);

/* Road vehicles' headlights: up to MAX_HEADLIGHTS on or near the screen,
 * those on it first, light the ground ahead of them (headlightUniforms() in trucks.js),
 * each as (x, y) where its lights are and its direction (dx, dy), as
 * long as its lights are strong. A beam reaches BEAM_LENGTH world units,
 * BEAM_START wide at the vehicle and BEAM_SPREAD more for each unit on,
 * soft at its sides, and fading. */
export const MAX_HEADLIGHTS = 64;
const BEAM_LENGTH = 24, BEAM_START = 3, BEAM_SPREAD = 0.45;
export const HEADLIGHT_GLSL = `const int MAX_HEADLIGHTS = ${MAX_HEADLIGHTS};
uniform vec4 uHeadlights[MAX_HEADLIGHTS];
uniform int uHeadlightCount;
float headlightsAt(vec2 g) {
  float sum = 0.0;
  for (int k = 0; k < uHeadlightCount; k++) {
    vec4 h = uHeadlights[k];
    float strength = length(h.zw);
    vec2 d = h.zw / strength, r = g - h.xy;
    float along = dot(r, d);
    if (along <= 0.0 || along >= ${BEAM_LENGTH.toFixed(1)}) continue;
    float across = abs(r.x * d.y - r.y * d.x), width = ${BEAM_START.toFixed(1)} + along * ${BEAM_SPREAD};
    sum += strength * pow(1.0 - along / ${BEAM_LENGTH.toFixed(1)}, 1.5) * (1.0 - smoothstep(width * 0.6, width, across));
  }
  return min(sum, 1.5);
}`;
