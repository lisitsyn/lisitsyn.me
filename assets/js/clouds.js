/*
 * Clouds: fair-weather cumulus drifting with the wind over the map,
 * growing, merging and fading as they go, lit by the sun, casting soft
 * shadows on the land and the sea (water.js), and reflected in it.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { glslFloat, makeTexture, program } from "./gl.js";
import { MAP_SIZE } from "./map.js";

/* The clouds' shape: noise over the map and over time, whose cells are
 * fractions of the map and of CLOUD_LOOP_SECONDS, warped so the edges
 * billow: gradient noise for where the clouds are, made lumpy by
 * Worley noise, the round cells that give cumulus their cauliflower
 * look, as Perlin-Worley noise (Schneider, "The Real-Time Volumetric
 * Cloudscapes of Horizon Zero Dawn", 2015). Where it is high there is
 * cloud, as thick as it is high (0 to
 * 1 of CLOUD_THICKNESS), cut off where it is low so a third or so of the
 * sky is clear. Its large cells change over minutes and its small ones
 * over seconds, as cumulus grow and fade: TIME_CELLS[k] per loop for
 * octave k. Distances are in world units, 16 to a tile of 25 m. The
 * clouds' bases are CLOUD_BASE up and their tops up to CLOUD_THICKNESS
 * above that: low, and not to scale with the map, which is small, so
 * whole clouds and their shadows fit on the screen together. */
var CLOUD_TEXELS = 512;
var CLOUD_CELLS = 10;
var TIME_CELLS = [4, 6, 10, 16, 24];
/* Worley cells: WORLEY_CELLS per map for the largest octave, changing
 * WORLEY_TIME_CELLS times a loop; then twice and four times as fine. */
var WORLEY_CELLS = 24;
var WORLEY_TIME_CELLS = 8;
/* The lumps on the clouds: Worley cells about 20 and 10 world units
 * across, changing over about 30 and 15 seconds. */
var LUMP_CELLS = 96;
var LUMP_TIME_CELLS = 24;
/* Cloud where the noise (0 to 1) is over CLOUD_COVER, thickening to full
 * over CLOUD_RAMP above it. The noise mostly lies between 0.57 and 0.77
 * (a tenth below, a tenth above): this clouds about a third of the sky. */
var CLOUD_COVER = 0.7;
var CLOUD_RAMP = 0.12;
/* The noise is worked out into a texture CLOUD_TEXELS across, repeating
 * with the map, CLOUD_KEYS times a loop (every 3 seconds), and blended
 * between the last two: the fastest octave changes over 30 seconds, so
 * this does not blur it. As it is the noise that is blended, before it
 * is cut off, clouds grow and shrink between the two, not fade. */
var CLOUD_KEYS = 240;
var CLOUD_BASE = 110;
var CLOUD_THICKNESS = 70;
/* The clouds drift with the wind, (2, 1) map periods every
 * CLOUD_LOOP_SECONDS, about 9 m/s along the sea's wind, so time can
 * wrap and every copy of the map shows the same sky. */
var CLOUD_LOOP_SECONDS = 720;
var CLOUD_DRIFT = [2, 1];
/* A cloud pixel is CLOUD_PIXEL sprite pixels: clouds are soft. */
var CLOUD_PIXEL = 2;
/* The map repeats every PERIOD world units (Viewport.prototype.period()). */
var PERIOD = (MAP_SIZE - 1) * 16;
/* The sun and the light, as in the sea shader (water.js). */
var SUN = [-0.2307, -0.7305, 0.6428];
/* How dark cloud shadow is, against sunlight: what the sky alone lights. */
export var CLOUD_SHADE = 0.5;

/* Where the clouds have drifted to `seconds` in, in world units. */
export function cloudDrift(seconds, period) {
  var loop = (seconds % CLOUD_LOOP_SECONDS) / CLOUD_LOOP_SECONDS;
  return [CLOUD_DRIFT[0] * loop * period, CLOUD_DRIFT[1] * loop * period];
}

