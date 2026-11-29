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
import { EFFECT_GRASS, EFFECT_HILLS, EFFECT_WIND } from "./settings.js";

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
/* The sun, as in the sea shader (water.js): across the ground, toward it. */
var SUN_XY = [-0.3009, -0.9537];

function glslFloat(v) { return Number.isInteger(v) ? v.toFixed(1) : String(v); }
function vec3(c) { return "vec3(" + c.map(function (v) { return glslFloat(v / 255); }).join(", ") + ")"; }

/* GLSL for the grass shader: isGrass(c) for a ground colour c (0 to 1),
 * grassColour(c) for the OpenGFX colour of grass c, and grass(base, at,
 * period) for that grass with its surface at the sprite pixel `at` from
 * the map origin. */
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
  "vec3 grass(vec3 base, vec2 at, float period) {",
  "  if (!effect(" + EFFECT_GRASS + ")) return base;",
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

/* Hills lit smoothly. Each OpenGFX slope sprite is lit as one flat face,
 * so hills look cut from facets with sharp angles between tiles. Every
 * face OpenTTD draws rises 0, 1 or 2 levels a tile across each axis, a
 * height gradient of -0.5, 0 or 0.5 world units a unit along x and y.
 * For the grass sprites' face with gradient (0.5 i - 0.5, 0.5 j - 0.5),
 * measured from OpenGFX, HILL_RGB[i][j] is its mean colour and
 * HILL_SHADE[i][j] its mean brightness. The sprites tint faces toward
 * the sun yellow and those away from it blue, so a grass pixel is first
 * brought back to flat grass, each channel by its face's mean over flat
 * grass's; then lit, keeping its hue, by the brightness from the table
 * for the gradient of the corner heights smoothed over HILL_REACH world
 * units on each side, so the light turns gently over the hills.
 * Smoothing flattens the hills, so that light is HILL_CONTRAST times as
 * far from flat ground's, in ratio; and HILL_TINT of the sprites' tint
 * for that gradient comes back, in ratio too. */
var HILL_RGB = [
  [[62.6, 103.6, 18.9], [32.6, 72.8, 14.6], [25.0, 68.4, 10.4]],
  [[68.5, 107.9, 18.6], [48.9, 86.2, 23.5], [30.0, 70.3, 13.8]],
  [[91.5, 119.8, 38.0], [85.4, 114.2, 34.9], [35.5, 80.3, 15.4]],
];
var HILL_SHADE = [[82.0, 54.3, 49.0], [86.3, 68.1, 52.0], [102.3, 96.8, 59.7]];
var HILL_REACH = 12, HILL_CONTRAST = 1.6, HILL_TINT = 0.35;

/* GLSL for the grass shader, given uHeight (each tile corner's height in
 * levels), uPeriod and EFFECTS_GLSL: hillLight(at), what each channel of the grass at
 * sprite pixel `at` from the map origin is multiplied by to light it
 * smoothly instead of as its sprite. */
