/*
 * The sea, drawn by a pixel shader instead of sprites: deep water darkens
 * away from the shore, swell and ripples move across it, it reflects the
 * sky and the ships and glitters in the sun, light plays on the sand in
 * the shallows, and surf breaks along the coast.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { EFFECTS_GLSL } from "./screen.js";
import { MOST_RIGS, RIG_LEGS } from "../../world/oilrigs.js";
import { EFFECT_REFLECTIONS, EFFECT_WAVES, FLAG_FOAM, FLAG_SWELL } from "../../page/settings.js";
import { CLOUD_GLOSS, CLOUD_GLSL, CLOUD_SHADE, LIGHT_GLSL } from "./clouds.js";
import { glsl, glslConsts, glslFloat } from "./source.js";
import { STEEP } from "./sun.js";
import { mapCells } from "../../world/map.js";
import { GROUND_GLSL, MARK, MARK_TEST, NOISE_GLSL, RIPPLE_OCTAVES } from "./common.js";
import { WIRE_GLSL } from "./wire.js";
import { DEPTH_TILES, SHELTER, SWELL } from "../swell.js";
import { CASCADES, DRAWN_SLOPE_VARIANCE, METRES_PER_TILE, WIND_ANGLE, unresolvedSlopes } from "./waves.js";
import { CAMERA_GLSL } from "./camera.js";

/* How much the sea's tones above SEA_PIVOT are stretched toward white
 * (see the sea shader's end). */
const SEA_HIGHLIGHTS = 1.8, SEA_PIVOT = 0.28;

/* The swell (surfAt()): how far out it runs in parallel to the shore, in
 * tiles; how fast its phase grows out to sea, which puts crests about
 * half a tile apart at the shore and two tiles apart four tiles out; and
 * how steep and sharp its waves are. */
const SWELL_TILES = 5;
const SWELL_SLOPE = 0.16;
const SWELL_SHARPNESS = 1.5;

/* How much paler the swell's crests are, where the light comes through
 * them, and darker its troughs, a unit of height; how much lighter its
 * faces toward the sun are, and darker those away from it, for a slope of
 * 1; and how much sooner its crests break into whitecaps, a unit up. */
const CREST_LIGHT = 0.1, FACE_LIGHT = 2.2, CREST_BREAKS = 0.22;

/* See REFLECT_WOBBLE and SHIP_REFLECTANCE in the sea shader. Water at
 * this angle reflects only about 3% of light (Fresnel), which would
 * leave the ships' reflections all but invisible; they are made
 * stronger, as the eye expects them on a calm sea. */
export const REFLECT_WOBBLE = 6;
/* How far a reflection is blurred, in sprite pixels either way, at its
 * far end: right by what it reflects it is sharp, and waves move it only
 * REFLECT_STILL as much, as light from there has no way to spread. */
export const REFLECT_BLUR = 2;
const REFLECT_STILL = 0.2;
/* How much of a reflection's alpha is gone at its far end (REFLECT_FADE in
 * waterfront.js, and the ships' and the Swiss roll's, or about that). */
const REFLECT_FADED = 0.7;
const SHIP_REFLECTANCE = 0.45;

/* Swells break on the legs of the oil rigs almost all the time: two trains
 * of them on each leg, half a swell apart so that one's foam shows as the
 * other's fades, each of LEG_SWELLS a loop (LOOP_SECONDS), one every 6
 * seconds, at times of the leg's own; LEG_BREAKS of them break. As the surf
 * on the shore, the foam is a thin line, sharp in front and trailing
 * behind, LEG_WHITE of the way to white at most: it runs out from the leg,
 * LEG_RADIUS world units thick, to LEG_FOAM, drifts LEG_DRIFT downwind and
 * is gone by the next swell. */
const LEG_SWELLS = 45, LEG_BREAKS = 0.9, LEG_RADIUS = 1.4, LEG_FOAM = 4, LEG_DRIFT = 1, LEG_WHITE = 0.45;