var NOISE = [
  "uint cloudHash(uvec3 v) {",
  "  uint h = v.x * 1664525u ^ v.y * 22695477u ^ v.z * 2654435761u;",
  "  h = h * 747796405u + 2891336453u;",
  "  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; h *= 3266489917u; h ^= h >> 16;",
  "  return h;",
  "}",
  "vec3 cloudGradient(vec3 c, vec3 n) {",
  "  uint h = cloudHash(uvec3(mod(c, n)));",
  "  float a = float(h & 1023u) * (6.2831853 / 1024.0), z = float((h >> 10) & 1023u) / 511.5 - 1.0;",
  "  float r = sqrt(max(1.0 - z * z, 0.0));",
  "  return vec3(r * cos(a), r * sin(a), z);",
  "}",
  /* Gradient noise at p, in cells, repeating every n cells. */
  "float cloudNoise(vec3 p, vec3 n) {",
  "  vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);",
  "  float v[8];",
  "  for (int k = 0; k < 8; k++) {",
  "    vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2);",
  "    v[k] = dot(cloudGradient(i + o, n), f - o);",
  "  }",
  "  return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z) * 1.5;",
  "}",
  /* Octaves of it over the map, uv 0 to 1 across it, at time t, 0 to 1
   * through the loop. */
  "float cloudFbm(vec2 uv, float t, int octaves) {",
  "  float s = 0.0, a = 0.5, n = " + glslFloat(CLOUD_CELLS) + ";",
  "  for (int k = 0; k < octaves; k++) {",
  "    float m = TIME_CELLS[k];",
  "    s += a * cloudNoise(vec3(uv * n, t * m), vec3(n, n, m));",
  "    n *= 2.0;",
  "    a *= 0.5;",
  "  }",
  "  return s;",
  "}",
].join("\n");

/* How thick cloud is (0 to 1) where the noise is n: rising gently from
 * the edge and rounding off at the top, as cumulus domes do. */
var THICKNESS_GLSL = [
  "float cloudThickness(float n) {",
  "  return smoothstep(" + glslFloat(CLOUD_COVER) + ", " + glslFloat(CLOUD_COVER + CLOUD_RAMP) + ", n);",
  "}",
].join("\n");

/* The noise at time uTime (0 to 1 through the loop) into red, 0 to 1. */
var SHAPE_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform float uTime;",
  "out vec4 fragColor;",
  "const float TIME_CELLS[" + TIME_CELLS.length + "] = float[](" + TIME_CELLS.map(glslFloat).join(", ") + ");",
  NOISE,
  /* Worley noise at p, in cells, repeating every n cells: 1 at the random
   * point in each cell, falling off away from it. */
  "float worley(vec3 p, vec3 n) {",
  "  vec3 i = floor(p), f = p - i;",
  "  float best = 9.0;",
  "  for (int k = 0; k < 27; k++) {",
  "    vec3 o = vec3(k % 3 - 1, (k / 3) % 3 - 1, k / 9 - 1);",
  "    uint h = cloudHash(uvec3(mod(i + o, n)) + uvec3(7u, 13u, 29u));",
  "    vec3 q = o + vec3(h & 1023u, (h >> 10) & 1023u, (h >> 20) & 1023u) / 1024.0;",
  "    vec3 d = q - f;",
  "    best = min(best, dot(d, d));",
  "  }",
  "  return 1.0 - clamp(sqrt(best), 0.0, 1.0);",
  "}",
  "float worleyFbm(vec2 uv, float t) {",
  "  float s = 0.0, a = 0.625, n = " + glslFloat(WORLEY_CELLS) + ", m = " + glslFloat(WORLEY_TIME_CELLS) + ";",
  "  for (int k = 0; k < 3; k++) {",
  "    s += a * worley(vec3(uv * n, t * m), vec3(n, n, m));",
  "    n *= 2.0;",
  "    m *= 2.0;",
  "    a = k == 0 ? 0.25 : 0.125;",
  "  }",
  "  return s;",
  "}",
  "void main() {",
  "  vec2 uv = gl_FragCoord.xy / " + glslFloat(CLOUD_TEXELS) + ";",
  "  vec2 warp = vec2(cloudFbm(uv + vec2(0.31, 0.17), uTime, 3), cloudFbm(uv + vec2(0.73, 0.59), uTime, 3));",
  "  vec2 at = uv + warp * 0.035;",
  "  float perlin = clamp(cloudFbm(at, uTime, " + TIME_CELLS.length + ") * 0.7 + 0.5, 0.0, 1.0);",
  /* Perlin-Worley: the gradient noise, remapped so it is low wherever the
   * Worley noise is, between its round cells. */
  "  float cells = worleyFbm(at, uTime);",
  "  float lo = cells - 1.0;",
  /* And finer Worley cells into green: the lumps on the clouds' tops. */
  "  float lumps = 0.6 * worley(vec3(uv * " + glslFloat(LUMP_CELLS) + ", uTime * " + glslFloat(LUMP_TIME_CELLS) + "), vec3(" + glslFloat(LUMP_CELLS) + ", " + glslFloat(LUMP_CELLS) + ", " + glslFloat(LUMP_TIME_CELLS) + "))",
  "              + 0.4 * worley(vec3(uv * " + glslFloat(2 * LUMP_CELLS) + ", uTime * " + glslFloat(2 * LUMP_TIME_CELLS) + "), vec3(" + glslFloat(2 * LUMP_CELLS) + ", " + glslFloat(2 * LUMP_CELLS) + ", " + glslFloat(2 * LUMP_TIME_CELLS) + "));",
  "  fragColor = vec4(clamp((perlin - lo) / (1.0 - lo), 0.0, 1.0), lumps, 0.0, 1.0);",
  "}",
].join("\n");