export var HILL_GLSL = [
  "float hillShade(vec2 g) {",
  "  vec2 a = clamp(g * 2.0 + 1.0, 0.0, 2.0), i = min(floor(a), 1.0), f = a - i;",
  "  float s[9] = float[](" + [].concat.apply([], HILL_SHADE).map(glslFloat).join(", ") + ");",
  "  int k = int(i.x) * 3 + int(i.y);",
  "  return mix(mix(s[k], s[k + 1], f.y), mix(s[k + 3], s[k + 4], f.y), f.x);",
  "}",
  "vec3 hillColour(vec2 g) {",
  "  vec3 s[9] = vec3[](" + [].concat.apply([], HILL_RGB).map(function (c) { return "vec3(" + c.map(glslFloat).join(", ") + ")"; }).join(", ") + ");",
  "  vec2 a = clamp(g * 2.0 + 1.0, 0.0, 2.0), i = min(floor(a), 1.0), f = a - i;",
  "  int k = int(i.x) * 3 + int(i.y);",
  "  return mix(mix(s[k], s[k + 1], f.y), mix(s[k + 3], s[k + 4], f.y), f.x);",
  "}",
  "float hillCorner(vec2 c) {",
  "  float n = uPeriod / 16.0;",
  "  return floor(texelFetch(uHeight, ivec2(mod(c, n)), 0).r * 255.0 + 0.5) * 8.0;",
  "}",
  /* The face OpenTTD draws at world point w: its height there and its
   * gradient. Tiles are halved along the north-south diagonal when the
   * north and south corners are level with each other, and the east
   * and west corners are not or are higher; else along east-west. */
  "vec3 hillFace(vec2 w) {",
  "  vec2 t = floor(w / 16.0), f = w / 16.0 - t;",
  "  float hn = hillCorner(t), hw = hillCorner(t + vec2(1.0, 0.0)), he = hillCorner(t + vec2(0.0, 1.0)), hs = hillCorner(t + 1.0);",
  "  vec2 g;",
  "  float z;",
  "  if (hn == hs && (hw != he || hn < hw)) {",
  "    g = f.x > f.y ? vec2(hw - hn, hs - hw) : vec2(hs - he, he - hn);",
  "    z = hn + dot(g, f);",
  "  } else if (f.x + f.y < 1.0) {",
  "    g = vec2(hw - hn, he - hn);",
  "    z = hn + dot(g, f);",
  "  } else {",
  "    g = vec2(hs - he, hs - hw);",
  "    z = hs + dot(g, f - 1.0);",
  "  }",
  "  return vec3(z, g / 16.0);",
  "}",
  /* The corner heights between the corners, bilinearly. */
  "float hillHeight(vec2 w) {",
  "  vec2 t = floor(w / 16.0), f = w / 16.0 - t;",
  "  return mix(mix(hillCorner(t), hillCorner(t + vec2(1.0, 0.0)), f.x), mix(hillCorner(t + vec2(0.0, 1.0)), hillCorner(t + 1.0), f.x), f.y);",
  "}",
  "vec3 hillLight(vec2 at) {",
  "  if (!effect(" + EFFECT_HILLS + ")) return vec3(1.0);",
  /* Along the line of sight to the face it meets, as groundPoint() in
   * water.js does. */
  "  vec2 w = vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5;",
  "  vec3 face;",
  "  for (int i = 0; i < 6; i++) {",
  "    face = hillFace(w);",
  "    w = vec2(at.y + face.x - at.x * 0.5, at.y + face.x + at.x * 0.5) * 0.5;",
  "  }",
  "  face = hillFace(w);",
  "  float r = " + glslFloat(HILL_REACH) + ";",
  "  vec2 g = vec2(0.0);",
  "  for (int k = -1; k <= 1; k++) {",
  "    float o = float(k) * r * 0.5;",
  "    g.x += hillHeight(w + vec2(r, o)) - hillHeight(w - vec2(r, o));",
  "    g.y += hillHeight(w + vec2(o, r)) - hillHeight(w - vec2(o, r));",
  "  }",
  "  g /= 6.0 * r;",
  "  float shade = hillShade(g) / " + glslFloat(HILL_SHADE[1][1]) + ";",
  "  vec3 level = hillColour(vec2(0.0)), tint = pow(hillColour(g) / level / shade, vec3(" + glslFloat(HILL_TINT) + "));",
  "  return level / hillColour(face.yz) * pow(shade, " + glslFloat(HILL_CONTRAST) + ") * tint;",
  "}",
].join("\n");

/* Wind over the grass, as it looks from above: soft, round patches a
 * few tiles across where a gust bends the blades over to show their
 * paler undersides. Each swells and fades where it is over
 * GUST_SECONDS or so, and they all drift slowly, at
 * WIND_TILES_PER_SECOND, a way picked anew on each load. Gusts are
 * GUST_CELLS per map period across; smaller ones, half the size, come
 * and go twice as fast among them.
 *
 * Pressing on the map (see MAX_PUSHES in clouds.js) pushes the gusts out
 * from under the finger, as it pushes the clouds and the sea, and sends
 * ripples through the grass while held: rings RIPPLE_LENGTH world units
 * apart running out at RIPPLE_SPEED, dying away over RIPPLE_REACH. Once
 * the finger lifts the last ring runs on out and the rest settle. Noise
 * bends the rings by up to about RIPPLE_WOBBLE units. Rises and falls
 * count RIPPLE_CLIMB times over, so the rings bunch up on slopes and
 * show the lie of the land. On a
 * ripple's crest the blades stand up, lighter; in its trough they lie
 * down, darker; leaning out, those on the sun's side catch it. Trees
 * rock with the rings too, toward the press and away (see treeSway() in
 * water.js).
 *
 * All of it is laid on the ground where it is, hills and all (see
 * groundPoint() in water.js). */
var WIND_TILES_PER_SECOND = 0.15, GUST_SECONDS = 9, GUST_CELLS = 48;
var RIPPLE_LENGTH = 16, RIPPLE_SPEED = 24, RIPPLE_REACH = 40, RIPPLE_WOBBLE = 5, RIPPLE_CLIMB = 4;

/* The uniform uGrassWind, picked anew on each load: how far the gusts
 * drift per loop of loopSeconds, in gust cells, whole numbers so they
 * meet up across the map's edges after a loop; how many times they come
 * and go per loop, whole too; and 0. */
