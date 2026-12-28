/*
 * The land: the ground's grass and beaches shaded once (GRASS_SHADER),
 * then each frame moving in the wind, the trees swaying, the vehicles
 * and the Swiss roll on it, under the clouds' shadows, at one pixel per
 * sprite pixel (COMPOSITE_SHADER), and the canvas from that and the sea
 * (UPSCALE_SHADER).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { EFFECTS_GLSL, GRADE_GLSL, P3_GLSL } from "./screen.js";
import { EFFECT_TREES, EFFECT_WAVES, MODE_NIGHT } from "../../page/settings.js";
import { HEADLIGHT_GLSL, WINDOW_ALPHA } from "./citylights.js";
import { BEACH_GLSL, BEACH_REACH, SWASH_GLSL } from "./beach.js";
import { COVER_GLSL } from "./cover.js";
import { CLOUD_GLSL, CONE_GLSL } from "./clouds.js";
import { ORDER_BASE } from "./sprites.js";
import { glsl, glslConsts } from "./source.js";
import { CROP_ALPHA, GRASS_GLSL, GRASS_MOTION_GLSL, HILL_GLSL } from "./grass.js";
import { GLOW, GROUND_GLSL, MARK_TEST, NOISE_GLSL, ROLL_GLOW, ROLL_MARK, ROLL_VIVIDNESS, SHADOW_DIM, SHADOW_MARK, STANDING, STANDING_MARK, TEXT_MARK } from "./common.js";

/* The ground's alpha where it is grass, for the composite shader to
 * move it in the wind. */
const GRASS_ALPHA = 254 / 255;
/* What alpha stands for a window, 0.02 either side of WINDOW_ALPHA, as
 * the shaders test it; sand keeps WINDOW_CLEAR off it, a little more. */
const WINDOW_CLEAR = 0.03;
/* White-hot lights are this many times brighter than white than the
 * brightest of the rest (HDR_BOOST in hdr.js): more than any screen
 * shows, so as bright as it goes. */
const MAX_LIGHT = 6;

/* Trees sway up to TREE_SWAY sprite pixels at their tops, back and
 * forth TREE_SWAYS times a loop (LOOP_SECONDS), every 3 seconds or so,
 * and their leaves flicker by up to TREE_SHIMMER. The ripples a press
 * sends through the grass (grassRipples() in grass.js) rock them up to
 * TREE_PUSH times as far again as they pass; in all they lean at most
 * TREE_LEAN times TREE_SWAY. */
const TREE_SWAY = 2, TREE_SWAYS = 90, TREE_SHIMMER = 0.12, TREE_PUSH = 2.5, TREE_LEAN = 2.5;
/* The trees' shade on the ground deep in a forest, as a share of its
 * light, and on their own crowns, as a share of that (COMPOSITE_SHADER).
 * Their roots and trunks are under the crowns, so darker: at the foot
 * FOREST_ROOTS times as deep in shade as the ground, easing off to the
 * crowns' FOREST_CROWN of the way up. */
const FOREST_SHADE = 0.45, FOREST_CANOPY = 0.5, FOREST_ROOTS = 1.6, FOREST_CROWN = 0.4;

/* The shade where buildings and trees meet the ground, up to
 * CONTACT_SHADE of its light, fading out over CONTACT_REACH sprite
 * pixels: what stands there hides that much of the sky. Found from
 * CONTACT_POINTS points round each ground pixel (contactShade()), or only
 * the CONTACT_FIRST of them, spread out, where nothing stands at those, as
 * by most of the ground. */
const CONTACT_SHADE = 0.55, CONTACT_REACH = 9, CONTACT_POINTS = 12, CONTACT_FIRST = 5;

/* Lit windows at night (citylights.js): of the rooms, each WINDOW_ROOM
 * sprite pixels square, the share the hour has (uRoomsLit, roomsLitNow()
 * in page/daylight.js), but not alike everywhere: from HOUSE_LEAST to
 * HOUSE_MOST times that by the building, so some are all but dark; and
 * where people work through the night, a share of their own all night
 * (WORKS_LIT in sprites.js). Each is lit in its own colour, from a bulb's
 * (WINDOW_WARM) to a brighter lamp's (WINDOW_PALE), or, WINDOW_COOL_SHARE
 * of them, a screen's or a tube's (WINDOW_COOL), and as brightly,
 * WINDOW_DIM at least; brightened WINDOW_GLOW of the way to as bright as
 * HDR goes. */
