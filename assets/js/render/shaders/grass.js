/*
 * The grass's GLSL: its surface, the hills lit smoothly, and what moves
 * it and the trees: gusts of wind, and ripples from a press.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { EFFECT_GRASS, EFFECT_HILLS } from "../../page/settings.js";
import { mapCells } from "../../world/map.js";
import { LAND_LEVEL, LAND_LIFT, LAND_SLOPE } from "../../world/land.js";
import { MAX_PUSHES, PUSH_LIFE } from "./clouds.js";
import { glsl, glslConsts, glslFloat } from "./source.js";

/* The colours of the OpenGFX grass sprites, which the rough land, rocks
 * and shore sprites have grass in too. In the terrain atlas the shader
 * draws with, grass colour i becomes (255, i + 1, 200), a colour no
 * OpenGFX sprite uses, so the shader finds grass and knows its colour. */
export const GRASS_COLOURS = [
  [64, 112, 12], [32, 80, 4], [48, 96, 4], [60, 88, 48], [44, 68, 32], [84, 132, 20], [16, 64, 0],
  [80, 104, 60], [32, 72, 44], [96, 92, 28], [16, 52, 24], [120, 120, 64], [8, 52, 0], [104, 148, 28],
  [80, 76, 20], [92, 156, 52], [104, 124, 76], [48, 44, 4], [64, 60, 12], [56, 96, 72], [32, 24, 0],
  [128, 168, 44], [96, 60, 8], [128, 148, 92], [108, 176, 64],
];
export const MARK_R = 255, MARK_B = 200;
/* On the plain grass tiles, and beside tracks and roads, it is (255,
 * PLAIN + i + 1, 200): the same picture on every tile makes a grid of
 * its dots and blotches, so the shader paints that grass itself, in
 * PLAIN_MIX, OpenGFX's level tile's colours as often as it has them,
 * each PLAIN_CONTRAST as far from their mean. */
export const PLAIN = 32;
const PLAIN_CONTRAST = 0.6;
const PLAIN_MIX = [[60, 88, 48, 5], [48, 96, 4, 4], [44, 68, 32, 3], [32, 80, 4, 2], [64, 112, 12, 1], [32, 72, 44, 1]]
  .flatMap(([r, g, b, times]) => Array(times).fill([r, g, b]));
const PLAIN_MEAN = [0, 1, 2].map((k) => PLAIN_MIX.reduce((sum, c) => sum + c[k] / PLAIN_MIX.length, 0));
/* The ground's alpha where a crop grows (world/fields.js), for GRASS_SHADER
 * to light it as the hills are. */
export const CROP_ALPHA = 0.6;

/* Lush and dry patches two to six tiles across, and tufts two world units
 * (an eighth of a tile) apart, as cells per map period, so they repeat
 * with the map (mapCells() in map.js). Blades are BLADE_PX sprite pixels
 * tall, in columns that sway by up to BLADE_BEND pixels over
 * BEND_CELLS, or they look woven. */
const PATCH_CELLS = [mapCells(21), mapCells(61)];
/* The tufts' cells are turned by a slope of 1 in 2 against the tiles, or
 * they line up with them, eight to a side, as stripes; that makes them
 * 2.24 times as small as TUFT_CELLS says. */
const TUFT_CELLS = mapCells(454);
const BLADE_PX = 3, BLADE_BEND = 5;
const BEND_CELLS = mapCells(508);
/* The sun, as in the sea shader (sea.js): across the ground, toward it. */
const SUN_XY = [-0.3009, -0.9537];

function vec3(c) { return `vec3(${c.map((v) => glslFloat(v / 255)).join(", ")})`; }

/* GLSL for the grass shader: isGrass(c) for a ground colour c (0 to 1),
 * grassColour(c) for the OpenGFX colour of grass c, and grass(base, at,
 * w, period) for that grass with its surface at the sprite pixel `at`
 * from the map origin, over world point w. */
