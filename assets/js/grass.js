/*
 * Grass with a surface: patches of lush and dry grass, tufts lit from the
 * sun's side with shadow between them, and blades.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CLOUD_MIDDLE, PUSH_LIFE } from "./clouds.js";
import { CELL_H, ROW_GRASS, ROW_WATER } from "./map.js";

/* The colours of the OpenGFX grass sprites, which the rough land, rocks
 * and shore sprites have grass in too. In the terrain atlas the shader
 * draws with, grass colour i becomes (255, i + 1, 200), a colour no
 * OpenGFX sprite uses, so the shader finds grass and knows its colour. */
var GRASS_COLOURS = [
  [64, 112, 12], [32, 80, 4], [48, 96, 4], [60, 88, 48], [44, 68, 32], [84, 132, 20], [16, 64, 0],
  [80, 104, 60], [32, 72, 44], [96, 92, 28], [16, 52, 24], [120, 120, 64], [8, 52, 0], [104, 148, 28],
  [80, 76, 20], [92, 156, 52], [104, 124, 76], [48, 44, 4], [64, 60, 12], [56, 96, 72], [32, 24, 0],
  [128, 168, 44], [96, 60, 8], [128, 148, 92], [108, 176, 64],
];
var MARK_R = 255, MARK_B = 200;

/* Mark the grass in the grass, rough land, rocks and shore rows of
 * terrain atlas canvas c, in place. */
export function markGrass(c) {
  var key = {};
  GRASS_COLOURS.forEach(function (g, i) { key[(g[0] << 16) | (g[1] << 8) | g[2]] = i + 1; });
  var ctx = c.getContext("2d"), top = ROW_GRASS * CELL_H, h = (ROW_WATER + 1) * CELL_H - top;
  var img = ctx.getImageData(0, top, c.width, h), d = img.data;
  for (var p = 0; p < d.length; p += 4) {
    var i = key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]];
    if (!i || d[p + 3] === 0) continue;
    d[p] = MARK_R;
    d[p + 1] = i;
    d[p + 2] = MARK_B;
  }
  ctx.putImageData(img, 0, top);
}

/* Lush and dry patches two to six tiles across, and tufts two world units
 * (an eighth of a tile) apart, as cells per map period, so they repeat
 * with the map. Blades are BLADE_PX sprite pixels tall. */
var PATCH_CELLS = [21, 61];
var TUFT_CELLS = 1016;
var BLADE_PX = 3;
/* How far, in sprite pixels, the borders between grass tiles soften. On
 * screen a tile is twice as wide as tall, so the reach is too. */
var BORDER_PX = 6;
/* The sun, as in the sea shader (water.js): across the ground, toward it. */
var SUN_XY = [-0.3009, -0.9537];

function glslFloat(v) { return Number.isInteger(v) ? v.toFixed(1) : String(v); }
function vec3(c) { return "vec3(" + c.map(function (v) { return glslFloat(v / 255); }).join(", ") + ")"; }

/* GLSL for the grass shader: isGrass(c) for a ground colour c (0 to 1),
 * grassBase(ground, frag, size, scale) for the colour of the grass at
 * canvas pixel frag of the ground, softened across tile borders, and
 * grass(base, at, period) for that grass with its surface at the sprite
 * pixel `at` from the map origin. */
