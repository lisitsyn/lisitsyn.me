/*
 * The ground, drawn by WebGL 2 where it works: the ground sprites, trees
 * and buildings from a list of them on the GPU, the grass with a surface
 * (grass.js), the shadows of the clouds (clouds.js) on all of it, and
 * the sea, drawn by a pixel shader instead of sprites: deep water
 * darkens away from the shore, swell and ripples move across it, it
 * reflects the sky and glitters in the sun, light plays on the sand in
 * the shallows, and surf breaks along the coast.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_ROLL, ATLAS_STOPS, ATLAS_TERRAIN, ATLAS_TOWN, ATLAS_TREES, CELL_H, ROW_WATER } from "./map.js";
import { CLOUD_GLOSS, CLOUD_GLSL, CLOUD_MIDDLE, CLOUD_SHADE, MAX_PUSHES, PUSH_LIFE, cloudDrift, cloudKeys, cloudWind, makeClouds, setSky } from "./clouds.js";
import { BEACH_GLSL, BEACH_REACH, SWASH_GLSL, coastShaders, markBeach } from "./beach.js";
import { GRASS_GLSL, GRASS_MOTION_GLSL, HILL_GLSL, grassWind, markGrass } from "./grass.js";
import { P3_GLSL, glslFloat, makeTexture, program, useDisplayP3 } from "./gl.js";
import { mark } from "./profile.js";
import { makeRandom } from "./random.js";
import { BALL_LIGHT, BALL_RADIUS } from "./swissroll.js";
import { EFFECTS_GLSL, EFFECT_REFLECTIONS, EFFECT_TREES, EFFECT_WAVES, SHOW_SHIPS, SHOW_TREES, effectsOn, isOn } from "./settings.js";

export var waterMethods = {};

/* The colours of water in the OpenGFX sea and shore sprites: the sea
 * (palette entries 217-221) and the wash along the shore. Only where
 * these are does the sea get drawn. */
var WATER_COLOURS = [[32, 68, 112], [36, 72, 116], [40, 76, 120], [44, 80, 124], [48, 84, 128], [68, 96, 140], [72, 100, 144], [100, 132, 168]];
/* What water becomes in the terrain atlas: MARK for the shader to find, a
 * colour no OpenGFX sprite uses; or, with reduced motion or without
 * WebGL 2, still water of one colour. */
var MARK = [255, 0, 200];
var STILL_WATER = [34, 52, 58];

/* The terrain atlas with water's colours in the water row replaced by colour. */
function recolouredAtlas(atlas, colour) {
  var w = atlas.width, top = ROW_WATER * CELL_H, key = {};
  WATER_COLOURS.forEach(function (c) { key[(c[0] << 16) | (c[1] << 8) | c[2]] = true; });
  var c = document.createElement("canvas");
  c.width = w;
  c.height = atlas.height;
  var ctx = c.getContext("2d");
  ctx.drawImage(atlas, 0, 0);
  var img = ctx.getImageData(0, top, w, CELL_H), d = img.data;
  for (var p = 0; p < d.length; p += 4) {
    if (!key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]] || d[p + 3] === 0) continue;
    d[p] = colour[0];
    d[p + 1] = colour[1];
    d[p + 2] = colour[2];
  }
  ctx.putImageData(img, 0, top);
  return c;
}

/* --- What the shader is given ---------------------------------------- */

/* Everything moving repeats every LOOP_SECONDS and fits a whole number of
 * times across the map (Viewport.prototype.period()), so time can wrap
 * round and every copy of the map looks the same. */
var LOOP_SECONDS = 270;

/* The swell (surfAt()): how far out it runs in parallel to the shore, in
 * tiles; how fast its phase grows out to sea, which puts crests about
 * half a tile apart at the shore and two tiles apart four tiles out; and
 * how steep and sharp its waves are. */
/* How much the sea's tones above SEA_PIVOT are stretched toward white
 * (see the sea shader's end). */
var SEA_HIGHLIGHTS = 1.8, SEA_PIVOT = 0.28;
var SWELL_TILES = 5;
var SWELL_K = 13;
var SWELL_SLOPE = 0.16;
var SWELL_SHARPNESS = 1.5;

/* How far from land the sea gets deep, in tiles. */
var DEPTH_TILES = 8;

/* Distance from each sea tile's middle to the nearest middle of a tile
 * with land on it, the map wrapping round, as 0 (at land) to 255
 * (DEPTH_TILES or more), one byte per tile. */
function depthField(world) {
  var n = world.size - 1, R = DEPTH_TILES, offsets = [], out = new Uint8Array(n * n);
  for (var dy = -R; dy <= R; dy++) {
    for (var dx = -R; dx <= R; dx++) {
      var d = Math.hypot(dx, dy);
      if (d <= R) offsets.push([dx, dy, d]);
    }
  }
  offsets.sort(function (a, b) { return a[2] - b[2]; });
  function wrap(v) { return v - Math.floor(v / n) * n; }
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      var best = 0;
      if (world.isSea(x, y)) {
        best = R;
        for (var i = 0; i < offsets.length; i++) {
          var o = offsets[i];
          if (!world.isSea(wrap(x + o[0]), wrap(y + o[1]))) { best = o[2]; break; }
        }
      }
      out[x + y * n] = Math.round(best / R * 255);
    }
  }
  return out;
}

/* The wind, which the swell, the sun's glitter and the foam follow: its
 * direction in radians from world x, and its speed in m/s, a fresh
 * North Sea breeze. A tile is about METRES_PER_TILE across. */
var WIND_ANGLE = 0.4, WIND_SPEED = 9, METRES_PER_TILE = 25;

/* The waves: Tessendorf's FFT ocean ("Simulating Ocean Water", 2001).
 * Rather than a few waves, which the eye soon sees repeat, the sea is
 * tens of thousands of them, drawn at random from the Phillips spectrum
 * of a sea raised by WIND_SPEED, each running at its deep-water speed
 * sqrt(GRAVITY * wave number); an inverse FFT on the GPU adds them up into
 * the surface's slopes and height each time the sea is drawn.
 *
 * Two CASCADES of different sizes, a third and a thirteenth of the map
 * across, share the shortest waves. Both fit a whole number of times
 * across the map, so the sea still wraps round with it, and neither size
 * divides the other, so the two never line up again before the map
 * itself repeats. Each wave's speed is rounded to a whole number of
 * cycles per loop, so the sea's motion loops too. */
var GRAVITY = 2.75;
var CASCADES = [{ repeats: 3, n: 256 }, { repeats: 13, n: 128 }];
/* Waves shorter than this, in world units, are shared between the cascades. */
var SHARED_WAVES = 20;
/* How much slope variance the waves drawn have; Cox and Munk's is about
 * 0.049 at this wind, the rest being in waves too short to draw. */
var DRAWN_SLOPE_VARIANCE = 0.02;
var UNITS_PER_METRE = 16 / METRES_PER_TILE;

/* Tessendorf's Phillips spectrum for a wave vector (kx, ky) of length k:
 * energy peaking at waves about seven times V^2 / g long, running mostly
 * with the wind and little against it. */
function phillips(kx, ky, k) {
  var g = 9.81 * UNITS_PER_METRE, v = WIND_SPEED * UNITS_PER_METRE, L = v * v / g;
  var along = (kx * Math.cos(WIND_ANGLE) + ky * Math.sin(WIND_ANGLE)) / k;
  var p = Math.exp(-1 / (k * L * k * L)) / Math.pow(k, 4) * Math.pow(along, 4);
  return along < 0 ? p * 0.07 : p;
}

/* The share of a wave `length` world units long that cascade i draws. */
function cascadeShare(i, length, period) {
  var shortest = 2 * period / CASCADES[0].repeats / CASCADES[0].n;
  if (i === 0) return length >= SHARED_WAVES ? 1 : 0.5;
  if (length >= SHARED_WAVES) return 0;
  return length >= shortest ? 0.5 : 1;
}

/* Each cascade's starting amplitudes h0(k) as complex numbers, scaled
 * together so the waves have DRAWN_SLOPE_VARIANCE of slope variance. Per
 * texel: h0(k), then the conjugate of h0(-k), which together keep the
 * surface real. */
function initialSpectra(period) {
  var rnd = makeRandom(2001);
  function gaussian() {
    var u = (rnd.range(1 << 24) + 1) / ((1 << 24) + 1), v = rnd.range(1 << 24) / (1 << 24);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  var variance = 0;
  var spectra = CASCADES.map(function (c, index) {
    var n = c.n, size = period / c.repeats, re = new Float32Array(n * n), im = new Float32Array(n * n);
    for (var j = 0; j < n; j++) {
      for (var i = 0; i < n; i++) {
        var kx = 2 * Math.PI * (i < n / 2 ? i : i - n) / size, ky = 2 * Math.PI * (j < n / 2 ? j : j - n) / size;
        var k = Math.hypot(kx, ky), t = i + j * n;
        if (!k) continue;
        var a = Math.sqrt(phillips(kx, ky, k) * cascadeShare(index, 2 * Math.PI / k, period) / 2);
        re[t] = gaussian() * a;
        im[t] = gaussian() * a;
        variance += 2 * k * k * (re[t] * re[t] + im[t] * im[t]);
      }
    }
    return { n: n, re: re, im: im };
  });
  var scale = Math.sqrt(DRAWN_SLOPE_VARIANCE / variance);
  return spectra.map(function (s) {
    var n = s.n, out = new Float32Array(n * n * 4);
    for (var j = 0; j < n; j++) {
      for (var i = 0; i < n; i++) {
        var t = i + j * n, mt = (n - i) % n + ((n - j) % n) * n;
        out.set([s.re[t] * scale, s.im[t] * scale, s.re[mt] * scale, -s.im[mt] * scale], t * 4);
      }
    }
    return out;
  });
}

/* The spectrum at the loop's point uLoop (0 to 1): h(k) = h0(k) e^(iwt) +
 * conj(h0(-k)) e^(-iwt). Out: the x and y slopes, i kx h and i ky h,
 * packed as one complex number (their transforms are real), and h. */
var SPECTRUM_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uH0;",
  "uniform float uN;",
  "uniform float uSize;",
  "uniform float uLoop;",
  "out vec4 outColor;",
  "const float TAU = 6.28318530718;",
  "vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }",
  "void main() {",
  "  ivec2 at = ivec2(gl_FragCoord.xy);",
  "  vec2 m = vec2(at) - uN * step(uN * 0.5, vec2(at));",
  "  vec2 k = TAU * m / uSize;",
  "  float cycles = floor(sqrt(" + GRAVITY.toFixed(2) + " * length(k)) * " + LOOP_SECONDS.toFixed(1) + " / TAU + 0.5);",
  "  float phase = TAU * fract(cycles * uLoop);",
  "  vec2 e = vec2(cos(phase), sin(phase));",
  "  vec4 h0 = texelFetch(uH0, at, 0);",
  "  vec2 h = cmul(h0.xy, e) + cmul(h0.zw, vec2(e.x, -e.y));",
  "  vec2 ih = vec2(-h.y, h.x);",
  "  outColor = vec4(k.x * ih - k.y * h, h);",
  "}",
].join("\n");

/* One stage of an inverse Stockham FFT along x (uAxis 1) or y (uAxis 0),
 * on two complex sequences at once, as in David Li's WebGL ocean: stage
 * sizes uSub = 2, 4 ... uN, in and out in natural order. */
var FFT_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uInput;",
  "uniform float uN;",
  "uniform float uSub;",
  "uniform float uAxis;",
  "out vec4 outColor;",
  "const float TAU = 6.28318530718;",
  "vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }",
  "void main() {",
  "  vec2 at = floor(gl_FragCoord.xy);",
  "  float index = mix(at.y, at.x, uAxis), halfSub = uSub * 0.5;",
  "  float even = floor(index / uSub) * halfSub + mod(index, halfSub);",
  "  ivec2 ea = uAxis > 0.5 ? ivec2(even, at.y) : ivec2(at.x, even);",
  "  ivec2 oa = uAxis > 0.5 ? ivec2(even + uN * 0.5, at.y) : ivec2(at.x, even + uN * 0.5);",
  "  vec4 e = texelFetch(uInput, ea, 0), o = texelFetch(uInput, oa, 0);",
  "  float arg = TAU * index / uSub;",
  "  vec2 t = vec2(cos(arg), sin(arg));",
  "  outColor = vec4(e.xy + cmul(t, o.xy), e.zw + cmul(t, o.zw));",
  "}",
].join("\n");

/* Cox and Munk's sea surface slope variances from sun glitter photographed
 * from aircraft (1954): upwind and crosswind, at WIND_SPEED. The waves
 * drawn make DRAWN_SLOPE_VARIANCE of that; the rest, in waves too short
 * to draw, spreads the sun's glitter. */
function unresolvedSlopes() {
  var up = 3.16e-3 * WIND_SPEED, cross = 0.003 + 1.92e-3 * WIND_SPEED, rest = 1 - DRAWN_SLOPE_VARIANCE / (up + cross);
  return [up * rest, cross * rest];
}

