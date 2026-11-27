/*
 * Beaches: sand along every shore, dry and pale up the beach, wet and
 * dark at the water's edge, with a line of washed-up weed, giving way to
 * dune grass; and the swash, the sheet of water each wave sends running
 * up the sand, foaming at its edge, and the wet shine it leaves draining
 * back.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CELL_H, ROW_WATER } from "./map.js";

/* The colours of the thin beach in the OpenGFX shore sprites. In the
 * terrain atlas the shader draws with, they become (255, 100 + i, 200),
 * a colour no OpenGFX sprite uses, so the shader finds them. */
var SAND_COLOURS = [[212, 148, 112], [224, 168, 128], [204, 128, 96], [184, 112, 80], [164, 96, 64], [236, 156, 164], [252, 184, 160]];
var MARK_R = 255, MARK_G = 100, MARK_B = 200;

/* Mark the beach in the shore row of terrain atlas canvas c, in place. */
export function markBeach(c) {
  var key = {};
  SAND_COLOURS.forEach(function (s, i) { key[(s[0] << 16) | (s[1] << 8) | s[2]] = i; });
  var ctx = c.getContext("2d"), top = ROW_WATER * CELL_H;
  var img = ctx.getImageData(0, top, c.width, CELL_H), d = img.data;
  for (var p = 0; p < d.length; p += 4) {
    var i = key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]];
    if (i === undefined || d[p + 3] === 0) continue;
    d[p] = MARK_R;
    d[p + 1] = MARK_G + i;
    d[p + 2] = MARK_B;
  }
  ctx.putImageData(img, 0, top);
}

/* Distances on the ground, in world units (16 to a tile, a tile being
 * 25 m, so a unit is about 1.6 m). How far from the water the distance
 * is worked out; the sand reaches from SAND_MIN to SAND_MAX, changing
 * along the coast every few tiles, give or take its ragged edge, then
 * dune grass covers it; it is wet up to WET, has a line of weed at
 * WRACK, where the highest waves leave it, both nearer the water where
 * the beach is narrow, and the swash runs up to RUNUP at most. The sand
 * always ends short of BEACH_REACH, as grass further than that from the
 * water is taken to be that far. */
export var BEACH_REACH = 10;
var SAND_MIN = 0.8, SAND_MAX = 7, WET = 2, WRACK = 3.6, RUNUP = 3.2;

function glslFloat(v) { return Number.isInteger(v) ? v.toFixed(1) : String(v); }

/* Screen and world distances: a step of du sprite pixels across and dv
 * down is sqrt((dv^2 + du^2 / 4) / 2) world units on the ground, as
 * screen u = 2 (y - x) and v = x + y. So BEACH_REACH is up to ROW_REACH
 * pixels across and COLUMN_REACH down. */
var ROW_REACH = Math.ceil(2 * Math.SQRT2 * BEACH_REACH), COLUMN_REACH = Math.ceil(Math.SQRT2 * BEACH_REACH);

/* The distance from each pixel of the ground to the nearest water, at
 * one pixel per sprite pixel, in two passes, as distance transforms are
 * done (Felzenszwalb and Huttenlocher, "Distance Transforms of Sampled
 * Functions", 2012): first how far along its row the nearest water is,
 * then, from those, the nearest over the rows above and below. The
 * ground is drawn again only when the camera moves, and so are these.
 * isWater (water.js) is given as markTest. Rows are as in a canvas. */
export function coastShaders(markTest) {
  var rows = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D uGround;",
    "uniform vec2 uSize;",
    "uniform float uScale;",
    "out vec4 fragColor;",
    markTest,
    "void main() {",
    "  vec2 i = floor(gl_FragCoord.xy);",
    "  float best = 255.0;",
    "  for (int k = -" + ROW_REACH + "; k <= " + ROW_REACH + "; k++) {",
    "    vec2 q = (vec2(i.x + float(k), i.y) + 0.5) * uScale;",
    "    if (q.x < 0.0 || q.x > uSize.x) continue;",
    "    if (isWater(texture(uGround, q / uSize).rgb)) best = min(best, abs(float(k)));",
    "  }",
    "  fragColor = vec4(best / 255.0, 0.0, 0.0, 1.0);",
    "}",
  ].join("\n");
  var columns = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D uRows;",
    "out vec4 fragColor;",
    "void main() {",
    "  ivec2 i = ivec2(gl_FragCoord.xy), size = textureSize(uRows, 0);",
    "  float best = 1e6;",
    "  for (int k = -" + COLUMN_REACH + "; k <= " + COLUMN_REACH + "; k++) {",
    "    int y = i.y + k;",
    "    if (y < 0 || y >= size.y) continue;",
    "    float du = texelFetch(uRows, ivec2(i.x, y), 0).r * 255.0;",
    "    if (du < 254.5) best = min(best, du * du * 0.25 + float(k * k));",
    "  }",
    "  fragColor = vec4(clamp(sqrt(best * 0.5) / " + glslFloat(BEACH_REACH) + ", 0.0, 1.0), 0.0, 0.0, 1.0);",
    "}",
  ].join("\n");
  return { rows: rows, columns: columns };
}

/* GLSL for the pass that shades the ground once per camera move, after
 * GRASS_GLSL (grass.js), whose noise it uses: isSand(c) for a ground
 * colour c (0 to 1), and beach(g, grassy, at, d, period) for sprite pixel
 * `at` from the map origin, d world units from the water, whose grass
 * has colour g when grassy: the sand, with how far from the water it is
 * as its alpha (d / BEACH_REACH), for the swash; or g with alpha 1 where
 * the beach does not reach. */