export var GRASS_GLSL = [
  "const vec3 GRASS[" + GRASS_COLOURS.length + "] = vec3[](" + GRASS_COLOURS.map(vec3).join(", ") + ");",
  "bool isGrass(vec3 c) {",
  "  vec3 b = floor(c * 255.0 + 0.5);",
  "  return b.r == " + glslFloat(MARK_R) + " && b.b == " + glslFloat(MARK_B) + " && b.g >= 1.0 && b.g <= " + glslFloat(GRASS_COLOURS.length) + ";",
  "}",
  "uint grassHash(uvec2 v) {",
  "  uint h = v.x * 1664525u ^ v.y * 22695477u;",
  "  h = h * 747796405u + 2891336453u;",
  "  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13;",
  "  return h;",
  "}",
  /* A key for the sprite pixel at, the same on every copy of the map: the
   * copies are 4 periods apart in both. */
  "uvec2 grassKey(vec2 at, float period) {",
  "  return uvec2(mod(vec2(2.0 * at.y - at.x, 2.0 * at.y + at.x), 4.0 * period));",
  "}",
  "float grassRandom(uvec2 key, uint salt) {",
  "  return float(grassHash(key + uvec2(salt, salt * 7u)) & 65535u) / 65536.0;",
  "}",
  /* Gradient noise at p, in cells, repeating every n cells. */
  "float grassNoise(vec2 p, float n) {",
  "  vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);",
  "  float v[4];",
  "  for (int k = 0; k < 4; k++) {",
  "    vec2 o = vec2(k & 1, k >> 1);",
  "    float a = float(grassHash(uvec2(mod(i + o, n))) & 65535u) * (6.2831853 / 65536.0);",
  "    v[k] = dot(vec2(cos(a), sin(a)), f - o);",
  "  }",
  "  return mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y) * 1.4;",
  "}",
  /* Worley noise at p, in cells, repeating every n cells: the distance
   * to the nearest random point and to the next nearest, and the way
   * from the nearest to p. */
  "vec4 grassCells(vec2 p, float n) {",
  "  vec2 i = floor(p);",
  "  float f1 = 9.0, f2 = 9.0;",
  "  vec2 away = vec2(0.0);",
  "  for (int k = 0; k < 9; k++) {",
  "    vec2 o = vec2(k % 3 - 1, k / 3 - 1);",
  "    uint h = grassHash(uvec2(mod(i + o, n)));",
  "    vec2 r = p - (i + o + vec2(h & 65535u, h >> 16) / 65536.0);",
  "    float d = length(r);",
  "    if (d < f1) { f2 = f1; f1 = d; away = r; } else if (d < f2) f2 = d;",
  "  }",
  "  return vec4(f1, f2, away);",
  "}",
  "vec3 grassColour(vec3 c) {",
  "  return GRASS[int(floor(c.g * 255.0 + 0.5)) - 1];",
  "}",
  /* Neighbouring tiles' grass sprites differ in shade, slopes most, so
   * their borders are hard lines. Each pixel's colour is scaled by the
   * mean of the grass within BORDER_PX sprite pixels over the mean in
   * the 3 x 3 pixels round it: inside a tile that is about 1, and the
   * pixel keeps its own shade; across a border the step is spread over
   * twice BORDER_PX. Other ground is left out of both means. */
  "vec3 grassMean(sampler2D ground, vec2 frag, vec2 size, float scale, vec2 o, inout float n) {",
  "  vec3 c = texture(ground, (frag + o * scale) / size).rgb;",
  "  if (!isGrass(c)) return vec3(0.0);",
  "  n += 1.0;",
  "  return grassColour(c);",
  "}",
  "vec3 grassBase(sampler2D ground, vec2 frag, vec2 size, float scale) {",
  "  vec3 base = grassColour(texture(ground, frag / size).rgb), near = vec3(0.0), far = vec3(0.0);",
  "  float nn = 0.0, nf = 0.0;",
  "  for (int j = -1; j <= 1; j++)",
  "    for (int i = -1; i <= 1; i++) near += grassMean(ground, frag, size, scale, vec2(i, j), nn);",
  "  far = near;",
  "  nf = nn;",
  "  for (int k = 0; k < 12; k++) {",
  "    float a = float(k) * 0.5236;",
  "    vec2 o = vec2(cos(a), sin(a) * 0.5);",
  "    far += grassMean(ground, frag, size, scale, floor(o * " + glslFloat(BORDER_PX) + " + 0.5), nf);",
  "    far += grassMean(ground, frag, size, scale, floor(o * " + glslFloat(BORDER_PX / 2) + " + 0.5), nf);",
  "  }",
  "  vec3 ratio = (far / nf) / max(near / nn, vec3(1e-3));",
  "  return base * clamp(ratio, 0.6, 1.6);",
  "}",
  "vec3 grass(vec3 base, vec2 at, float period) {",
  /* The world point under the sprite pixel at height 0, in periods. */
  "  vec2 p = vec2(at.y - at.x / 2.0, at.y + at.x / 2.0) / (2.0 * period);",
  /* Lush, darker patches and dry, yellower ones. */
  "  float dryness = 0.6 * grassNoise(p * " + glslFloat(PATCH_CELLS[0]) + ", " + glslFloat(PATCH_CELLS[0]) + ")",
  "                + 0.4 * grassNoise(p * " + glslFloat(PATCH_CELLS[1]) + ", " + glslFloat(PATCH_CELLS[1]) + ");",
  "  vec3 g = base * mix(vec3(0.86, 1.02, 0.84), vec3(1.16, 1.08, 0.72), smoothstep(-0.35, 0.35, dryness));",
  /* Tufts, lying flat on the ground: lit on the side toward the sun,
   * in shadow in the gaps between them. */
  "  vec4 tuft = grassCells(p * " + glslFloat(TUFT_CELLS) + ", " + glslFloat(TUFT_CELLS) + ");",
  "  float lit = dot(normalize(tuft.zw + 1e-4), vec2(" + SUN_XY.map(glslFloat).join(", ") + ")) * smoothstep(0.05, 0.6, tuft.x);",
  "  float gap = smoothstep(0.0, 0.12, tuft.y - tuft.x);",
  "  g *= (1.0 + 0.22 * lit) * mix(0.68, 1.0, gap);",
  /* Blades: strokes BLADE_PX tall, staggered by column, each its own
   * shade with a lighter tip. */
  "  float stagger = floor(grassRandom(grassKey(vec2(at.x, 0.0), period), 3u) * " + glslFloat(BLADE_PX) + ");",
  "  float row = mod(at.y + stagger, " + glslFloat(BLADE_PX) + ");",
  "  float shade = grassRandom(grassKey(vec2(at.x, at.y - row), period), 1u);",
  "  return g * (0.86 + 0.26 * shade + (row == 0.0 ? 0.08 : 0.0));",
  "}",
].join("\n");