export const GRASS_GLSL = glsl`${glslConsts({ BEND_CELLS, BLADE_BEND, BLADE_PX, MARK_B, MARK_R, PATCH_CELLS, PLAIN, PLAIN_CONTRAST, TUFT_CELLS }, { EFFECT_GRASS })}
const vec3 GRASS[${GRASS_COLOURS.length}] = vec3[](${GRASS_COLOURS.map(vec3).join(", ")});
const vec3 PLAIN_MIX[${PLAIN_MIX.length}] = vec3[](${PLAIN_MIX.map(vec3).join(", ")});
bool isGrass(vec3 c) {
  vec3 b = floor(c * 255.0 + 0.5);
  float i = b.g > PLAIN ? b.g - PLAIN : b.g;
  return b.r == MARK_R && b.b == MARK_B && i >= 1.0 && i <= ${glslFloat(GRASS_COLOURS.length)};
}
bool isPlain(vec3 c) { return c.g * 255.0 > PLAIN + 0.5; }
uint grassHash(uvec2 v) {
  uint h = v.x * 1664525u ^ v.y * 22695477u;
  h = h * 747796405u + 2891336453u;
  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13;
  return h;
}
/* A key for the sprite pixel at, the same on every copy of the map: the
 * copies are 4 periods apart in both. */
uvec2 grassKey(vec2 at, float period) {
  return uvec2(mod(4.0 * groundUnder(at, 0.0), 4.0 * period));
}
float grassRandom(uvec2 key, uint salt) {
  return float(grassHash(key + uvec2(salt, salt * 7u)) & 65535u) / 65536.0;
}
/* Gradient noise at p, in cells, repeating every n cells. */
float grassNoise(vec2 p, float n) {
  vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
  float v[4];
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k & 1, k >> 1);
    float a = float(grassHash(uvec2(mod(i + o, n))) & 65535u) * (6.2831853 / 65536.0);
    v[k] = dot(vec2(cos(a), sin(a)), f - o);
  }
  return mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y) * 1.4;
}
/* Worley noise at p, in cells, repeating every n cells: the distance
 * to the nearest random point and to the next nearest, and the way
 * from the nearest to p. */
vec4 grassCells(vec2 p, float n) {
  vec2 i = floor(p);
  float f1 = 9.0, f2 = 9.0;
  vec2 away = vec2(0.0);
  for (int k = 0; k < 9; k++) {
    vec2 o = vec2(k % 3 - 1, k / 3 - 1);
    uint h = grassHash(uvec2(mod(i + o, n)));
    vec2 r = p - (i + o + vec2(h & 65535u, h >> 16) / 65536.0);
    float d = length(r);
    if (d < f1) { f2 = f1; f1 = d; away = r; } else if (d < f2) f2 = d;
  }
  return vec4(f1, f2, away);
}
vec3 grassColour(vec3 c) {
  int i = int(floor(c.g * 255.0 + 0.5));
  return GRASS[(i > int(PLAIN) ? i - int(PLAIN) : i) - 1];
}
/* The plain grass at sprite pixel at, as if level. */
vec3 plainGrass(vec2 at, float period) {
  int i = int(grassRandom(grassKey(at, period), 5u) * ${glslFloat(PLAIN_MIX.length)});
  return mix(${vec3(PLAIN_MEAN)}, PLAIN_MIX[i], PLAIN_CONTRAST);
}
vec3 grass(vec3 base, vec2 at, vec2 w, float period) {
  if (!effect(EFFECT_GRASS)) return base;
  vec2 p = w / period;
  /* Lush, darker patches and dry, yellower ones. */
  float dryness = 0.6 * grassNoise(p * PATCH_CELLS.x, PATCH_CELLS.x)
                + 0.4 * grassNoise(p * PATCH_CELLS.y, PATCH_CELLS.y);
  vec3 g = base * mix(vec3(0.86, 1.02, 0.84), vec3(1.16, 1.08, 0.72), smoothstep(-0.35, 0.35, dryness));
  /* Tufts, lying flat on the ground: lit on the side toward the sun,
   * in shadow in the gaps between them. */
  vec4 tuft = grassCells(vec2(2.0 * p.x - p.y, p.x + 2.0 * p.y) * TUFT_CELLS, TUFT_CELLS);
  vec2 side = vec2(2.0 * tuft.z + tuft.w, 2.0 * tuft.w - tuft.z);
  float lit = dot(normalize(side + 1e-4), vec2(${SUN_XY.map(glslFloat).join(", ")})) * smoothstep(0.05, 0.6, tuft.x);
  float gap = smoothstep(0.0, 0.12, tuft.y - tuft.x);
  /* They and the blades are lost in the distance: uView.x of them is left. */
  g *= mix(0.95, (1.0 + 0.22 * lit) * mix(0.68, 1.0, gap), uView.x);
  /* Blades: strokes BLADE_PX tall, staggered by column, each its own
   * shade with a lighter tip. */
  float column = at.x + floor(BLADE_BEND * grassNoise(p * BEND_CELLS, BEND_CELLS) + 0.5);
  float stagger = floor(grassRandom(grassKey(vec2(column, 0.0), period), 3u) * BLADE_PX);
  float row = mod(at.y + stagger, BLADE_PX);
  float shade = grassRandom(grassKey(vec2(column, at.y - row), period), 1u);
  return g * mix(1.0, 0.86 + 0.26 * shade + (row == 0.0 ? 0.08 : 0.0), uView.x);
}`;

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
 * for the gradient of the smooth land there (generateLand() in
 * world/land.js), so the light turns gently over the hills and shows
 * every rise and dip. Smoothing flattens the hills, so that light is
 * HILL_CONTRAST times as far from flat ground's, in ratio; and HILL_TINT
 * of the sprites' tint for that gradient comes back, in ratio too. */
