/*
 * The ground, drawn by WebGL 2 where it works: the ground sprites, trees
 * and buildings from a list of them on the GPU, the grass with a surface
 * (grass.js), and the sea, drawn by a pixel shader instead of sprites: deep water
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
import { ATLAS_RAIL, ATLAS_TERRAIN, ATLAS_TOWN, ATLAS_TREES, CELL_H, ROW_WATER } from "./map.js";
import { GRASS_GLSL, markGrass } from "./grass.js";
import { makeRandom } from "./random.js";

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

/* Grass, with its surface (grass.js), shaded into a copy of the ground
 * each time the ground is redrawn rather than every frame, as it does
 * not move. The water's MARK is left as it is. Rows are as in the
 * ground canvas: row 0 at the top. */
var GRASS_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uGround;",
  "uniform vec2 uSize;",
  "uniform vec2 uOrigin;",
  "uniform float uScale;",
  "uniform float uPeriod;",
  "out vec4 fragColor;",
  GRASS_GLSL,
  "void main() {",
  "  vec4 ground = texture(uGround, gl_FragCoord.xy / uSize);",
  "  fragColor = isGrass(ground.rgb) ? vec4(grass(ground.rgb, floor((gl_FragCoord.xy - uOrigin) / uScale), uPeriod), 1.0) : ground;",
  "}",
].join("\n");

/* The sea is smooth, so it is drawn at one pixel per sprite pixel, a
 * quarter of the work on a high-density screen; this puts it under the
 * ground, with its grass shaded, at full resolution, blending between
 * its pixels, so the land and the coastline stay as sharp as the sprites. */
var COMPOSITE_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uGround;",
  "uniform sampler2D uSea;",
  "uniform vec2 uSize;",
  "uniform vec2 uSeaSize;",
  "uniform float uSeaScale;",
  "out vec4 fragColor;",
  MARK_TEST,
  "void main() {",
  "  vec4 ground = texture(uGround, vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize);",
  "  fragColor = isWater(ground.rgb) ? vec4(texture(uSea, gl_FragCoord.xy / (uSeaSize * uSeaScale)).rgb, 1.0) : vec4(ground.rgb, 1.0);",
  "}",
].join("\n");

/* The ground: each ground sprite, then each tree and building, of every
 * copy of the map in view, as Viewport.prototype.drawGround() draws them
 * into a canvas, but from a list of them kept on the GPU (the viewport's
 * sprites, see cacheTiles()), so moving the camera only moves where they
 * are drawn from. Each sprite is two triangles, six vertices; its pixels
 * are fetched from its atlas as they are, as OpenGFX sprites are either
 * opaque or clear. Rows are as in a canvas: row 0 at the top. */
var SPRITE_FIELDS = 7;
var SPRITE_VERTEX_SHADER = [
  "#version 300 es",
  "in ivec3 aSource;",
  "in ivec4 aRect;",
  "uniform vec2 uOrigin;",
  "uniform float uScale;",
  "uniform vec2 uSize;",
  "flat out ivec3 vSource;",
  "out vec2 vAt;",
  "void main() {",
  "  int v = gl_VertexID;",
  "  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);",
  "  vec2 size = vec2(aRect.xy);",
  "  vec2 at = uOrigin + (vec2(aRect.zw) + corner * size) * uScale;",
  "  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);",
  "  vAt = corner * size;",
  "  vSource = aSource;",
  "}",
].join("\n");
var SPRITE_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "precision highp int;",
  "uniform highp sampler2D uAtlas[4];",
  "flat in ivec3 vSource;",
  "in vec2 vAt;",
  "out vec4 fragColor;",
  "void main() {",
  "  ivec2 p = vSource.yz + ivec2(floor(vAt));",
  "  vec4 c;",
  "  if (vSource.x == " + ATLAS_TERRAIN + ") c = texelFetch(uAtlas[" + ATLAS_TERRAIN + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_TREES + ") c = texelFetch(uAtlas[" + ATLAS_TREES + "], p, 0);",
  "  else if (vSource.x == " + ATLAS_TOWN + ") c = texelFetch(uAtlas[" + ATLAS_TOWN + "], p, 0);",
  "  else c = texelFetch(uAtlas[" + ATLAS_RAIL + "], p, 0);",
  "  if (c.a < 0.5) discard;",
  "  fragColor = vec4(c.rgb, 1.0);",
  "}",
].join("\n");