/* Noise: octaves of gradient noise computed in the shader, in x, y and
 * time, which focus light on the seabed (caustics) and tear the foam:
 * per octave, its cells across the map and its cells per loop in time
 * (how fast it changes). Whole numbers of cells, so the noise repeats
 * with the map and the loop. */
var RIPPLE_OCTAVES = [[256, 70], [512, 110], [1024, 170]];

/* --- The shader ------------------------------------------------------ */

/* Is colour c (0 to 1) the MARK the ground is drawn with where water is? */
var MARK_TEST = [
  "bool isWater(vec3 c) {",
  "  return all(lessThan(abs(floor(c * 255.0 + 0.5) - vec3(" + MARK.map(function (v) { return v.toFixed(1); }).join(", ") + ")), vec3(0.5)));",
  "}",
].join("\n");

/* Gradient noise for the sea and the swash on the beaches: ripple(uv, o)
 * is octave o of the ripples at map point uv, moving with uLoop, which
 * the shader declares. */
var NOISE_GLSL = [
  /* A random gradient for lattice point c, repeating every n cells. */
  "vec3 gradientAt(vec3 c, vec3 n) {",
  "  uvec3 v = uvec3(mod(c, n)) * 1664525u + 1013904223u;",
  "  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;",
  "  v ^= v >> 16u;",
  "  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;",
  "  return vec3(v & 1023u) / 511.5 - 1.0;",
  "}",
  /* Gradient noise repeating every n cells, with its derivatives in x
   * and y (Inigo Quilez's analytic form): (value, d/dx, d/dy). */
  "vec3 noise(vec3 p, vec3 n) {",
  "  vec3 i = floor(p), f = fract(p);",
  "  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);",
  "  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);",
  "  vec3 ga = gradientAt(i, n), gb = gradientAt(i + vec3(1, 0, 0), n), gc = gradientAt(i + vec3(0, 1, 0), n), gd = gradientAt(i + vec3(1, 1, 0), n);",
  "  vec3 ge = gradientAt(i + vec3(0, 0, 1), n), gf = gradientAt(i + vec3(1, 0, 1), n), gg = gradientAt(i + vec3(0, 1, 1), n), gh = gradientAt(i + vec3(1, 1, 1), n);",
  "  float va = dot(ga, f), vb = dot(gb, f - vec3(1, 0, 0)), vc = dot(gc, f - vec3(0, 1, 0)), vd = dot(gd, f - vec3(1, 1, 0));",
  "  float ve = dot(ge, f - vec3(0, 0, 1)), vf = dot(gf, f - vec3(1, 0, 1)), vg = dot(gg, f - vec3(0, 1, 1)), vh = dot(gh, f - vec3(1, 1, 1));",
  "  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.z * (ve - va) + u.x * u.y * (va - vb - vc + vd) + u.y * u.z * (va - vc - ve + vg) + u.z * u.x * (va - vb - ve + vf) + u.x * u.y * u.z * (-va + vb + vc - vd + ve - vf - vg + vh);",
  "  vec3 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga) + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf) + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)",
  "    + du * (vec3(vb - va, vc - va, ve - va) + u.yzx * vec3(va - vb - vc + vd, va - vc - ve + vg, va - vb - ve + vf) + u.zxy * vec3(va - vb - ve + vf, va - vb - vc + vd, va - vc - ve + vg) + u.yzx * u.zxy * (-va + vb + vc - vd + ve - vf - vg + vh));",
  "  return vec3(v, d.xy);",
  "}",
  /* Octave o of the ripples at map point uv. */
  "vec3 ripple(vec2 uv, vec3 o) {",
  "  vec3 n = vec3(o.x, o.x, o.y);",
  "  return noise(vec3(uv * o.x, uLoop * o.y), n);",
  "}",
  /* The phase of the swell `tiles` from the shore at map point uv, for
   * uSurf, which the shader declares, going up a turn per wave: crests,
   * where it is a whole number of turns, run in to the shore parallel to
   * it, closing up and slowing as the water gets shallow (their spacing
   * goes as the square root of the distance out, as shallow-water waves'
   * speed goes as the square root of the depth), bent by a slow noise. */
  "float surfAt(float tiles, vec2 uv) {",
  "  return " + glslFloat(SWELL_K) + " * sqrt(tiles + 0.3) + uSurf + ripple(uv, vec3(40.0, 12.0, 0.0)).x * 6.0;",
  "}",
].join("\n");

var GRASS_ALPHA = 254 / 255;

/* The ground is drawn at one pixel per sprite pixel, as sprites are
 * scaled by whole pixels and sampled nearest, so each sprite pixel is a
 * block of uScale by uScale screen pixels that are all the same: the
 * ground, the distances to the water and the grass are worked out once
 * per block, not once per screen pixel. Ground pixel (i, j) is the block
 * whose top left is at screen (gridX + (i - 1) scale, gridY + (j - 1)
 * scale), where grid is the map origin modulo the scale, so the blocks
 * line up with the sprites (lowGround() in the renderers). groundUV(q)
 * is where the ground texture has screen point q. */
var GROUND_GLSL = [
  "uniform vec4 uGroundGrid;",
  "uniform vec2 uGroundSize;",
  "vec2 groundUV(vec2 q) { return (floor((q - uGroundGrid.xy) / uGroundGrid.z) + 1.5) / uGroundSize; }",
].join("\n");

/* The vehicles' images (see vehicleSprites() in viewport.js), but the
 * rail atlas's, which the GPU has, stacked in one canvas for it, in
 * `pack` as { images, y, canvas }: made anew when `vehicles` bring one
 * it has not got, as the images load one by one; returns whether it was. */
function packVehicles(pack, vehicles, rail) {
  var images = pack.images || (pack.images = []), added = false;
  vehicles.forEach(function (v) {
    if (!v.e) return;
    var img = v.e[0];
    if (img === rail || images.indexOf(img) >= 0) return;
    images.push(img);
    added = true;
  });
  if (!added) return false;
  var w = 1, h = 0;
  pack.y = images.map(function (img) {
    var y = h;
    h += img.height;
    w = Math.max(w, img.width);
    return y;
  });
  var c = pack.canvas || (pack.canvas = document.createElement("canvas"));
  c.width = w;
  c.height = Math.max(h, 1);
  var ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  images.forEach(function (img, i) { ctx.drawImage(img, 0, pack.y[i]); });
  return true;
}

/* `vehicles` as instances for VEHICLE_SHADER into `data`: their places in
 * `pack` or the rail atlas, and on the land's layer, whose pixel i covers
 * canvas pixels from phase + (i - 1) * scale (see COMPOSITE_SHADER).
 * Returns how many, and how many come before the Swiss roll's entry
 * (rollEntry() in swissroll.js), which BALL_SHADER draws in between. */
function vehicleInstances(pack, vehicles, rail, phase, scale, data) {
  var n = 0, split = -1;
  vehicles.forEach(function (v) {
    if (v.roll) {
      split = n;
      return;
    }
    var e = v.e, onRail = e[0] === rail, sy = e[2] + (onRail ? 0 : pack.y[pack.images.indexOf(e[0])]);
    var kind = v.glow ? GLOW : v.shadow ? SHADOW : onRail ? 1 : 0;
    data.set([e[1], sy, e[3], e[4], (e[5] - phase[0]) / scale + 1, (e[6] - phase[1]) / scale + 1, e[7] / scale, e[8] / scale,
      kind, v.glow || v.shadow || v.over ? OVER_ALL : v.tx + v.ty + ORDER_BASE], n * VEHICLE_FIELDS);
    n++;
  });
  return { count: n, split: split < 0 ? n : split, roll: split >= 0 };
}

/* The ships' reflections (shipReflectionSprites() in ships.js), each
 * [image, x, y] in sprite pixels from the canvas's corner, as instances
 * for REFLECTION_SHADER into `data`, onto the reflection layer, which
 * starts `border` sprite pixels beyond the canvas; their images stacked
 * in `pack` (see packVehicles()). Returns how many. */
function reflectionInstances(pack, sprites, border, data) {
  sprites.forEach(function (p, i) {
    var img = p[0], sy = pack.y[pack.images.indexOf(img)];
    data.set([0, sy, img.width, img.height, p[1] + border, p[2] + border, img.width, img.height, 0, 0], i * VEHICLE_FIELDS);
  });
  return sprites.length;
}

/* The ground's size and grid (see GROUND_GLSL) for a canvas w by h with
 * the map's origin at `origin`, at scale `scale`; its anchor, the sprite
 * pixel from the map's origin that its first pixel is drawn for; and
 * at(o), the origin of a copy of the map whose origin is at canvas pixel
 * o, as ground pixels. The ground reaches GROUND_MARGIN sprite pixels or
 * more beyond the canvas on every side, and its anchor moves in steps of
 * GROUND_MARGIN, so a camera moving less than that draws from the same
 * ground: it is drawn again (the sprites, the coast and the grass) only
 * when the anchor moves, not on every frame of a drag. */
var GROUND_MARGIN = 128;
function lowGround(w, h, origin, scale) {
  var m = GROUND_MARGIN;
  var ax = Math.floor((-origin[0] / scale - m) / m) * m, ay = Math.floor((-origin[1] / scale - m) / m) * m;
  var gx = origin[0] + ax * scale, gy = origin[1] + ay * scale;
  return {
    w: Math.ceil(w / scale) + 2 * m + 2, h: Math.ceil(h / scale) + 2 * m + 2, grid: [gx, gy, scale, 0], anchor: [ax, ay],
    at: function (o) { return [(o[0] - gx) / scale + 1, (o[1] - gy) / scale + 1]; },
  };
}
/* Trees sway up to TREE_SWAY sprite pixels at their tops, back and
 * forth TREE_SWAYS times a loop (LOOP_SECONDS), every 3 seconds or so,
 * and their leaves flicker by up to TREE_SHIMMER. The ripples a press
 * sends through the grass (grassRipples() in grass.js) rock them up to
 * TREE_PUSH times as far again as they pass; in all they lean at most
 * TREE_LEAN times TREE_SWAY. */
var TREE_SWAY = 2, TREE_SWAYS = 90, TREE_SHIMMER = 0.12, TREE_PUSH = 2.5, TREE_LEAN = 2.5;
/* The Swiss roll (swissroll.js), drawn ball by ball into the vehicles'
 * layer (BALL_SHADER), marked there with alpha ROLL_MARK. In HDR the
 * composite shader makes its colours ROLL_VIVIDNESS times as saturated
 * and its light up to 1 + HDR_BOOST times as bright: ROLL_GLOW of that
 * everywhere, the rest growing with the square of its brightness, so
 * highlights shine most. */
var ROLL_MARK = 0.5, ROLL_VIVIDNESS = 1.3, ROLL_GLOW = 0.45;
/* The money text, drawn with the vehicles (see VEHICLE_SHADER): GLOW in
 * its instances, of order OVER_ALL so nothing covers it, and alpha
 * TEXT_MARK in their layer, for the composite shader to show it as
 * bright as HDR goes. Shadows of what flies (aircraft.js, helicopter.js)
 * are SHADOW in their instances, of order OVER_ALL too, and alpha
 * SHADOW_MARK in the layer: the composite and upscale shaders darken
 * the land and sea under them by SHADOW_DIM, as black at that alpha
 * would. */
var GLOW = 2, OVER_ALL = 65535, TEXT_MARK = 0.75, SHADOW = 3, SHADOW_MARK = 0.25, SHADOW_DIM = 0.25;

/* Grass, with its surface (grass.js), and beaches (beach.js), shaded
 * into a copy of the ground each time the ground is redrawn rather than
 * every frame, as they hold still; uCoast is how far each sprite pixel
 * is from the water (coastShaders()). Beach sand keeps that distance in
 * its alpha for the swash; grass has alpha GRASS_ALPHA, for the wind and
 * the pushes in the composite shader; everything else has alpha 1. The water's MARK
 * is left as it is. Rows are as in the ground canvas: row 0 at the top. */
var GRASS_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uGround;",
  "uniform sampler2D uCoast;",
  "uniform vec2 uSize;",
  "uniform vec2 uOrigin;",
  "uniform float uScale;",
  "uniform float uPeriod;",
  "uniform sampler2D uHeight;",
  "out vec4 fragColor;",
  EFFECTS_GLSL,
  GRASS_GLSL,
  HILL_GLSL,
  BEACH_GLSL,
  "void main() {",
  "  vec4 ground = texture(uGround, gl_FragCoord.xy / uSize);",
  "  bool grassy = isGrass(ground.rgb);",
  "  if (!grassy && !isSand(ground.rgb)) {",
  "    fragColor = vec4(ground.rgb, 1.0);",
  "    return;",
  "  }",
  "  vec2 at = floor((gl_FragCoord.xy - uOrigin) / uScale);",
  "  float d = texelFetch(uCoast, ivec2(gl_FragCoord.xy / uScale), 0).r * " + glslFloat(BEACH_REACH) + ";",
  "  fragColor = beach(grassy ? grass(grassColour(ground.rgb) * hillLight(at), at, uPeriod) : vec3(0.0), grassy, at, d, uPeriod);",
  "  if (grassy && fragColor.a == 1.0) fragColor.a = " + glslFloat(GRASS_ALPHA) + ";",
  "}",
].join("\n");