/* How much sunlight reaches each cloud's top, into green: up a ray toward
 * the sun from the top, the cloud standing above the ray takes light, as
 * Beer-Lambert's law has it. The noise stays in red and the lumps move
 * to blue. */
var LIGHT_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uShape;",
  "out vec4 fragColor;",
  THICKNESS_GLSL,
  "void main() {",
  "  vec2 uv = gl_FragCoord.xy / " + glslFloat(CLOUD_TEXELS) + ";",
  "  float n = texture(uShape, uv).r, top = cloudThickness(n) * " + glslFloat(CLOUD_THICKNESS) + ", depth = 0.0;",
  "  vec2 toSun = vec2(" + glslFloat(SUN[0] / SUN[2]) + ", " + glslFloat(SUN[1] / SUN[2]) + ") / " + glslFloat(PERIOD) + ";",
  "  for (int k = 1; k <= 12; k++) {",
  "    float up = float(k) * " + glslFloat(CLOUD_THICKNESS / 12) + ";",
  "    float above = cloudThickness(texture(uShape, uv + toSun * up).r) * " + glslFloat(CLOUD_THICKNESS) + " - (top + up);",
  "    depth += max(above, 0.0);",
  "  }",
  "  fragColor = vec4(n, exp(-depth * 0.035), texture(uShape, uv).g, 1.0);",
  "}",
].join("\n");

/* The clouds of context gl, which must render to float textures
 * (EXT_color_buffer_float): two key frames of them (see CLOUD_KEYS), on
 * texture units unit and unit + 1, repeating, with mipmaps for soft
 * shadows: red the noise, green the sunlight on the clouds' tops. Unit
 * unit + 2 is used while they are worked out. update(seconds) works out
 * the key frames that time falls between, if they are new, binds the
 * earlier on unit and the later on unit + 1, and returns how far between
 * them it is. Null where they cannot be made. */
