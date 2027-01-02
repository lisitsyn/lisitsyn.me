/*
 * The waves: their starting spectrum, worked out once, and the shaders
 * that move it on to a point in the loop and turn it, by an inverse FFT,
 * into the sea's surface, which the sea shader (sea.js) draws.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { makeRandom } from "../../world/random.js";
import { glsl } from "./source.js";
import { mapCells } from "../../world/map.js";

/* Everything moving repeats every LOOP_SECONDS and fits a whole number of
 * times across the map (Viewport.prototype.period()), so time can wrap
 * round and every copy of the map looks the same. */
export const LOOP_SECONDS = 270;

/* The wind, which the sun's glitter and the foam follow, and the waves more or less: its
 * direction in radians from world x, and its speed in m/s, a fresh
 * North Sea breeze. A tile is about METRES_PER_TILE across. */
export const WIND_ANGLE = 0.4, WIND_SPEED = 9, METRES_PER_TILE = 25;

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
export const GRAVITY = 2.75;
export const CASCADES = [{ repeats: mapCells(3), n: 256 }, { repeats: mapCells(13), n: 128 }];
/* Waves shorter than this, in world units, are shared between the cascades. */
const SHARED_WAVES = 20;
/* How much slope variance the waves drawn have; Cox and Munk's is about
 * 0.049 at this wind, the rest being in waves too short to draw. */
export const DRAWN_SLOPE_VARIANCE = 0.02;
const UNITS_PER_METRE = 16 / METRES_PER_TILE;

/* The ways the waves run, each [how far off the wind's, in radians, its share of their
 * energy]: with the wind that is, and with those that blew before or blow elsewhere, so
 * they cross. */
const CROSSING = [[0, 0.4], [1.2, 0.3], [-1.45, 0.3]];

/* Tessendorf's Phillips spectrum for a wave vector (kx, ky) of length k:
 * energy peaking at waves about seven times V^2 / g long, running mostly
 * the CROSSING ways and little against them. */
function phillips(kx, ky, k) {
  const g = 9.81 * UNITS_PER_METRE, v = WIND_SPEED * UNITS_PER_METRE, L = v * v / g;
  return Math.exp(-1 / (k * L * k * L)) / k**4 * CROSSING.reduce((sum, [off, share]) => {
    const along = (kx * Math.cos(WIND_ANGLE + off) + ky * Math.sin(WIND_ANGLE + off)) / k;
    return sum + share * along**4 * (along < 0 ? 0.07 : 1);
  }, 0);
}

/* The share of a wave `length` world units long that cascade i draws. */
function cascadeShare(i, length, period) {
  const shortest = 2 * period / CASCADES[0].repeats / CASCADES[0].n;
  if (i === 0) return length >= SHARED_WAVES ? 1 : 0.5;
  if (length >= SHARED_WAVES) return 0;
  return length >= shortest ? 0.5 : 1;
}

/* Each cascade's starting amplitudes h0(k) as complex numbers, scaled
 * together so the waves have DRAWN_SLOPE_VARIANCE of slope variance. Per
 * texel: h0(k), then the conjugate of h0(-k), which together keep the
 * surface real. */
export function initialSpectra(period) {
  const rnd = makeRandom(2001);
  function gaussian() {
    const u = (rnd.range(1 << 24) + 1) / ((1 << 24) + 1), v = rnd.range(1 << 24) / (1 << 24);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  let variance = 0;
  const spectra = CASCADES.map((c, index) => {
    const n = c.n, size = period / c.repeats, re = new Float32Array(n * n), im = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const kx = 2 * Math.PI * (i < n / 2 ? i : i - n) / size, ky = 2 * Math.PI * (j < n / 2 ? j : j - n) / size;
        const k = Math.hypot(kx, ky), t = i + j * n;
        if (!k) continue;
        const a = Math.sqrt(phillips(kx, ky, k) * cascadeShare(index, 2 * Math.PI / k, period) / 2);
        re[t] = gaussian() * a;
        im[t] = gaussian() * a;
        variance += 2 * k * k * (re[t] * re[t] + im[t] * im[t]);
      }
    }
    return { n, re, im };
  });
  const scale = Math.sqrt(DRAWN_SLOPE_VARIANCE / variance);
  return spectra.map((s) => {
    const n = s.n, out = new Float32Array(n * n * 4);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const t = i + j * n, mt = (n - i) % n + ((n - j) % n) * n;
        out.set([s.re[t] * scale, s.im[t] * scale, s.re[mt] * scale, -s.im[mt] * scale], t * 4);
      }
    }
    return out;
  });
}