/* The land, from the ground with its grass and beaches shaded, moving in
 * the wind, under the clouds' shadows: at one pixel per sprite pixel, as
 * all of it is pixel art, into a target laid out like the canvas's
 * sprite pixels (see lowGround(): its pixel i covers canvas pixels from
 * uLowGrid.xy + (i - 1) * uSeaScale), rows top first; a quarter of the
 * work on a high-density screen, a ninth on a phone. The sea is left
 * clear, alpha 0, for UPSCALE_SHADER to put in. The swash runs up the
 * beaches here, in time with the surf (see the sea shader). */
var COMPOSITE_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uGround;",
  "uniform sampler2D uVehicleLayer;",
  "uniform vec2 uLowGrid;",
  "uniform float uSeaScale;",
  "uniform vec2 uOrigin;",
  "uniform float uPeriod;",
  "uniform float uLoop;",
  "uniform float uSurf;",
  "uniform sampler2D uClouds;",
  "uniform sampler2D uCloudsNext;",
  "uniform float uCloudBlend;",
  "uniform vec2 uCloudDrift;",
  "uniform bool uP3;",
  "out vec4 fragColor;",
  MARK_TEST,
  P3_GLSL,
  NOISE_GLSL,
  EFFECTS_GLSL,
  GRASS_GLSL,
  SWASH_GLSL,
  CLOUD_GLSL,
  "uniform sampler2D uHeight;",
  /* The ground's height at world point w, as World.pixelZ(): corner
   * heights, a level 8 units, between them bilinearly (texel centres are
   * the corners, half a tile from the tiles' middles). */
  "float heightAt(vec2 w) {",
  "  return texture(uHeight, (w + 8.0) / uPeriod).r * 255.0 * 8.0;",
  "}",
  /* The world point on the ground under sprite pixel `at`: along the
   * line of sight (screen v = x + y - z, u = 2 (y - x)) from where it
   * meets height 0 until it meets the ground. Slopes rise at most half a
   * unit a unit, so each step at least halves the error. */
  "vec3 groundPoint(vec2 at) {",
  "  vec3 p = vec3(vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5, 0.0);",
  "  for (int i = 0; i < 5; i++) {",
  "    p.z = heightAt(p.xy);",
  "    p.xy = vec2(at.y + p.z - at.x * 0.5, at.y + p.z + at.x * 0.5) * 0.5;",
  "  }",
  "  return p;",
  "}",
  GRASS_MOTION_GLSL,
  "uniform sampler2D uTrees;",
  /* The wind on the trees about sprite pixel `at`, for treeSway(): how
   * far they swing, and how far they lean, harder and downwind where a
   * gust is (grassGust()), and rocked by a press's ripples, at ground
   * point g. It changes little over the few pixels a tree sways, so a
   * pixel works it out once, at its own ground point, for all the tree
   * pixels it looks at. */
  "vec2 treeWind(vec3 g) {",
  "  float gust = grassGust(g.xy, uLoop, uPeriod);",
  "  vec2 wind = vec2(0.45 + 0.8 * gust, 0.6 * gust * sign(uGrassWind.y - uGrassWind.x + 1e-3));",
  "  if (uPushCount > 0) {",
  "    float lean;",
  "    grassRipples(g.xy, g.z, uPeriod, lean);",
  "    wind.y += " + glslFloat(TREE_PUSH) + " * lean;",
  "  }",
  "  return wind;",
  "}",
  /* How far, in screen pixels to the right, the tree pixel with mask m
   * sways in `wind`: a slow sway, each tree in its own time, more at the
   * top than the trunk. */
  "float treeSway(vec4 m, vec2 wind) {",
  "  float sway = clamp(sin(6.2831853 * (uLoop * " + glslFloat(TREE_SWAYS) + " + m.b)) * wind.x + wind.y, -" + glslFloat(TREE_LEAN) + ", " + glslFloat(TREE_LEAN) + ");",
  "  return floor(sway * pow(m.g, 1.5) * " + glslFloat(TREE_SWAY) + " * uSeaScale + 0.5);",
  "}",
  GROUND_GLSL,
  "vec4 treeAt(vec2 q) { return texture(uTrees, groundUV(q)); }",
  "void main() {",
  /* The middle of the canvas pixels this pixel covers, rows down. */
  "  vec2 xy = uLowGrid + (floor(gl_FragCoord.xy) - 0.5) * uSeaScale;",
  /* The ground point under this pixel, for the trees and the grass,
   * found when first needed. */
  "  vec2 at = floor((xy - uOrigin) / uSeaScale);",
  /* A vehicle (VEHICLE_SHADER), under the clouds' shadows as the land;
   * the money text, as bright as HDR goes; the Swiss roll, glowing in
   * HDR, brighter than white, its highlights most, and its colours more
   * saturated than P3 shows the rest; or a shadow, darkening what is
   * under it (`dim`), on the land here or on the sea (UPSCALE_SHADER). */
  "  vec4 vehicle = texelFetch(uVehicleLayer, ivec2(gl_FragCoord.xy), 0);",
  "  if (abs(vehicle.a - " + glslFloat(TEXT_MARK) + ") < 0.1) {",
  "    fragColor = vec4(p3Encode(p3Linear(toDisplay(vehicle.rgb, uP3)) * (1.0 + uHdrBoost)), 1.0);",
  "    return;",
  "  }",
  "  if (vehicle.a > 0.9) {",
  "    fragColor = vec4(toDisplay(vehicle.rgb * cloudShadow(vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5), uP3), 1.0);",
  "    return;",
  "  }",
  "  if (abs(vehicle.a - " + glslFloat(ROLL_MARK) + ") < 0.1) {",
  "    vec3 shown = toDisplay(vehicle.rgb * cloudShadow(vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5), uP3);",
  "    if (uHdrBoost > 0.0) {",
  "      vec3 l = p3Linear(shown);",
  "      float y = dot(l, vec3(0.2289746, 0.6917385, 0.0792869));",
  "      l = max(y + (l - y) * " + glslFloat(ROLL_VIVIDNESS) + ", 0.0);",
  "      float peak = max(max(shown.r, shown.g), shown.b);",
  "      shown = p3Encode(l * (1.0 + uHdrBoost * (" + glslFloat(ROLL_GLOW) + " + " + glslFloat(1 - ROLL_GLOW) + " * peak * peak)));",
  "    }",
  "    fragColor = vec4(shown, 1.0);",
  "    return;",
  "  }",
  "  float dim = abs(vehicle.a - " + glslFloat(SHADOW_MARK) + ") < 0.1 ? " + glslFloat(SHADOW_DIM) + " : 0.0;",
  "  vec3 g = vec3(0.0);",
  "  bool gKnown = false;",
  /* Trees sway: a tree pixel shows the tree pixel that has swayed onto
   * it, or else the ground it uncovered beside it; a pixel next to a
   * tree, the tree when it sways over. */
  "  vec2 src = xy;",
  "  vec4 m = treeAt(xy);",
  "  bool leaf = false;",
  "  if (effect(" + EFFECT_TREES + ") && m.r > 0.5) {",
  "    g = groundPoint(at);",
  "    gKnown = true;",
  "    src = xy - vec2(treeSway(m, treeWind(g)), 0.0);",
  "    leaf = treeAt(src).r > 0.5;",
  /* Over the water, a canopy swaying aside would uncover sea the sea
   * pass has not drawn there: it stays put. */
  "    if (!leaf && isWater(texture(uGround, groundUV(src)).rgb)) { src = xy; leaf = true; }",
  "  } else if (effect(" + EFFECT_TREES + ")) {",
  "    vec2 wind = vec2(0.0);",
  "    bool windKnown = false;",
  "    for (int k = 1; k <= " + Math.ceil(TREE_SWAY * TREE_LEAN + 1) + "; k++) {",
  "      for (int side = -1; side <= 1; side += 2) {",
  "        vec2 q = xy + vec2(float(side * k) * uSeaScale, 0.0);",
  "        vec4 mq = treeAt(q);",
  "        if (mq.r < 0.5) continue;",
  "        if (!windKnown) { g = groundPoint(at); gKnown = true; wind = treeWind(g); windKnown = true; }",
  "        vec2 c = xy - vec2(treeSway(mq, wind), 0.0);",
  "        if (treeAt(c).r > 0.5) { src = c; leaf = true; break; }",
  "      }",
  "      if (leaf) break;",
  "    }",
  "  }",
  "  vec4 ground = texture(uGround, groundUV(src));",
  /* The sea, shaded in the clouds' shadow by its own shader, is put in
   * by UPSCALE_SHADER, darkened by this pixel's red: a shadow's dim. */
  "  if (isWater(ground.rgb)) {",
  "    fragColor = vec4(dim, 0.0, 0.0, 0.0);",
  "    return;",
  "  }",
  "  vec2 w = vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5;",
  "  vec2 uv = w / uPeriod;",
  "  vec3 c = ground.rgb;",
  "  if (ground.a < 0.995) { if (effect(" + EFFECT_WAVES + ")) c = swash(c, at, ground.a * " + glslFloat(BEACH_REACH) + ", uv, surfAt(0.0, uv), uPeriod); }",
  "  else if (ground.a < 0.999) {",
  "    if (!gKnown) g = groundPoint(at);",
  "    c = grassMoving(c, g.xy, g.z, uLoop, uPeriod);",
  "  }",
  /* Leaves flicker as they turn in the wind. */
  "  if (leaf) c *= 1.0 + " + glslFloat(TREE_SHIMMER) + " * noise(vec3(src / (uSeaScale * 2.5), uLoop * 600.0), vec3(4096.0, 4096.0, 600.0)).x;",
  "  vec3 shown = toDisplay(c * cloudShadow(w), uP3);",
  /* The swash's foam on the sand, as bright as the sea's. */
  "  fragColor = vec4((ground.a < 0.995 ? hdrBoost(shown) : shown) * (1.0 - dim), 1.0);",
  "}",
].join("\n");

/* The canvas: each pixel the land's sprite pixel under it (see
 * COMPOSITE_SHADER), or where that is sea, the sea, drawn at one pixel
 * per sprite pixel too, blended between its pixels, so the coastline
 * stays as sharp as the sprites and the sea smooth. */
var UPSCALE_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uLand;",
  "uniform sampler2D uSea;",
  "uniform vec2 uSize;",
  "uniform vec2 uSeaSize;",
  "uniform float uSeaScale;",
  "uniform vec2 uLowGrid;",
  "uniform bool uP3;",
  "out vec4 fragColor;",
  P3_GLSL,
  "void main() {",
  "  vec2 xy = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);",
  "  vec4 land = texelFetch(uLand, ivec2(floor((xy - uLowGrid) / uSeaScale) + 1.0), 0);",
  "  if (land.a > 0.5) {",
  "    fragColor = vec4(land.rgb, 1.0);",
  "    return;",
  "  }",
  "  fragColor = vec4(hdrBoost(toDisplay(texture(uSea, gl_FragCoord.xy / (uSeaSize * uSeaScale)).rgb, uP3)) * (1.0 - land.r), 1.0);",
  "}",
].join("\n");

/* The ground: each ground sprite, then each tree and building, of every
 * copy of the map in view, as Viewport.prototype.drawGround() draws them
 * into a canvas, but from a list of them kept on the GPU (the viewport's
 * sprites, see cacheTiles()), so moving the camera only moves where they
 * are drawn from. Each sprite is two triangles, six vertices; its pixels
 * are fetched from its atlas as they are, as OpenGFX sprites are either
 * opaque or clear. Rows are as in a canvas: row 0 at the top. Each pixel
 * also keeps the order of the tile its tree or building is drawn with
 * (aDepth, x + y, past uDepthBase for its copy of the map), for the
 * vehicles (see VEHICLE_SHADER): ORDER_BASE more, as two bytes, or 0
 * under the ground alone. */