export function cloudKeys(gl, unit) {
  var shape = program(gl, SHAPE_SHADER), light = program(gl, LIGHT_SHADER);
  if (!shape || !light) return null;
  var n = CLOUD_TEXELS, levels = Math.log2(n) + 1;
  function target(u) {
    makeTexture(gl, u, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    var t = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, n, n);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok ? { texture: t, fb: fb } : null;
  }
  var scratch = target(unit + 2), slots = [target(unit), target(unit + 1)], keys = [-1, -1];
  if (!scratch || !slots[0] || !slots[1]) return null;
  gl.useProgram(light);
  gl.uniform1i(light.u.uShape, unit + 2);
  /* Key frame `key` into slot `slot`, leaving the context as it was. */
  function make(key, slot) {
    var viewport = gl.getParameter(gl.VIEWPORT), framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    var current = gl.getParameter(gl.CURRENT_PROGRAM), active = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.viewport(0, 0, n, n);
    gl.useProgram(shape);
    gl.uniform1f(shape.u.uTime, key / CLOUD_KEYS);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scratch.fb);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0 + unit + 2);
    gl.bindTexture(gl.TEXTURE_2D, scratch.texture);
    gl.useProgram(light);
    gl.bindFramebuffer(gl.FRAMEBUFFER, slots[slot].fb);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, slots[slot].texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    keys[slot] = key;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    gl.useProgram(current);
    gl.activeTexture(active);
  }
  return {
    update: function (seconds) {
      var t = (seconds % CLOUD_LOOP_SECONDS) / CLOUD_LOOP_SECONDS * CLOUD_KEYS, key = Math.floor(t), next = (key + 1) % CLOUD_KEYS;
      if (keys.indexOf(key) < 0) make(key, keys[0] === next ? 1 : 0);
      if (keys.indexOf(next) < 0) make(next, keys[0] === key ? 1 : 0);
      var active = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, slots[keys.indexOf(key)].texture);
      gl.activeTexture(gl.TEXTURE0 + unit + 1);
      gl.bindTexture(gl.TEXTURE_2D, slots[keys.indexOf(next)].texture);
      gl.activeTexture(active);
      return t - key;
    },
  };
}

/* GLSL for the ground and the sea, with uniforms uClouds and uCloudsNext
 * (the key frames from cloudKeys()), uCloudBlend (how far between them),
 * uCloudDrift (cloudDrift()) and uPeriod:
 * cloudAt(w, lod) for the clouds over world point w (their thickness,
 * the sunlight on their tops, and their lumps), cloudShadow(w) for world
 * point w on the ground at height 0, 1 in the
 * sun and down to CLOUD_SHADE under thick cloud, its edges soft as the
 * sun is not a point; and cloudSeen(w, r) for the cloud, as its colour
 * (premultiplied) and cover, along ray r up from w, for reflections.
 * Water at the angle the map is seen at reflects about 3% of light
 * (Fresnel), which would leave the clouds' reflections all but
 * invisible; CLOUD_GLOSS more is added, as the eye expects to see them,
 * as the ships' are (SHIP_REFLECTANCE in water.js). */
export var CLOUD_GLOSS = 0.1;
export var CLOUD_GLSL = [
  THICKNESS_GLSL,
  /* The clouds over world point w: their thickness and the sunlight on
   * them, at mipmap level lod. */
  "vec4 cloudAt(vec2 w, float lod) {",
  "  vec2 uv = (w - uCloudDrift) / uPeriod;",
  "  vec4 c = mix(textureLod(uClouds, uv, lod), textureLod(uCloudsNext, uv, lod), uCloudBlend);",
  "  return vec4(cloudThickness(c.r), c.g, c.b, 0.0);",
  "}",
  "float cloudShadow(vec2 w) {",
  "  vec2 c = w + vec2(" + glslFloat(SUN[0] / SUN[2]) + ", " + glslFloat(SUN[1] / SUN[2]) + ") * " + glslFloat(CLOUD_BASE + 0.35 * CLOUD_THICKNESS) + ";",
  "  float t = cloudAt(c, 2.5).r;",
  "  return mix(1.0, " + glslFloat(CLOUD_SHADE) + ", smoothstep(0.02, 0.45, t));",
  "}",
  "vec4 cloudSeen(vec2 w, vec3 r, vec3 sunLight, vec3 skyLight) {",
  "  if (r.z < 0.05) return vec4(0.0);",
  "  vec4 c = cloudAt(w + r.xy / r.z * " + glslFloat(CLOUD_BASE) + ", 1.5);",
  /* Seen from the sea, a cloud's sunlit flank and its base: brighter
   * than the sky where the sun is on it. */
  "  float cover = smoothstep(0.02, 0.35, c.r);",
  "  vec3 base = skyLight * 0.8 + sunLight * (0.45 + 0.35 * exp(-c.r * 3.0)) * c.g;",
  "  return vec4(base * cover, cover);",
  "}",
].join("\n");