const WINDOW_ROOM = 4, WINDOW_GLOW = 0.5, HOUSE_LEAST = 0.25, HOUSE_MOST = 1.45;
const WINDOW_WARM = [1, 0.66, 0.32], WINDOW_PALE = [1, 0.87, 0.62], WINDOW_COOL = [0.7, 0.84, 1], WINDOW_COOL_SHARE = 0.08, WINDOW_DIM = 0.4;
/* A lit window's reflection in the sea (waterfront.js) at its brightest,
 * linear. */
const REFLECTED_WINDOW = [0.75, 0.48, 0.18];
/* And a halo around them: what is within HALO_RINGS rings of
 * HALO_STEP sprite pixels of a lit window, sampled at HALO_POINTS
 * points on each, takes on HALO_LIGHT, the more
 * the nearer and the more of them, as light spilling out of it, fading
 * out softly; in HDR HALO_HDR of the way brighter again. */
const HALO_RINGS = 3, HALO_STEP = 2.5, HALO_POINTS = 12, HALO_LIGHT = [0.42, 0.28, 0.13], HALO_HDR = 0.8;
/* The lamps' and headlights' light (citylights.js) on what is under
 * them: its colour times how much of it falls there, at most. */
/* How bright the railway lines' lamps light the track, and how much of
 * that what is round it, the grass and the trees, gets. */
const TRACK_LIGHT = 0.6, TRACK_SPILL = 0.12;
const LAMP_LIGHT = [1.1, 0.74, 0.36], HEADLIGHT = [2.4, 2.3, 2.0];

/* Grass, with its surface (grass.js) and what grows on it (cover.js), and beaches (beach.js), shaded
 * into a copy of the ground each time the ground is redrawn rather than
 * every frame, as they hold still; uCoast is how far each sprite pixel
 * is from the water (coastShaders()). Beach sand keeps that distance in
 * its alpha for the swash; grass has alpha GRASS_ALPHA, for the wind and
 * the pushes in the composite shader; everything else has alpha 1. The water's MARK
 * is left as it is. Rows are as in the ground canvas: row 0 at the top. */
/* GLSL: the ground's height (uHeight) at a world point, and the ground
 * point under a sprite pixel; for COMPOSITE_SHADER and
 * SMOOTH_VEHICLE_SHADER, after a uPeriod uniform. */
const GROUND_POINT_GLSL = `uniform sampler2D uHeight;
/* The ground's height at world point w, as World.pixelZ(): corner
 * heights, a level 8 units, between them bilinearly (texel centres are
 * the corners, half a tile from the tiles' middles). */
float heightAt(vec2 w) {
  return texture(uHeight, (w + 8.0) / uPeriod).r * 255.0 * 8.0;
}
/* The world point on the ground under sprite pixel 'at': along the
 * line of sight (screen v = x + y - z, u = 2 (y - x)) from where it
 * meets height 0 until it meets the ground. Slopes rise at most half a
 * unit a unit, so each step at least halves the error. */
vec3 groundPoint(vec2 at) {
  vec3 p = vec3(vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5, 0.0);
  for (int i = 0; i < 5; i++) {
    p.z = heightAt(p.xy);
    p.xy = vec2(at.y + p.z - at.x * 0.5, at.y + p.z + at.x * 0.5) * 0.5;
  }
  return p;
}
`;

/* GLSL, after GROUND_POINT_GLSL, GRADE_GLSL and HEADLIGHT_GLSL: at night,
 * colour 'shown' (as the canvas has it) of what stands at ground point
 * g: under the moon (graded()), and lit by the lamps there
 * (groundTexels() in render/citylights.js), and, when 'low' (the ground or a
 * vehicle on it, not a building or tree, whose walls the beams pass
 * under), by the road vehicles' headlights, as its colour by day lets
 * it be. The railway lines' lamps light what is on the 'bed' (track, road
 * and vehicles, not grass) TRACK_LIGHT, and the rest TRACK_SPILL of it.
 * At dusk the headlights are on (lightsOn()) before the lamps are. */