var SPRITE_FIELDS = 8, ORDER_BASE = 2048;
var SPRITE_VERTEX_SHADER = [
  "#version 300 es",
  "in ivec3 aSource;",
  "in ivec4 aRect;",
  "in int aDepth;",
  "uniform vec2 uOrigin;",
  "uniform float uScale;",
  "uniform vec2 uSize;",
  "uniform int uDepthBase;",
  "flat out ivec3 vSource;",
  "flat out vec4 vRect;",
  "flat out int vOrder;",
  "out vec2 vAt;",
  "void main() {",
  "  int v = gl_VertexID;",
  "  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);",
  "  vec2 size = vec2(aRect.xy);",
  "  vec2 at = uOrigin + (vec2(aRect.zw) + corner * size) * uScale;",
  "  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);",
  "  vAt = corner * size;",
  "  vSource = aSource;",
  "  vRect = vec4(aRect);",
  "  vOrder = aDepth < 0 ? 0 : aDepth + uDepthBase + " + ORDER_BASE + ";",
  "}",
].join("\n");
var SPRITE_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "precision highp int;",
  "uniform highp sampler2D uAtlas[8];",
  EFFECTS_GLSL,
  "flat in ivec3 vSource;",
  "flat in vec4 vRect;",
  "flat in int vOrder;",
  "in vec2 vAt;",
  "layout(location = 0) out vec4 fragColor;",
  "layout(location = 2) out vec4 order;",
  /* Trees, for the composite shader to sway (see TREE_SWAY): 1, how
   * far up the sprite (0 at its foot, 1 at its top), a random phase
   * from where the sprite is, the same on every copy of the map. */
  "layout(location = 1) out vec4 treeMask;",
  "void main() {",
  "  ivec2 p = vSource.yz + ivec2(floor(vAt));",
  "  vec4 c;",
  "  if (vSource.x == " + ATLAS_TERRAIN + ") c = texelFetch(uAtlas[" + ATLAS_TERRAIN + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_TREES + ") c = texelFetch(uAtlas[" + ATLAS_TREES + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_TOWN + ") c = texelFetch(uAtlas[" + ATLAS_TOWN + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_RAIL + ") c = texelFetch(uAtlas[" + ATLAS_RAIL + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_AIRPORT + ") c = texelFetch(uAtlas[" + ATLAS_AIRPORT + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_FACTORY + ") c = texelFetch(uAtlas[" + ATLAS_FACTORY + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_STOPS + ") c = texelFetch(uAtlas[" + ATLAS_STOPS + "], p, 0);",
  "  else c = vec4(0.0);",
  /* The Swiss roll is drawn with the vehicles (BALL_SHADER) here. */
  "  if (c.a < 0.5 || vSource.x == " + ATLAS_ROLL + " || (vSource.x == " + ATLAS_TREES + " && !effect(" + SHOW_TREES + "))) discard;",
  "  fragColor = vec4(c.rgb, 1.0);",
  "  order = vec4(float(vOrder >> 8), float(vOrder & 255), 0.0, 255.0) / 255.0;",
  "  treeMask = vec4(0.0, 0.0, 0.0, 1.0);",
  "  if (vSource.x == " + ATLAS_TREES + ") treeMask = vec4(1.0, 1.0 - vAt.y / vRect.y, fract(sin(dot(vRect.zw, vec2(12.9898, 78.233))) * 43758.5453), 1.0);",
  "}",
].join("\n");

/* The vehicles, signals and cat (see vehicleSprites() in viewport.js),
 * every frame, into a layer laid out like the land (see COMPOSITE_SHADER),
 * for it to show: each an instance of a quad, from its place aFrom (x, y,
 * w, h) in the vehicles' atlas, or in the rail atlas when aMeta.x is 1,
 * to aTo in the layer's pixels, scaled as drawImage() would. A pixel is
 * left out where a tree or building on a tile nearer the viewer than the
 * vehicle's, of order above aMeta.y, drew the ground's (see the sprite
 * shader). Later ones, nearer, are drawn over earlier ones. The money
 * text (textSprites() in money.js) comes last, aMeta.x GLOW and of order
 * OVER_ALL, so nothing covers it, and is marked with alpha TEXT_MARK for
 * COMPOSITE_SHADER to show as bright as HDR goes. */
var VEHICLE_FIELDS = 10;
var VEHICLE_VERTEX_SHADER = [
  "#version 300 es",
  "in vec4 aFrom;",
  "in vec4 aTo;",
  "in vec2 aMeta;",
  "uniform vec2 uSize;",
  "flat out vec4 vFrom;",
  "flat out vec4 vTo;",
  "flat out vec2 vMeta;",
  "out vec2 vAt;",
  "void main() {",
  "  int v = gl_VertexID;",
  "  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);",
  "  vec2 at = aTo.xy + corner * aTo.zw;",
  "  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);",
  "  vAt = corner * aTo.zw;",
  "  vFrom = aFrom;",
  "  vTo = aTo;",
  "  vMeta = aMeta;",
  "}",
].join("\n");
var VEHICLE_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uVehicles;",
  "uniform sampler2D uRail;",
  "uniform sampler2D uOrder;",
  "uniform vec2 uLowGrid;",
  "uniform float uSeaScale;",
  "flat in vec4 vFrom;",
  "flat in vec4 vTo;",
  "flat in vec2 vMeta;",
  "in vec2 vAt;",
  "out vec4 fragColor;",
  GROUND_GLSL,
  "void main() {",
  "  ivec2 p = ivec2(vFrom.xy + floor(floor(vAt) * vFrom.zw / vTo.zw));",
  "  vec4 c = abs(vMeta.x - 1.0) < 0.5 ? texelFetch(uRail, p, 0) : texelFetch(uVehicles, p, 0);",
  "  if (c.a < 0.5) discard;",
  "  vec4 o = texture(uOrder, groundUV(uLowGrid + (floor(gl_FragCoord.xy) - 0.5) * uSeaScale));",
  "  if (floor(o.r * 255.0 + 0.5) * 256.0 + floor(o.g * 255.0 + 0.5) > vMeta.y) discard;",
  "  fragColor = vec4(c.rgb, abs(vMeta.x - " + glslFloat(GLOW) + ") < 0.5 ? " + glslFloat(TEXT_MARK) + " : abs(vMeta.x - " + glslFloat(SHADOW) + ") < 0.5 ? " + glslFloat(SHADOW_MARK) + " : 1.0);",
  "}",
].join("\n");

/* The ships' reflections, into the reflection layer the sea shader looks
 * them up in (see reflectionInstances()): from the vehicles' atlas as
 * VEHICLE_SHADER draws, with VEHICLE_VERTEX_SHADER, but blended, alpha
 * premultiplied, as their alpha fades. */
var REFLECTION_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uVehicles;",
  "flat in vec4 vFrom;",
  "flat in vec4 vTo;",
  "in vec2 vAt;",
  "out vec4 fragColor;",
  "void main() {",
  "  vec4 c = texelFetch(uVehicles, ivec2(vFrom.xy + floor(vAt)), 0);",
  "  if (c.a == 0.0) discard;",
  "  fragColor = vec4(c.rgb * c.a, c.a);",
  "}",
].join("\n");

/* The Swiss roll's balls (ballInstances() in swissroll.js), far ones
 * first, each an instance of a quad round its middle aBall.xy, sprite
 * pixels from uBase, of colour aBall.zw and aTint (r, g, b, alpha):
 * shaded as a lit ball, as drawPoints() in swissroll.js draws them where
 * there is no GPU. Upright into the vehicles' layer, marked ROLL_MARK,
 * behind the trees and buildings nearer the viewer than uRollOrder (see
 * VEHICLE_SHADER); or reflected, into the reflection layer, blended,
 * alpha premultiplied. */
var BALL_FIELDS = 6;
var BALL_VERTEX_SHADER = [
  "#version 300 es",
  "in vec2 aBall;",
  "in vec4 aTint;",
  "uniform vec2 uSize;",
  "uniform vec2 uBase;",
  "flat out vec2 vMiddle;",
  "flat out vec4 vTint;",
  "void main() {",
  "  int v = gl_VertexID;",
  "  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);",
  "  vec2 middle = uBase + aBall;",
  "  vec2 at = floor(middle) - " + glslFloat(Math.ceil(BALL_RADIUS)) + " + corner * " + glslFloat(2 * Math.ceil(BALL_RADIUS) + 1) + ";",
  "  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);",
  "  vMiddle = middle;",
  "  vTint = aTint;",
  "}",
].join("\n");
var BALL_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uOrder;",
  "uniform vec2 uLowGrid;",
  "uniform float uSeaScale;",
  "uniform float uRollOrder;",
  "uniform bool uReflected;",
  "flat in vec2 vMiddle;",
  "flat in vec4 vTint;",
  "out vec4 fragColor;",
  GROUND_GLSL,
  "void main() {",
  "  vec2 d = (gl_FragCoord.xy - vMiddle) / " + glslFloat(BALL_RADIUS) + ";",
  "  float rr = dot(d, d);",
  "  if (rr > 1.0) discard;",
  "  float lit = max(0.0, dot(vec3(d, sqrt(1.0 - rr)), vec3(" + BALL_LIGHT.map(glslFloat).join(", ") + ")));",
  "  vec3 c = min(vTint.rgb * (0.45 + 0.75 * lit) + pow(lit, 12.0) * 0.6, 1.0);",
  "  if (uReflected) {",
  "    fragColor = vec4(c * vTint.a, vTint.a);",
  "    return;",
  "  }",
  "  vec4 o = texture(uOrder, groundUV(uLowGrid + (floor(gl_FragCoord.xy) - 0.5) * uSeaScale));",
  "  if (floor(o.r * 255.0 + 0.5) * 256.0 + floor(o.g * 255.0 + 0.5) > uRollOrder) discard;",
  "  fragColor = vec4(c, " + glslFloat(ROLL_MARK) + ");",
  "}",
].join("\n");



/* World x and y run down-right and down-left on screen, z up; the camera
 * looks along (-1, -1, -2), as screen y = x + y - z, about 55 degrees
 * down, as from an aircraft. Light is in linear units, tone-mapped and
 * turned into sRGB at the end.
 *
 * What a pixel of sea shows, as in Bruneton, Neyret and Holzschuch's
 * "Real-time Realistic Ocean Lighting" (2010):
 *   - light coming up out of the water: the seabed through the water
 *     column, fading with depth by Beer-Lambert attenuation, into the
 *     colour of deep water. North Sea water is murky: dissolved matter
 *     takes the blue, silt the red, and green goes deepest (Jerlov
 *     coastal water types 5 to 7);
 *   - the sky reflected by the waves drawn, weighted by Fresnel's
 *     equations for water;
 *   - the sun reflected by the waves too small to draw, as Cox and Munk's
 *     slope distribution, so it glitters where drawn waves tilt toward it;
 *   - foam: surf breaking along the shore in lines that follow the coast,
 *     and whitecaps where crests meet in gusts. */