/* The clouds themselves, drawn on a canvas of their own over everything
 * that moves, as a volume: each pixel's view ray is marched down through
 * the layer of cloud, from its top to its base, adding up the light the
 * cloud scatters toward the eye and how much of what lies behind it
 * gets through, as Hillaire integrates it ("Physically Based Sky,
 * Atmosphere and Cloud Rendering in Frostbite", 2016). The cloud's
 * density at a point comes from the map of it (cloudAt()), as Nubis
 * builds 3D clouds from 2D maps (Schneider, 2015): flat at the base,
 * rising in columns as tall as the cloud is thick, rounded and thinning
 * at the top, and lumpy, the lumps shifting with height so the billows
 * look solid. Rows are as on the screen. */
var MARCH_STEPS = 24;
/* Extinction per world unit of fully dense cloud: a column of it the
 * full thickness through is all but opaque. */
var CLOUD_SIGMA = 0.11;
var CLOUD_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform sampler2D uClouds;",
  "uniform sampler2D uCloudsNext;",
  "uniform float uCloudBlend;",
  "uniform vec2 uCloudDrift;",
  "uniform float uPeriod;",
  "uniform vec2 uOrigin;",
  "uniform float uScale;",
  "uniform float uPixel;",
  "uniform vec2 uLow;",
  "out vec4 fragColor;",
  "const vec3 SUN = vec3(" + SUN.map(glslFloat).join(", ") + ");",
  "const vec3 SUN_LIGHT = vec3(0.80, 0.77, 0.70);",
  "const vec3 SKY_LIGHT = vec3(0.50, 0.54, 0.58);",
  "const float BASE = " + glslFloat(CLOUD_BASE) + ", THICK = " + glslFloat(CLOUD_THICKNESS) + ";",
  "const float SIGMA = " + glslFloat(CLOUD_SIGMA) + ";",
  CLOUD_GLSL,
  "const vec3 VIEW = vec3(0.4082483, 0.4082483, 0.8164966);",
  /* Henyey and Greenstein's phase function, g from -1 (back) to 1. */
  "float henyeyGreenstein(float c, float g) {",
  "  float d = 1.0 + g * g - 2.0 * g * c;",
  "  return (1.0 - g * g) / (12.566371 * d * sqrt(d));",
  "}",
  "vec3 toSrgb(vec3 c) {",
  "  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));",
  "}",
  /* The world point at height z that screen point (u, v), in sprite
   * pixels from the map origin, shows: screen v = x + y - z. */
  "vec2 under(vec2 at, float z) {",
  "  return vec2(at.y + z - at.x * 0.5, at.y + z + at.x * 0.5) * 0.5;",
  "}",
  /* The cloud at world point w, height share h (0 at the base, 1 at the
   * top of the layer): its density, 0 to 1, how high its column reaches
   * (as a share), and the sunlight on its top (cloudAt()). */
  "vec3 cloud(vec2 w, float h) {",
  "  vec4 c = cloudAt(w, 0.0);",
  "  if (c.r <= 0.0) return vec3(0.0, 0.0, c.g);",
  "  float top = c.r * (0.55 + 0.9 * c.b);",
  /* Lumps a little way off, for higher up, so the billows are not the
   * same all the way up. */
  "  float lumps = mix(c.b, cloudAt(w + vec2(23.0, -17.0) * h, 0.0).b, h);",
  "  float d = smoothstep(0.0, 0.06, h) * clamp((top - h) / 0.07, 0.0, 1.0);",
  "  d = clamp(d - pow(1.0 - lumps, 1.2) * (1.3 - 0.6 * c.r), 0.0, 1.0);",
  "  return vec3(d, top, c.g);",
  "}",
  "void main() {",
  "  vec2 px = vec2(gl_FragCoord.x, uLow.y - gl_FragCoord.y) * uPixel;",
  "  vec2 at = (px - uOrigin) / uScale;",
  "  float dz = THICK / " + glslFloat(MARCH_STEPS) + ", ds = dz / VIEW.z;",
  /* Start each pixel's march a random way into its first step, so the
   * steps do not show as bands. */
  "  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);",
  "  float through = 1.0;",
  "  vec3 light = vec3(0.0);",
  "  float cosTheta = dot(-SUN, VIEW);",
  "  for (int k = 0; k < " + MARCH_STEPS + "; k++) {",
  "    float z = BASE + THICK - (float(k) + jitter) * dz;",
  "    float h = (z - BASE) / THICK;",
  "    vec3 c = cloud(under(at, z), h);",
  "    if (c.x <= 0.001) continue;",
  "    float sigma = c.x * SIGMA;",
  /* Sunlight here: through the cloud a short way toward the sun, three
   * samples along it, so bulges facing the sun are lit and the folds
   * behind them shaded (as the light march of Schneider, 2015), and,
   * beyond, through the clouds as worked out for this one's top. */
  "    vec2 w = under(at, z);",
  "    float depth = -0.5 * log(max(c.z, 1e-4));",
  "    float last = 0.0;",
  "    for (int l = 0; l < 3; l++) {",
  "      float reach = l == 0 ? 3.0 : l == 1 ? 8.0 : 16.0;",
  "      float hl = h + SUN.z * reach / THICK;",
  "      if (hl < 1.0) depth += cloud(w + SUN.xy * reach, hl).x * SIGMA * (reach - last);",
  "      last = reach;",
  "    }",
  "    float scattered = 0.0, a = 1.0, b = 1.0, g = 1.0;",
  "    for (int o = 0; o < 3; o++) {",
  "      float phase = mix(henyeyGreenstein(cosTheta, 0.8 * g), henyeyGreenstein(cosTheta, -0.3 * g), 0.3);",
  "      scattered += b * exp(-a * depth) * phase * 12.566;",
  "      a *= 0.5;",
  "      b *= 0.5;",
  "      g *= 0.5;",
  "    }",
  "    float powder = 1.0 - exp(-2.0 * sigma * 6.0);",
  "    vec3 source = SUN_LIGHT * scattered * powder * 1.9 + SKY_LIGHT * (0.2 + 0.5 * h) * exp(-SIGMA * max(c.y - h, 0.0) * THICK * 0.3);",
  "    float step = exp(-sigma * ds);",
  "    light += through * source * (1.0 - step);",
  "    through *= step;",
  "    if (through < 0.02) break;",
  "  }",
  "  float alpha = 1.0 - through;",
  "  if (alpha < 0.002) {",
  "    fragColor = vec4(0.0);",
  "    return;",
  "  }",
  "  vec3 c = 1.0 - exp(-light / alpha * 1.4);",
  "  fragColor = vec4(toSrgb(c) * alpha, alpha);",
  "}",
].join("\n");