export function grassWind(period, loopSeconds) {
  var a = Math.random() * 2 * Math.PI, cell = period / GUST_CELLS;
  var cells = WIND_TILES_PER_SECOND * 16 * loopSeconds / cell;
  return [Math.round(cells * Math.cos(a)), Math.round(cells * Math.sin(a)), Math.round(loopSeconds / GUST_SECONDS), 0];
}

/* GLSL for the composite shader, after the sea's noise() and the
 * clouds' pushAt(): grassMoving(c, w, z, loop, period), the grass
 * colour c at world point w, z up, loop of the way through the loop. */
export var GRASS_MOTION_GLSL = [
  "uniform vec4 uGrassWind;",
  /* How the ripples from the pushes shade world point w at height z,
   * with heightAt() for the ground's height. A push is held at
   * CLOUD_MIDDLE up; its ripples spread from where the line of sight
   * from there meets the ground, and run over the ground's surface, so
   * up and down hills they go as far in all. Noise bends the rings, as
   * the blades stand unevenly. `lean` is how far the rings push across
   * the screen, to the right, for the trees. */
  "float grassRipples(vec2 w, float z, float period, out float lean) {",
  "  float shade = 0.0;",
  "  lean = 0.0;",
  "  for (int k = 0; k < uPushCount; k++) {",
  "    vec4 p = uPushes[k];",
  "    vec3 c = vec3(p.xy - " + glslFloat(CLOUD_MIDDLE / 2) + ", 0.0);",
  "    for (int i = 0; i < 5; i++) {",
  "      c.z = heightAt(c.xy);",
  "      c.xy = p.xy + (c.z - " + glslFloat(CLOUD_MIDDLE) + ") * 0.5;",
  "    }",
  "    vec3 d = vec3(w - c.xy, (z - c.z) * " + glslFloat(RIPPLE_CLIMB) + ");",
  "    vec2 q = w / period;",
  "    float r = length(d) + " + glslFloat(RIPPLE_WOBBLE) + " * (grassNoise(q * 90.0, 90.0) + 0.4 * grassNoise(q * 230.0, 230.0)), front = " + glslFloat(RIPPLE_SPEED) + " * p.z, tail = " + glslFloat(RIPPLE_SPEED) + " * p.w;",
  "    float there = (1.0 - smoothstep(front - 6.0, front, r)) * smoothstep(tail, tail + 6.0, r) * exp(-r / " + glslFloat(RIPPLE_REACH) + ") * max(1.0 - p.w / " + glslFloat(PUSH_LIFE) + ", 0.0);",
  "    float phase = 6.2831853 * (r - front) / " + glslFloat(RIPPLE_LENGTH) + ";",
  "    shade += there * (0.35 * sin(phase) + 0.2 * cos(phase) * dot(d.xy / max(length(d.xy), 1e-3), vec2(" + SUN_XY.map(glslFloat).join(", ") + ")));",
  "    lean += there * sin(phase) * (d.y - d.x) / max(length(d.xy) * 1.4142136, 1e-3);",
  "  }",
  "  return shade;",
  "}",
  /* How hard the wind gusts at world point w, 0 to 1: smooth noise in
   * space and time, repeating with the map and the loop. */
  "float grassGust(vec2 w, float loop, float period) {",
  "  float g = " + glslFloat(GUST_CELLS) + ", n = uGrassWind.z;",
  "  vec2 q = w / period * g - uGrassWind.xy * loop;",
  "  float gust = 0.7 * noise(vec3(q, loop * n), vec3(g, g, n)).x",
  "             + 0.3 * noise(vec3(q * 2.0 + 7.0, loop * n * 2.0), vec3(g * 2.0, g * 2.0, n * 2.0)).x;",
  "  return smoothstep(0.0, 0.5, gust);",
  "}",
  "vec3 grassMoving(vec3 c, vec2 w, float z, float loop, float period) {",
  "  if (!effect(" + EFFECT_WIND + ")) return c;",
  "  float pressed = 0.0, ripples = 0.0;",
  "  if (uPushCount > 0) {",
  "    vec2 moved = pushAt(w, z, pressed);",
  "    pressed = smoothstep(0.05, 0.6, pressed);",
  "    float lean;",
  "    ripples = grassRipples(w, z, period, lean);",
  "    w -= moved;",
  "  }",
  "  float bent = grassGust(w, loop, period) * (1.0 - pressed);",
  "  c *= 1.0 + 0.14 * bent;",
  "  c = mix(c, c * vec3(1.06, 1.06, 0.86), 0.5 * bent);",
  "  return c * (1.0 + ripples);",
  "}",
].join("\n");