function fragmentShader(slopes) {
  var wind = [Math.cos(WIND_ANGLE), Math.sin(WIND_ANGLE)];
  return [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D uGround;",
    "uniform sampler2D uDepth;",
    "uniform vec2 uSize;",
    "uniform vec2 uOrigin;",
    "uniform float uScale;",
    "uniform float uPeriod;",
    "uniform sampler2D uWaves[" + CASCADES.length + "];",
    "uniform sampler2D uWavesNext[" + CASCADES.length + "];",
    "uniform float uWaveBlend;",
    "uniform float uLoop;",
    "uniform float uSurf;",
    "uniform float uSeaScale;",
    "uniform sampler2D uReflect;",
    "uniform sampler2D uTrees;",
    "uniform sampler2D uClouds;",
    "uniform sampler2D uCloudsNext;",
    "uniform float uCloudBlend;",
    "uniform vec2 uCloudDrift;",
    "uniform vec4 uReflectRect;",
    "uniform bool uReflectOn;",
    "out vec4 fragColor;",
    "const float PI = 3.14159265;",
    "const vec3 MARK = vec3(" + MARK.map(glslFloat).join(", ") + ");",
    "const float DEPTH_TILES = " + glslFloat(DEPTH_TILES) + ";",
    "const float METRES_PER_TILE = " + glslFloat(METRES_PER_TILE) + ";",
    "const float SLOPE_RMS = " + glslFloat(Math.sqrt(DRAWN_SLOPE_VARIANCE)) + ";",
    "const vec2 WIND = vec2(" + wind.map(glslFloat).join(", ") + ");",
    "const float SIGMA_UP2 = " + glslFloat(slopes[0]) + ";",
    "const float SIGMA_CROSS2 = " + glslFloat(slopes[1]) + ";",
    /* Seabed slope: metres deeper per metre out from the shore. */
    "const float SHELF = 0.025;",
    "const vec3 VIEW = vec3(0.4082483, 0.4082483, 0.8164966);",
    /* The sun 40 degrees up, behind the scene and a little to the left on
     * screen, near where the OpenGFX sprites are lit from, so the waves
     * glitter as the sea does from an aircraft flying toward the sun;
     * light from it, dimmed by thin cloud, and from a grey sky. */
    "const vec3 SUN = vec3(-0.2307, -0.7305, 0.6428);",
    "const vec3 SUN_LIGHT = vec3(0.80, 0.77, 0.70);",
    "const vec3 SKY_LIGHT = vec3(0.50, 0.54, 0.58);",
    "const vec3 SKY_ZENITH = vec3(0.26, 0.30, 0.35);",
    "const vec3 SKY_HORIZON = vec3(0.52, 0.55, 0.58);",
    /* Diffuse attenuation per metre, red, green, blue, and the share of
     * light deep water sends back up. */
    "const vec3 ATTENUATION = vec3(0.55, 0.24, 0.42);",
    "const vec3 DEEP_WATER = vec3(0.011, 0.025, 0.040);",
    "const vec3 SEABED = vec3(0.22, 0.20, 0.14);",
    "const vec3 FOAM = vec3(0.92, 0.93, 0.93);",
    /* Sand and mud the surf stirs up, clouding the shallows. */
    "const vec3 SILT = vec3(0.10, 0.095, 0.07);",
    "const float EXPOSURE = 1.25;",
    /* Sprite pixels a reflection moves per unit of wave slope, how much
     * of a ship's light the water sends back, and the sprites' colours
     * taken as how much light the ships send back of what reaches them. */
    "const float REFLECT_WOBBLE = " + glslFloat(REFLECT_WOBBLE) + ";",
    "const float SHIP_REFLECTANCE = " + glslFloat(SHIP_REFLECTANCE) + ";",
    "const float SHIP_ALBEDO_SCALE = 2.0;",
    /* Fresnel reflectance of water (refractive index 1.333) for
     * unpolarised light at incidence cosine c. */
    "float fresnel(float c) {",
    "  float g = sqrt(1.7769 - 1.0 + c * c);",
    "  float a = (g - c) / (g + c), b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);",
    "  return 0.5 * a * a * (1.0 + b * b);",
    "}",
    "vec3 toLinear(vec3 c) {",
    "  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));",
    "}",
    "vec3 toSrgb(vec3 c) {",
    "  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));",
    "}",
    "float hash(vec2 p) {",
    "  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);",
    "}",
    "float tilesAt(vec2 w) { return texture(uDepth, w / uPeriod).r * DEPTH_TILES; }",
    GROUND_GLSL,
    MARK_TEST,
    NOISE_GLSL,
    EFFECTS_GLSL,
    CLOUD_GLSL,
    "void main() {",
    /* This pixel covers uSeaScale by uSeaScale screen pixels. Draw the sea
     * where there is water in it or beside it, for the screen pixels
     * there to blend from. */
    "  vec2 full = gl_FragCoord.xy * uSeaScale;",
    "  vec2 at = vec2(full.x, uSize.y - full.y);",
    "  bool water = false;",
    "  for (int j = -1; j <= 1; j++) {",
    "    for (int i = -1; i <= 1; i++) {",
    "      vec2 q = clamp(at + vec2(i, j) * uSeaScale, vec2(0.5), uSize - 0.5);",
    "      water = water || isWater(texture(uGround, groundUV(q)).rgb);",
    "    }",
    "  }",
    "  if (!water) {",
    "    fragColor = vec4(0.0);",
    "    return;",
    "  }",
    /* The world point on the sea (height 0) under this pixel: the inverse
     * of RemapCoords(). */
    "  vec2 p = (at - uOrigin) / uScale;",
    "  vec2 w = vec2(p.y - p.x * 0.5, p.y + p.x * 0.5) * 0.5;",
    "  vec2 uv = w / uPeriod;",
    /* Pressing on the map pushes the water as it does the clouds (see
     * MAX_PUSHES in clouds.js), at sea level under the finger: the waves
     * are moved out from it, and in the middle the water is dead calm, a
     * mirror of the sky, without foam. */
    "  float calm = 0.0;",
    "  vec2 wavesAt = uv;",
    "  if (uPushCount > 0) {",
    "    wavesAt = (w - pushAt(w, 0.0, calm)) / uPeriod;",
    "    calm = smoothstep(0.05, 0.6, calm);",
    "  }",
    /* Tiles from the shore, and which way is out to sea. */
    "  float tiles = tilesAt(w);",
    /* Within 2.5 tiles of the shore, where the surf and the noise for it
     * are made; near fades their effects out before then, so nothing
     * changes at the edge. */
    "  bool shore = tiles < 2.5;",
    /* The swell: within SWELL_TILES of the shore the waves turn to run in
     * parallel to it, the open sea's fading under them. */
    "  bool coast = tiles < " + glslFloat(SWELL_TILES) + ";",
    "  float swell = smoothstep(" + glslFloat(SWELL_TILES) + ", " + glslFloat(SWELL_TILES - 1.5) + ", tiles);",
    "  float near = smoothstep(2.4, 1.0, tiles);",
    "  float depth = 0.3 + tiles * METRES_PER_TILE * SHELF;",
    "  float open = smoothstep(0.3, 1.8, tiles);",
    /* The waves' slopes from both cascades, filtered to this pixel's
     * footprint (computed, as the early return above leaves the GPU's
     * own derivatives undefined), dying down in the shallows, where
     * waves feel the bottom and turn to run in to the shore instead. */
    "  vec2 dx = vec2(-0.25, 0.25) * uSeaScale / (uScale * uPeriod), dy = vec2(0.5, 0.5) * uSeaScale / (uScale * uPeriod);",
    "  vec2 slope = vec2(0.0);",
  ].concat(CASCADES.map(function (c, i) {
    /* Each cascade's waves at the last step and the next (see
     * WAVE_STEPS), blended by how far between them this frame is. */
    var r = glslFloat(c.repeats), args = "wavesAt * " + r + ", dx * " + r + ", dy * " + r;
    return "  slope += mix(textureGrad(uWaves[" + i + "], " + args + ").xy, textureGrad(uWavesNext[" + i + "], " + args + ").xy, uWaveBlend);";
  }), [
    "  slope *= mix(0.3, 1.0, open) * (1.0 - 0.6 * swell);",
    "  float steepness = length(slope) / SLOPE_RMS;",
    /* Breakers: lines that keep roughly to the coast, bent and broken by
     * a slow noise so no two run alike. */
    /* Noise costs the most here, so each kind is made only where it
     * shows: the surf's near the shore, the finer octaves there and where
     * a whitecap may break. */
    "  float gust = ripple(uv, vec3(14.0, 9.0, 0.0)).x;",
    "  bool breaks = steepness + gust * 2.5 > 1.8;",
    "  float surf = 0.0, breaking = 0.0, spread = 1.0, straight = 1.0;",
    "  vec3 r1 = vec3(0.0), r2 = vec3(0.0), r3 = vec3(0.0);",
    "  if (coast) {",
    "    vec2 seaward = vec2(tilesAt(w + vec2(6.0, 0.0)) - tilesAt(w - vec2(6.0, 0.0)), tilesAt(w + vec2(0.0, 6.0)) - tilesAt(w - vec2(0.0, 6.0)));",
    "    surf = surfAt(tiles, uv);",
    /* In a corner of the sea, shores on two sides are about as near, so
     * the distance to the nearest grows slowly: `spread` is how fast, 1
     * off a straight shore (seaward is 0.75 tiles per 12 world units),
     * down to a third in a corner. There the surf lines from both shores
     * meet and pile up; real waves wrap round and break less, so the
     * surf foam fades out. */
    "    spread = length(seaward) / 0.75;",
    "    straight = smoothstep(0.6, 0.97, spread);",
    "    breaking = smoothstep(-0.25, 0.25, ripple(uv, vec3(24.0, 10.0, 0.0)).x + 0.15);",
    /* Sharp crests and long flat troughs, growing as they shoal, until
     * they break in the last few metres and the swash takes over. */
    "    float rise = (1.0 + 0.7 * smoothstep(3.0, 0.6, tiles)) * smoothstep(0.0, 0.4, tiles);",
    "    float shape = exp(" + glslFloat(SWELL_SHARPNESS) + " * (cos(surf) - 1.0));",
    "    slope -= " + glslFloat(SWELL_SLOPE) + " * swell * rise * shape * sin(surf) * normalize(seaward + 1e-6);",
    "  }",
    "  if (shore || breaks) {",
    "    r1 = ripple(uv, vec3(" + RIPPLE_OCTAVES[0].map(glslFloat).join(", ") + ", 0.0));",
    "    r2 = ripple(uv, vec3(" + RIPPLE_OCTAVES[1].map(glslFloat).join(", ") + ", 0.0));",
    "    r3 = ripple(uv, vec3(" + RIPPLE_OCTAVES[2].map(glslFloat).join(", ") + ", 0.0));",
    "  }",
    /* Light focused through the ripples onto the seabed: the bright
     * lines where two octaves both cross zero. */
    "  float caustics = near * pow(1.0 - min(abs(r1.x) * 3.0, 1.0), 6.0) * pow(1.0 - min(abs(r2.x) * 3.0, 1.0), 3.0);",
    "  slope *= 1.0 - calm;",
    "  if (!effect(" + EFFECT_WAVES + ")) slope = vec2(0.0);",
    "  vec3 n = normalize(vec3(-slope, 1.0));",
    /* Light reaching the water: the sky's and, on the sunlit side of each
     * wave, the sun's. */
    /* In a cloud's shadow, the sun's share of it goes. */
    "  float sunny = (cloudShadow(w) - " + glslFloat(CLOUD_SHADE) + ") / " + glslFloat(1 - CLOUD_SHADE) + ";",
    "  vec3 light = SKY_LIGHT + SUN_LIGHT * SUN.z * sunny;",
    "  float cosView = max(dot(n, VIEW), 0.05);",
    /* Up out of the water: the seabed, with light focused on it by the
     * ripples, seen through twice the depth of water, and deep water's
     * own colour. */
    "  vec3 through = exp(-2.0 * ATTENUATION * depth);",
    "  vec3 seabed = SEABED * (1.0 + near * 0.3 * r3.x) * (1.0 + caustics * 0.6);",
    "  vec3 below = light / PI * mix(mix(DEEP_WATER, seabed, through), SILT, 0.5 * exp(-tiles * 1.4));",
    "  below *= 1.0 - fresnel(cosView);",
    /* The sky reflected. */
    "  vec3 r = reflect(-VIEW, n);",
    "  vec3 sky = mix(SKY_HORIZON, SKY_ZENITH, sqrt(clamp(r.z, 0.0, 1.0)));",
    /* Clouds overhead, reflected, in front of the sky. */
    "  vec4 cloud = cloudSeen(w, r, SUN_LIGHT, SKY_LIGHT);",
    "  sky = sky * (1.0 - cloud.a) + cloud.rgb;",
    /* The clouds' extra gloss (CLOUD_GLOSS) follows Fresnel's law too:
     * facets tilted away from the eye, seen at a lower angle, reflect
     * more, and those facing it less, as much as flat water on average. */
    "  vec3 c = below + sky * fresnel(cosView) + cloud.rgb * " + glslFloat(CLOUD_GLOSS) + " * fresnel(cosView) / fresnel(VIEW.z);",
    /* Ships reflected, in front of the sky: their reflections (one pixel
     * per sprite pixel, alpha premultiplied, see reflectionLayer()) are
     * looked up where the waves tilt the view, so they waver and break. */
    "  if (uReflectOn && effect(" + EFFECT_REFLECTIONS + ")) {",
    "    vec2 tilt = vec2(2.0 * (slope.y - slope.x), slope.x + slope.y) * REFLECT_WOBBLE;",
    "    vec4 ship = texture(uReflect, (at / uSeaScale + tilt - uReflectRect.xy) / uReflectRect.zw);",
    "    vec3 seen = toLinear(ship.rgb / max(ship.a, 1e-3)) * light / PI * SHIP_ALBEDO_SCALE;",
    "    c = mix(c, below + seen * SHIP_REFLECTANCE, ship.a);",
    "  }",
    /* The sun reflected by the facets too small to draw: Cox and Munk's
     * distribution of their slopes about the wave drawn, in the wind's
     * frame, gives how many face it just so. */
    "  vec3 mirror = normalize(SUN + VIEW);",
    "  vec2 d = -mirror.xy / mirror.z - slope;",
    "  vec2 dw = vec2(dot(d, WIND), dot(d, vec2(-WIND.y, WIND.x)));",
    "  float facets = exp(-0.5 * (dw.x * dw.x / SIGMA_UP2 + dw.y * dw.y / SIGMA_CROSS2)) / (2.0 * PI * sqrt(SIGMA_UP2 * SIGMA_CROSS2));",
    "  c += SUN_LIGHT * sunny * (1.0 - calm) * fresnel(dot(mirror, VIEW)) * facets / (4.0 * VIEW.z * pow(mirror.z, 4.0));",
    /* Foam. Surf comes in lines that keep to the coast, sharp in front
     * and trailing foam behind; a thin wash runs up the sand at the edge;
     * out at sea a few crests break into whitecaps. */
    "  float noise = 0.5 + r1.x * 1.2 + r2.x * 0.6;",
    "  float behind = fract(surf / (2.0 * PI));",
    "  float foam = near * exp(-tiles * 2.2) * breaking * straight * exp(-behind * 10.0) * smoothstep(0.1, 0.5, noise);",
    /* The wash at the water's edge: a line a few sprite pixels wide along
     * the land as drawn. tiles is no good for it, as it comes from whole
     * tiles: where the coast steps along a diagonal it is 0 over all the
     * water in a shore tile, which made white wedges. */
    "  if (tiles < 0.8) {",
    "    float edge = " + glslFloat(WASH_PX + 1) + ";",
    "    for (int r = 1; r <= " + WASH_PX + "; r++) {",
    "      for (int k = 0; k < 8; k++) {",
    "        vec2 o = vec2(k == 0 || k == 1 || k == 7 ? 1 : k >= 3 && k <= 5 ? -1 : 0, k >= 1 && k <= 3 ? 1 : k >= 5 ? -1 : 0);",
    "        vec2 q = clamp(at + o * float(r) * uScale, vec2(0.5), uSize - 0.5);",
    /* Trees standing over the water are not shore: no foam round them. */
    "        vec2 gq = groundUV(q);",
    "        vec4 over = texture(uTrees, gq);",
    "        if (!isWater(texture(uGround, gq).rgb) && over.r < 0.5) edge = min(edge, float(r) * length(o));",
    "      }",
    "      if (edge <= float(r)) break;",
    "    }",
    "    foam = max(foam, smoothstep(" + glslFloat(WASH_PX + 0.5) + ", 0.5, edge) * (0.35 + 0.35 * noise));",
    "  }",
    /* Whitecaps where waves are steepest, mostly in gusts (a slow, broad
     * noise), torn at the edge: a fraction of a per cent of the sea, as
     * Monahan's whitecap coverage gives for this wind. */
    "  float crest = steepness + gust * 2.5 + r1.x * 1.2;",
    "  float torn = smoothstep(-0.05, 0.2, r2.x + r3.x * 0.8);",
    "  foam = max(foam, smoothstep(2.6, 3.1, crest) * torn * open * 0.9);",
    "  if (!effect(" + EFFECT_WAVES + ")) foam = 0.0;",
    "  c = mix(c, FOAM * light / PI, clamp(foam * (1.0 - calm), 0.0, 1.0));",
    /* Tone-map the sun's glitter softly, and dither, so the dark sea's
     * gradients do not band. */
    "  c = 1.0 - exp(-c * EXPOSURE);",
    "  vec3 srgb = toSrgb(c);",
    /* Whiter whites: tones above the sea's middle are stretched toward
     * white, so the waves' lit faces, glitter and foam stand out, and the
     * dark water stays as it is. */
    "  srgb = min(srgb + max(srgb - " + glslFloat(SEA_PIVOT) + ", 0.0) * " + glslFloat(SEA_HIGHLIGHTS) + ", 1.0);",
    "  srgb += (hash(at) + hash(at + 17.31) - 1.0) / 255.0;",
    "  fragColor = vec4(srgb, 1.0);",
    "}",
  ]).join("\n");
}