const HILL_RGB = [
  [[62.6, 103.6, 18.9], [32.6, 72.8, 14.6], [25.0, 68.4, 10.4]],
  [[68.5, 107.9, 18.6], [48.9, 86.2, 23.5], [30.0, 70.3, 13.8]],
  [[91.5, 119.8, 38.0], [85.4, 114.2, 34.9], [35.5, 80.3, 15.4]],
];
const HILL_SHADE = [[82.0, 54.3, 49.0], [86.3, 68.1, 52.0], [102.3, 96.8, 59.7]];
const HILL_CONTRAST = 1.6, HILL_TINT = 0.35;
/* Where a tile is halved along the north-south diagonal, a vertical fold
 * in its sprite, OpenGFX blends the two faces over a few pixel columns:
 * the column left of the fold is about a quarter of the way from the west
 * face's colour to the east face's, the fold's column half, the next nine
 * tenths. The faces' colours blend across the fold as well, over
 * FOLD_BLEND sprite pixels, or that column stands out as a line. */
const FOLD_BLEND = 3;

/* GLSL after a uPeriod uniform: the smooth land (world/land.js) over the
 * tiles' faces, for the shaders that draw the ground, given uHeight (each
 * tile corner's height in levels) and uLand (its points). landLift(w) is
 * how far it is above the face at world point w, landSlope(w) its
 * gradient there, and landPoint(at) the point of it, [x, y, z], under
 * point `at` from the map origin, in sprite pixels. */
export const LAND_GLSL = glsl`${glslConsts({ LAND_LEVEL, LAND_LIFT, LAND_SLOPE })}
uniform sampler2D uHeight;
uniform sampler2D uLand;
float hillCorner(vec2 c) {
  float n = uPeriod / 16.0;
  return floor(texelFetch(uHeight, ivec2(mod(c, n)), 0).r * 255.0 + 0.5) * 8.0;
}
/* The face OpenTTD draws at world point w: its height there and its
 * gradient. Tiles are halved along the north-south diagonal when the
 * north and south corners are level with each other, and the east
 * and west corners are not or are higher; else along east-west. */
vec3 hillFace(vec2 w) {
  vec2 t = floor(w / 16.0), f = w / 16.0 - t;
  float hn = hillCorner(t), hw = hillCorner(t + vec2(1.0, 0.0)), he = hillCorner(t + vec2(0.0, 1.0)), hs = hillCorner(t + 1.0);
  vec2 g;
  float z;
  if (hn == hs && (hw != he || hn < hw)) {
    g = f.x > f.y ? vec2(hw - hn, hs - hw) : vec2(hs - he, he - hn);
    z = hn + dot(g, f);
  } else if (f.x + f.y < 1.0) {
    g = vec2(hw - hn, he - hn);
    z = hn + dot(g, f);
  } else {
    g = vec2(hs - he, hs - hw);
    z = hs + dot(g, f - 1.0);
  }
  return vec3(z, g / 16.0);
}
vec3 landAt(vec2 w) { return texture(uLand, w / uPeriod + 0.5 / vec2(textureSize(uLand, 0))).rgb * 255.0 - LAND_LEVEL; }
float landLift(vec2 w) { return landAt(w).r / LAND_LIFT; }
vec2 landSlope(vec2 w) { return landAt(w).gb / LAND_SLOPE; }
/* Along the line of sight from where
 * it meets height 0 until it meets the land: the land rises less than a
 * unit a unit, so each step brings it closer. */
vec3 landPoint(vec2 at) {
  vec3 p = vec3(groundUnder(at, 0.0), 0.0);
  for (int i = 0; i < 8; i++) {
    p.z = hillFace(p.xy).x + landLift(p.xy);
    p.xy = groundUnder(at, p.z);
  }
  return p;
}
`;