/* Wind over the grass, as it looks from above: gusts sweep across in
 * patches ("cat's paws") a few tiles across, drawn out into streaks
 * along the wind, and where one passes the blades bend over and show
 * their paler undersides, shimmering. The wind blows one way, picked
 * anew on each load, at WIND_TILES_PER_SECOND, though the streaks swing
 * by up to WIND_SWING radians from place to place. Gusts are
 * GUST_CELLS per map period across; smaller ones run faster through
 * them, so the patches change as they go.
 *
 * Pressing on the map (see MAX_PUSHES in clouds.js) pushes the gusts out
 * from under the finger, as it pushes the clouds and the sea, and sends
 * ripples through the grass while held: rings RIPPLE_LENGTH world units
 * apart running out at RIPPLE_SPEED, dying away over RIPPLE_REACH. Once
 * the finger lifts the last ring runs on out and the rest settle. On a
 * ripple's crest the blades stand up, lighter; in its trough they lie
 * down, darker; leaning out, those on the sun's side catch it.
 *
 * All of it is laid on the ground where it is, hills and all (see
 * groundPoint() in water.js). */
var WIND_TILES_PER_SECOND = 0.4, WIND_SWING = 0.6, GUST_CELLS = 48;
var RIPPLE_LENGTH = 16, RIPPLE_SPEED = 24, RIPPLE_REACH = 40;

/* The uniform uGrassWind, picked anew on each load: how far the gusts
 * move per loop of loopSeconds, in gust cells, whole numbers so they
 * meet up across the map's edges after a loop, and the wind's direction. */