const NIGHT_LIT_GLSL = `bool lightsOn() { return effect(MODE_NIGHT) || uHeadlightCount > 0; }
vec3 nightLit(vec3 shown, vec3 g, bool low, bool bed) {
  vec4 ground = texture(uHeight, (g.xy + 8.0) / uPeriod);
  float lamp = effect(MODE_NIGHT) ? ground.g + ground.a * ${TRACK_LIGHT} * (bed ? 1.0 : ${TRACK_SPILL}) : 0.0;
  float beams = low ? headlightsAt(g.xy) : 0.0;
  return p3Encode(p3Linear(graded(shown)) + p3Linear(shown) * (LAMP_LIGHT * lamp + HEADLIGHT * beams));
}
`;

export const GRASS_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ BEACH_REACH, CROP_ALPHA, GRASS_ALPHA, WINDOW_ALPHA, WINDOW_CLEAR })}
uniform sampler2D uGround;
uniform sampler2D uCoast;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform float uScale;
uniform float uPeriod;
out vec4 fragColor;
${EFFECTS_GLSL}
${MARK_TEST}
${GRASS_GLSL}
${GROUND_POINT_GLSL}
${HILL_GLSL}
${BEACH_GLSL}
${COVER_GLSL}
void main() {
  vec4 ground = texture(uGround, gl_FragCoord.xy / uSize);
  bool grassy = isGrass(ground.rgb);
  if (abs(ground.a - CROP_ALPHA) < 0.02) {
    vec3 sprite, tone = hillTone(floor((gl_FragCoord.xy - uOrigin) / uScale) + 0.5, sprite);
    fragColor = vec4(ground.rgb * tone, 1.0);
    return;
  }
  if (!grassy && !isSand(ground.rgb)) {
    fragColor = vec4(ground.rgb, abs(ground.a - WINDOW_ALPHA) < 0.02 ? WINDOW_ALPHA : 1.0);
    return;
  }
  vec2 at = floor((gl_FragCoord.xy - uOrigin) / uScale);
  float d = texelFetch(uCoast, ivec2(gl_FragCoord.xy / uScale), 0).r * BEACH_REACH;
  vec3 turf = vec3(0.0);
  if (grassy) {
    vec3 sprite, tone = hillTone(at + 0.5, sprite);
    /* Without the hills lit smoothly the sprites' own light is kept. */
    bool plain = isPlain(ground.rgb) && effect(EFFECT_GRASS) && effect(EFFECT_HILLS);
    turf = cover(grass((plain ? plainGrass(at, uPeriod) : grassColour(ground.rgb) / sprite) * tone, at, uPeriod), at, ivec2(gl_FragCoord.xy));
  }
  fragColor = beach(turf, grassy, at, d, uPeriod);
  if (grassy && fragColor.a == 1.0) fragColor.a = GRASS_ALPHA;
  /* The sand's alpha is how far it is from the water; kept clear of
   * WINDOW_ALPHA, or the night would light it as a window. */
  else if (abs(fragColor.a - WINDOW_ALPHA) < WINDOW_CLEAR) fragColor.a = WINDOW_ALPHA + (fragColor.a < WINDOW_ALPHA ? -WINDOW_CLEAR : WINDOW_CLEAR);
}`;

/* The land, from the ground with its grass and beaches shaded, moving in
 * the wind, under the clouds' shadows: at one pixel per sprite pixel, as
 * all of it is pixel art, into a target laid out like the canvas's
 * sprite pixels (see lowGround(): its pixel i covers canvas pixels from
 * uLowGrid.xy + (i - 1) * uSeaScale), rows top first; a quarter of the
 * work on a high-density screen, a ninth on a phone. The sea is left
 * clear, alpha 0, for UPSCALE_SHADER to put in. The swash runs up the
 * beaches here, in time with the surf (see the sea shader). */
export const COMPOSITE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ CONTACT_REACH, CONTACT_SHADE, FOREST_SHADE, FOREST_CANOPY, FOREST_ROOTS, FOREST_CROWN, BEACH_REACH, MAX_LIGHT, ROLL_GLOW, ROLL_MARK, ROLL_VIVIDNESS, SHADOW_DIM, SHADOW_MARK, TEXT_MARK, TREE_LEAN, TREE_PUSH, TREE_SHIMMER, TREE_SWAY, TREE_SWAYS, STANDING_MARK, HOUSE_LEAST, HOUSE_MOST, WINDOW_ALPHA, WINDOW_COOL, WINDOW_COOL_SHARE, WINDOW_DIM, WINDOW_GLOW, WINDOW_PALE, WINDOW_ROOM, WINDOW_WARM, LAMP_LIGHT, HEADLIGHT, HALO_HDR, HALO_LIGHT, HALO_STEP }, { CONTACT_FIRST, CONTACT_POINTS, EFFECT_TREES, EFFECT_WAVES, MODE_NIGHT, HALO_POINTS, HALO_RINGS, ORDER_BASE })}
uniform sampler2D uGround;
uniform sampler2D uVehicleLayer;
uniform vec2 uLowGrid;
uniform float uSeaScale;
uniform vec2 uOrigin;
uniform float uPeriod;
uniform float uLoop;
uniform float uSurf;
uniform sampler2D uClouds;
uniform sampler2D uCloudsNext;
uniform float uCloudBlend;
uniform vec2 uCloudDrift;
uniform bool uP3;
out vec4 fragColor;
${MARK_TEST}
${P3_GLSL}
${NOISE_GLSL}
${EFFECTS_GLSL}
${GRASS_GLSL}
${SWASH_GLSL}
${CLOUD_GLSL}
${GROUND_POINT_GLSL}
${GRASS_MOTION_GLSL}
uniform sampler2D uTrees;
/* The wind on the trees about sprite pixel 'at', for treeSway(): how
 * far they swing, and how far they lean, harder and downwind where a
 * gust is (grassGust()), and rocked by a press's ripples, at ground
 * point g. It changes little over the few pixels a tree sways, so a
 * pixel works it out once, at its own ground point, for all the tree
 * pixels it looks at. */
vec2 treeWind(vec3 g) {
  float gust = grassGust(g.xy, uLoop, uPeriod);
  vec2 wind = vec2(0.45 + 0.8 * gust, 0.6 * gust * sign(uGrassWind.y - uGrassWind.x + 1e-3));
  if (uPushCount > 0) {
    float lean;
    grassRipples(g.xy, g.z, uPeriod, lean);
    wind.y += TREE_PUSH * lean;
  }
  return wind;
}
/* How far, in screen pixels to the right, the tree pixel with mask m
 * sways in 'wind': a slow sway, each tree in its own time, more at the
 * top than the trunk. */
float treeSway(vec4 m, vec2 wind) {
  float sway = clamp(sin(6.2831853 * (uLoop * TREE_SWAYS + m.b)) * wind.x + wind.y, -TREE_LEAN, TREE_LEAN);
  return floor(sway * pow(m.g, 1.5) * TREE_SWAY * uSeaScale + 0.5);
}
${GROUND_GLSL}
vec4 treeAt(vec2 q) { return texture(uTrees, groundUV(q)); }
${GRADE_GLSL}
${HEADLIGHT_GLSL}
/* The order the sprite pass drew sprite pixel xy's sprite in: 0 for the
 * ground's own sprites, more for trees and buildings standing on it. */
uniform sampler2D uOrder;
bool standing(vec2 xy) {
  vec4 o = texture(uOrder, groundUV(xy));
  return o.r > 0.5 / 255.0 || o.g > 0.5 / 255.0;
}
/* How much of the sky what stands by ground point g, at canvas point xy,
 * hides, 0 to 1: the share of the points up the screen from it, and to
 * its sides, that something stands at, the nearer counting the more. Only
 * what stands on its tile or just behind counts: the order it was drawn
 * in is its tile's x + y, which a wall's or a trunk's foot is about 1
 * on from, so the ground behind a roof or beside a tower's top, further
 * back, is not shaded. */
float contactShade(vec2 xy, vec3 g) {
  float here = (g.x + g.y) / 16.0 + float(ORDER_BASE), sum = 0.0, total = 0.0;
  bool any = false;
  for (int i = 0; i < CONTACT_POINTS; i++) {
    if (i == CONTACT_FIRST && !any) return 0.0;
    /* Every fifth point, round and round, so the first are spread out. */
    float k = float(i * 5 % CONTACT_POINTS) + 0.5, r = sqrt(k / float(CONTACT_POINTS)), a = 3.1415927 * fract(k * 0.618034);
    vec4 o = texture(uOrder, groundUV(xy + floor(vec2(cos(a) * 1.3, -sin(a)) * r * CONTACT_REACH + 0.5) * uSeaScale));
    float order = floor(o.r * 255.0 + 0.5) * 256.0 + floor(o.g * 255.0 + 0.5), near = 1.1 - r;
    total += near;
    if (order < 0.5) continue;
    any = true;
    sum += near * smoothstep(0.5, 1.0, here - order) * (1.0 - smoothstep(2.2, 2.8, here - order));
  }
  return min(sum / total * 1.4, 1.0);
}
uniform float uRoomsLit;
float roomRandom(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
/* The random number that decides whether the room at sprite pixel 'at'
 * is lit: whether it is below roomsLit(). */
float roomPick(vec2 at) { return roomRandom(floor(at / WINDOW_ROOM)); }
/* The share of the rooms lit in the building at canvas point xy, sprite
 * pixel 'at'. The building is known by its tile: the order it was drawn
 * in has x + y (the sprite shader), and y - x, odd where that is, is the
 * one whose tile's middle, 32 sprite pixels across from the next, is
 * nearest. */
float roomsLit(vec2 xy, vec2 at) {
  vec4 o = texture(uOrder, groundUV(xy));
  if (o.b > 0.0) return o.b;
  float sum = floor(o.r * 255.0 + 0.5) * 256.0 + floor(o.g * 255.0 + 0.5);
  float across = sum + 2.0 * floor((at.x / 32.0 - sum) * 0.5 + 0.5);
  return uRoomsLit * mix(HOUSE_LEAST, HOUSE_MOST, roomRandom(vec2(sum, across)));
}
/* How much lit windows near canvas point xy (ground point 'at') light
 * it, 0 to about 1: HALO_POINTS points on each ring around it, each ring
 * turned from the last, so they do not line up into streaks, a lit
 * window at one counting the more the nearer it is, falling off as the
 * square of how far out it is. */
float windowHalo(vec2 xy, vec2 at) {
  float sum = 0.0, total = 0.0;
  for (int k = 1; k <= HALO_RINGS; k++) {
    float r = float(k) * HALO_STEP, near = 1.0 - r / (float(HALO_RINGS) * HALO_STEP + HALO_STEP);
    near *= near;
    for (int d = 0; d < HALO_POINTS; d++) {
      float a = (float(d) + float(k) / float(HALO_RINGS)) * 6.2831853 / float(HALO_POINTS);
      vec2 o = floor(vec2(cos(a), sin(a)) * r + 0.5);
      float mark = texture(uGround, groundUV(xy + o * uSeaScale)).a;
      if (abs(mark - WINDOW_ALPHA) < 0.02 && roomPick(at + o) < roomsLit(xy + o * uSeaScale, at + o)) sum += near;
      total += near;
    }
  }
  return sum / total * 2.0;
}
${NIGHT_LIT_GLSL}
void main() {
  /* The middle of the canvas pixels this pixel covers, rows down. */
  vec2 xy = uLowGrid + (floor(gl_FragCoord.xy) - 0.5) * uSeaScale;
  /* The ground point under this pixel, for the trees and the grass,
   * found when first needed. */
  vec2 at = floor((xy - uOrigin) / uSeaScale);
  /* A vehicle (VEHICLE_SHADER), under the clouds' shadows as the land;
   * the money text, as bright as HDR goes; the Swiss roll, glowing in
   * HDR, brighter than white, its highlights most, and its colours more
   * saturated than P3 shows the rest; or a shadow, darkening what is
   * under it ('dim'), on the land here or on the sea (UPSCALE_SHADER). */
  vec4 vehicle = texelFetch(uVehicleLayer, ivec2(gl_FragCoord.xy), 0);
  if (abs(vehicle.a - TEXT_MARK) < 0.1) {
    /* White-hot, the runway's lights (runwayLights() in citylights.js):
     * MAX_LIGHT times as bright again, as bright as the screen goes. */
    float boost = all(greaterThan(vehicle.rgb, vec3(0.996))) ? uHdrBoost * MAX_LIGHT : uHdrBoost;
    fragColor = vec4(p3Encode(p3Linear(toDisplay(vehicle.rgb, uP3)) * (1.0 + boost)), TEXT_MARK);
    return;
  }
  /* At night, and at dusk with headlights on, it and the land are under the moon and the lamps here,
   * marked TEXT_MARK so UPSCALE_SHADER leaves them as they are. */
  if (vehicle.a > 0.9) {
    vec3 shown = toDisplay(vehicle.rgb * cloudShadow(vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5), uP3);
    fragColor = lightsOn() ? vec4(nightLit(shown, groundPoint(at), abs(vehicle.a - STANDING_MARK) > 0.02, abs(vehicle.a - STANDING_MARK) > 0.02), TEXT_MARK) : vec4(shown, 1.0);
    return;
  }
  if (abs(vehicle.a - ROLL_MARK) < 0.1) {
    vec3 shown = toDisplay(vehicle.rgb * cloudShadow(vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5), uP3);
    if (uHdrBoost > 0.0) {
      vec3 l = p3Linear(shown);
      float y = dot(l, vec3(0.2289746, 0.6917385, 0.0792869));
      l = max(y + (l - y) * ROLL_VIVIDNESS, 0.0);
      float peak = max(max(shown.r, shown.g), shown.b);
      shown = p3Encode(l * (1.0 + uHdrBoost * (ROLL_GLOW + (1.0 - ROLL_GLOW) * peak * peak)));
    }
    fragColor = vec4(shown, 1.0);
    return;
  }
  float dim = abs(vehicle.a - SHADOW_MARK) < 0.1 ? SHADOW_DIM : 0.0;
  vec3 g = vec3(0.0);
  bool gKnown = false;
  /* Trees sway: a tree pixel shows the tree pixel that has swayed onto
   * it, or else the ground it uncovered beside it; a pixel next to a
   * tree, the tree when it sways over. */
  vec2 src = xy;
  vec4 m = treeAt(xy);
  bool leaf = false;
  if (effect(EFFECT_TREES) && m.r > 0.5) {
    g = groundPoint(at);
    gKnown = true;
    src = xy - vec2(treeSway(m, treeWind(g)), 0.0);
    leaf = treeAt(src).r > 0.5;
    /* Over the water, a canopy swaying aside would uncover sea the sea
     * pass has not drawn there: it stays put. */
    if (!leaf && isWater(texture(uGround, groundUV(src)).rgb)) { src = xy; leaf = true; }
  } else if (effect(EFFECT_TREES)) {
    vec2 wind = vec2(0.0);
    bool windKnown = false;
    for (int k = 1; k <= ${Math.ceil(TREE_SWAY * TREE_LEAN + 1)}; k++) {
      for (int side = -1; side <= 1; side += 2) {
        vec2 q = xy + vec2(float(side * k) * uSeaScale, 0.0);
        vec4 mq = treeAt(q);
        if (mq.r < 0.5) continue;
        if (!windKnown) { g = groundPoint(at); gKnown = true; wind = treeWind(g); windKnown = true; }
        vec2 c = xy - vec2(treeSway(mq, wind), 0.0);
        if (treeAt(c).r > 0.5) { src = c; leaf = true; break; }
      }
      if (leaf) break;
    }
  }
  vec4 ground = texture(uGround, groundUV(src));
  /* A window (markWindows() in citylights.js): at night, in the rooms
   * that are lit (roomsLit()), a light of its own colour, shaded as
   * the glass was, a little brighter than white in HDR, and left as it
   * is by the night (UPSCALE_SHADER). */
  if (abs(ground.a - WINDOW_ALPHA) < 0.02) {
    float pick = roomPick(at);
    if (effect(MODE_NIGHT) && pick < roomsLit(src, at)) {
      float glass = dot(ground.rgb, vec3(0.3, 0.3, 0.4));
      float kind = fract(pick * 263.0);
      vec3 light = kind < WINDOW_COOL_SHARE ? WINDOW_COOL : mix(WINDOW_WARM, WINDOW_PALE, kind);
      light *= (0.75 + 0.6 * glass) * mix(WINDOW_DIM, 1.0, fract(pick * 97.0));
      fragColor = vec4(p3Encode(p3Linear(toDisplay(min(light, 1.0), uP3)) * (1.0 + uHdrBoost * WINDOW_GLOW)), TEXT_MARK);
      return;
    }
    ground.a = 1.0;
  }
  /* The sea, shaded in the clouds' shadow by its own shader, is put in
   * by UPSCALE_SHADER, darkened by this pixel's red: a shadow's dim. */
  if (isWater(ground.rgb)) {
    fragColor = vec4(dim, 0.0, 0.0, 0.0);
    return;
  }
  vec2 w = vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5;
  vec2 uv = w / uPeriod;
  vec3 c = ground.rgb;
  if (ground.a < 0.995) { if (effect(EFFECT_WAVES)) c = swash(c, at, ground.a * BEACH_REACH, uv, surfAt(0.0, uv), uPeriod); }
  else if (ground.a < 0.999) {
    if (!gKnown) g = groundPoint(at);
    c = grassMoving(c, g.xy, g.z, uLoop, uPeriod);
  }
  /* In the trees' shade (forestShade() in citylights.js): the ground
   * FOREST_SHADE darker deep in a forest, the trees' roots more and their
   * crowns FOREST_CANOPY of that, the buildings not at all; and where things meet the ground. */
  if (leaf || !standing(src)) {
    if (!gKnown) { g = groundPoint(at); gKnown = true; }
    c *= 1.0 - FOREST_SHADE * texture(uHeight, (g.xy + 8.0) / uPeriod).b * (leaf ? mix(FOREST_ROOTS, FOREST_CANOPY, smoothstep(0.0, FOREST_CROWN, treeAt(src).g)) : 1.0);
    if (!leaf) c *= 1.0 - CONTACT_SHADE * contactShade(src, g);
  }
  /* Leaves flicker as they turn in the wind. */
  if (leaf) c *= 1.0 + TREE_SHIMMER * noise(vec3(src / (uSeaScale * 2.5), uLoop * 600.0), vec3(4096.0, 4096.0, 600.0)).x;
  vec3 shown = toDisplay(c * cloudShadow(w), uP3);
  /* The swash's foam on the sand, as bright as the sea's. */
  shown = (ground.a < 0.995 ? hdrBoost(shown) : shown) * (1.0 - dim);
  if (lightsOn()) {
    if (!gKnown) g = groundPoint(at);
    /* With the lit windows' halo spilling over it, brighter in HDR. The
     * grass of the houses' gardens is not marked as grass: it is what is
     * green. */
    vec3 lit = p3Linear(nightLit(shown, g, !standing(src), !standing(src) && ground.a > 0.999 && ground.g < max(ground.r, ground.b) + 0.02));
    if (effect(MODE_NIGHT)) lit += HALO_LIGHT * windowHalo(xy, at) * (1.0 + uHdrBoost * HALO_HDR);
    fragColor = vec4(p3Encode(lit), TEXT_MARK);
    return;
  }
  fragColor = vec4(shown, 1.0);
}`;

