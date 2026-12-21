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
import { P3_GLSL, glsl, glslConsts, glslFloat, makeTexture, program, useDisplayP3 } from "./gl.js";
import { mipLevels } from "./gpu.js";
import { mark } from "./profile.js";
import { WORLD_SIZE, mapCells } from "../world/map.js";
import { EFFECTS_GLSL, EFFECT_CLOUDS, EFFECT_SHADOWS, MODE_NIGHT, NIGHT_GLSL, effectsOn } from "../page/settings.js";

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
const CLOUD_TEXELS = 768;
const CLOUD_CELLS = mapCells(10);
const TIME_CELLS = [4, 6, 10, 16, 24];
/* Worley cells: WORLEY_CELLS per map for the largest octave, changing
 * WORLEY_TIME_CELLS times a loop; then twice and four times as fine. */
const WORLEY_CELLS = mapCells(24);
const WORLEY_TIME_CELLS = 8;
/* The lumps on the clouds: Worley cells about 20 and 10 world units
 * across, changing over about 30 and 15 seconds. */
const LUMP_CELLS = mapCells(96);
const LUMP_TIME_CELLS = 24;
/* Cloud where the noise (0 to 1) is over CLOUD_COVER, thickening to full
 * over CLOUD_RAMP above it. The noise mostly lies between 0.57 and 0.77
 * (a tenth below, a tenth above): this clouds about a third of the sky. */
const CLOUD_COVER = 0.7;
const CLOUD_RAMP = 0.12;
/* The noise is worked out into a texture CLOUD_TEXELS across, repeating
 * with the map (mapCells() in map.js), CLOUD_KEYS times a loop (every 3 seconds), and blended
 * between the last two: the fastest octave changes over 30 seconds, so
 * this does not blur it. As it is the noise that is blended, before it
 * is cut off, clouds grow and shrink between the two, not fade. */
const CLOUD_KEYS = 240;
const CLOUD_BASE = 110;
const CLOUD_THICKNESS = 70;
export const CLOUD_MIDDLE = CLOUD_BASE + CLOUD_THICKNESS / 2;
/* The sky's time wraps every CLOUD_LOOP_SECONDS (cloudWindAt()). */
const CLOUD_LOOP_SECONDS = 720;
/* A cloud pixel is CLOUD_PIXEL sprite pixels: clouds are soft, and at 3
 * they cost under half what they did at 2 (see ?profile=1, profile.js). */
const CLOUD_PIXEL = 3;
/* The map repeats every PERIOD world units (Viewport.prototype.period()). */
const PERIOD = (WORLD_SIZE - 1) * 16;
/* The sun and the light, as in the sea shader (water.js). */
const SUN = [-0.2307, -0.7305, 0.6428];
/* How dark cloud shadow is, against sunlight: what the sky alone lights. */
export const CLOUD_SHADE = 0.5;
/* How far apart, in world units, the looks that blur a cloud's shadow
 * are taken, and how quickly light dims through thicker cloud. */
const SHADOW_SPREAD = 14, SHADOW_DENSITY = 3.2;

/* Contrails (aircraft.js), drawn with the clouds as thin clouds of their
 * own. Aircraft fly straight at a steady speed, so a whole contrail is a
 * straight line, its age changing along it: where the engines would be
 * now, E, plus a times V for the part a seconds old, for a from its
 * youngest to its oldest. A contrail is two tubes of cloud along it,
 * one behind each engine, drawing together over TRAIL_MERGE seconds: it
 * appears TRAIL_FORM seconds behind the engines, firm and narrow, widens
 * slowly, stays firm for TRAIL_FIRM seconds, then dissolves, worn away
 * by noise that eats more of it the older it is, until it is gone at
 * TRAIL_LIFE. Contrails stay where they were laid: they do not drift
 * with the wind. Up to MAX_TRAILS are drawn, each as three vec4s:
 * (E, youngest age), (V, oldest age), (the way across the trail, half
 * the gap between the engines, a random number). */
export const MAX_TRAILS = 6;
export const TRAIL_LIFE = 25;
const TRAIL_FORM = 0.35, TRAIL_FIRM = 4, TRAIL_MERGE = 8;
/* How much wider, in world units, a trail spreads as it dissolves, most
 * of it within ten seconds of firming; and how far, in world units, it
 * wobbles sideways as it ages, in bends WOBBLE_LENGTH long. */
const TRAIL_SPREAD_OUT = 4;
const WOBBLE_SIZE = 3, WOBBLE_LENGTH = 35;
/* How long the noise's patches are along a trail and across it, in
 * world units. */
const NOISE_ALONG = 9, NOISE_ACROSS = 2;
/* Optical depth through the middle of a trail, seen across it. */
const TRAIL_DEPTH = 1.4;

/* Pushes: pressing on the map pushes the clouds away from the point
 * under the finger, at CLOUD_MIDDLE up (waterMethods.pushClouds() in
 * water.js), as if blowing a hole in them: they are moved out from it
 * by up to PUSH_SHIFT and cleared in the middle, over a patch
 * PUSH_RADIUS across that widens by PUSH_SPREAD times the square root
 * of the seconds since the push began; after the finger lifts, the push
 * drifts with the wind and the clouds flow back over PUSH_RECOVER
 * seconds. Contrails are left as they are. Up to MAX_PUSHES go at once;
 * presses beyond that are ignored (see pushClouds() in water.js), so
 * none is ever cut off. Each is a vec4: (centre, seconds since it began, seconds since the finger last
 * held it). */