/* GLSL for the grass shader, after LAND_GLSL and EFFECTS_GLSL:
 * hillTone(w, sprite), what each channel of level grass at world point w
 * is multiplied by to light it smoothly; divided by `sprite`, what
 * its sprite's is. Look at pixels' centres: a pixel's corner lies on the
 * edge between two faces along tile edges and folds, and the wrong
 * face's colour there shows as a line. */
export const HILL_GLSL = glsl`${glslConsts({ FOLD_BLEND, HILL_CONTRAST, HILL_TINT }, { EFFECT_HILLS })}
float hillShade(vec2 g) {
  vec2 a = clamp(g * 2.0 + 1.0, 0.0, 2.0), i = min(floor(a), 1.0), f = a - i;
  float s[9] = float[](${HILL_SHADE.flat().map(glslFloat).join(", ")});
  int k = int(i.x) * 3 + int(i.y);
  return mix(mix(s[k], s[k + 1], f.y), mix(s[k + 3], s[k + 4], f.y), f.x);
}
vec3 hillColour(vec2 g) {
  vec3 s[9] = vec3[](${HILL_RGB.flat().map((c) => `vec3(${c.map(glslFloat).join(", ")})`).join(", ")});
  vec2 a = clamp(g * 2.0 + 1.0, 0.0, 2.0), i = min(floor(a), 1.0), f = a - i;
  int k = int(i.x) * 3 + int(i.y);
  return mix(mix(s[k], s[k + 1], f.y), mix(s[k + 3], s[k + 4], f.y), f.x);
}
/* The mean colour of the sprite's face at world point w, face being
 * hillFace(w), blended across a north-south fold (see FOLD_BLEND). */
vec3 hillFaceColour(vec2 w, vec3 face) {
  vec2 t = floor(w / 16.0), f = w / 16.0 - t;
  float hn = hillCorner(t), hw = hillCorner(t + vec2(1.0, 0.0)), he = hillCorner(t + vec2(0.0, 1.0)), hs = hillCorner(t + 1.0);
  if (hn != hs || (hw == he && hn >= hw)) return hillColour(face.yz);
  /* Sprite pixels east of the fold; the fold's column is 0 to 1. */
  float u = 32.0 * (f.y - f.x);
  float k = clamp((u - 0.5) / FOLD_BLEND + 0.5, 0.0, 1.0);
  return mix(hillColour(vec2(hw - hn, hs - hw) / 16.0), hillColour(vec2(hs - he, he - hn) / 16.0), k);
}
/* What colour the hill at world point w makes what is drawn on it as
 * if level, and in 'sprite' what its own sprite has done of that. */
vec3 hillTone(vec2 w, out vec3 sprite) {
  sprite = vec3(1.0);
  if (!effect(EFFECT_HILLS)) return vec3(1.0);
  vec3 face = hillFace(w);
  vec2 g = landSlope(w);
  float shade = hillShade(g) / ${glslFloat(HILL_SHADE[1][1])};
  vec3 level = hillColour(vec2(0.0)), tint = pow(hillColour(g) / level / shade, vec3(HILL_TINT));
  sprite = hillFaceColour(w, face) / level;
  return pow(shade, HILL_CONTRAST) * tint;
}
`;

/* The wind, for the trees to sway in (see treeWind() in
 * land.js): soft, round gusts a few tiles across, each swelling
 * and fading where it is over GUST_SECONDS or so, all drifting slowly,
 * at WIND_TILES_PER_SECOND, a way picked anew on each load. Gusts are
 * GUST_CELLS per map period across; smaller ones, half the size, come
 * and go twice as fast among them. The grass does not show them.
 *
 * Pressing on the map (see MAX_PUSHES in clouds.js) sends ripples
 * through the grass while held: rings RIPPLE_LENGTH world units
 * apart running out at RIPPLE_SPEED, dying away over RIPPLE_REACH. Once
 * the finger lifts the last ring runs on out and the rest settle. Noise
 * bends the rings by up to about RIPPLE_WOBBLE units. Rises and falls
 * count RIPPLE_CLIMB times over, so the rings bunch up on slopes and
 * show the lie of the land. On a
 * ripple's crest the blades stand up, lighter; in its trough they lie
 * down, darker; leaning out, those on the sun's side catch it. Trees
 * rock with the rings too, toward the press and away (see treeSway() in
 * land.js).
 *
 * All of it is laid on the ground where it is, hills and all (see
 * groundPoint() in land.js). */