export function grassWind(period, loopSeconds) {
  var a = Math.random() * 2 * Math.PI, cell = period / GUST_CELLS;
  var cells = WIND_TILES_PER_SECOND * 16 * loopSeconds / cell;
  return [Math.round(cells * Math.cos(a)), Math.round(cells * Math.sin(a)), Math.cos(a), Math.sin(a)];
}

/* GLSL for the composite shader, after grassNoise() (GRASS_GLSL) and
 * the clouds' pushAt(): grassMoving(c, w, z, loop, period), the grass
 * colour c at world point w, z up, loop of the way through the loop. */
export var GRASS_MOTION_GLSL = [
  "uniform vec4 uGrassWind;",
  /* How the ripples from the pushes shade world point w at height z. A
   * push is centred under the finger, along the line of sight. */
  "float grassRipples(vec2 w, float z) {",
  "  float shade = 0.0;",
  "  for (int k = 0; k < uPushCount; k++) {",
  "    vec4 p = uPushes[k];",
  "    vec2 d = w - p.xy - (z - " + glslFloat(CLOUD_MIDDLE) + ") * 0.5;",
  "    float r = length(d), front = " + glslFloat(RIPPLE_SPEED) + " * p.z, tail = " + glslFloat(RIPPLE_SPEED) + " * p.w;",
  "    float there = (1.0 - smoothstep(front - 6.0, front, r)) * smoothstep(tail, tail + 6.0, r) * exp(-r / " + glslFloat(RIPPLE_REACH) + ") * max(1.0 - p.w / " + glslFloat(PUSH_LIFE) + ", 0.0);",
  "    float phase = 6.2831853 * (r - front) / " + glslFloat(RIPPLE_LENGTH) + ";",
  "    shade += there * (0.35 * sin(phase) + 0.2 * cos(phase) * dot(d / max(r, 1e-3), vec2(" + SUN_XY.map(glslFloat).join(", ") + ")));",
  "  }",
  "  return shade;",
  "}",
  /* How hard the wind gusts at world point w, 0 to 1. */
  "float grassGust(vec2 w, float loop, float period) {",
  "  float g = " + glslFloat(GUST_CELLS) + ";",
  "  vec2 q = w / period * g, drift = uGrassWind.xy * loop;",
  /* The streaks' way: the wind's, swung slowly from place to place. */
  "  float swing = " + glslFloat(WIND_SWING) + " * grassNoise(q / 6.0, g / 6.0);",
  "  vec2 along = mat2(cos(swing), sin(swing), -sin(swing), cos(swing)) * uGrassWind.zw;",
  /* Gusts, smeared along the wind into streaks. */
  "  float gust = 0.0;",
  "  for (int k = 0; k < 4; k++) gust += grassNoise(q - drift - along * float(k) * 0.3, g);",
  "  gust *= 0.4;",
  /* Smaller gusts, half the size, running half as fast again. */
  "  gust += 0.35 * grassNoise(q * 2.0 - drift * 3.0, g * 2.0);",
  "  return smoothstep(0.05, 0.55, gust);",
  "}",
  "vec3 grassMoving(vec3 c, vec2 w, float z, float loop, float period) {",
  "  float pressed = 0.0, ripples = 0.0;",
  "  if (uPushCount > 0) {",
  "    vec2 moved = pushAt(w, z, pressed);",
  "    pressed = smoothstep(0.05, 0.6, pressed);",
  "    ripples = grassRipples(w, z);",
  "    w -= moved;",
  "  }",
  "  float gust = grassGust(w, loop, period) * (1.0 - pressed);",
  /* The blades flutter where the gust has them: a fine shimmer running
   * with the wind. */
  "  float g = " + glslFloat(GUST_CELLS * 12) + ";",
  "  float flutter = grassNoise(w / period * g - uGrassWind.xy * loop * 18.0, g);",
  "  float bent = gust * (0.75 + 0.6 * flutter);",
  "  c *= 1.0 + 0.16 * bent;",
  "  c = mix(c, c * vec3(1.06, 1.06, 0.86), 0.55 * bent);",
  "  return c * (1.0 + ripples);",
  "}",
].join("\n");