export const MAX_PUSHES = 4;
export const PUSH_LIFE = 6;
const PUSH_RADIUS = 20, PUSH_SPREAD = 25, PUSH_SHIFT = 35, PUSH_RECOVER = 2.5;

/* The wind the clouds move with: a smooth field over the map, which
 * swirls without piling up anywhere, as each of WIND_MODES is a wave of
 * a stream function across the map: [kx, ky] waves across it, along x
 * and y, `speed` its strongest in world units a second, `phase`, and
 * `turns` times a loop (CLOUD_LOOP_SECONDS) it shifts, so the wind turns
 * slowly and time can still wrap. Where their waves cancel the air is
 * all but still, and the clouds there stay. In world units a second at
 * world point (x, y), `seconds` in, for a map repeating every `period`;
 * the same as cloudWind() in CLOUD_GLSL. */
const WIND_MODES = [[1, 0, 4, 0.3, 1], [0, 1, 4, 1.7, -1], [1, 1, 3, 2.9, 2], [2, -1, 2.5, 4.1, 1], [1, -2, 2.5, 5.3, -1]];
export function cloudWindAt(x, y, seconds, period) {
  const t = (seconds % CLOUD_LOOP_SECONDS) / CLOUD_LOOP_SECONDS * 2 * Math.PI, v = [0, 0];
  WIND_MODES.forEach((m) => {
    const k = Math.hypot(m[0], m[1]), c = m[2] * Math.cos(2 * Math.PI * (m[0] * x + m[1] * y) / period + m[3] + m[4] * t);
    v[0] += c * m[1] / k;
    v[1] -= c * m[0] / k;
  });
  return v;
}
const WIND_GLSL = `vec2 cloudWind(vec2 w) {\n  float t = uCloudDrift.x / ${CLOUD_LOOP_SECONDS.toFixed(1)} * 6.2831853;\n  vec2 v = vec2(0.0);\n${
  WIND_MODES.map((m) => {
    const k = Math.hypot(m[0], m[1]);
    return `  v += ${m[2].toFixed(4)} * cos(6.2831853 * (${m[0].toFixed(1)} * w.x + ${m[1].toFixed(1)} * w.y) / uPeriod + ${m[3].toFixed(4)} + ${m[4].toFixed(1)} * t) * vec2(${(m[1] / k).toFixed(6)}, ${(-m[0] / k).toFixed(6)});\n`;
  }).join("")}  return v;\n}`;

/* The sky runs at CLOUD_PACE of the rest's speed (the water's clock,
 * waterMethods.updateWater() in water.js): the seconds of its own clock,
 * which cloudDrift(), cloudWindAt() and the key frames go by, at the
 * water's `seconds`. */
const CLOUD_PACE = 2 / 3;
export function skySeconds(seconds) { return seconds * CLOUD_PACE; }

/* The sky's clock for the shaders, as uCloudDrift: seconds into the
 * loop, and 0. */
export function cloudDrift(seconds) {
  return [seconds % CLOUD_LOOP_SECONDS, 0];
}

/* The clouds move with the wind as a flow map does it: each place's
 * clouds slide with its wind for FLOW_WINDOW seconds, then start again
 * from where they were. Two layers take turns, half a window apart, each
 * faded out before it starts again (FLOW_FADE, fractions of the window),
 * so the start is never seen; where the wind blows, the clouds of the
 * one fading in are elsewhere and look newly formed, and where it is
 * still both layers are alike and nothing changes. The windows start a
 * little later along the map's diagonal, so the sky does not change all
 * at once. FLOW_WINDOW divides CLOUD_LOOP_SECONDS. As the wind differs
 * from place to place, a slide also stretches the clouds, the more the
 * longer it goes on: FLOW_WINDOW is short enough that they keep their
 * shape, not drawn out into long thin bands. */
export const FLOW_WINDOW = 20;
const FLOW_FADE = [0.1, 0.4];

const NOISE = glsl`${glslConsts({ CLOUD_CELLS })}
uint cloudHash(uvec3 v) {
  uint h = v.x * 1664525u ^ v.y * 22695477u ^ v.z * 2654435761u;
  h = h * 747796405u + 2891336453u;
  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; h *= 3266489917u; h ^= h >> 16;
  return h;
}
vec3 cloudGradient(vec3 c, vec3 n) {
  uint h = cloudHash(uvec3(mod(c, n)));
  float a = float(h & 1023u) * (6.2831853 / 1024.0), z = float((h >> 10) & 1023u) / 511.5 - 1.0;
  float r = sqrt(max(1.0 - z * z, 0.0));
  return vec3(r * cos(a), r * sin(a), z);
}
/* Gradient noise at p, in cells, repeating every n cells. */
float cloudNoise(vec3 p, vec3 n) {
  vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float v[8];
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2);
    v[k] = dot(cloudGradient(i + o, n), f - o);
  }
  return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z) * 1.5;
}
/* Octaves of it over the map, uv 0 to 1 across it, at time t, 0 to 1
 * through the loop. */
float cloudFbm(vec2 uv, float t, int octaves) {
  float s = 0.0, a = 0.5, n = CLOUD_CELLS;
  for (int k = 0; k < octaves; k++) {
    float m = TIME_CELLS[k];
    s += a * cloudNoise(vec3(uv * n, t * m), vec3(n, n, m));
    n *= 2.0;
    a *= 0.5;
  }
  return s;
}`;

/* How thick cloud is (0 to 1) where the noise is n: rising gently from
 * the edge and rounding off at the top, as cumulus domes do. */