export var BEACH_GLSL = [
  "bool isSand(vec3 c) {",
  "  vec3 b = floor(c * 255.0 + 0.5);",
  "  return b.r == " + glslFloat(MARK_R) + " && b.b == " + glslFloat(MARK_B) + " && b.g >= " + glslFloat(MARK_G) + " && b.g < " + glslFloat(MARK_G + SAND_COLOURS.length) + ";",
  "}",
  "vec4 beach(vec3 g, bool grassy, vec2 at, float d, float period) {",
  "  vec2 p = vec2(at.y - at.x / 2.0, at.y + at.x / 2.0) / (2.0 * period);",
  /* How wide the beach is: a slow noise over about five tiles and two,
   * so broad sands give way to narrow strips and back. */
  "  float broad = smoothstep(-0.45, 0.45, 0.65 * grassNoise(p * 25.0, 25.0) + 0.35 * grassNoise(p * 63.0, 63.0));",
  "  float sand = mix(" + glslFloat(SAND_MIN) + ", " + glslFloat(SAND_MAX) + ", broad);",
  /* The edges wander, over about eight units and about three, less where
   * the beach is narrow. */
  "  float wobble = 0.6 * grassNoise(p * 254.0, 254.0) + 0.4 * grassNoise(p * 635.0, 635.0);",
  "  float edge = min(sand + (0.5 + 1.3 * broad) * wobble, " + glslFloat(BEACH_REACH - 1.5) + ");",
  "  float wetTo = min(" + glslFloat(WET) + ", 0.5 * sand), wrackAt = min(" + glslFloat(WRACK) + ", 0.75 * sand);",
  "  if (grassy && d > edge + 1.2) return vec4(g, 1.0);",
  "  uvec2 key = grassKey(at, period);",
  "  float grain = grassRandom(key, 5u);",
  "  vec3 dry = vec3(0.76, 0.69, 0.53) * (0.92 + 0.14 * grain);",
  "  vec3 wet = vec3(0.47, 0.41, 0.31) * (0.94 + 0.10 * grain);",
  "  vec3 s = mix(dry, wet, smoothstep(wetTo + 0.8 * wobble, 0.2, d));",
  /* Weed and shell the highest waves leave, in a broken line. */
  "  float wrack = smoothstep(0.45, 0.0, abs(d - wrackAt - 0.7 * wobble));",
  "  wrack *= step(0.45, grassRandom(grassKey(floor(at / vec2(3.0, 2.0)), period), 6u));",
  "  s = mix(s, vec3(0.29, 0.25, 0.18) * (0.9 + 0.2 * grain), wrack * 0.75);",
  /* Dune grass: tufts thicken from the sand's edge into the grass. */
  "  if (grassy) {",
  "    float cover = smoothstep(edge - 1.0, edge + 1.2, d);",
  "    if (grassRandom(key, 7u) < cover) return vec4(g, 1.0);",
  "  }",
  "  return vec4(s, min(d / " + glslFloat(BEACH_REACH) + ", 0.99));",
  "}",
].join("\n");

/* GLSL for the composite, after NOISE_GLSL (water.js) and GRASS_GLSL:
 * swash(c, at, d, uv, surf) for sand of colour c at sprite pixel `at`,
 * d world units from the water, at map point uv, where the waves' surf
 * phase at the shore is `surf` (see the sea shader): each crest reaching
 * the shore, at a whole number of turns, sends the water up the sand
 * quickly, to a height of its own, then lets it drain back slowly. */
export var SWASH_GLSL = [
  "vec3 swash(vec3 c, vec2 at, float d, vec2 uv, float surf, float period) {",
  "  if (d > " + glslFloat(RUNUP) + ") return c;",
  "  float turns = surf / 6.2831853, f = fract(turns);",
  "  uvec2 key = grassKey(at, period);",
  "  float height = " + glslFloat(RUNUP) + " * (0.45 + 0.55 * grassRandom(uvec2(uint(mod(floor(turns), 512.0)), uint(floor(fract(uv.x) * 40.0) + floor(fract(uv.y) * 40.0) * 64.0)), 9u));",
  "  float reach = height * (f < 0.3 ? smoothstep(0.0, 0.3, f) : 1.0 - smoothstep(0.3, 1.0, f));",
  "  if (d < reach) {",
  /* A thin sheet of water: the sand through it, darker, and the sky. */
  "    c = mix(c * 0.78, vec3(0.42, 0.48, 0.50), 0.45);",
  "    float lead = reach - d;",
  "    float bubbles = step(0.35, grassRandom(key + uvec2(uint(f * 24.0)), 8u));",
  "    if (f < 0.45 && lead < 0.5) c = mix(c, vec3(0.90, 0.92, 0.90), 0.85 * bubbles);",
  "    else if (lead < 0.9) c = mix(c, vec3(0.86, 0.88, 0.86), 0.35 * bubbles * (1.0 - f));",
  "  } else if (d < height && f > 0.3) {",
  /* Sand the water has just left shines wet, drying as it drains. */
  "    c = mix(c, c * 0.8 + vec3(0.06, 0.07, 0.08), 1.0 - f);",
  "  }",
  "  return c;",
  "}",
].join("\n");