/* A texture of size n, and a framebuffer to draw into it. */
function target(gl, unit, n, format, filter) {
  makeTexture(gl, unit, filter, gl.REPEAT);
  var texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.texStorage2D(gl.TEXTURE_2D, filter === gl.NEAREST ? 1 : Math.log2(n) + 1, format, n, n);
  var fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return ok ? { texture: texture, fb: fb } : null;
}

/* Texture units: the ground, the shore distances, each cascade's waves
 * at the last step and at the next, one the FFT reads from, the sea, the
 * ships' reflections, the ground with its grass shaded, the atlases the
 * ground's sprites come from, the distances to the water, and the
 * clouds' two key frames (cloudKeys(), which uses the unit after them
 * too). */
var UNIT_GROUND = 0, UNIT_DEPTH = 1, UNIT_WAVES = 2, UNIT_WAVES_NEXT = UNIT_WAVES + CASCADES.length;
var UNIT_FFT = UNIT_WAVES_NEXT + CASCADES.length, UNIT_SEA = UNIT_FFT + 1, UNIT_REFLECT = UNIT_SEA + 1, UNIT_SHADED = UNIT_REFLECT + 1, UNIT_ATLAS = UNIT_SHADED + 1;
var UNIT_COAST_ROWS = UNIT_ATLAS + 8, UNIT_COAST = UNIT_COAST_ROWS + 1, UNIT_CLOUDS = UNIT_COAST + 1, UNIT_HEIGHT = UNIT_CLOUDS + 3, UNIT_TREES = UNIT_HEIGHT + 1, UNIT_LAND = UNIT_TREES + 1;
var UNIT_ORDER = UNIT_LAND + 1, UNIT_VEHICLES = UNIT_ORDER + 1, UNIT_VEHICLE_LAYER = UNIT_VEHICLES + 1, UNIT_REFLECT_PACK = UNIT_VEHICLE_LAYER + 1;

/* The FFT is the most work the GPU does, so the waves are worked out
 * only WAVE_STEPS times per loop, ten times a second, and the sea shader
 * blends between the last step and the next. The quickest waves drawn
 * take over two seconds a cycle, so this does not blur them. */
var WAVE_STEPS = LOOP_SECONDS * 10;

/* A WebGL 2 canvas that draws the ground with the sea on it, or null
 * without WebGL 2 or float render targets (EXT_color_buffer_float). The
 * ground is drawn from `sprites` (Viewport.prototype.cacheTiles()), the
 * ground sprites ending at groundEnd, out of `atlases`. Its context can
 * be lost at any time (the GPU is reset, or the browser reclaims it),
 * after which shader.lost is true. */