/* The ships' wakes (shaders/wakes.js): their waves add to the sea's; where
 * they break, they are foam WAKE_WHITE of the way to white at most, torn by
 * the ripples. The water churned up behind a ship is full of fine bubbles,
 * paler by CHURN_PALE, with foam CHURN_WHITE at most in it, and the waves
 * in it down by CHURN_CALM. */
const WAKE_WHITE = 0.8, CHURN_WHITE = 0.55, CHURN_PALE = 0.5, CHURN_CALM = 0.7;

/* GLSL, after LIGHT_GLSL and CLOUD_GLSL: the way to the sun that glitters on
 * the sea. The map looks north, with the sun behind the viewer, where none
 * of it would come back. So it is taken to be as high, and as far to the
 * right or the left, but beyond the scene, and GLITTER_SWING of the way
 * round, or it would leave the waves in the morning and the evening. As it
 * sets the moon takes over, where SUN is. */
const GLITTER_SWING = 0.55;
const GLITTER_GLSL = `vec3 glitterSun() {
  float right = (uSun.y - uSun.x) * 0.7071068 * ${GLITTER_SWING}, away = sqrt(1.0 - right * right);
  vec3 sun = normalize(vec3(vec2(-right - away, right - away) * 0.7071068, uSun.z * ${STEEP}));
  return normalize(mix(SUN, sun, uSun.w));
}`;

/* The sea shader. World x and y run down-right and down-left on screen, z up; the camera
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
 *     slope distribution, so it glitters where drawn waves tilt toward it,
 *     by the hour (GLITTER_GLSL);
 *   - foam: surf breaking along the shore in lines that follow the coast,
 *     and whitecaps where crests meet in gusts. */