var VERTEX_SHADER = [
  "#version 300 es",
  "in vec2 aPos;",
  "void main() { gl_Position = vec4(aPos, 0.0, 1.0); }",
].join("\n");

function glslFloat(v) { return Number.isInteger(v) ? v.toFixed(1) : String(v); }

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
    "uniform vec2 uReflectSize;",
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
    "const vec3 FOAM = vec3(0.78, 0.80, 0.80);",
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
    MARK_TEST,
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
    "      water = water || isWater(texture(uGround, q / uSize).rgb);",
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
    /* Tiles from the shore, and which way is out to sea. */
    "  float tiles = tilesAt(w);",
    /* Within 2.5 tiles of the shore, where the surf and the noise for it
     * are made; near fades their effects out before then, so nothing
     * changes at the edge. */
    "  bool shore = tiles < 2.5;",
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
    var r = glslFloat(c.repeats), args = "uv * " + r + ", dx * " + r + ", dy * " + r;
    return "  slope += mix(textureGrad(uWaves[" + i + "], " + args + ").xy, textureGrad(uWavesNext[" + i + "], " + args + ").xy, uWaveBlend);";
  }), [
    "  slope *= mix(0.3, 1.0, open);",
    "  float steepness = length(slope) / SLOPE_RMS;",
    /* Breakers: lines that keep roughly to the coast, bent and broken by
     * a slow noise so no two run alike. */
    /* Noise costs the most here, so each kind is made only where it
     * shows: the surf's near the shore, the finer octaves there and where
     * a whitecap may break. */
    "  float gust = ripple(uv, vec3(14.0, 9.0, 0.0)).x;",
    "  bool breaks = steepness + gust * 2.5 > 1.8;",
    "  float surf = 0.0, breaking = 0.0;",
    "  vec3 r1 = vec3(0.0), r2 = vec3(0.0), r3 = vec3(0.0);",
    "  if (shore) {",
    "    vec2 seaward = vec2(tilesAt(w + vec2(6.0, 0.0)) - tilesAt(w - vec2(6.0, 0.0)), tilesAt(w + vec2(0.0, 6.0)) - tilesAt(w - vec2(0.0, 6.0))) / 12.0;",
    "    surf = tiles * 5.0 + uSurf + ripple(uv, vec3(40.0, 12.0, 0.0)).x * 6.0;",
    "    breaking = smoothstep(-0.25, 0.25, ripple(uv, vec3(24.0, 10.0, 0.0)).x + 0.15);",
    "    slope += 0.2 * (1.0 - open) * breaking * cos(surf) * 5.0 * seaward;",
    "  }",
    "  if (shore || breaks) {",
    "    r1 = ripple(uv, vec3(" + RIPPLE_OCTAVES[0].map(glslFloat).join(", ") + ", 0.0));",
    "    r2 = ripple(uv, vec3(" + RIPPLE_OCTAVES[1].map(glslFloat).join(", ") + ", 0.0));",
    "    r3 = ripple(uv, vec3(" + RIPPLE_OCTAVES[2].map(glslFloat).join(", ") + ", 0.0));",
    "  }",
    /* Light focused through the ripples onto the seabed: the bright
     * lines where two octaves both cross zero. */
    "  float caustics = near * pow(1.0 - min(abs(r1.x) * 3.0, 1.0), 6.0) * pow(1.0 - min(abs(r2.x) * 3.0, 1.0), 3.0);",
    "  vec3 n = normalize(vec3(-slope, 1.0));",
    /* Light reaching the water: the sky's and, on the sunlit side of each
     * wave, the sun's. */
    "  vec3 light = SKY_LIGHT + SUN_LIGHT * SUN.z;",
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
    "  vec3 c = below + sky * fresnel(cosView);",
    /* Ships reflected, in front of the sky: their reflections (one pixel
     * per sprite pixel, alpha premultiplied, see reflectionLayer()) are
     * looked up where the waves tilt the view, so they waver and break. */
    "  if (uReflectOn) {",
    "    vec2 tilt = vec2(2.0 * (slope.y - slope.x), slope.x + slope.y) * REFLECT_WOBBLE;",
    "    vec4 ship = texture(uReflect, (at / uSeaScale + tilt) / uReflectSize);",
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
    "  c += SUN_LIGHT * fresnel(dot(mirror, VIEW)) * facets / (4.0 * VIEW.z * pow(mirror.z, 4.0));",
    /* Foam. Surf comes in lines that keep to the coast, sharp in front
     * and trailing foam behind; a thin wash runs up the sand at the edge;
     * out at sea a few crests break into whitecaps. */
    "  float noise = 0.5 + r1.x * 1.2 + r2.x * 0.6;",
    "  float behind = fract(surf / (2.0 * PI));",
    "  float foam = near * exp(-tiles * 2.2) * breaking * exp(-behind * 10.0) * smoothstep(0.1, 0.5, noise);",
    "  foam = max(foam, exp(-tiles * 16.0) * (0.5 + 0.5 * noise));",
    /* Whitecaps where waves are steepest, mostly in gusts (a slow, broad
     * noise), torn at the edge: a fraction of a per cent of the sea, as
     * Monahan's whitecap coverage gives for this wind. */
    "  float crest = steepness + gust * 2.5 + r1.x * 1.2;",
    "  float torn = smoothstep(-0.05, 0.2, r2.x + r3.x * 0.8);",
    "  foam = max(foam, smoothstep(2.6, 3.1, crest) * torn * open * 0.9);",
    "  c = mix(c, FOAM * light / PI, clamp(foam, 0.0, 1.0));",
    /* Tone-map the sun's glitter softly, and dither, so the dark sea's
     * gradients do not band. */
    "  c = 1.0 - exp(-c * EXPOSURE);",
    "  vec3 srgb = toSrgb(c) + (hash(at) + hash(at + 17.31) - 1.0) / 255.0;",
    "  fragColor = vec4(srgb, 1.0);",
    "}",
  ]).join("\n");
}