function makeWaterShader(world, period, sprites, groundEnd, atlases) {
  var canvas = document.createElement("canvas");
  var gl = canvas.getContext && canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) return null;
  var p3 = useDisplayP3(gl);
  var sea = program(gl, fragmentShader(unresolvedSlopes())), spectrum = program(gl, SPECTRUM_SHADER), fft = program(gl, FFT_SHADER);
  var composite = program(gl, COMPOSITE_SHADER), upscale = program(gl, UPSCALE_SHADER), grass = program(gl, GRASS_SHADER);
  var sprite = program(gl, SPRITE_SHADER, SPRITE_VERTEX_SHADER, ["aPos", "aSource", "aRect", "aDepth"]);
  var vehicle = program(gl, VEHICLE_SHADER, VEHICLE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]);
  var reflect = program(gl, REFLECTION_SHADER, VEHICLE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]);
  var ball = program(gl, BALL_SHADER, BALL_VERTEX_SHADER, ["aPos", "aBall", "aTint"]);
  var coastSources = coastShaders(MARK_TEST), coastRows = program(gl, coastSources.rows), coastColumns = program(gl, coastSources.columns);
  if (!sea || !spectrum || !fft || !composite || !upscale || !grass || !sprite || !vehicle || !reflect || !ball || !coastRows || !coastColumns) return null;
  /* One triangle covering the whole target. */
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  /* After the triangle, which they are drawn with. */
  var skies = cloudKeys(gl, UNIT_CLOUDS);
  if (!skies) return null;

  var n = world.size - 1;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  makeTexture(gl, UNIT_DEPTH, gl.LINEAR, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, depthField(world));
  /* The height of each tile corner, in levels, for groundPoint(); the
   * texture's linear filtering between them is World.pixelZ()'s. */
  var heights = new Uint8Array(n * n);
  for (var hy = 0; hy < n; hy++) for (var hx = 0; hx < n; hx++) heights[hx + hy * n] = world.tileHeight(hx, hy);
  makeTexture(gl, UNIT_HEIGHT, gl.LINEAR, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, heights);
  gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);

  /* Per cascade: its starting spectrum, two float targets the FFT goes
   * back and forth between, and the waves it ends in, with mipmaps, at
   * two steps (see WAVE_STEPS). */
  var spectra = initialSpectra(period), cascades = [];
  for (var i = 0; i < CASCADES.length; i++) {
    var c = CASCADES[i];
    makeTexture(gl, UNIT_FFT, gl.NEAREST, gl.REPEAT);
    var h0 = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, c.n, c.n, 0, gl.RGBA, gl.FLOAT, spectra[i]);
    var ping = target(gl, UNIT_FFT, c.n, gl.RGBA32F, gl.NEAREST), pong = target(gl, UNIT_FFT, c.n, gl.RGBA32F, gl.NEAREST);
    var waves = [target(gl, UNIT_FFT, c.n, gl.RGBA16F, gl.LINEAR_MIPMAP_LINEAR), target(gl, UNIT_FFT, c.n, gl.RGBA16F, gl.LINEAR_MIPMAP_LINEAR)];
    if (!ping || !pong || !waves[0] || !waves[1]) return null;
    cascades.push({ n: c.n, size: period / c.repeats, h0: h0, ping: ping, pong: pong, waves: waves });
  }
  /* The sprites, as instances of a quad: their atlas and where in it
   * (aSource), and their size and offset (aRect), as SPRITE_FIELDS
   * integers each. They have a vertex array of their own, as the one
   * triangle the other passes draw has only three vertices. */
  var spriteArray = gl.createVertexArray(), spriteBuffer = gl.createBuffer();
  gl.bindVertexArray(spriteArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, sprites, gl.STATIC_DRAW);
  [1, 2, 3].forEach(function (loc) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribDivisor(loc, 1);
  });
  gl.bindVertexArray(null);
  /* The vehicles in view, as instances too, VEHICLE_FIELDS floats each,
   * written anew every frame. */
  var vehicleArray = gl.createVertexArray(), vehicleBuffer = gl.createBuffer(), vehicleData = new Float32Array(0);
  /* Point the instances at the first-th in the buffer: WebGL 2 draws
   * have no first instance. */
  function vehicleFrom(first) {
    gl.bindVertexArray(vehicleArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, vehicleBuffer);
    [[1, 4, 0], [2, 4, 16], [3, 2, 32]].forEach(function (a) {
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribDivisor(a[0], 1);
      gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, VEHICLE_FIELDS * 4, first * VEHICLE_FIELDS * 4 + a[2]);
    });
  }
  vehicleFrom(0);
  gl.bindVertexArray(null);
  /* The Swiss roll's balls, upright and reflected (see BALL_SHADER). */
  var ballArray = gl.createVertexArray(), ballBuffers = [gl.createBuffer(), gl.createBuffer()];
  function ballsFrom(i) {
    gl.bindVertexArray(ballArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, ballBuffers[i]);
    [[1, 2, 0], [2, 4, 8]].forEach(function (a) {
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribDivisor(a[0], 1);
      gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, BALL_FIELDS * 4, a[2]);
    });
  }
  ballsFrom(0);
  gl.bindVertexArray(null);
  /* The balls' instances, written when the roll moves (see rollBalls()). */
  var ballsFor = [null, null];
  function uploadBalls(i, data) {
    ballsFrom(i);
    if (ballsFor[i] !== data) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      ballsFor[i] = data;
    }
  }
  var layers = [[0, groundEnd / SPRITE_FIELDS], [groundEnd / SPRITE_FIELDS, sprites.length / SPRITE_FIELDS]];
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  atlases.forEach(function (image, i) {
    makeTexture(gl, UNIT_ATLAS + i, gl.NEAREST, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  gl.useProgram(sprite);
  gl.uniform1iv(sprite.u.uAtlas, atlases.map(function (_, i) { return UNIT_ATLAS + i; }));
  gl.useProgram(reflect);
  gl.uniform1i(reflect.u.uVehicles, UNIT_REFLECT_PACK);
  gl.useProgram(ball);
  gl.uniform1i(ball.u.uOrder, UNIT_ORDER);
  gl.useProgram(vehicle);
  gl.uniform1i(vehicle.u.uVehicles, UNIT_VEHICLES);
  gl.uniform1i(vehicle.u.uRail, UNIT_ATLAS + ATLAS_RAIL);
  gl.uniform1i(vehicle.u.uOrder, UNIT_ORDER);
  gl.useProgram(sea);
  gl.uniform1i(sea.u.uGround, UNIT_GROUND);
  gl.uniform1i(sea.u.uDepth, UNIT_DEPTH);
  gl.uniform1iv(sea.u.uWaves, CASCADES.map(function (_, i) { return UNIT_WAVES + i; }));
  gl.uniform1iv(sea.u.uWavesNext, CASCADES.map(function (_, i) { return UNIT_WAVES_NEXT + i; }));
  gl.uniform1f(sea.u.uPeriod, period);
  gl.uniform1i(sea.u.uReflect, UNIT_REFLECT);
  gl.uniform1i(sea.u.uTrees, UNIT_TREES);
  gl.uniform1i(sea.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(sea.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.useProgram(grass);
  gl.uniform1i(grass.u.uGround, UNIT_GROUND);
  gl.uniform1i(grass.u.uCoast, UNIT_COAST);
  gl.uniform1i(grass.u.uHeight, UNIT_HEIGHT);
  gl.uniform1f(grass.u.uPeriod, period);
  gl.useProgram(coastRows);
  gl.uniform1i(coastRows.u.uGround, UNIT_GROUND);
  gl.useProgram(coastColumns);
  gl.uniform1i(coastColumns.u.uRows, UNIT_COAST_ROWS);
  gl.useProgram(composite);
  gl.uniform1i(composite.u.uGround, UNIT_SHADED);
  gl.uniform1i(composite.u.uVehicleLayer, UNIT_VEHICLE_LAYER);
  gl.uniform1i(composite.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(composite.u.uPeriod, period);
  gl.uniform4fv(composite.u.uGrassWind, grassWind(period, LOOP_SECONDS));
  gl.uniform1i(composite.u.uHeight, UNIT_HEIGHT);
  gl.uniform1i(composite.u.uTrees, UNIT_TREES);
  gl.uniform1i(composite.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(composite.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.useProgram(upscale);
  gl.uniform1i(upscale.u.uLand, UNIT_LAND);
  gl.uniform1i(upscale.u.uSea, UNIT_SEA);
  gl.uniform1i(upscale.u.uP3, p3 ? 1 : 0);
  /* The ground, and the ground with its grass shaded, at full
   * resolution: a texture on `unit` and a framebuffer to draw into it,
   * in `held`, made anew when the canvas changes size. */
  function fullTarget(held, unit, w, h, format, filter) {
    if (held.target && held.target.w === w && held.target.h === h) return held.target;
    if (held.target) {
      gl.deleteTexture(held.target.texture);
      if (held.target.trees) gl.deleteTexture(held.target.trees);
      if (held.target.order) gl.deleteTexture(held.target.order);
      gl.deleteFramebuffer(held.target.fb);
    }
    makeTexture(gl, unit, filter || gl.NEAREST, gl.CLAMP_TO_EDGE);
    var texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format || gl.RGBA8, w, h);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    held.target = { w: w, h: h, texture: texture, fb: fb };
    drawnFor = null;
    return held.target;
  }
  var groundHeld = {}, shadedHeld = {}, rowsHeld = {}, coastHeld = {}, landHeld = {}, vehicleLayerHeld = {}, reflectHeld = {}, pack = {}, reflectPack = {}, drawnFor = null;

  /* The ground into its target: black, then each layer of sprites in
   * every copy of the map in view (`copies`, their origins); then how far
   * each sprite pixel is from the water; and then the ground with its
   * grass and beaches shaded. */
  function drawGround(copies, scale, low) {
    var w = low.w, h = low.h;
    var ground = fullTarget(groundHeld, UNIT_GROUND, w, h), shaded = fullTarget(shadedHeld, UNIT_SHADED, w, h);
    mark(gl, "ground sprites");
    gl.bindFramebuffer(gl.FRAMEBUFFER, ground.fb);
    /* The trees' mask (see the sprite shader) beside the ground. */
    if (ground.trees === undefined) {
      makeTexture(gl, UNIT_TREES, gl.NEAREST, gl.CLAMP_TO_EDGE);
      ground.trees = gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, ground.trees, 0);
      /* And the order of the tile each pixel's tree or building is on. */
      makeTexture(gl, UNIT_ORDER, gl.NEAREST, gl.CLAMP_TO_EDGE);
      ground.order = gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, ground.order, 0);
      gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.viewport(0, 0, w, h);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 0]);
    gl.useProgram(sprite);
    gl.uniform1i(sprite.u.uEffects, effectsOn());
    gl.uniform2f(sprite.u.uSize, w, h);
    gl.uniform1f(sprite.u.uScale, 1);
    gl.bindVertexArray(spriteArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
    layers.forEach(function (layer) {
      var bytes = layer[0] * SPRITE_FIELDS * 4, stride = SPRITE_FIELDS * 4;
      gl.vertexAttribIPointer(1, 3, gl.INT, stride, bytes);
      gl.vertexAttribIPointer(2, 4, gl.INT, stride, bytes + 12);
      gl.vertexAttribIPointer(3, 1, gl.INT, stride, bytes + 28);
      copies.forEach(function (o) {
        var at = low.at(o);
        gl.uniform2f(sprite.u.uOrigin, at[0], at[1]);
        gl.uniform1i(sprite.u.uDepthBase, o[2] * (world.size - 1));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, layer[1] - layer[0]);
      });
    });
    gl.bindVertexArray(null);
    var rows = fullTarget(rowsHeld, UNIT_COAST_ROWS, w, h, gl.R8), coast = fullTarget(coastHeld, UNIT_COAST, w, h, gl.R8);
    mark(gl, "ground coast");
    gl.bindFramebuffer(gl.FRAMEBUFFER, rows.fb);
    gl.useProgram(coastRows);
    gl.uniform2f(coastRows.u.uSize, w, h);
    gl.uniform1f(coastRows.u.uScale, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, coast.fb);
    gl.useProgram(coastColumns);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, "ground grass");
    gl.bindFramebuffer(gl.FRAMEBUFFER, shaded.fb);
    gl.useProgram(grass);
    gl.uniform1i(grass.u.uEffects, effectsOn());
    gl.uniform2f(grass.u.uSize, w, h);
    var mapAt = low.at(copies.origin);
    gl.uniform2f(grass.u.uOrigin, mapAt[0], mapAt[1]);
    gl.uniform1f(grass.u.uScale, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, null);
  }
  /* The sea at low resolution, made to fit the canvas when it changes size. */
  var low = null;
  function lowTarget(w, h) {
    if (low && low.w === w && low.h === h) return low;
    if (low) {
      gl.deleteTexture(low.texture);
      gl.deleteFramebuffer(low.fb);
    }
    makeTexture(gl, UNIT_SEA, gl.LINEAR, gl.CLAMP_TO_EDGE);
    var texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    low = { w: w, h: h, texture: texture, fb: fb };
    return low;
  }

  /* The waves at step `step` (see WAVE_STEPS) into slot `slot` of each
   * cascade's waves: the spectrum, then an inverse FFT along x and along
   * y, the last stage into the waves. */
  function simulate(step, slot) {
    var loop = step / WAVE_STEPS;
    gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
    cascades.forEach(function (c, i) {
      gl.viewport(0, 0, c.n, c.n);
      gl.useProgram(spectrum);
      gl.uniform1i(spectrum.u.uH0, UNIT_FFT);
      gl.uniform1f(spectrum.u.uN, c.n);
      gl.uniform1f(spectrum.u.uSize, c.size);
      gl.uniform1f(spectrum.u.uLoop, loop);
      gl.bindTexture(gl.TEXTURE_2D, c.h0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, c.ping.fb);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(fft);
      gl.uniform1i(fft.u.uInput, UNIT_FFT);
      gl.uniform1f(fft.u.uN, c.n);
      var from = c.ping, to = c.pong, stages = Math.log2(c.n);
      for (var s = 0; s < 2 * stages; s++) {
        gl.uniform1f(fft.u.uAxis, s < stages ? 1 : 0);
        gl.uniform1f(fft.u.uSub, Math.pow(2, s % stages + 1));
        gl.bindTexture(gl.TEXTURE_2D, from.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, s === 2 * stages - 1 ? c.waves[slot].fb : to.fb);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        var swap = from; from = to; to = swap;
      }
      gl.bindTexture(gl.TEXTURE_2D, c.waves[slot].texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    });
    steps[slot] = step;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }

  /* The step each slot of the waves holds; -1 for none yet. */
  var steps = [-1, -1];
  /* Make the slots hold steps `step` and `next`, working out at most the
   * one that is new when time has moved on by a step, and bind them to
   * UNIT_WAVES and UNIT_WAVES_NEXT. */
  function wavesAt(step, next) {
    if (steps.indexOf(step) < 0) simulate(step, steps[0] === next ? 1 : 0);
    if (steps.indexOf(next) < 0) simulate(next, steps[0] === step ? 1 : 0);
    var a = steps.indexOf(step), b = steps.indexOf(next);
    cascades.forEach(function (c, i) {
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[a].texture);
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES_NEXT + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[b].texture);
    });
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }

  var shader = { canvas: canvas, lost: false };
  canvas.addEventListener("webglcontextlost", function (e) {
    e.preventDefault();
    shader.lost = true;
  });
  /* The images `pack` holds (see packVehicles()) onto texture unit `unit`. */
  function uploadPack(unit, held) {
    if (!held.texture) {
      makeTexture(gl, unit, gl.NEAREST, gl.CLAMP_TO_EDGE);
      held.texture = true;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, held.canvas);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }
  /* The ships' reflections (see reflectionInstances()) and the roll's,
   * into the reflection layer, reflection.rect, for the sea shader. */
  function drawReflections(reflection, roll) {
    var rect = reflection.rect, border = -rect[0];
    var layer = fullTarget(reflectHeld, UNIT_REFLECT, rect[2], rect[3], gl.RGBA8, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, rect[2], rect[3]);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    var sprites = reflection.sprites;
    if (sprites.length) {
      var list = sprites.map(function (p) { return { e: [p[0]] }; });
      if (packVehicles(reflectPack, list, null)) uploadPack(UNIT_REFLECT_PACK, reflectPack);
      if (vehicleData.length < sprites.length * VEHICLE_FIELDS) vehicleData = new Float32Array(sprites.length * VEHICLE_FIELDS * 2);
      var count = reflectionInstances(reflectPack, sprites, border, vehicleData);
      vehicleFrom(0);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.useProgram(reflect);
      gl.uniform2f(reflect.u.uSize, rect[2], rect[3]);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    }
    if (roll && reflection.roll) {
      uploadBalls(1, roll.reflected);
      gl.useProgram(ball);
      gl.uniform2f(ball.u.uSize, rect[2], rect[3]);
      gl.uniform2f(ball.u.uBase, roll.base[0] + border, roll.base[1] + border);
      gl.uniform1i(ball.u.uReflected, 1);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, roll.count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
  /* Draw onto this canvas, `width` by `height`, the ground from map
   * origin `origin` at sprite scale, with the copies of the map whose
   * origins are `copies` in view, `seconds` into the sea's motion, with
   * the ships' reflections (see reflectionLayer()), the contrails and
   * pushes (see setSky()) for the clouds' shadows and reflections, the
   * vehicles (see vehicleSprites() in viewport.js) and the Swiss roll
   * (rollBalls() in swissroll.js, or null). The ground is drawn again
   * only when the camera has moved beyond it (see lowGround()) or the
   * canvas changed size. */
  shader.render = function (width, height, origin, copies, scale, seconds, reflection, sky, vehicles, roll) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    var effects = effectsOn();
    /* The grass's detail is shaded into the ground, so turning it on or
     * off draws the ground again. */
    var low = lowGround(width, height, origin, scale);
    var key = [width, height, scale, low.anchor[0], low.anchor[1], effects].join();
    copies.origin = origin;
    /* fullTarget() clears drawnFor when it makes a target anew. */
    fullTarget(groundHeld, UNIT_GROUND, low.w, low.h);
    fullTarget(shadedHeld, UNIT_SHADED, low.w, low.h);
    if (drawnFor !== key) {
      drawGround(copies, scale, low);
      drawnFor = key;
    }
    var loop = (seconds % LOOP_SECONDS) / LOOP_SECONDS;
    var target = lowTarget(Math.ceil(canvas.width / scale), Math.ceil(canvas.height / scale));
    var t = loop * WAVE_STEPS, step = Math.floor(t);
    mark(gl, "waves");
    wavesAt(step, (step + 1) % WAVE_STEPS);
    mark(gl, "sea");
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.w, target.h);
    gl.useProgram(sea);
    gl.uniform1f(sea.u.uLoop, loop);
    gl.uniform1f(sea.u.uWaveBlend, t - step);
    gl.uniform1f(sea.u.uSurf, SURF_WAVES * 2 * Math.PI * loop);
    mark(gl, "cloud keys");
    var drift = cloudDrift(seconds, period), cloudBlend = skies.update(seconds);
    mark(gl, "sea");
    gl.uniform2f(sea.u.uCloudDrift, drift[0], drift[1]);
    gl.uniform1f(sea.u.uCloudBlend, cloudBlend);
    setSky(gl, sea, sky);
    gl.uniform2f(sea.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(sea.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(sea.u.uScale, scale);
    gl.uniform1f(sea.u.uSeaScale, scale);
    var reflecting = reflection.sprites.length > 0 || (!!roll && reflection.roll);
    gl.uniform1i(sea.u.uReflectOn, reflecting ? 1 : 0);
    gl.uniform1i(sea.u.uEffects, effects);
    gl.uniform4fv(sea.u.uGroundGrid, low.grid);
    gl.uniform2f(sea.u.uGroundSize, low.w, low.h);
    if (reflecting) {
      mark(gl, "reflections");
      drawReflections(reflection, roll);
      gl.useProgram(sea);
      gl.uniform4fv(sea.u.uReflectRect, reflection.rect);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.viewport(0, 0, target.w, target.h);
      mark(gl, "sea");
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    /* The land at one pixel per sprite pixel (see COMPOSITE_SHADER), then
     * the canvas from it and the sea. */
    var phase = [((origin[0] % scale) + scale) % scale, ((origin[1] % scale) + scale) % scale];
    var landW = Math.ceil(canvas.width / scale) + 2, landH = Math.ceil(canvas.height / scale) + 2;
    var land = fullTarget(landHeld, UNIT_LAND, landW, landH);
    mark(gl, "vehicles");
    var layer = fullTarget(vehicleLayerHeld, UNIT_VEHICLE_LAYER, landW, landH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, landW, landH);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    if (vehicles && vehicles.length) {
      if (packVehicles(pack, vehicles, atlases[ATLAS_RAIL])) uploadPack(UNIT_VEHICLES, pack);
      if (vehicleData.length < vehicles.length * VEHICLE_FIELDS) vehicleData = new Float32Array(vehicles.length * VEHICLE_FIELDS * 2);
      var drawn = vehicleInstances(pack, vehicles, atlases[ATLAS_RAIL], phase, scale, vehicleData);
      gl.bindBuffer(gl.ARRAY_BUFFER, vehicleBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, drawn.count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.useProgram(vehicle);
      gl.uniform2f(vehicle.u.uSize, landW, landH);
      gl.uniform2f(vehicle.u.uLowGrid, phase[0], phase[1]);
      gl.uniform1f(vehicle.u.uSeaScale, scale);
      gl.uniform4fv(vehicle.u.uGroundGrid, low.grid);
      gl.uniform2f(vehicle.u.uGroundSize, low.w, low.h);
      /* Those behind the roll, the roll, then those in front of it. */
      if (drawn.split > 0) {
        vehicleFrom(0);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, drawn.split);
      }
      if (roll && drawn.roll) {
        uploadBalls(0, roll.upright);
        gl.useProgram(ball);
        gl.uniform2f(ball.u.uSize, landW, landH);
        gl.uniform2f(ball.u.uBase, roll.base[0] + 1, roll.base[1] + 1);
        gl.uniform2f(ball.u.uLowGrid, phase[0], phase[1]);
        gl.uniform1f(ball.u.uSeaScale, scale);
        gl.uniform4fv(ball.u.uGroundGrid, low.grid);
        gl.uniform2f(ball.u.uGroundSize, low.w, low.h);
        gl.uniform1f(ball.u.uRollOrder, roll.tile + ORDER_BASE);
        gl.uniform1i(ball.u.uReflected, 0);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, roll.count);
        gl.useProgram(vehicle);
      }
      if (drawn.count > drawn.split) {
        vehicleFrom(drawn.split);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, drawn.count - drawn.split);
      }
      gl.bindVertexArray(null);
    }
    mark(gl, "land");
    gl.bindFramebuffer(gl.FRAMEBUFFER, land.fb);
    gl.viewport(0, 0, landW, landH);
    gl.useProgram(composite);
    gl.uniform2f(composite.u.uLowGrid, phase[0], phase[1]);
    gl.uniform1f(composite.u.uSeaScale, scale);
    gl.uniform2f(composite.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(composite.u.uLoop, loop);
    gl.uniform1f(composite.u.uSurf, SURF_WAVES * 2 * Math.PI * loop);
    gl.uniform2f(composite.u.uCloudDrift, drift[0], drift[1]);
    gl.uniform1f(composite.u.uCloudBlend, cloudBlend);
    gl.uniform4fv(composite.u.uGroundGrid, low.grid);
    gl.uniform1i(composite.u.uEffects, effects);
    gl.uniform2f(composite.u.uGroundSize, low.w, low.h);
    setSky(gl, composite, sky);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, "upscale");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(upscale);
    gl.uniform2f(upscale.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(upscale.u.uSeaSize, target.w, target.h);
    gl.uniform1f(upscale.u.uSeaScale, scale);
    gl.uniform2f(upscale.u.uLowGrid, phase[0], phase[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, null);
  };
  return shader;
}

/* How far from the land, in sprite pixels, the wash at the water's edge
 * reaches. */
var WASH_PX = 3;
/* Surf lines reaching the shore per loop, one every 12 seconds or so. */
var SURF_WAVES = 22;
/* See REFLECT_WOBBLE and SHIP_REFLECTANCE in the sea shader. Water at
 * this angle reflects only about 3% of light (Fresnel), which would
 * leave the ships' reflections all but invisible; they are made
 * stronger, as the eye expects them on a calm sea. */
var REFLECT_WOBBLE = 6;
var SHIP_REFLECTANCE = 0.45;

/* The shaders, for the WebGPU renderer (watergpu.js) to translate
 * (glsl.js), and what they are drawn with. */
export var WATER_SETUP = {
  LOOP_SECONDS: LOOP_SECONDS, WAVE_STEPS: WAVE_STEPS, CASCADES: CASCADES, SURF_WAVES: SURF_WAVES, SPRITE_FIELDS: SPRITE_FIELDS,
  VEHICLE_FIELDS: VEHICLE_FIELDS, initialSpectra: initialSpectra, depthField: depthField, lowGround: lowGround,
  packVehicles: packVehicles, vehicleInstances: vehicleInstances, reflectionInstances: reflectionInstances, BALL_FIELDS: BALL_FIELDS, ORDER_BASE: ORDER_BASE,
};
export var WATER_GLSL = {
  spectrum: SPECTRUM_SHADER, fft: FFT_SHADER, sea: fragmentShader(unresolvedSlopes()), composite: COMPOSITE_SHADER, upscale: UPSCALE_SHADER,
  grass: GRASS_SHADER, sprite: SPRITE_SHADER, spriteVertex: SPRITE_VERTEX_SHADER, coast: coastShaders(MARK_TEST),
  vehicle: VEHICLE_SHADER, vehicleVertex: VEHICLE_VERTEX_SHADER, reflection: REFLECTION_SHADER, ball: BALL_SHADER, ballVertex: BALL_VERTEX_SHADER,
};

/* --- On the viewport ------------------------------------------------- */

/* Draw the ground and the sea with WebGL where WebGL 2 works, on its own
 * canvas under the viewport's, which then has only what moves on it;
 * otherwise, and with reduced motion, where this is not called, the
 * ground is drawn into a canvas (Viewport.prototype.drawGround()) and
 * the sea is still water of one colour. */
waterMethods.attachWater = function (atlas) {
  var marked = recolouredAtlas(atlas, MARK);
  markGrass(marked);
  markBeach(marked);
  var atlases = this.atlases.slice();
  atlases[ATLAS_TERRAIN] = marked;
  var shader = makeWaterShader(this.world, this.period(), this.sprites, this.groundEnd, atlases);
  if (!shader) return;
  shader.canvas.id = "terrain-gl";
  shader.canvas.setAttribute("aria-hidden", "true");
  if (this.shown) shader.canvas.classList.add("ready");
  this.canvas.parentNode.insertBefore(shader.canvas, this.canvas);
  /* The clouds go over what moves, on a canvas of their own. */
  var clouds = makeClouds(this.period());
  if (clouds) {
    clouds.canvas.id = "clouds";
    clouds.canvas.setAttribute("aria-hidden", "true");
    if (this.shown) clouds.canvas.classList.add("ready");
    this.canvas.parentNode.insertBefore(clouds.canvas, this.canvas.nextSibling);
  }
  this.water = { shader: shader, clouds: clouds, marked: marked, atlases: atlases, ms: 0 };
  /* Frees the ground canvas, which WebGL does without. */
  this.resize();
  this.updateMode();
};

waterMethods.updateWater = function (dt) {
  if (this.water) this.water.ms += dt * 1000;
};

/* The terrain atlas to draw the ground with. */
waterMethods.terrainAtlas = function () {
  if (this.water) return this.water.marked;
  if (!this.stillAtlas) this.stillAtlas = recolouredAtlas(this.atlases[ATLAS_TERRAIN], STILL_WATER);
  return this.stillAtlas;
};

/* Draw the ground, the sea and `vehicles` (see vehicleSprites() in
 * viewport.js) with WebGL, afresh every frame; returns false when WebGL
 * is not drawing, for the viewport to draw them itself. If WebGL's
 * context is lost, the ground is drawn into a canvas, and the sea is
 * still, from then on. */
waterMethods.drawWater = function (vehicles) {
  var water = this.water;
  if (!water) return false;
  if (water.shader.lost) {
    water.shader.canvas.remove();
    if (water.clouds) water.clouds.canvas.remove();
    this.water = null;
    /* The roll's picture, which the GPU drew itself, for drawGround(). */
    this.setRollAmount(this.rollAmount || 0);
    this.resize();
    this.updateMode();
    return false;
  }
  /* The ground reaches beyond the canvas (see lowGround()), and so do the
   * copies drawn into it: their origins, and how many maps along x + y
   * they are, for the order of their tiles (see the sprite shader). */
  var copies = this.copiesInView((2 * GROUND_MARGIN + 2) * this.scale).map(function (c) {
    var o = this.copyOrigin(c[0], c[1]);
    return [o[0], o[1], c[0] + c[1]];
  }, this);
  var sky = { trails: this.contrailUniforms ? this.contrailUniforms() : null, pushes: this.cloudPushes() };
  /* WebGPU draws instead where HDR is shown (watergpu.js). */
  var roll = this.rollBalls();
  if (this.drawGpuWater && this.drawGpuWater(copies, sky, vehicles, roll)) {
    this.groundDirty = false;
    return true;
  }
  water.shader.render(this.canvas.width, this.canvas.height, this.origin(), copies, this.scale, water.ms / 1000, this.reflectionLayer(), sky, vehicles, roll);
  if (water.clouds && water.clouds.lost) {
    water.clouds.canvas.remove();
    water.clouds = null;
  }
  if (water.clouds) water.clouds.render(this.canvas.width, this.canvas.height, this.origin(), this.scale, water.ms / 1000, sky);
  this.groundDirty = false;
  return true;
};

/* The ships' reflections in view of the canvas, for the sea shader, as
 * { sprites, rect, roll }: sprites from shipReflectionSprites() in
 * ships.js; rect the reflection layer the GPU draws them into, in sprite
 * pixels from the canvas's corner, the canvas and a border REFLECT_BORDER
 * wide, as the waves tilt the view that far; and whether the Swiss
 * roll's reflection goes in it too (see BALL_SHADER). */
var REFLECT_BORDER = REFLECT_WOBBLE + 2;
waterMethods.reflectionLayer = function () {
  var w = Math.ceil(this.canvas.width / this.scale), h = Math.ceil(this.canvas.height / this.scale), b = REFLECT_BORDER;
  var on = isOn(EFFECT_REFLECTIONS);
  return {
    sprites: on && this.ships.length && isOn(SHOW_SHIPS) ? this.shipReflectionSprites(w, h) : [],
    rect: [-b, -b, w + 2 * b, h + 2 * b],
    roll: on,
  };
};

/* Push the clouds away from the point of them under the page point
 * (clientX, clientY), at CLOUD_MIDDLE up (see MAX_PUSHES in clouds.js).
 * Pressing again near a push still held keeps that one going: dragging
 * moves the map with the finger, so the point under it stays put. With
 * MAX_PUSHES going, a press is ignored: dropping one before it has
 * faded away would make the clouds jump. */
waterMethods.pushClouds = function (clientX, clientY) {
  var water = this.water;
  if (!water || !water.clouds) return;
  var dpr = window.devicePixelRatio || 1, o = this.origin(), now = water.ms / 1000;
  var u = (clientX * dpr - o[0]) / this.scale, v = (clientY * dpr - o[1]) / this.scale;
  var x = (v + CLOUD_MIDDLE - u / 2) / 2, y = (v + CLOUD_MIDDLE + u / 2) / 2;
  water.holding = [clientX, clientY];
  var pushes = water.pushes || (water.pushes = []);
  function near(p) { return Math.hypot(p.x - x, p.y - y) < 16; }
  var held = pushes.filter(function (p) { return now - p.last < 0.5 && near(p); })[0];
  if (held) {
    held.last = now;
    return;
  }
  if (pushes.length < MAX_PUSHES) pushes.push({ x: x, y: y, start: now, last: now });
};

/* The finger has lifted: the push under it is let go. */
waterMethods.releaseClouds = function () {
  if (this.water) this.water.holding = null;
};

/* The pushes for the shaders, as { data, ground, count }, drifting with
 * the wind once let go, at the copy of the map nearest the camera; and
 * where the line of sight from each, CLOUD_MIDDLE up, meets the ground,
 * for the grass's ripples (uPushGround in grass.js). A finger held still
 * keeps pushing. */
waterMethods.cloudPushes = function () {
  var water = this.water, now = water.ms / 1000;
  if (water.holding) this.pushClouds(water.holding[0], water.holding[1]);
  var pushes = water.pushes = (water.pushes || []).filter(function (p) { return now - p.last < PUSH_LIFE; });
  if (!pushes.length) return null;
  var wind = cloudWind(this.period()), data = water.pushData || (water.pushData = new Float32Array(MAX_PUSHES * 4));
  var ground = water.pushGround || (water.pushGround = new Float32Array(MAX_PUSHES * 4)), w = this.world;
  pushes.forEach(function (p, i) {
    var gone = now - p.last, at = this.nearCamera(p.x + wind[0] * gone, p.y + wind[1] * gone);
    data.set([at[0], at[1], now - p.start, gone], i * 4);
    var cx = at[0] - CLOUD_MIDDLE / 2, cy = at[1] - CLOUD_MIDDLE / 2, cz = 0;
    for (var k = 0; k < 5; k++) {
      cz = w.pixelZ(cx, cy);
      cx = at[0] + (cz - CLOUD_MIDDLE) * 0.5;
      cy = at[1] + (cz - CLOUD_MIDDLE) * 0.5;
    }
    ground.set([cx, cy, cz, 0], i * 4);
  }, this);
  return { data: data, ground: ground, count: pushes.length };
};