/* The canvas: each pixel the land's sprite pixel under it (see
 * COMPOSITE_SHADER), or where that is sea, the sea, drawn at one pixel
 * per sprite pixel too, blended between its pixels, so the coastline
 * stays as sharp as the sprites and the sea smooth. All of it as the
 * camera takes it under the hour's light (graded()) but the rising text,
 * and what the land drew so at night itself (nightLit()); it marks them
 * with alpha TEXT_MARK. */
export const UPSCALE_SHADER = glsl`#version 300 es
precision highp float;
uniform sampler2D uLand;
uniform sampler2D uSea;
uniform vec2 uSize;
uniform vec2 uSeaSize;
uniform float uSeaScale;
uniform vec2 uLowGrid;
uniform bool uP3;
out vec4 fragColor;
${glslConsts({ TEXT_MARK, REFLECTED_WINDOW, WINDOW_GLOW })}
${P3_GLSL}
${EFFECTS_GLSL}
${GRADE_GLSL}
${CONE_GLSL}
void main() {
  /* The land and the sea as seen through any Mach cone here. */
  vec2 shift = machCones(vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y)).xy;
  vec2 xy = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) + shift;
  vec4 land = texelFetch(uLand, ivec2(floor((xy - uLowGrid) / uSeaScale) + 1.0), 0);
  if (land.a > 0.5) {
    fragColor = vec4(abs(land.a - TEXT_MARK) < 0.1 ? land.rgb : graded(land.rgb), 1.0);
    return;
  }
  vec4 sea = texture(uSea, (gl_FragCoord.xy + vec2(shift.x, -shift.y)) / (uSeaSize * uSeaScale));
  vec3 shown = graded(hdrBoost(toDisplay(sea.rgb, uP3)) * (1.0 - land.r));
  /* Lit windows reflected (the sea's alpha, REFLECT_GLOW_ALPHA in
   * common.js): their light over the night, brighter in HDR. */
  float glow = 1.0 - sea.a;
  if (glow > 0.0) shown = p3Encode(p3Linear(shown) + REFLECTED_WINDOW * glow * (1.0 + uHdrBoost * WINDOW_GLOW));
  fragColor = vec4(shown, 1.0);
}`;