function compile(gl, type, source) {
  var shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

function makeTexture(gl, unit, filter, wrap) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
}

/* A program of the vertex shader `vertex` (VERTEX_SHADER, one triangle
 * covering the target, by default) and fragment shader `fragment`, its
 * attributes at locations 0, 1, ... in the order of `attributes`. */
function program(gl, fragment, vertex, attributes) {
  var vs = compile(gl, gl.VERTEX_SHADER, vertex || VERTEX_SHADER), fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  var p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  (attributes || ["aPos"]).forEach(function (name, i) { gl.bindAttribLocation(p, i, name); });
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  p.u = {};
  for (var i = 0, count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < count; i++) {
    var name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
    p.u[name] = gl.getUniformLocation(p, name);
  }
  return p;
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
 * ships' reflections, the ground with its grass shaded, and the atlases
 * the ground's sprites come from. */
var UNIT_GROUND = 0, UNIT_DEPTH = 1, UNIT_WAVES = 2, UNIT_WAVES_NEXT = UNIT_WAVES + CASCADES.length;
var UNIT_FFT = UNIT_WAVES_NEXT + CASCADES.length, UNIT_SEA = UNIT_FFT + 1, UNIT_REFLECT = UNIT_SEA + 1, UNIT_SHADED = UNIT_REFLECT + 1, UNIT_ATLAS = UNIT_SHADED + 1;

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
  var sea = program(gl, fragmentShader(unresolvedSlopes())), spectrum = program(gl, SPECTRUM_SHADER), fft = program(gl, FFT_SHADER);
  var composite = program(gl, COMPOSITE_SHADER), grass = program(gl, GRASS_SHADER);
  var sprite = program(gl, SPRITE_SHADER, SPRITE_VERTEX_SHADER, ["aPos", "aSource", "aRect"]);
  if (!sea || !spectrum || !fft || !composite || !grass || !sprite) return null;
  /* One triangle covering the whole target. */
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  var n = world.size - 1;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  makeTexture(gl, UNIT_DEPTH, gl.LINEAR, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, depthField(world));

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
  var spriteArray = gl.createVertexArray();
  gl.bindVertexArray(spriteArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, sprites, gl.STATIC_DRAW);
  [1, 2].forEach(function (loc) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribDivisor(loc, 1);
  });
  gl.bindVertexArray(null);
  var layers = [[0, groundEnd / SPRITE_FIELDS], [groundEnd / SPRITE_FIELDS, sprites.length / SPRITE_FIELDS]];
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  atlases.forEach(function (image, i) {
    makeTexture(gl, UNIT_ATLAS + i, gl.NEAREST, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  gl.useProgram(sprite);
  gl.uniform1iv(sprite.u.uAtlas, atlases.map(function (_, i) { return UNIT_ATLAS + i; }));
  gl.useProgram(sea);
  gl.uniform1i(sea.u.uGround, UNIT_GROUND);
  gl.uniform1i(sea.u.uDepth, UNIT_DEPTH);
  gl.uniform1iv(sea.u.uWaves, CASCADES.map(function (_, i) { return UNIT_WAVES + i; }));
  gl.uniform1iv(sea.u.uWavesNext, CASCADES.map(function (_, i) { return UNIT_WAVES_NEXT + i; }));
  gl.uniform1f(sea.u.uPeriod, period);
  gl.uniform1i(sea.u.uReflect, UNIT_REFLECT);
  makeTexture(gl, UNIT_REFLECT, gl.LINEAR, gl.CLAMP_TO_EDGE);
  gl.useProgram(grass);
  gl.uniform1i(grass.u.uGround, UNIT_GROUND);
  gl.uniform1f(grass.u.uPeriod, period);
  gl.useProgram(composite);
  gl.uniform1i(composite.u.uGround, UNIT_SHADED);
  gl.uniform1i(composite.u.uSea, UNIT_SEA);
  /* The ground, and the ground with its grass shaded, at full
   * resolution: a texture on `unit` and a framebuffer to draw into it,
   * in `held`, made anew when the canvas changes size. */
  function fullTarget(held, unit, w, h) {
    if (held.target && held.target.w === w && held.target.h === h) return held.target;
    if (held.target) {
      gl.deleteTexture(held.target.texture);
      gl.deleteFramebuffer(held.target.fb);
    }
    makeTexture(gl, unit, gl.NEAREST, gl.CLAMP_TO_EDGE);
    var texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    held.target = { w: w, h: h, texture: texture, fb: fb };
    drawnFor = null;
    return held.target;
  }
  var groundHeld = {}, shadedHeld = {}, drawnFor = null;

  /* The ground into its target: black, then each layer of sprites in
   * every copy of the map in view (`copies`, their origins), and then
   * the ground with its grass shaded. */
  function drawGround(copies, scale) {
    var w = canvas.width, h = canvas.height;
    var ground = fullTarget(groundHeld, UNIT_GROUND, w, h), shaded = fullTarget(shadedHeld, UNIT_SHADED, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, ground.fb);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(sprite);
    gl.uniform2f(sprite.u.uSize, w, h);
    gl.uniform1f(sprite.u.uScale, scale);
    gl.bindVertexArray(spriteArray);
    layers.forEach(function (layer) {
      var bytes = layer[0] * SPRITE_FIELDS * 4, stride = SPRITE_FIELDS * 4;
      gl.vertexAttribIPointer(1, 3, gl.INT, stride, bytes);
      gl.vertexAttribIPointer(2, 4, gl.INT, stride, bytes + 12);
      copies.forEach(function (o) {
        gl.uniform2f(sprite.u.uOrigin, o[0], o[1]);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, layer[1] - layer[0]);
      });
    });
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shaded.fb);
    gl.useProgram(grass);
    gl.uniform2f(grass.u.uSize, w, h);
    gl.uniform2f(grass.u.uOrigin, copies.origin[0], copies.origin[1]);
    gl.uniform1f(grass.u.uScale, scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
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
  /* Draw onto this canvas, `width` by `height`, the ground from map
   * origin `origin` at sprite scale, with the copies of the map whose
   * origins are `copies` in view, `seconds` into the sea's motion, with
   * the ships' reflections (a canvas at one pixel per sprite pixel, or
   * null when none is in view). The ground is drawn again only when the
   * camera has moved or the canvas changed size. */
  shader.render = function (width, height, origin, copies, scale, seconds, reflection) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    var key = [width, height, scale, origin[0], origin[1]].join();
    copies.origin = origin;
    /* fullTarget() clears drawnFor when it makes a target anew. */
    fullTarget(groundHeld, UNIT_GROUND, width, height);
    fullTarget(shadedHeld, UNIT_SHADED, width, height);
    if (drawnFor !== key) {
      drawGround(copies, scale);
      drawnFor = key;
    }
    var loop = (seconds % LOOP_SECONDS) / LOOP_SECONDS;
    var target = lowTarget(Math.ceil(canvas.width / scale), Math.ceil(canvas.height / scale));
    var t = loop * WAVE_STEPS, step = Math.floor(t);
    wavesAt(step, (step + 1) % WAVE_STEPS);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.w, target.h);
    gl.useProgram(sea);
    gl.uniform1f(sea.u.uLoop, loop);
    gl.uniform1f(sea.u.uWaveBlend, t - step);
    gl.uniform1f(sea.u.uSurf, SURF_WAVES * 2 * Math.PI * loop);
    gl.uniform2f(sea.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(sea.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(sea.u.uScale, scale);
    gl.uniform1f(sea.u.uSeaScale, scale);
    gl.uniform1i(sea.u.uReflectOn, reflection ? 1 : 0);
    if (reflection) {
      gl.activeTexture(gl.TEXTURE0 + UNIT_REFLECT);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, reflection);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
      gl.uniform2f(sea.u.uReflectSize, reflection.width, reflection.height);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(composite);
    gl.uniform2f(composite.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(composite.u.uSeaSize, target.w, target.h);
    gl.uniform1f(composite.u.uSeaScale, scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return shader;
}

/* Surf lines reaching the shore per loop. */
var SURF_WAVES = 22;
/* See REFLECT_WOBBLE and SHIP_REFLECTANCE in the sea shader. Water at
 * this angle reflects only about 3% of light (Fresnel), which would
 * leave the ships' reflections all but invisible; they are made
 * stronger, as the eye expects them on a calm sea. */
var REFLECT_WOBBLE = 6;
var SHIP_REFLECTANCE = 0.35;

/* --- On the viewport ------------------------------------------------- */

/* Draw the ground and the sea with WebGL where WebGL 2 works, on its own
 * canvas under the viewport's, which then has only what moves on it;
 * otherwise, and with reduced motion, where this is not called, the
 * ground is drawn into a canvas (Viewport.prototype.drawGround()) and
 * the sea is still water of one colour. */
waterMethods.attachWater = function (atlas) {
  var marked = recolouredAtlas(atlas, MARK);
  markGrass(marked);
  var atlases = this.atlases.slice();
  atlases[ATLAS_TERRAIN] = marked;
  var shader = makeWaterShader(this.world, this.period(), this.sprites, this.groundEnd, atlases);
  if (!shader) return;
  shader.canvas.id = "terrain-gl";
  shader.canvas.setAttribute("aria-hidden", "true");
  if (this.shown) shader.canvas.classList.add("ready");
  this.canvas.parentNode.insertBefore(shader.canvas, this.canvas);
  this.water = { shader: shader, marked: marked, ms: 0 };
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

/* Draw the ground and the sea with WebGL, afresh every frame, and clear
 * the viewport's canvas for what moves; returns false when WebGL is not
 * drawing, for the viewport to draw the ground itself. If WebGL's
 * context is lost, the ground is drawn into a canvas, and the sea is
 * still, from then on. */
waterMethods.drawWater = function () {
  var water = this.water;
  if (!water) return false;
  if (water.shader.lost) {
    water.shader.canvas.remove();
    this.water = null;
    this.resize();
    this.updateMode();
    return false;
  }
  var copies = this.copiesInView().map(function (c) { return this.copyOrigin(c[0], c[1]); }, this);
  water.shader.render(this.canvas.width, this.canvas.height, this.origin(), copies, this.scale, water.ms / 1000, this.reflectionLayer());
  this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  this.groundDirty = false;
  return true;
};

/* The ships' reflections, at one pixel per sprite pixel, for the sea
 * shader; null when none is in view. */
waterMethods.reflectionLayer = function () {
  if (!this.ships.length || !this.drawShipReflections) return null;
  var w = Math.ceil(this.canvas.width / this.scale), h = Math.ceil(this.canvas.height / this.scale);
  var c = this.water.reflection;
  if (!c) c = this.water.reflection = document.createElement("canvas");
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  var ctx = c.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = false;
  return this.drawShipReflections(ctx) ? c : null;
};