const THICKNESS_GLSL = glsl`${glslConsts({ CLOUD_COVER, CLOUD_RAMP })}
float cloudThickness(float n) {
  return smoothstep(CLOUD_COVER, (CLOUD_COVER + CLOUD_RAMP), n);
}`;

/* The noise at time uTime (0 to 1 through the loop) into red, 0 to 1. */
const SHAPE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ CLOUD_TEXELS, LUMP_CELLS, LUMP_TIME_CELLS, WORLEY_CELLS, WORLEY_TIME_CELLS })}
uniform float uTime;
out vec4 fragColor;
const float TIME_CELLS[${TIME_CELLS.length}] = float[](${TIME_CELLS.map(glslFloat).join(", ")});
${NOISE}
/* Worley noise at p, in cells, repeating every n cells: 1 at the random
 * point in each cell, falling off away from it. */
float worley(vec3 p, vec3 n) {
  vec3 i = floor(p), f = p - i;
  float best = 9.0;
  for (int k = 0; k < 27; k++) {
    vec3 o = vec3(k % 3 - 1, (k / 3) % 3 - 1, k / 9 - 1);
    uint h = cloudHash(uvec3(mod(i + o, n)) + uvec3(7u, 13u, 29u));
    vec3 q = o + vec3(h & 1023u, (h >> 10) & 1023u, (h >> 20) & 1023u) / 1024.0;
    vec3 d = q - f;
    best = min(best, dot(d, d));
  }
  return 1.0 - clamp(sqrt(best), 0.0, 1.0);
}
float worleyFbm(vec2 uv, float t) {
  float s = 0.0, a = 0.625, n = WORLEY_CELLS, m = WORLEY_TIME_CELLS;
  for (int k = 0; k < 3; k++) {
    s += a * worley(vec3(uv * n, t * m), vec3(n, n, m));
    n *= 2.0;
    m *= 2.0;
    a = k == 0 ? 0.25 : 0.125;
  }
  return s;
}
void main() {
  vec2 uv = gl_FragCoord.xy / CLOUD_TEXELS;
  vec2 warp = vec2(cloudFbm(uv + vec2(0.31, 0.17), uTime, 3), cloudFbm(uv + vec2(0.73, 0.59), uTime, 3));
  vec2 at = uv + warp * 0.035;
  float perlin = clamp(cloudFbm(at, uTime, ${TIME_CELLS.length}) * 0.7 + 0.5, 0.0, 1.0);
  /* Perlin-Worley: the gradient noise, remapped so it is low wherever the
   * Worley noise is, between its round cells. */
  float cells = worleyFbm(at, uTime);
  float lo = cells - 1.0;
  /* And finer Worley cells into green: the lumps on the clouds' tops. */
  float lumps = 0.6 * worley(vec3(uv * LUMP_CELLS, uTime * LUMP_TIME_CELLS), vec3(LUMP_CELLS, LUMP_CELLS, LUMP_TIME_CELLS))
              + 0.4 * worley(vec3(uv * 2.0 * LUMP_CELLS, uTime * 2.0 * LUMP_TIME_CELLS), vec3(2.0 * LUMP_CELLS, 2.0 * LUMP_CELLS, 2.0 * LUMP_TIME_CELLS));
  fragColor = vec4(clamp((perlin - lo) / (1.0 - lo), 0.0, 1.0), lumps, 0.0, 1.0);
}`;

/* How much sunlight reaches each cloud's top, into green: up a ray toward
 * the sun from the top, the cloud standing above the ray takes light, as
 * Beer-Lambert's law has it. The noise stays in red and the lumps move
 * to blue. */
const LIGHT_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ CLOUD_TEXELS, CLOUD_THICKNESS, PERIOD, SUN })}
uniform sampler2D uShape;
out vec4 fragColor;
${THICKNESS_GLSL}
void main() {
  vec2 uv = gl_FragCoord.xy / CLOUD_TEXELS;
  float n = texture(uShape, uv).r, top = cloudThickness(n) * CLOUD_THICKNESS, depth = 0.0;
  vec2 toSun = vec2(SUN.x / SUN.z, SUN.y / SUN.z) / PERIOD;
  for (int k = 1; k <= 12; k++) {
    float up = float(k) * CLOUD_THICKNESS / 12.0;
    float above = cloudThickness(texture(uShape, uv + toSun * up).r) * CLOUD_THICKNESS - (top + up);
    depth += max(above, 0.0);
  }
  fragColor = vec4(n, exp(-depth * 0.035), texture(uShape, uv).g, 1.0);
}`;

/* The clouds of context gl, which must render to float textures
 * (EXT_color_buffer_float): two key frames of them (see CLOUD_KEYS), on
 * texture units unit and unit + 1, repeating, with mipmaps for soft
 * shadows: red the noise, green the sunlight on the clouds' tops. Unit
 * unit + 2 is used while they are worked out. update(seconds) works out
 * the key frames that time falls between, if they are new, binds the
 * earlier on unit and the later on unit + 1, and returns how far between
 * them it is. Null where they cannot be made. */