/* The spectrum at the loop's point uLoop (0 to 1): h(k) = h0(k) e^(iwt) +
 * conj(h0(-k)) e^(-iwt). Out: the x and y slopes, i kx h and i ky h,
 * packed as one complex number (their transforms are real), and the same
 * at uLoopNext: the FFT turns two complex numbers at once, so a step of the
 * waves and the one after it come out of one. */
export const SPECTRUM_SHADER = glsl`#version 300 es
precision highp float;
uniform sampler2D uH0;
uniform float uN;
uniform float uSize;
uniform float uLoop;
uniform float uLoopNext;
out vec4 outColor;
const float TAU = 6.28318530718;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 slopesAt(vec4 h0, vec2 k, float turns) {
  float phase = TAU * fract(turns);
  vec2 e = vec2(cos(phase), sin(phase));
  vec2 h = cmul(h0.xy, e) + cmul(h0.zw, vec2(e.x, -e.y));
  return k.x * vec2(-h.y, h.x) - k.y * h;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec2 m = vec2(at) - uN * step(uN * 0.5, vec2(at));
  vec2 k = TAU * m / uSize;
  float cycles = floor(sqrt(${GRAVITY.toFixed(2)} * length(k)) * ${LOOP_SECONDS.toFixed(1)} / TAU + 0.5);
  vec4 h0 = texelFetch(uH0, at, 0);
  outColor = vec4(slopesAt(h0, k, cycles * uLoop), slopesAt(h0, k, cycles * uLoopNext));
}`;

/* One stage of an inverse Stockham FFT along x (uAxis 1) or y (uAxis 0),
 * on two complex sequences at once, as in David Li's WebGL ocean: stage
 * sizes uSub = 2, 4 ... uN, in and out in natural order. */
export const FFT_SHADER = glsl`#version 300 es
precision highp float;
uniform sampler2D uInput;
uniform float uN;
uniform float uSub;
uniform float uAxis;
out vec4 outColor;
const float TAU = 6.28318530718;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  vec2 at = floor(gl_FragCoord.xy);
  float index = mix(at.y, at.x, uAxis), halfSub = uSub * 0.5;
  float even = floor(index / uSub) * halfSub + mod(index, halfSub);
  ivec2 ea = uAxis > 0.5 ? ivec2(even, at.y) : ivec2(at.x, even);
  ivec2 oa = uAxis > 0.5 ? ivec2(even + uN * 0.5, at.y) : ivec2(at.x, even + uN * 0.5);
  vec4 e = texelFetch(uInput, ea, 0), o = texelFetch(uInput, oa, 0);
  float arg = TAU * index / uSub;
  vec2 t = vec2(cos(arg), sin(arg));
  outColor = vec4(e.xy + cmul(t, o.xy), e.zw + cmul(t, o.zw));
}`;

/* Cox and Munk's sea surface slope variances from sun glitter photographed
 * from aircraft (1954): upwind and crosswind, at WIND_SPEED. The waves
 * drawn make DRAWN_SLOPE_VARIANCE of that; the rest, in waves too short
 * to draw, spreads the sun's glitter. */
export function unresolvedSlopes() {
  const up = 3.16e-3 * WIND_SPEED, cross = 0.003 + 1.92e-3 * WIND_SPEED, rest = 1 - DRAWN_SLOPE_VARIANCE / (up + cross);
  return [up * rest, cross * rest];
}

/* The FFT is the most work the GPU does, so the waves are worked out
 * only WAVE_STEPS times per loop, ten times a second, and the sea shader
 * blends between the last step and the next. The quickest waves drawn
 * take over two seconds a cycle, so this does not blur them. */
const WAVE_STEPS = LOOP_SECONDS * 10;

/* Two steps come out of each FFT (SPECTRUM_SHADER), so it is done for
 * WAVE_PAIRS pairs of them: the loop's points that pair `pair` is for, for
 * the spectrum; and how much of each step there is `blend` of the way from a
 * pair to the next, for uWaveBlend: the first and the second of this pair,
 * and the first of the next. */
export const WAVE_PAIRS = WAVE_STEPS / 2;
export function pairLoops(pair) { return { uLoop: 2 * pair / WAVE_STEPS, uLoopNext: (2 * pair + 1) / WAVE_STEPS }; }
export function waveWeights(blend) {
  const t = 2 * blend;
  return t < 1 ? [1 - t, t, 0] : [0, 2 - t, t - 1];
}