export const WIND_TILES_PER_SECOND = 0.15, GUST_SECONDS = 9, GUST_CELLS = mapCells(48);
const RIPPLE_LENGTH = 11.2, RIPPLE_SPEED = 16.8, RIPPLE_WOBBLE = 3.5, RIPPLE_CLIMB = 4;
export const RIPPLE_REACH = 28;

/* GLSL for the composite shader, after the sea's noise():
 * grassMoving(c, w, z, loop, period), the grass colour c at world point
 * w, z up, with a press's ripples; and grassGust(w, loop, period), the
 * wind for the trees, loop of the way through the loop. */
export const GRASS_MOTION_GLSL = glsl`${glslConsts({ GUST_CELLS, PUSH_LIFE, RIPPLE_CLIMB, RIPPLE_LENGTH, RIPPLE_REACH, RIPPLE_SPEED, RIPPLE_WOBBLE }, { MAX_PUSHES })}
uniform vec4 uGrassWind;
uniform vec4 uPushGround[${MAX_PUSHES}];
/* How the ripples from the pushes shade world point w at height z. A
 * push is held at CLOUD_MIDDLE up; its ripples spread from where the
 * line of sight from there meets the ground, uPushGround (worked out
 * once a frame by cloudPushes() in water.js), and run over the
 * ground's surface, so up and down hills they go as far in all. Noise bends the rings, as
 * the blades stand unevenly. 'lean' is how far the rings push across
 * the screen, to the right, for the trees. */
float grassRipples(vec2 w, float z, float period, out float lean) {
  float shade = 0.0;
  lean = 0.0;
  for (int k = 0; k < uPushCount; k++) {
    vec4 p = uPushes[k];
    vec3 c = uPushGround[k].xyz;
    vec3 d = vec3(w - c.xy, (z - c.z) * RIPPLE_CLIMB);
    vec2 q = w / period;
    float r = length(d) + RIPPLE_WOBBLE * (grassNoise(q * ${glslFloat(mapCells(64))}, ${glslFloat(mapCells(64))}) + 0.4 * grassNoise(q * ${glslFloat(mapCells(164))}, ${glslFloat(mapCells(164))})), front = RIPPLE_SPEED * p.z, tail = RIPPLE_SPEED * p.w;
    float there = (1.0 - smoothstep(front - 4.2, front, r)) * smoothstep(tail, tail + 4.2, r) * exp(-r / RIPPLE_REACH) * max(1.0 - p.w / PUSH_LIFE, 0.0);
    float phase = 6.2831853 * (r - front) / RIPPLE_LENGTH;
    shade += there * (0.35 * sin(phase) + 0.2 * cos(phase) * dot(d.xy / max(length(d.xy), 1e-3), vec2(${SUN_XY.map(glslFloat).join(", ")})));
    lean += there * sin(phase) * 0.5 * screenOf(vec3(d.xy, 0.0)).x / max(length(d.xy) * 1.4142136, 1e-3);
  }
  return shade;
}
/* How hard the wind gusts at world point w, 0 to 1: smooth noise in
 * space and time, repeating with the map and the loop. */
float grassGust(vec2 w, float loop, float period) {
  float g = GUST_CELLS, n = uGrassWind.z;
  vec2 q = w / period * g - uGrassWind.xy * loop;
  float gust = 0.7 * noise(vec3(q, loop * n), vec3(g, g, n)).x
             + 0.3 * noise(vec3(q * 2.0 + 7.0, loop * n * 2.0), vec3(g * 2.0, g * 2.0, n * 2.0)).x;
  return smoothstep(0.0, 0.5, gust);
}
vec3 grassMoving(vec3 c, vec2 w, float z, float loop, float period) {
  if (uPushCount == 0) return c;
  float lean;
  return c * (1.0 + grassRipples(w, z, period, lean));
}`;