var UNIT_CLOUDS = 0;

/* The clouds' own WebGL 2 canvas, to go over the page's, or null where
 * it cannot be made. render(width, height, origin, scale, seconds, period)
 * draws them for a page canvas width by height with the map's origin
 * there at sprite scale `scale`. Its context can be lost, after which
 * clouds.lost is true. */
export function makeClouds(period) {
  var canvas = document.createElement("canvas");
  var gl = canvas.getContext && canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  var draw = program(gl, CLOUD_SHADER), keys = cloudKeys(gl, UNIT_CLOUDS);
  if (!draw || !keys) return null;
  gl.useProgram(draw);
  gl.uniform1i(draw.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(draw.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.uniform1f(draw.u.uPeriod, period);
  var clouds = { canvas: canvas, lost: false };
  canvas.addEventListener("webglcontextlost", function (e) {
    e.preventDefault();
    clouds.lost = true;
  });
  clouds.render = function (width, height, origin, scale, seconds) {
    var pixel = scale * CLOUD_PIXEL, w = Math.ceil(width / pixel), h = Math.ceil(height / pixel);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    var drift = cloudDrift(seconds, period), blend = keys.update(seconds);
    gl.viewport(0, 0, w, h);
    gl.uniform1f(draw.u.uCloudBlend, blend);
    gl.uniform2f(draw.u.uCloudDrift, drift[0], drift[1]);
    gl.uniform2f(draw.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(draw.u.uScale, scale);
    gl.uniform1f(draw.u.uPixel, pixel);
    gl.uniform2f(draw.u.uLow, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return clouds;
}