/* The vehicles that move (vehicleSprites() and the like in viewport.js),
 * but for the shadows and the Swiss roll, which stay on the land's layer
 * (VEHICLE_SHADER): straight onto the canvas, after UPSCALE_SHADER, at
 * its full resolution, so they glide a screen pixel at a time rather
 * than step a sprite pixel, each its sprite's pixels as squares uSeaScale
 * screen pixels wide wherever it is. As instances (VEHICLE_FIELDS), aTo
 * in canvas pixels, with PLANE_VERTEX_SHADER for WebGL, or
 * VEHICLE_VERTEX_SHADER and flipY for WebGPU. Each screen pixel goes by
 * the land's pixel under it, as VEHICLE_SHADER's do: behind the trees and
 * buildings nearer the viewer (uOrder) and the Swiss roll where it is in
 * front (ROLL_MARK on the vehicles' layer, uRollOrder); and is shaded as
 * COMPOSITE_SHADER shades a vehicle there: under the clouds' shadows,
 * and at night under the moon and the lamps and, but for what stands
 * (STANDING), the headlights; a light or the money text (GLOW) as bright
 * as HDR goes. */
export const SMOOTH_VEHICLE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ GLOW, STANDING, ROLL_MARK, LAMP_LIGHT, HEADLIGHT }, { MODE_NIGHT })}
uniform sampler2D uVehicles;
uniform sampler2D uRail;
uniform sampler2D uOrder;
uniform sampler2D uVehicleLayer;
uniform vec2 uSize;
uniform vec2 uLowGrid;
uniform float uSeaScale;
uniform vec2 uOrigin;
uniform float uPeriod;
uniform float uRollOrder;
/* For NOISE_GLSL's surf and the clouds' wobble. */
uniform float uLoop;
uniform float uSurf;
uniform sampler2D uClouds;
uniform sampler2D uCloudsNext;
uniform float uCloudBlend;
uniform vec2 uCloudDrift;
uniform bool uP3;
flat in vec4 vFrom;
flat in vec4 vTo;
flat in vec2 vMeta;
in vec2 vAt;
out vec4 fragColor;
${P3_GLSL}
${NOISE_GLSL}
${EFFECTS_GLSL}
${CLOUD_GLSL}
${GROUND_GLSL}
${GROUND_POINT_GLSL}
${GRADE_GLSL}
${HEADLIGHT_GLSL}
${NIGHT_LIT_GLSL}
void main() {
  ivec2 p = ivec2(vFrom.xy + floor(vAt * vFrom.zw / vTo.zw));
  vec4 c = abs(vMeta.x - 1.0) < 0.5 ? texelFetch(uRail, p, 0) : texelFetch(uVehicles, p, 0);
  if (c.a < 0.5) discard;
  /* The land's pixel under this screen pixel, as UPSCALE_SHADER finds
   * it, and the middle of the screen pixels it covers, rows down. */
  vec2 xy = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 land = floor((xy - uLowGrid) / uSeaScale) + 1.0;
  vec2 q = uLowGrid + (land - 0.5) * uSeaScale;
  vec4 o = texture(uOrder, groundUV(q));
  if (floor(o.r * 255.0 + 0.5) * 256.0 + floor(o.g * 255.0 + 0.5) > vMeta.y) discard;
  vec4 layer = texelFetch(uVehicleLayer, ivec2(land), 0);
  if (abs(layer.a - ROLL_MARK) < 0.1 && vMeta.y < uRollOrder) discard;
  if (abs(vMeta.x - GLOW) < 0.5) {
    fragColor = vec4(p3Encode(p3Linear(toDisplay(c.rgb, uP3)) * (1.0 + uHdrBoost)), 1.0);
    return;
  }
  vec2 at = floor((q - uOrigin) / uSeaScale);
  vec3 shown = toDisplay(c.rgb * cloudShadow(vec2(at.y - at.x * 0.5, at.y + at.x * 0.5) * 0.5), uP3);
  shown = lightsOn() ? nightLit(shown, groundPoint(at), abs(vMeta.x - STANDING) > 0.5, abs(vMeta.x - STANDING) > 0.5) : graded(shown);
  fragColor = vec4(shown, 1.0);
}`;