export function cloudKeys(gl, unit) {
  const shape = program(gl, SHAPE_SHADER), light = program(gl, LIGHT_SHADER);
  if (!shape || !light) return null;
  const n = CLOUD_TEXELS, levels = mipLevels(n);
  function target(u) {
    makeTexture(gl, u, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    const t = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, n, n);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok ? { texture: t, fb } : null;
  }
  const scratch = target(unit + 2), slots = [target(unit), target(unit + 1)], keys = [-1, -1];
  if (!scratch || !slots[0] || !slots[1]) return null;
  gl.useProgram(light);
  gl.uniform1i(light.u.uShape, unit + 2);
  /* Key frame `key` into slot `slot`, leaving the context as it was. */
  function make(key, slot) {
    const viewport = gl.getParameter(gl.VIEWPORT), framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const current = gl.getParameter(gl.CURRENT_PROGRAM), active = gl.getParameter(gl.ACTIVE_TEXTURE);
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
    update (seconds) {
      const t = (seconds % CLOUD_LOOP_SECONDS) / CLOUD_LOOP_SECONDS * CLOUD_KEYS, key = Math.floor(t), next = (key + 1) % CLOUD_KEYS;
      if (!keys.includes(key)) make(key, keys[0] === next ? 1 : 0);
      if (!keys.includes(next)) make(next, keys[0] === key ? 1 : 0);
      const active = gl.getParameter(gl.ACTIVE_TEXTURE);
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
 * uCloudDrift (the sky's clock, cloudDrift()) and uPeriod:
 * cloudAt(w, lod) for the clouds over world point w (their thickness,
 * the sunlight on their tops, and their lumps), cloudShadow(w) for world
 * point w on the ground at height 0, 1 in the
 * sun and down to CLOUD_SHADE under thick cloud, its edges soft as the
 * sun is not a point (contrails cast none); and cloudSeen(w, r)
 * for the clouds and contrails, as their colour (premultiplied) and
 * cover, along ray r up from w, for reflections. Contrails are in
 * uTrails, uTrailCount of them (see MAX_TRAILS).
 * Water at the angle the map is seen at reflects about 3% of light
 * (Fresnel), which would leave the clouds' reflections all but
 * invisible; CLOUD_GLOSS more is added, as the eye expects to see them,
 * as the ships' are (SHIP_REFLECTANCE in water.js). */
export const CLOUD_GLOSS = 0.1;
export const CLOUD_GLSL = glsl`${glslConsts({ CLOUD_BASE, CLOUD_MIDDLE, CLOUD_SHADE, CLOUD_THICKNESS, FLOW_FADE, FLOW_WINDOW, NOISE_ACROSS, NOISE_ALONG, PUSH_LIFE, PUSH_RADIUS, PUSH_RECOVER, PUSH_SHIFT, PUSH_SPREAD, SHADOW_DENSITY, SHADOW_SPREAD, SUN, TRAIL_DEPTH, TRAIL_FIRM, TRAIL_FORM, TRAIL_LIFE, TRAIL_MERGE, TRAIL_SPREAD_OUT, WOBBLE_LENGTH, WOBBLE_SIZE }, { EFFECT_CLOUDS, EFFECT_SHADOWS, MAX_PUSHES, MAX_TRAILS, MODE_NIGHT })}
uniform vec4 uTrails[${3 * MAX_TRAILS}];
uniform int uTrailCount;
uniform vec4 uPushes[${MAX_PUSHES}];
uniform int uPushCount;
${THICKNESS_GLSL}
/* How far the pushes have moved what is over world point w at height z,
 * and how much of it they have cleared (see MAX_PUSHES). A push is
 * centred under the finger: at CLOUD_MIDDLE, and, higher or lower,
 * along the line of sight from there (screen v = x + y - z). */
vec2 pushAt(vec2 w, float z, out float clear) {
  vec2 moved = vec2(0.0);
  clear = 0.0;
  for (int k = 0; k < MAX_PUSHES; k++) {
    if (k >= uPushCount) break;
    vec4 p = uPushes[k];
    vec2 d = w - p.xy - (z - CLOUD_MIDDLE) * 0.5;
    float r = length(d), size = PUSH_RADIUS + PUSH_SPREAD * sqrt(p.z);
    /* Fading as e^(-t / PUSH_RECOVER), rescaled to be exactly 0 at
     * PUSH_LIFE, when the push is dropped, so nothing jumps then. */
    float strength = (1.0 - exp(-p.z / 0.3)) * max((exp(-p.w / PUSH_RECOVER) - (exp(- PUSH_LIFE / PUSH_RECOVER))) / (1.0 - exp(- PUSH_LIFE / PUSH_RECOVER)), 0.0);
    float x = r / size;
    /* x e^(-x^2) peaks at 0.43, a little way out from the middle. */
    moved += d / max(r, 1e-3) * strength * PUSH_SHIFT / 0.43 * x * exp(-x * x);
    clear = max(clear, strength * exp(-2.0 * x * x));
  }
  return moved;
}
/* Where the cloud now over world point w was before the pushes moved
 * it, and how much of it they have cleared. */
vec2 pushed(vec2 w, out float clear) {
  return w - pushAt(w, CLOUD_MIDDLE, clear);
}
${WIND_GLSL}
/* The key frames' clouds over world point w, moved on by 'shift'. */
vec4 cloudLayer(vec2 w, vec2 shift, float lod) {
  vec2 uv = (w - shift) / uPeriod;
  return mix(textureLod(uClouds, uv, lod), textureLod(uCloudsNext, uv, lod), uCloudBlend);
}
/* The clouds over world point w: their thickness and the sunlight on
 * them, at mipmap level lod; moved by the wind (FLOW_WINDOW). */
vec4 cloudAt(vec2 w, float lod) {
  if (!effect(EFFECT_CLOUDS)) return vec4(0.0, 1.0, 0.0, 0.0);
  float clear = 0.0;
  if (uPushCount > 0) w = pushed(w, clear);
  vec2 v = cloudWind(w) * FLOW_WINDOW;
  float a = fract(uCloudDrift.x / FLOW_WINDOW + (w.x + w.y) / uPeriod);
  float b = fract(a + 0.5);
  float wa = a < 0.5 ? smoothstep(FLOW_FADE.x, FLOW_FADE.y, a) : 1.0 - smoothstep(1.0 - FLOW_FADE.y, 1.0 - FLOW_FADE.x, a);
  vec4 c = mix(cloudLayer(w, v * b, lod), cloudLayer(w, v * a, lod), wa);
  return vec4(cloudThickness(c.r) * (1.0 - clear), c.g, c.b, 0.0);
}
/* Optical depth through the contrails along the line through o in
 * direction d (a unit vector): for each, the point of its line nearest
 * this one, and how far this line passes from either engine's trail
 * there. */
/* Gradient noise in two dimensions, 0 to 1, smooth and without the
 * grid-aligned blobs value noise has, for the streaks along a trail. */
float trailGradient(vec2 p) {
  vec2 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float v[4];
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k & 1, k >> 1);
    float a = fract(sin(dot(i + o, vec2(127.1, 311.7))) * 43758.5453) * 6.2831853;
    v[k] = dot(vec2(cos(a), sin(a)), f - o);
  }
  return 0.5 + 0.7 * mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y);
}
float trailDepth(vec3 o, vec3 d) {
  float depth = 0.0;
  for (int k = 0; k < MAX_TRAILS; k++) {
    if (k >= uTrailCount) break;
    vec4 A = uTrails[3 * k], B = uTrails[3 * k + 1], C = uTrails[3 * k + 2];
    vec3 v = B.xyz, w0 = A.xyz - o;
    float vv = dot(v, v), vd = dot(v, d), den = vv - vd * vd;
    float age = clamp(den > 1e-6 ? (vd * dot(d, w0) - dot(v, w0)) / den : A.w, A.w, B.w);
    if (age < TRAIL_FORM * 0.4) continue;
    vec3 p = A.xyz + age * v;
    vec2 side = C.xy, fwd = vec2(side.y, -side.x);
    /* Wobble: the trail meanders sideways, along a slow noise, more the
     * older it is. */
    float along = dot(p.xy, fwd);
    float wobble = (trailGradient(vec2(along / WOBBLE_LENGTH, C.w * 13.0)) - 0.5) * 2.0;
    p.xy += side * wobble * WOBBLE_SIZE * smoothstep(2.0, TRAIL_LIFE * 0.6, age);
    vec3 off = p - o;
    off -= dot(off, d) * d;
    /* One trail behind each engine, C.z either side of the middle,
     * drawing together over TRAIL_MERGE seconds as their vortices do. */
    vec3 apart = vec3(side * C.z * mix(0.45, 1.0, exp(-age / TRAIL_MERGE)), 0.0);
    apart -= dot(apart, d) * d;
    /* Narrow while firm; as it dissolves it spreads out wide. */
    float r = 0.45 + 0.22 * sqrt(age) + TRAIL_SPREAD_OUT * (1.0 - exp(-max(age - TRAIL_FIRM, 0.0) / 6.0));
    float across = exp(-dot(off + apart, off + apart) / (r * r)) + exp(-dot(off - apart, off - apart) / (r * r));
    if (across < 0.002) continue;
    float form = smoothstep(TRAIL_FORM * 0.4, TRAIL_FORM * 1.4, age);
    /* Noise in the trail's own frame, so it stays put with the trail:
     * along it and across it, where the ray passes it. */
    vec2 n = vec2(dot(p.xy, fwd) / NOISE_ALONG, dot(-off, vec3(side, 0.0)) / NOISE_ACROSS + C.w * 17.0);
    float noise = 0.5 * trailGradient(n) + 0.3 * trailGradient(n * 2.7 + 5.3) + 0.2 * trailGradient(n * vec2(6.1, 5.3) + 9.1);
    /* Firm at first; then the noise eats it, more as it ages, from the
     * edges in. */
    float eaten = smoothstep(TRAIL_FIRM, TRAIL_LIFE * 0.85, age) * 1.15 + 0.3 * (1.0 - across) * smoothstep(TRAIL_FIRM * 0.5, TRAIL_FIRM * 2.0, age);
    /* Even firm, a trail is uneven: denser and thinner by the noise. */
    float dissolve = smoothstep(eaten - 0.08, eaten + 0.12, noise) * (0.45 + 1.1 * noise);
    float sine = sqrt(max(1.0 - vd * vd / vv, 0.0));
    depth += TRAIL_DEPTH * form * 0.82 * inversesqrt(r) * across * dissolve / max(sine, 0.25);
  }
  return depth;
}
float cloudShadow(vec2 w) {
  /* No sun at night, so no shadows: the moon is too weak to cast them. */
  if (!effect(EFFECT_SHADOWS) || effect(MODE_NIGHT)) return 1.0;
  vec2 c = w + vec2(SUN.x / SUN.z, SUN.y / SUN.z) * (CLOUD_BASE + 0.35 * CLOUD_THICKNESS);
  /* Sunlight is scattered through a cloud more than blocked by it:
   * its shadow is broad and soft, the blur of several looks at the
   * cloud a little apart, and dappled, as thinner parts and the cloud's
   * lumps (a sharper look) let more light through, so it fades with
   * the cloud's thickness rather than stopping at an edge. */
  float t = 0.0;
  for (int k = 0; k < 6; k++) {
    float a = float(k) * 1.0472;
    t += cloudAt(c + vec2(cos(a), sin(a)) * SHADOW_SPREAD, 3.5).r;
  }
  t = 0.6 * t / 6.0 + 0.4 * cloudAt(c, 1.0).r;
  float clear = exp(-SHADOW_DENSITY * t);
  return mix(1.0, CLOUD_SHADE, 1.0 - clear);
}
vec4 cloudSeen(vec2 w, vec3 r, vec3 sunLight, vec3 skyLight) {
  if (r.z < 0.05) return vec4(0.0);
  /* Where ray r meets the middle of the cloud layer: the lower r runs,
   * the further off, so a reflection moves and stretches as the waves
   * tilt the water. */
  vec4 c = cloudAt(w + r.xy / r.z * CLOUD_MIDDLE, 1.5);
  /* Seen from the sea, a cloud's sunlit flank and its base: brighter
   * than the sky where the sun is on it. A low ray crosses more of the
   * layer, 1 / r.z times its thickness, so thin cloud covers more. */
  float cover = 1.0 - exp(-5.0 * c.r / max(r.z, 0.2));
  vec3 base = skyLight * 0.8 + sunLight * (0.45 + 0.35 * exp(-c.r * 3.0)) * c.g;
  /* Contrails, higher up, behind the clouds from below. */
  float trail = 1.0 - exp(-trailDepth(vec3(w, 0.0), r));
  vec3 seen = base * cover + (1.0 - cover) * trail * (skyLight * 0.8 + sunLight * 0.8);
  return vec4(seen, 1.0 - (1.0 - cover) * (1.0 - trail));
}`;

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
const MARCH_STEPS = 16;
/* Extinction per world unit of fully dense cloud: a column of it the
 * full thickness through is all but opaque. */
const CLOUD_SIGMA = 0.11;
/* At night the towns' light (cityGlow() in citylights.js) under a cloud
 * lights it from below: CITY_GLOW of it, as the canvas has it, where the
 * cloud is thick, less where thin. */
const CITY_GLOW = [0.28, 0.19, 0.1];
/* Mach cones: behind an aircraft as it breaks through to supersonic
 * speed (machCone() in aircraft.js) its shock wave, a cone CONE_SLOPE as wide as it is long
 * back from the nose (sin 30 degrees at Mach 2), bends the light coming
 * through it, so what is under it, the ground, the sea and the clouds,
 * looks pushed out of place by up to CONE_PUSH sprite pixels, in a band
 * CONE_WIDTH wide along its edge, fading out over CONE_LENGTH, and the
 * band is whitened by up to CONE_TINT, as the air there condenses. Up to
 * MAX_CONES, each two vec4s in uCones: its apex in canvas pixels, its
 * way back on the screen (a unit vector); its strength (0 to 1), and
 * canvas pixels to a sprite pixel. machCones(xy) is how far canvas pixel
 * xy looks moved, and how white it is made. */
export const MAX_CONES = 4;
const CONE_SLOPE = 0.58, CONE_PUSH = 12, CONE_WIDTH = 6, CONE_LENGTH = 140, CONE_TINT = 0.45;
export const CONE_GLSL = `${glslConsts({ CONE_LENGTH, CONE_PUSH, CONE_SLOPE, CONE_TINT, CONE_WIDTH }, { MAX_CONES })}
uniform vec4 uCones[${2 * MAX_CONES}];
uniform int uConeCount;
vec3 machCones(vec2 xy) {
  vec2 shift = vec2(0.0);
  float tint = 0.0;
  for (int k = 0; k < MAX_CONES; k++) {
    if (k >= uConeCount) break;
    vec4 a = uCones[2 * k], b = uCones[2 * k + 1];
    vec2 back = a.zw, side = vec2(-back.y, back.x), p = (xy - a.xy) / b.y;
    float behind = dot(p, back), across = dot(p, side);
    if (behind <= 0.0 || behind >= CONE_LENGTH) continue;
    /* Across the cone's edge, in band widths: out from it positive. */
    float d = (abs(across) - behind * CONE_SLOPE) / CONE_WIDTH;
    float fade = b.x * (1.0 - behind / CONE_LENGTH) * smoothstep(0.0, 8.0, behind);
    shift += side * sign(across) * CONE_PUSH * fade * d * exp(0.5 - d * d) * b.y;
    tint += CONE_TINT * fade * exp(-d * d);
  }
  return vec3(shift, min(tint, 1.0));
}`;

const CLOUD_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ CLOUD_BASE, CLOUD_SIGMA, CLOUD_THICKNESS, MARCH_STEPS, CITY_GLOW }, { MODE_NIGHT })}
uniform sampler2D uClouds;
uniform sampler2D uCityGlow;
uniform sampler2D uCloudsNext;
uniform float uCloudBlend;
uniform vec2 uCloudDrift;
uniform float uPeriod;
uniform vec2 uOrigin;
uniform float uScale;
uniform float uPixel;
uniform vec2 uLow;
uniform bool uP3;
out vec4 fragColor;
${P3_GLSL}
${CONE_GLSL}
const vec3 SUN = vec3(${SUN.map(glslFloat).join(", ")});
const vec3 SUN_LIGHT = vec3(0.80, 0.77, 0.70);
const vec3 SKY_LIGHT = vec3(0.50, 0.54, 0.58);
const float BASE = CLOUD_BASE, THICK = CLOUD_THICKNESS;
const float SIGMA = CLOUD_SIGMA;
${EFFECTS_GLSL}
${NIGHT_GLSL}
${CLOUD_GLSL}
const vec3 VIEW = vec3(0.4082483, 0.4082483, 0.8164966);
/* Henyey and Greenstein's phase function, g from -1 (back) to 1. */
float henyeyGreenstein(float c, float g) {
  float d = 1.0 + g * g - 2.0 * g * c;
  return (1.0 - g * g) / (12.566371 * d * sqrt(d));
}
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
/* Sunlight scattered toward the eye by cloud that light has reached
 * through optical depth 'depth': a two-lobe phase function, and the
 * light scattered many times summed as octaves, each reaching deeper
 * and scattering more evenly (see the march below). */
float sunScatter(float depth, float cosTheta) {
  float scattered = 0.0, a = 1.0, b = 1.0, g = 1.0;
  for (int o = 0; o < 3; o++) {
    float phase = mix(henyeyGreenstein(cosTheta, 0.8 * g), henyeyGreenstein(cosTheta, -0.3 * g), 0.3);
    scattered += b * exp(-a * depth) * phase * 12.566;
    a *= 0.5;
    b *= 0.5;
    g *= 0.5;
  }
  return scattered;
}
/* The world point at height z that screen point (u, v), in sprite
 * pixels from the map origin, shows: screen v = x + y - z. */
vec2 under(vec2 at, float z) {
  return vec2(at.y + z - at.x * 0.5, at.y + z + at.x * 0.5) * 0.5;
}
/* The cloud at world point w, height share h (0 at the base, 1 at the
 * top of the layer): its density, 0 to 1, how high its column reaches
 * (as a share), and the sunlight on its top (cloudAt()). */
vec3 cloud(vec2 w, float h) {
  vec4 c = cloudAt(w, 0.0);
  if (c.r <= 0.0) return vec3(0.0, 0.0, c.g);
  float top = c.r * (0.55 + 0.9 * c.b);
  /* Lumps a little way off, for higher up, so the billows are not the
   * same all the way up. */
  float lumps = mix(c.b, cloudAt(w + vec2(23.0, -17.0) * h, 0.0).b, h);
  float d = smoothstep(0.0, 0.06, h) * clamp((top - h) / 0.07, 0.0, 1.0);
  d = clamp(d - pow(1.0 - lumps, 1.2) * (1.3 - 0.6 * c.r), 0.0, 1.0);
  return vec3(d, top, c.g);
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uLow.y - gl_FragCoord.y) * uPixel;
  /* Seen through a Mach cone, from a little way off, whitened along it. */
  vec3 cone = machCones(px);
  px += cone.xy;
  vec4 white = vec4(night(vec3(1.0)), 1.0) * cone.z;
  vec2 at = (px - uOrigin) / uScale;
  float dz = THICK / MARCH_STEPS, ds = dz / VIEW.z;
  /* Start each pixel's march a random way into its first step, so the
   * steps do not show as bands. */
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float through = 1.0;
  vec3 light = vec3(0.0);
  float cosTheta = dot(-SUN, VIEW);
  /* Contrails first: they are higher than the clouds, so in front. Thin,
   * so the sun reaches all of them. */
  float trail = trailDepth(vec3(under(at, 0.0), 0.0), VIEW);
  vec3 trailLight = vec3(0.0);
  if (trail > 0.001) {
    float powder = 1.0 - exp(-2.0 * trail);
    vec3 source = SUN_LIGHT * sunScatter(0.3 * trail, cosTheta) * powder * 1.9 + SKY_LIGHT * 0.8;
    float through0 = exp(-trail);
    trailLight = source * (1.0 - through0);
    light += trailLight;
    through = through0;
  }
  for (int k = 0; k < ${MARCH_STEPS}; k++) {
    float z = BASE + THICK - (float(k) + jitter) * dz;
    float h = (z - BASE) / THICK;
    vec3 c = cloud(under(at, z), h);
    if (c.x <= 0.001) continue;
    float sigma = c.x * SIGMA;
    /* Sunlight here: through the cloud a short way toward the sun, three
     * samples along it, so bulges facing the sun are lit and the folds
     * behind them shaded (as the light march of Schneider, 2015), and,
     * beyond, through the clouds as worked out for this one's top. */
    vec2 w = under(at, z);
    float depth = -0.5 * log(max(c.z, 1e-4));
    float last = 0.0;
    for (int l = 0; l < 3; l++) {
      float reach = l == 0 ? 3.0 : l == 1 ? 8.0 : 16.0;
      float hl = h + SUN.z * reach / THICK;
      if (hl < 1.0) depth += cloud(w + SUN.xy * reach, hl).x * SIGMA * (reach - last);
      last = reach;
    }
    float scattered = sunScatter(depth, cosTheta);
    float powder = 1.0 - exp(-2.0 * sigma * 6.0);
    vec3 source = SUN_LIGHT * scattered * powder * 1.9 + SKY_LIGHT * (0.2 + 0.5 * h) * exp(-SIGMA * max(c.y - h, 0.0) * THICK * 0.3);
    float step = exp(-sigma * ds);
    light += through * source * (1.0 - step);
    through *= step;
    if (through < 0.02) break;
  }
  float alpha = 1.0 - through;
  if (alpha < 0.002) {
    fragColor = white;
    return;
  }
  vec3 c = 1.0 - exp(-light / alpha * 1.4);
  /* Only dense cloud goes brighter than white: thin haze over the
   * ground stays as it is, or it would wash out what is under it. It
   * goes as much brighter as the cloud alone would, contrails in front
   * of it included: a contrail is whiter than the cloud behind, and
   * brightened by its own whiteness it would glare over it. */
  vec3 shown = toDisplay(toSrgb(c), uP3);
  float cloudAlpha = alpha - (trail > 0.001 ? 1.0 - exp(-trail) : 0.0);
  vec3 cloudOnly = cloudAlpha > 0.002 ? toDisplay(toSrgb(1.0 - exp(-(light - trailLight) / cloudAlpha * 1.4)), uP3) : shown;
  vec3 glow = effect(MODE_NIGHT) ? CITY_GLOW * texture(uCityGlow, (under(at, BASE) + 8.0) / uPeriod).r * smoothstep(0.0, 0.8, cloudAlpha) : vec3(0.0);
  fragColor = vec4((night(mix(shown, hdrBoostAs(shown, cloudOnly), smoothstep(0.6, 0.95, alpha))) + glow) * alpha, alpha) * (1.0 - cone.z) + white;
}`;

/* The shaders, for the WebGPU renderer (watergpu.js) to translate. */
export const CLOUD_SETUP = { TEXELS: CLOUD_TEXELS, KEYS: CLOUD_KEYS, LOOP_SECONDS: CLOUD_LOOP_SECONDS, PIXEL: CLOUD_PIXEL };
export const CLOUDS_GLSL = { shape: SHAPE_SHADER, light: LIGHT_SHADER, draw: CLOUD_SHADER };

const UNIT_CLOUDS = 0, UNIT_CITY_GLOW = 5;

/* Give program p of context gl the contrails and pushes in sky (see
 * clouds.render()). */
export function setSky(gl, p, sky) {
  const trails = sky && sky.trails, pushes = sky && sky.pushes;
  gl.uniform1i(p.u.uTrailCount, trails ? trails.count : 0);
  if (trails?.count) gl.uniform4fv(p.u.uTrails, trails.data);
  gl.uniform1i(p.u.uPushCount, pushes ? pushes.count : 0);
  if (pushes?.count) gl.uniform4fv(p.u.uPushes, pushes.data);
  if (pushes?.count && p.u.uPushGround) gl.uniform4fv(p.u.uPushGround, pushes.ground);
  /* The road vehicles' headlights (HEADLIGHT_GLSL in citylights.js), for the land. */
  const lights = sky && sky.headlights;
  if (p.u.uHeadlightCount) gl.uniform1i(p.u.uHeadlightCount, lights ? lights.count : 0);
  if (lights && p.u.uHeadlights) gl.uniform4fv(p.u.uHeadlights, lights.data);
  setCones(gl, p, sky);
}

/* Give program p of context gl the Mach cones in sky (CONE_GLSL), if it
 * draws them. */
export function setCones(gl, p, sky) {
  const cones = sky && sky.cones;
  if (p.u.uConeCount) gl.uniform1i(p.u.uConeCount, cones ? cones.count : 0);
  if (cones?.count && p.u.uCones) gl.uniform4fv(p.u.uCones, cones.data);
}

/* The clouds' own WebGL 2 canvas, to go over the page's, or null where
 * it cannot be made. render(width, height, origin, scale, seconds, period)
 * draws them for a page canvas width by height with the map's origin
 * there at sprite scale `scale`. Its context can be lost, after which
 * clouds.lost is true. */
export function makeClouds(period, glow) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext && canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) return null;
  const p3 = useDisplayP3(gl);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const draw = program(gl, CLOUD_SHADER), keys = cloudKeys(gl, UNIT_CLOUDS);
  if (!draw || !keys) return null;
  gl.useProgram(draw);
  gl.uniform1i(draw.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(draw.u.uCloudsNext, UNIT_CLOUDS + 1);
  /* The towns' glow (cityGlow() in citylights.js). */
  makeTexture(gl, UNIT_CITY_GLOW, gl.LINEAR, gl.REPEAT);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, glow.n, glow.n, 0, gl.RED, gl.UNSIGNED_BYTE, glow.data);
  gl.useProgram(draw);
  gl.uniform1i(draw.u.uCityGlow, UNIT_CITY_GLOW);
  gl.uniform1i(draw.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(draw.u.uPeriod, period);
  const clouds = { canvas, lost: false };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    clouds.lost = true;
  });
  /* sky: the contrails and pushes, as { trails, pushes }, each
   * { data, count } (see MAX_TRAILS and MAX_PUSHES), or null. */
  clouds.render = function (width, height, origin, scale, seconds, sky) {
    const pixel = scale * CLOUD_PIXEL, w = Math.ceil(width / pixel), h = Math.ceil(height / pixel);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    mark(gl, "cloud keys");
    const cloudTime = skySeconds(seconds), drift = cloudDrift(cloudTime, period), blend = keys.update(cloudTime);
    mark(gl, "clouds");
    gl.viewport(0, 0, w, h);
    gl.uniform1f(draw.u.uCloudBlend, blend);
    gl.uniform1i(draw.u.uEffects, effectsOn());
    setSky(gl, draw, sky);
    gl.uniform2f(draw.u.uCloudDrift, drift[0], drift[1]);
    gl.uniform2f(draw.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(draw.u.uScale, scale);
    gl.uniform1f(draw.u.uPixel, pixel);
    gl.uniform2f(draw.u.uLow, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, null);
  };
  return clouds;
}
