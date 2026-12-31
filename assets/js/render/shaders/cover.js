/*
 * What grows on the ground and what wears it: leaf litter under the
 * forests, dry grass on the hilltops, damp in the hollows and low by the
 * water, meadows in flower, and bare earth along the roads, the tracks,
 * the yards and the rocks. Shaded with the grass (GRASS_SHADER in
 * land.js), only when the camera moves.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { glsl, glslConsts } from "./source.js";
import { mapCells } from "../../world/map.js";

/* A hollow or a hilltop is ground lower or higher than what is
 * HOLLOW_REACH world units round it (a tile is 16), by HOLLOW_FULL (a
 * level is 8) at its fullest; ground up to LOW_GROUND high is damp too,
 * as the water is at 0. DAMP and DRY are what they do to the grass's
 * colour. */
const HOLLOW_REACH = 40, HOLLOW_FULL = 5, LOW_GROUND = 7;
const DAMP = [0.7, 0.88, 0.84], DRY = [1.32, 1.1, 0.7];
/* Fallen leaves, LITTER_MOST of the ground's colour deep in a forest. */
const LITTER = [0.34, 0.225, 0.105], LITTER_MOST = 0.62;
/* Meadows: patches some four tiles across, MEADOW_CELLS to the map, of
 * brighter grass (MEADOW), up to a FLOWERS share of whose pixels, in
 * drifts, are flowers. */
const MEADOW_CELLS = mapCells(29), MEADOW = [1.12, 1.1, 0.85], FLOWERS = 0.05;
/* Bare earth, up to WEAR_REACH sprite pixels from what wears the grass
 * away, ragged by a noise of WEAR_CELLS to the map. */
const EARTH = [0.37, 0.29, 0.185], WEAR_REACH = 6, WEAR_CELLS = mapCells(700);

/* GLSL for GRASS_SHADER, after GRASS_GLSL, BEACH_GLSL, MARK_TEST and
 * HEIGHT_GLSL, with its uGround and uPeriod: cover(g, at, w, pixel),
 * grass of colour g at sprite pixel `at` from the map origin, over the
 * land's point w (landPoint() in grass.js), pixel
 * `pixel` of uGround, with all this on it. uOrder is as in
 * COMPOSITE_SHADER. */
export const COVER_GLSL = glsl`${glslConsts({ DAMP, DRY, EARTH, FLOWERS, HOLLOW_FULL, HOLLOW_REACH, LITTER, LITTER_MOST, LOW_GROUND, MEADOW, MEADOW_CELLS, WEAR_CELLS, WEAR_REACH })}
uniform sampler2D uOrder;
/* Whether pixel p is what wears the grass beside it: ground that is not
 * grass, a garden's lawn, sand or water, nor what stands on it. */
bool wears(ivec2 p) {
  vec4 o = texelFetch(uOrder, p, 0);
  if (o.r > 0.0 || o.g > 0.0) return false;
  vec3 c = texelFetch(uGround, p, 0).rgb;
  return !isGrass(c) && !isSand(c) && !isWater(c) && c.g < max(c.r, c.b) + 0.02;
}
/* How worn pixel p is, 0 to 1: by how near the nearest ground that wears
 * it is, of three rings of eight points round it. */
float wornAt(ivec2 p) {
  ivec2 size = textureSize(uGround, 0);
  for (int k = 1; k <= 3; k++) {
    for (int i = 0; i < 8; i++) {
      float a = (float(i) + 0.5 * float(k)) * 0.7853982, r = float(k) / 3.0 * WEAR_REACH * uView.x;
      ivec2 q = p + ivec2(floor(vec2(cos(a) * 1.3, sin(a) * 0.8) * r + 0.5));
      if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;
      if (wears(q)) return 1.0 - float(k - 1) / 3.0;
    }
  }
  return 0.0;
}
vec3 cover(vec3 g, vec2 at, vec3 w, ivec2 pixel) {
  if (!effect(EFFECT_GRASS)) return g;
  vec2 p = w.xy / uPeriod;
  uvec2 key = grassKey(at, uPeriod);
  float light = dot(g, vec3(0.3, 0.59, 0.11)) / 0.27;
  float around = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982;
    around += heightAt(w.xy + vec2(cos(a), sin(a)) * HOLLOW_REACH * ((i & 1) == 0 ? 1.0 : 0.55)) / 8.0;
  }
  float rough = grassNoise(p * MEADOW_CELLS * 3.0, MEADOW_CELLS * 3.0);
  float hollow = (around - w.z) / HOLLOW_FULL + 0.5 * rough;
  float damp = max(smoothstep(0.1, 1.0, hollow), 0.8 * (1.0 - smoothstep(0.4, 1.0, w.z / LOW_GROUND + 0.4 * rough)));
  float dry = smoothstep(0.1, 1.0, -hollow) * (1.0 - damp);
  g *= mix(vec3(1.0), DAMP, damp) * mix(vec3(1.0), DRY, dry);
  float wood = texture(uHeight, (w.xy + 8.0) / uPeriod).b;
  float meadow = smoothstep(0.12, 0.3, grassNoise(p * MEADOW_CELLS + 0.37, MEADOW_CELLS)) * (1.0 - smoothstep(0.05, 0.3, wood)) * (1.0 - damp);
  g *= mix(vec3(1.0), MEADOW, meadow);
  /* Each meadow has its two colours of flower, mostly one of them. */
  if (grassRandom(key, 11u) < FLOWERS * meadow * smoothstep(-0.05, 0.45, grassNoise(p * MEADOW_CELLS * 6.0, MEADOW_CELLS * 6.0))) {
    float kind = grassNoise(p * MEADOW_CELLS * 0.5, MEADOW_CELLS * 0.5) + 0.35 * (grassRandom(key, 12u) - 0.5);
    g = (kind < -0.1 ? vec3(0.86, 0.85, 0.78) : kind < 0.12 ? vec3(0.88, 0.72, 0.2) : vec3(0.6, 0.42, 0.68)) * min(light, 1.0) * 0.85;
  }
  float litter = smoothstep(0.25, 0.95, wood + 0.35 * rough + 0.3 * (grassRandom(key, 13u) - 0.5));
  g = mix(g, LITTER * light * (0.8 + 0.4 * grassRandom(key, 14u)), LITTER_MOST * litter);
  float worn = wornAt(pixel);
  if (worn > 0.0) {
    worn += 0.75 * grassNoise(p * WEAR_CELLS, WEAR_CELLS) + 0.5 * (grassRandom(key, 15u) - 0.5) + 0.35 * rough;
    g = mix(g, EARTH * light * (0.82 + 0.36 * grassRandom(key, 16u)), 0.8 * smoothstep(0.45, 0.95, worn));
  }
  return g;
}`;