function seaShader(slopes) {
  const wind = [Math.cos(WIND_ANGLE), Math.sin(WIND_ANGLE)];
  return glsl`#version 300 es
precision highp float;
${glslConsts({ CHURN_CALM, CHURN_PALE, CHURN_WHITE, CLOUD_GLOSS, CLOUD_SHADE, CREST_BREAKS, CREST_LIGHT, FACE_LIGHT, LEG_BREAKS, LEG_DRIFT, LEG_FOAM, LEG_RADIUS, LEG_SWELLS, LEG_WHITE, SEA_HIGHLIGHTS, SEA_PIVOT, SHELTER, SWELL_SHARPNESS, SWELL_SLOPE, SWELL_TILES, WAKE_WHITE }, { EFFECT_REFLECTIONS, EFFECT_WAVES, FLAG_FOAM, FLAG_SWELL })}
uniform sampler2D uGround;
uniform sampler2D uDepth;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform float uScale;
uniform float uPeriod;
uniform sampler2D uWaves[${CASCADES.length}];
uniform sampler2D uWavesNext[${CASCADES.length}];
uniform float uWaveBlend;
uniform float uLoop;
uniform float uSurf;
uniform float uSeaScale;
uniform sampler2D uReflect;
uniform sampler2D uClouds;
uniform sampler2D uCloudsNext;
uniform float uCloudBlend;
uniform vec2 uCloudDrift;
uniform vec4 uReflectRect;
uniform bool uReflectOn;
/* The wakes' layer (WAKE_SHADER), a pixel of it to each of the sea's. */
uniform sampler2D uWakes;
uniform bool uWakesOn;
/* The oil rigs (rigUniform() in oilrigs.js). */
uniform vec4 uRigs[${MOST_RIGS}];
layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 windows;
const float PI = 3.14159265;
const vec3 MARK = vec3(${MARK.map(glslFloat).join(", ")});
const float DEPTH_TILES = ${glslFloat(DEPTH_TILES)};
/* How far from land the sea gets deep. */
const float DEEP_TILES = 8.0;
const float METRES_PER_TILE = ${glslFloat(METRES_PER_TILE)};
const float SLOPE_RMS = ${glslFloat(Math.sqrt(DRAWN_SLOPE_VARIANCE))};
const vec2 WIND = vec2(${wind.map(glslFloat).join(", ")});
const float SIGMA_UP2 = ${glslFloat(slopes[0])};
const float SIGMA_CROSS2 = ${glslFloat(slopes[1])};
/* Seabed slope: metres deeper per metre out from the shore. */
const float SHELF = 0.025;
${LIGHT_GLSL}
const vec3 SKY_ZENITH = vec3(0.26, 0.30, 0.35);
const vec3 SKY_HORIZON = vec3(0.52, 0.55, 0.58);
/* Diffuse attenuation per metre, red, green, blue, and the share of
 * light deep water sends back up. */
const vec3 ATTENUATION = vec3(0.55, 0.24, 0.42);
const vec3 DEEP_WATER = vec3(0.011, 0.025, 0.040);
const vec3 SEABED = vec3(0.22, 0.20, 0.14);
const vec3 FOAM = vec3(0.92, 0.93, 0.93);
/* Sand and mud the surf stirs up, clouding the shallows. */
const vec3 SILT = vec3(0.10, 0.095, 0.07);
/* Water full of fine bubbles. */
const vec3 BUBBLES = vec3(0.12, 0.19, 0.19);
const float EXPOSURE = 1.25;
/* Sprite pixels a reflection moves per unit of wave slope, how much
 * of a ship's light the water sends back, and the sprites' colours
 * taken as how much light the ships send back of what reaches them. */
const float REFLECT_WOBBLE = ${glslFloat(REFLECT_WOBBLE)};
const float SHIP_REFLECTANCE = ${glslFloat(SHIP_REFLECTANCE)};
const float REFLECT_BLUR = ${glslFloat(REFLECT_BLUR)};
const float REFLECT_STILL = ${glslFloat(REFLECT_STILL)};
const float REFLECT_FADED = ${glslFloat(REFLECT_FADED)};
const float SHIP_ALBEDO_SCALE = 2.0;
/* The reflection layer at sprite pixel p of it, less its lit windows'
 * light, which is more than any premultiplied colour has (REFLECT_GLOW_ALPHA
 * in common.js); and that light alone. */
vec4 reflectedAt(vec2 p) {
  vec4 c = texture(uReflect, p / uReflectRect.zw);
  return vec4(min(c.rgb, vec3(c.a)), c.a);
}
vec3 glowAt(vec2 p) {
  vec4 c = texture(uReflect, p / uReflectRect.zw);
  return clamp(c.rgb - c.a, 0.0, 1.0);
}

/* How far down a reflection sprite pixel p of the layer is, 0 where it
 * meets what it reflects to 1 at its far end or where there is none:
 * from how faded the least faded of it round there is. */
float reflectedFar(vec2 p) {
  float a = max(reflectedAt(p).a, max(max(reflectedAt(p + vec2(2.0, 0.0)).a, reflectedAt(p - vec2(2.0, 0.0)).a), max(reflectedAt(p + vec2(0.0, 1.0)).a, reflectedAt(p - vec2(0.0, 1.0)).a)));
  return clamp((1.0 - a) / REFLECT_FADED, 0.0, 1.0);
}

/* Fresnel reflectance of water (refractive index 1.333) for
 * unpolarised light at incidence cosine c. */
float fresnel(float c) {
  float g = sqrt(1.7769 - 1.0 + c * c);
  float a = (g - c) / (g + c), b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
const vec2 RIG_LEGS[${RIG_LEGS.length}] = vec2[](${RIG_LEGS.map((l) => `vec2(${l.map(glslFloat).join(", ")})`).join(", ")});
/* The foam round the oil rigs' legs at world point w, 0 to 1, before it
 * is torn (see LEG_SWELLS). */
float legFoam(vec2 w) {
  float foam = 0.0;
  for (int i = 0; i < ${MOST_RIGS}; i++) {
    vec2 d = w - uRigs[i].xy;
    d -= floor(d / uPeriod + 0.5) * uPeriod;
    if (uRigs[i].z == 0.0 || d.x < 0.0 || d.y < 0.0 || d.x > 36.0 || d.y > 36.0) continue;
    for (int k = 0; k < ${2 * RIG_LEGS.length}; k++) {
      int leg = k / 2, train = k - 2 * leg;
      vec2 own = vec2(float(i) + 1.0, float(leg) + 1.0);
      float swells = uLoop * LEG_SWELLS + hash(own) + 0.5 * float(train);
      float swell = mod(floor(swells), LEG_SWELLS), age = fract(swells);
      if (hash(own + vec2(swell * 0.37, swell * 0.71 + float(train) * 5.3)) > LEG_BREAKS) continue;
      float r = length(d - RIG_LEGS[leg] - WIND * LEG_DRIFT * age);
      float reach = mix(LEG_RADIUS, LEG_FOAM, sqrt(age));
      foam = max(foam, smoothstep(reach + 0.4, reach, r) * exp(-1.2 * max(reach - r, 0.0)) * smoothstep(0.0, 0.08, age) * (1.0 - age));
    }
  }
  return foam;
}
/* The swell (swell.js): x and y waves across the map, cycles a loop, and height. */
const vec4 SWELL[${SWELL.length}] = vec4[](${SWELL.map((v) => `vec4(${v.map(glslFloat).join(", ")})`).join(", ")});
/* How high it is at world point w, tiles from the shore, and its slopes there. */
vec3 swellAt(vec2 w, float tiles) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${SWELL.length}; i++) {
    float phase = 2.0 * PI * fract(dot(SWELL[i].xy, w / uPeriod) - fract(SWELL[i].z * uLoop));
    sum += SWELL[i].w * vec3(cos(phase), -sin(phase) * 2.0 * PI / uPeriod * SWELL[i].xy);
  }
  return sum * smoothstep(SHELTER.x, SHELTER.y, tiles);
}
float tilesAt(vec2 w) { return texture(uDepth, w / uPeriod).r * DEPTH_TILES; }
${CAMERA_GLSL}
${GROUND_GLSL}
${MARK_TEST}
${NOISE_GLSL}
${EFFECTS_GLSL}
${CLOUD_GLSL}
${GLITTER_GLSL}
${WIRE_GLSL}
void main() {
  /* This pixel covers uSeaScale by uSeaScale screen pixels. Draw the sea
   * where there is water in it or beside it, for the screen pixels
   * there to blend from. */
  vec2 full = gl_FragCoord.xy * uSeaScale;
  vec2 at = vec2(full.x, uSize.y - full.y);
  bool water = false;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 q = clamp(at + vec2(i, j) * uSeaScale, vec2(0.5), uSize - 0.5);
      water = water || isWater(texture(uGround, groundUV(q)).rgb);
    }
  }
  if (!water) {
    fragColor = vec4(0.0);
    return;
  }
  /* The world point on the sea (height 0) under this pixel. */
  vec2 p = (at - uOrigin) / uScale;
  vec2 w = groundUnder(p, 0.0);
  /* Then along the line of sight to where the surface is, up on the
   * swell: what is seen moves up the screen with it. */
  vec3 lift = vec3(0.0);
  if (effect(EFFECT_WAVES) && effect(FLAG_SWELL)) {
    vec2 level = w;
    float off = tilesAt(level);
    if (off > SHELTER.x) for (int i = 0; i < 3; i++) {
      lift = swellAt(w, off);
      w = level + lift.x * 0.5;
    }
  }
  vec2 uv = w / uPeriod;
  /* Pressing on the map pushes the water as it does the clouds (see
   * MAX_PUSHES in clouds.js), at sea level under the finger: the waves
   * are moved out from it, and in the middle the water is dead calm, a
   * mirror of the sky, without foam. */
  float calm = 0.0;
  vec2 wavesAt = uv;
  if (uPushCount > 0) {
    wavesAt = (w - pushAt(w, 0.0, calm)) / uPeriod;
    calm = smoothstep(0.05, 0.6, calm);
  }
  /* Tiles from the shore, and which way is out to sea. */
  float tiles = min(tilesAt(w), DEEP_TILES);
  /* Within 2.5 tiles of the shore, where the surf and the noise for it
   * are made; near fades their effects out before then, so nothing
   * changes at the edge. */
  bool shore = tiles < 2.5;
  /* The swell: within SWELL_TILES of the shore the waves turn to run in
   * parallel to it, the open sea's fading under them. */
  bool coast = tiles < SWELL_TILES;
  float swell = smoothstep(SWELL_TILES, (SWELL_TILES - 1.5), tiles);
  float near = smoothstep(2.4, 1.0, tiles);
  float depth = 0.3 + tiles * METRES_PER_TILE * SHELF;
  float open = smoothstep(0.3, 1.8, tiles);
  /* The waves' slopes from both cascades, filtered to this pixel's
   * footprint (computed, as the early return above leaves the GPU's
   * own derivatives undefined), dying down in the shallows, where
   * waves feel the bottom and turn to run in to the shore instead. */
  vec2 dx = vec2(-0.25, 0.25) * uSeaScale / (uScale * uPeriod), dy = vec2(0.5, 0.5) * uSeaScale / (uScale * uPeriod);
  vec2 slope = vec2(0.0);
/* Each cascade's waves at the last step and the next (see
 * WAVE_STEPS), blended by how far between them this frame is. */
${cascadeSlopes()}
  slope *= mix(0.3, 1.0, open) * (1.0 - 0.6 * swell);
  float steepness = length(slope) / SLOPE_RMS + CREST_BREAKS * lift.x * open;
  slope += lift.yz;
  /* Breakers: lines that keep roughly to the coast, bent and broken by
   * a slow noise so no two run alike. */
  /* Noise costs the most here, so each kind is made only where it
   * shows: the surf's near the shore, the finer octaves there and where
   * a whitecap may break. */
  float gust = ripple(uv, vec3(${glslFloat(mapCells(14))}, 9.0, 0.0)).x;
  bool breaks = steepness + gust * 2.5 > 1.8;
  float surf = 0.0, breaking = 0.0, spread = 1.0, straight = 1.0;
  vec3 r1 = vec3(0.0), r2 = vec3(0.0), r3 = vec3(0.0);
  if (coast) {
    vec2 seaward = vec2(tilesAt(w + vec2(6.0, 0.0)) - tilesAt(w - vec2(6.0, 0.0)), tilesAt(w + vec2(0.0, 6.0)) - tilesAt(w - vec2(0.0, 6.0)));
    surf = surfAt(tiles, uv);
    /* In a corner of the sea, shores on two sides are about as near, so
     * the distance to the nearest grows slowly: \`spread\` is how fast, 1
     * off a straight shore (seaward is 0.75 tiles per 12 world units),
     * down to a third in a corner. There the surf lines from both shores
     * meet and pile up; real waves wrap round and break less, so the
     * surf foam fades out. */
    spread = length(seaward) / 0.75;
    straight = smoothstep(0.6, 0.97, spread);
    breaking = smoothstep(-0.25, 0.25, ripple(uv, vec3(${glslFloat(mapCells(24))}, 10.0, 0.0)).x + 0.15);
    /* Sharp crests and long flat troughs, growing as they shoal, until
     * they break in the last few metres and the swash takes over. */
    float rise = (1.0 + 0.7 * smoothstep(3.0, 0.6, tiles)) * smoothstep(0.0, 0.4, tiles);
    float shape = exp(SWELL_SHARPNESS * (cos(surf) - 1.0));
    slope -= SWELL_SLOPE * swell * rise * shape * sin(surf) * normalize(seaward + 1e-6);
  }
  float legs = legFoam(w);
  vec4 wake = vec4(0.0);
  /* The wakes are laid out on the level sea. */
  if (uWakesOn) wake = texelFetch(uWakes, ivec2(at / uSeaScale + vec2(0.0, lift.x)), 0);
  wake.zw = min(wake.zw, vec2(1.0));
  slope = slope * (1.0 - CHURN_CALM * wake.z) + wake.xy;
  if (shore || breaks || legs > 0.0 || wake.z + wake.w > 0.0) {
    r1 = ripple(uv, vec3(${RIPPLE_OCTAVES[0].map(glslFloat).join(", ")}, 0.0));
    r2 = ripple(uv, vec3(${RIPPLE_OCTAVES[1].map(glslFloat).join(", ")}, 0.0));
    r3 = ripple(uv, vec3(${RIPPLE_OCTAVES[2].map(glslFloat).join(", ")}, 0.0));
  }
  /* Light focused through the ripples onto the seabed: the bright
   * lines where two octaves both cross zero. */
  float caustics = near * pow(1.0 - min(abs(r1.x) * 3.0, 1.0), 6.0) * pow(1.0 - min(abs(r2.x) * 3.0, 1.0), 3.0);
  slope *= 1.0 - calm;
  if (!effect(EFFECT_WAVES)) slope = vec2(0.0);
  vec3 n = normalize(vec3(-slope, 1.0));
  /* Light reaching the water: the sky's and, on the sunlit side of each
   * wave, the sun's. */
  /* In a cloud's shadow, the sun's share of it goes. */
  float sunny = (cloudShadow(w) - CLOUD_SHADE) / (1.0 - CLOUD_SHADE);
  vec3 light = SKY_LIGHT + SUN_LIGHT * SUN.z * sunny;
  float cosView = max(dot(n, TO_VIEWER), 0.05);
  /* Up out of the water: the seabed, with light focused on it by the
   * ripples, seen through twice the depth of water, and deep water's
   * own colour. */
  vec3 through = exp(-2.0 * ATTENUATION * depth);
  vec3 seabed = SEABED * (1.0 + near * 0.3 * r3.x) * (1.0 + caustics * 0.6);
  vec3 below = light / PI * mix(mix(DEEP_WATER, seabed, through), SILT, 0.5 * exp(-tiles * 1.4));
  below = mix(below, light / PI * BUBBLES, CHURN_PALE * wake.z * (0.85 + 0.3 * r1.x));
  below *= max(1.0 + CREST_LIGHT * lift.x - FACE_LIGHT * dot(lift.yz, normalize(SUN.xy)), 0.3) * (1.0 - fresnel(cosView));
  /* The sky reflected. */
  vec3 r = reflect(-TO_VIEWER, n);
  vec3 sky = mix(SKY_HORIZON, SKY_ZENITH, sqrt(clamp(r.z, 0.0, 1.0)));
  /* Clouds overhead, reflected, in front of the sky. */
  vec4 cloud = cloudSeen(w, r, SUN_LIGHT, SKY_LIGHT);
  sky = sky * (1.0 - cloud.a) + cloud.rgb;
  /* The clouds' extra gloss (CLOUD_GLOSS) follows Fresnel's law too:
   * facets tilted away from the eye, seen at a lower angle, reflect
   * more, and those facing it less, as much as flat water on average. */
  vec3 c = below + sky * fresnel(cosView) + cloud.rgb * CLOUD_GLOSS * fresnel(cosView) / fresnel(TO_VIEWER.z);
  /* Ships reflected, in front of the sky: their reflections (one pixel
   * per sprite pixel, alpha premultiplied, see reflectionLayer()) are
   * looked up where the waves tilt the view, so they waver and break,
   * and blurred, the more the further from what they reflect: the mean
   * of eight points up to REFLECT_BLUR off, each smoothed by the
   * texture's filter; and on whole pixels right by it, so sharp. */
  vec3 glow = vec3(0.0);
  if (uReflectOn && effect(EFFECT_REFLECTIONS)) {
    vec2 p = at / uSeaScale - uReflectRect.xy + vec2(0.0, lift.x);
    float far = reflectedFar(p), blur = REFLECT_BLUR * far;
    p += screenOf(vec3(slope.xy, 0.0)) * REFLECT_WOBBLE * mix(REFLECT_STILL, 1.0, far);
    p = mix(floor(p) + 0.5, p, min(3.0 * far, 1.0));
    vec2 a = vec2(blur, blur), b = vec2(blur, -blur), u = vec2(0.7 * blur, 0.0), v = vec2(0.0, 0.7 * blur);
    vec4 ship = (reflectedAt(p + a) + reflectedAt(p - a) + reflectedAt(p + b) + reflectedAt(p - b)
      + reflectedAt(p + u) + reflectedAt(p - u) + reflectedAt(p + v) + reflectedAt(p - v)) / 8.0;
    /* The windows' light, passed on to UPSCALE_SHADER: from
     * points a quarter as far, or each window would show as four. */
    a *= 0.25;
    b *= 0.25;
    glow = (glowAt(p + a) + glowAt(p - a) + glowAt(p + b) + glowAt(p - b)) / 4.0;
    vec3 seen = toLinear(ship.rgb / max(ship.a, 1e-3)) * light / PI * SHIP_ALBEDO_SCALE;
    c = mix(c, below + seen * SHIP_REFLECTANCE, ship.a);
  }
  /* The sun reflected by the facets too small to draw: Cox and Munk's
   * distribution of their slopes about the wave drawn, in the wind's
   * frame, gives how many face it just so. */
  vec3 mirror = normalize(glitterSun() + TO_VIEWER);
  vec2 d = -mirror.xy / mirror.z - slope;
  vec2 dw = vec2(dot(d, WIND), dot(d, vec2(-WIND.y, WIND.x)));
  float facets = exp(-0.5 * (dw.x * dw.x / SIGMA_UP2 + dw.y * dw.y / SIGMA_CROSS2)) / (2.0 * PI * sqrt(SIGMA_UP2 * SIGMA_CROSS2));
  c += SUN_LIGHT * sunny * (1.0 - calm) * fresnel(dot(mirror, TO_VIEWER)) * facets / (4.0 * TO_VIEWER.z * pow(mirror.z, 4.0));
  /* Foam. Surf comes in lines that keep to the coast, sharp in front
   * and trailing foam behind;
   * out at sea a few crests break into whitecaps. */
  float noise = 0.5 + r1.x * 1.2 + r2.x * 0.6;
  float behind = fract(surf / (2.0 * PI));
  float foam = near * exp(-tiles * 2.2) * breaking * straight * exp(-behind * 10.0) * smoothstep(0.1, 0.5, noise);
  /* Whitecaps where waves are steepest, mostly in gusts (a slow, broad
   * noise), torn at the edge: a fraction of a per cent of the sea, as
   * Monahan's whitecap coverage gives for this wind. */
  float crest = steepness + gust * 2.5 + r1.x * 1.2;
  float torn = smoothstep(-0.05, 0.2, r2.x + r3.x * 0.8);
  foam = max(foam, smoothstep(2.6, 3.1, crest) * torn * open * 0.9);
  foam = max(foam, legs * LEG_WHITE * smoothstep(-0.2, 0.25, r2.x + r3.x * 0.8));
  foam = max(foam, wake.w * WAKE_WHITE * smoothstep(-0.4, 0.2, r2.x + r3.x * 0.8));
  foam = max(foam, wake.z * wake.z * CHURN_WHITE * smoothstep(-0.75, 0.55, r2.x + r3.x * 0.8 + r1.x * 0.5));
  if (!effect(EFFECT_WAVES) || !effect(FLAG_FOAM)) foam = 0.0;
  c = mix(c, FOAM * light / PI, clamp(foam * (1.0 - calm), 0.0, 1.0));
  /* Tone-map the sun's glitter softly, and dither, so the dark sea's
   * gradients do not band. */
  c = 1.0 - exp(-c * EXPOSURE);
  vec3 srgb = toSrgb(c);
  /* Whiter whites: tones above the sea's middle are stretched toward
   * white, so the waves' lit faces, glitter and foam stand out, and the
   * dark water stays as it is. */
  srgb = min(srgb + max(srgb - SEA_PIVOT, 0.0) * SEA_HIGHLIGHTS, 1.0);
  srgb += (hash(at) + hash(at + 17.31) - 1.0) / 255.0;
  if (effect(MODE_WIREFRAME)) srgb = wired(srgb, w, 8.0);
  fragColor = vec4(srgb, 1.0);
  windows = vec4(glow, 1.0);
}`;
}

/* The sea shader's lines adding up the cascades' slopes. */
function cascadeSlopes() {
  return CASCADES.map((c, i) => {
    const r = glslFloat(c.repeats), args = `wavesAt * ${r}, dx * ${r}, dy * ${r}`;
    return `  slope += mix(textureGrad(uWaves[${i}], ${args}).xy, textureGrad(uWavesNext[${i}], ${args}).xy, uWaveBlend);`;
  }).join("\n");
}

/* The sea shader, for the waves drawn now. */
export const SEA_SHADER = seaShader(unresolvedSlopes());
