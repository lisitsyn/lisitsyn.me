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
import { EFFECT_TREES, EFFECT_WAVES, FLAG_LAMPS, MODE_NIGHT } from "../../page/settings.js";
import { HEADLIGHT_GLSL, WINDOW_ALPHA, WINDOW_LIGHT_GLSL } from "./citylights.js";
import { BEACH_GLSL, BEACH_REACH, SWASH_GLSL } from "./beach.js";
import { COVER_GLSL } from "./cover.js";
import { WAYS_GLSL } from "./ways.js";
import { WIRE_GLSL } from "./wire.js";
import { SHADE_CELL, SHADE_GLSL, SUN_GLSL } from "./sun.js";
import { CLOUD_SHADOW_GLSL, CONE_GLSL, PUSHES_GLSL } from "./clouds.js";
import { ORDER_BASE } from "./sprites.js";
import { LAND_STEPS } from "../../world/land.js";
import { glsl, glslConsts, glslFloat } from "./source.js";
import { CROP_ALPHA, GRASS_GLSL, GRASS_MOTION_GLSL, HILL_GLSL, LAND_GLSL, MARK_B, MARK_R, PLAIN } from "./grass.js";
import { GLOW, GROUND_GLSL, MARK_TEST, NOISE_GLSL, ROLL_GLOW, ROLL_MARK, ROLL_VIVIDNESS, SHADOW_MARK, STANDING, STANDING_MARK, TEXT_MARK, ORDER_GLSL } from "./common.js";
import { CAMERA_GLSL } from "./camera.js";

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
 * TREE_LEAN times TREE_SWAY, so a pixel TREE_REACH to the side at most
 * sways onto one. */
const TREE_SWAY = 2, TREE_SWAYS = 90, TREE_SHIMMER = 0.12, TREE_PUSH = 2.5, TREE_LEAN = 2.5, TREE_REACH = Math.ceil(TREE_SWAY * TREE_LEAN + 1);

/* The shade where buildings and trees meet the ground, up to
 * CONTACT_SHADE of its light, fading out over CONTACT_REACH sprite
 * pixels: what stands there hides that much of the sky. Found from
 * CONTACT_POINTS points round each ground pixel (contactShade()), or only
 * the CONTACT_FIRST of them, spread out, where nothing stands at those, as
 * by most of the ground. */
const CONTACT_SHADE = 0.68, CONTACT_REACH = 11, CONTACT_POINTS = 12, CONTACT_FIRST = 5;

/* Lit windows at night (windowLight() in citylights.js) are brightened
 * WINDOW_GLOW of the way to as bright as HDR goes. */
const WINDOW_GLOW = 0.8;
/* How much of a lit window's light its reflection in the sea
 * (waterfront.js) has, at its brightest. */
const REFLECTED_WINDOW = 0.75;
/* The glow round them (GLOW_ROWS_SHADER in citylights.js) on what is
 * there: HALO_LIGHT of its light on its colour by day, and HALO_HAZE of
 * it in the air before it; in HDR HALO_HDR of the way brighter again. */
const HALO_LIGHT = 0.8, HALO_HAZE = 0.08, HALO_HDR = 0.4;
/* The lamps' and headlights' light (citylights.js) on what is under
 * them: its colour times how much of it falls there, at most. */
/* How bright the railway lines' lamps light the track, by the square of how
 * much of their light falls there, for small pools with dark between them; and
 * how much of that what is round it, the grass and the trees, gets. */
const TRACK_LIGHT = 1, TRACK_SPILL = 0.08;
const LAMP_LIGHT = [1.1, 0.74, 0.36], HEADLIGHT = [2.4, 2.3, 2.0];

/* The ground's sprites laid on the smooth land (world/land.js): each pixel
 * is the one of uFlat, where the tiles' own faces show them, that is over
 * the same point of the map; they are apart only up and down the screen.
 * The roads, the railway, the towns' plots, the yards and the fields are
 * not taken from uFlat but from the map: whatever is under the pixel there
 * (ways.js), and marked grass beside it.
 * Its other two outputs are the sprite shader's. Nothing moves near water,
 * so its pixels are kept without looking. */
export const DRAPE_SHADER = glsl`#version 300 es
precision highp float;
uniform sampler2D uFlat;
uniform sampler2D uFlatOrder;
uniform vec2 uOrigin;
uniform float uPeriod;
${glslConsts({ CROP_ALPHA })}
layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 treeMask;
layout(location = 2) out vec4 order;
${MARK_TEST}
${CAMERA_GLSL}
${LAND_GLSL}
${WAYS_GLSL}
const vec3 VERGE = vec3(${[MARK_R, PLAIN + 1, MARK_B].map((v) => glslFloat(v / 255)).join(", ")});
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  fragColor = texelFetch(uFlat, p, 0);
  if (!isWater(fragColor.rgb)) {
    vec3 w = landPoint(floor(gl_FragCoord.xy - uOrigin) + 0.5);
    p.y = clamp(p.y + int(floor(landLift(w.xy) * uView.x * uView.z + 0.5)), 0, textureSize(uFlat, 0).y - 1);
    fragColor = texelFetch(uFlat, p, 0);
    if (wayNumber(w.xy) > 0.5) {
      vec4 way = wayOver(w.xy, groundUnder(vec2(1.0, 0.0), 0.0), groundUnder(vec2(0.0, 1.0), 0.0));
      if (way.a > 0.0) fragColor = vec4(way.rgb, fieldAt(w.xy) ? CROP_ALPHA : 1.0);
      else if (fragColor.r != VERGE.r || fragColor.b != VERGE.b) fragColor = vec4(VERGE, 1.0);
    }
  }
  treeMask = vec4(0.0, 0.0, 0.0, 1.0);
  order = texelFetch(uFlatOrder, p, 0);
}`;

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
const HEIGHT_GLSL = `/* The ground's height at world point w, as World.pixelZ(): corner
 * heights, a level 8 units, between them bilinearly (texel centres are
 * the corners, half a tile from the tiles' middles). */
float heightAt(vec2 w) {
  return texture(uHeight, (w + 8.0) / uPeriod).r * 255.0 * 8.0;
}
`;
const GROUND_POINT_GLSL = `uniform sampler2D uHeight;
${HEIGHT_GLSL}/* The world point on the ground under sprite pixel 'at': along the
 * line of sight from where it
 * meets height 0 until it meets the ground. Slopes rise at most half a
 * unit a unit, so each step at least halves the error. */
vec3 groundPoint(vec2 at) {
  vec3 p = vec3(groundUnder(at, 0.0), 0.0);
  for (int i = 0; i < 5; i++) {
    p.z = heightAt(p.xy);
    p.xy = groundUnder(at, p.z);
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
  float lamp = effect(MODE_NIGHT) && effect(${FLAG_LAMPS}) ? ground.g + ground.a * ground.a * ${TRACK_LIGHT.toFixed(1)} * (bed ? 1.0 : ${TRACK_SPILL}) : 0.0;
  float beams = low ? headlightsAt(g.xy) : 0.0;
  return p3Encode(p3Linear(graded(shown)) + p3Linear(shown) * (LAMP_LIGHT * lamp + HEADLIGHT * beams));
}
`;

/* The trees' mask (SPRITE_SHADER) with what COMPOSITE_SHADER would else look
 * for round every pixel in every frame, as it holds still till the ground is
 * drawn again. A tree's pixel is as it was. The red of any other is 0, and it has in
 * green whether a tree near it may sway over it (TREE_REACH), and in blue
 * how much of the sky what stands by it hides there, 0 to 1, or 0 where
 * something stands on it: the share of the points up the screen from it, and to
 * its sides, that something stands at, the nearer counting the more. Only
 * what stands on its tile or just behind counts: the order it was drawn
 * in is its tile's (tileOrder() in world/camera.js), which a wall's or a trunk's foot is about 1
 * tile on from, so the ground behind a roof or beside a tower's top, further
 * back, is not shaded. */
export const HINTS_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ CONTACT_REACH }, { CONTACT_FIRST, CONTACT_POINTS, ORDER_BASE, TREE_REACH })}
uniform sampler2D uTrees;
uniform sampler2D uOrder;
uniform vec2 uOrigin;
uniform float uPeriod;
out vec4 fragColor;
${CAMERA_GLSL}
${GROUND_POINT_GLSL}
${ORDER_GLSL}
/* Ground pixel p, or the nearest there is. */
ivec2 inside(ivec2 p) { return clamp(p, ivec2(0), textureSize(uOrder, 0) - 1); }
float contactShade(ivec2 p, vec3 g) {
  /* A turned map's order is that of the wall itself. */
  float here = nearness(g.xy) + float(ORDER_BASE) + (isTurned() ? 14.0 : 0.0), sum = 0.0, total = 0.0;
  bool any = false;
  for (int i = 0; i < CONTACT_POINTS; i++) {
    if (i == CONTACT_FIRST && !any) return 0.0;
    /* Every fifth point, round and round, so the first are spread out. */
    float k = float(i * 5 % CONTACT_POINTS) + 0.5, r = sqrt(k / float(CONTACT_POINTS)), a = 3.1415927 * fract(k * 0.618034);
    vec4 o = texelFetch(uOrder, inside(p + ivec2(floor(vec2(cos(a) * 1.3, -sin(a)) * r * CONTACT_REACH * uView.x + 0.5))), 0);
    float order = orderIn(o), ahead = (here - order) / 16.0, near = 1.1 - r;
    total += near;
    if (order < 0.5) continue;
    any = true;
    sum += near * smoothstep(0.5, 1.0, ahead) * (1.0 - smoothstep(2.2, 2.8, ahead));
  }
  return min(sum / total * 1.4, 1.0);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  fragColor = texelFetch(uTrees, p, 0);
  if (fragColor.r > 0.5) return;
  float near = 0.0;
  for (int k = 1; k <= TREE_REACH; k++) {
    if (texelFetch(uTrees, inside(p + ivec2(k, 0)), 0).r > 0.5 || texelFetch(uTrees, inside(p - ivec2(k, 0)), 0).r > 0.5) { near = 1.0; break; }
  }
  float shade = orderIn(texelFetch(uOrder, p, 0)) > 0.5 ? 0.0 : contactShade(p, groundPoint(floor(gl_FragCoord.xy - uOrigin)));
  fragColor = vec4(0.0, near, shade, 1.0);
}`;

/* The sun's and the sky's light on the ground of the whole map, a pixel a
 * cell of SHADE_CELL world units, from its north corner: drawn when the sun
 * moves, and looked up by the ground and the vehicles (shadeAt()). */
export const SHADE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ SHADE_CELL })}
uniform sampler2D uHeight;
uniform float uPeriod;
out vec4 fragColor;
${CAMERA_GLSL}
${HEIGHT_GLSL}
${SUN_GLSL}
void main() {
  vec2 w = gl_FragCoord.xy * SHADE_CELL;
  fragColor = vec4(sunAndSky(vec3(w, heightAt(w))), 1.0);
}`;

export const GRASS_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ BEACH_REACH, CROP_ALPHA, GRASS_ALPHA, LAND_CELL: 16 / LAND_STEPS, WINDOW_ALPHA, WINDOW_CLEAR })}
uniform sampler2D uGround;
uniform sampler2D uCoast;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform float uScale;
uniform float uPeriod;
out vec4 fragColor;
${EFFECTS_GLSL}
${MARK_TEST}
${CAMERA_GLSL}
${GRASS_GLSL}
${LAND_GLSL}
${HEIGHT_GLSL}
${HILL_GLSL}
${BEACH_GLSL}
${COVER_GLSL}
${WIRE_GLSL}
${SUN_GLSL}
${SHADE_GLSL}
void shadeGround() {
  vec4 ground = texture(uGround, gl_FragCoord.xy / uSize);
  bool grassy = isGrass(ground.rgb);
  if (abs(ground.a - CROP_ALPHA) < 0.02) {
    vec3 sprite, tone = hillTone(landPoint(floor((gl_FragCoord.xy - uOrigin) / uScale) + 0.5).xy, sprite);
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
    vec3 w = landPoint(at + 0.5), sprite, tone = hillTone(w.xy, sprite);
    /* Without the hills lit smoothly the sprites' own light is kept. */
    bool plain = isPlain(ground.rgb) && effect(EFFECT_GRASS) && effect(EFFECT_HILLS);
    turf = cover(grass((plain ? plainGrass(at, uPeriod) : grassColour(ground.rgb) / sprite) * tone, at, w.xy, uPeriod), at, w, ivec2(gl_FragCoord.xy));
  }
  fragColor = beach(turf, grassy, at, d, uPeriod);
  if (grassy && fragColor.a == 1.0) fragColor.a = GRASS_ALPHA;
  /* The sand's alpha is how far it is from the water; kept clear of
   * WINDOW_ALPHA, or the night would light it as a window. */
  else if (abs(fragColor.a - WINDOW_ALPHA) < WINDOW_CLEAR) fragColor.a = WINDOW_ALPHA + (fragColor.a < WINDOW_ALPHA ? -WINDOW_CLEAR : WINDOW_CLEAR);
}
${ORDER_GLSL}
void main() {
  shadeGround();
  if (isWater(fragColor.rgb)) return;
  vec4 stands = texelFetch(uOrder, ivec2(gl_FragCoord.xy), 0);
  float order = orderIn(stands);
  vec2 at = floor((gl_FragCoord.xy - uOrigin) / uScale) + 0.5;
  /* The lit windows are told by their colours (windowLight()), at night. */
  if (uSun.w > 0.0 || fragColor.a != WINDOW_ALPHA) fragColor.rgb *= order > 0.5 ? standingLight(at, order) : shadeAt(landPoint(at).xy);
  if (!effect(MODE_WIREFRAME)) return;
  if (stands.r > 0.0 || stands.g > 0.0) return;
  /* Alpha 1: still, with no swash over it. */
  fragColor = vec4(wired(fragColor.rgb, landPoint(floor((gl_FragCoord.xy - uOrigin) / uScale) + 0.5).xy, LAND_CELL), 1.0);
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
${glslConsts({ CONTACT_SHADE, BEACH_REACH, MAX_LIGHT, ROLL_GLOW, ROLL_MARK, ROLL_VIVIDNESS, SHADOW_MARK, TEXT_MARK, TREE_LEAN, TREE_PUSH, TREE_SHIMMER, TREE_SWAY, TREE_SWAYS, STANDING_MARK, WINDOW_ALPHA, WINDOW_GLOW, LAMP_LIGHT, HEADLIGHT, HALO_HAZE, HALO_HDR, HALO_LIGHT }, { EFFECT_TREES, EFFECT_WAVES, MODE_NIGHT })}
uniform sampler2D uGround;
uniform sampler2D uVehicleLayer;
uniform vec2 uLowGrid;
uniform float uSeaScale;
uniform vec2 uOrigin;
uniform float uPeriod;
uniform float uLoop;
uniform float uSurf;
uniform bool uP3;
out vec4 fragColor;
${MARK_TEST}
${CAMERA_GLSL}
${P3_GLSL}
${NOISE_GLSL}
${EFFECTS_GLSL}
${GRASS_GLSL}
${SWASH_GLSL}
${PUSHES_GLSL}
${CLOUD_SHADOW_GLSL}
${GROUND_POINT_GLSL}
${GRASS_MOTION_GLSL}
/* The trees and what is by them (HINTS_SHADER). */
uniform sampler2D uTrees;
/* The wind on the trees about sprite pixel 'at', for treeSway(): how
 * far they swing, and how far they lean, harder and downwind where a
 * gust is (grassGust()), and rocked by a press's ripples, at ground
 * point g. It changes little over the few pixels a tree sways, so a
 * pixel works it out once, at its own ground point, for all the tree
 * pixels it looks at. */
vec2 treeWind(vec3 g) {
  float gust = grassGust(g.xy, uLoop, uPeriod);
  vec2 wind = vec2(0.45 + 0.8 * gust, 0.6 * gust * sign(screenOf(vec3(uGrassWind.xy, 0.0)).x + 2e-3));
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
  return floor(sway * pow(m.g, 1.5) * TREE_SWAY * uView.x * uSeaScale + 0.5);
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
uniform float uRoomsLit;
uniform sampler2D uGlow;
${WINDOW_LIGHT_GLSL}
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
    vec3 shown = toDisplay(vehicle.rgb * cloudShadow(groundUnder(at, 0.0)), uP3);
    fragColor = lightsOn() ? vec4(nightLit(shown, groundPoint(at), abs(vehicle.a - STANDING_MARK) > 0.02, abs(vehicle.a - STANDING_MARK) > 0.02), TEXT_MARK) : vec4(shown, 1.0);
    return;
  }
  if (abs(vehicle.a - ROLL_MARK) < 0.1) {
    vec3 shown = toDisplay(vehicle.rgb * cloudShadow(groundUnder(at, 0.0)), uP3);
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
  float dim = abs(vehicle.a - SHADOW_MARK) < 0.1 ? vehicle.r : 0.0;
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
  } else if (effect(EFFECT_TREES) && m.g > 0.5) {
    vec2 wind = vec2(0.0);
    bool windKnown = false;
    for (int k = 1; k <= ${TREE_REACH}; k++) {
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
  /* A window (markWindows() in citylights.js): at night, if it is lit,
   * its light, brighter than white in HDR, and left as it is by the
   * night (UPSCALE_SHADER). */
  if (abs(ground.a - WINDOW_ALPHA) < 0.02) {
    vec3 light = effect(MODE_NIGHT) ? windowLight(ground.rgb, texture(uOrder, groundUV(src)), uRoomsLit) : vec3(0.0);
    if (light.r > 0.0) {
      fragColor = vec4(p3Encode(p3Linear(toDisplay(light, uP3)) * (1.0 + uHdrBoost * WINDOW_GLOW)), TEXT_MARK);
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
  vec2 w = groundUnder(at, 0.0);
  vec2 uv = w / uPeriod;
  vec3 c = ground.rgb;
  if (ground.a < 0.995) { if (effect(EFFECT_WAVES)) c = swash(c, at, ground.a * BEACH_REACH, uv, surfAt(0.0, uv), uPeriod); }
  else if (ground.a < 0.999 && uPushCount > 0) {
    if (!gKnown) { g = groundPoint(at); gKnown = true; }
    c = grassMoving(c, g.xy, g.z, uLoop, uPeriod);
  }
  /* Where things meet the ground. */
  vec4 there = treeAt(src);
  if (!leaf && there.r < 0.5) c *= 1.0 - CONTACT_SHADE * there.b;
  /* Leaves flicker as they turn in the wind. */
  if (leaf) c *= 1.0 + TREE_SHIMMER * noise(vec3(src / (uSeaScale * 2.5), uLoop * 600.0), vec3(4096.0, 4096.0, 600.0)).x;
  vec3 shown = toDisplay(c * cloudShadow(w), uP3);
  /* The swash's foam on the sand, as bright as the sea's. */
  shown = (ground.a < 0.995 ? hdrBoost(shown) : shown) * (1.0 - dim);
  if (lightsOn()) {
    if (!gKnown) g = groundPoint(at);
    /* With the lit windows' glow on it, brighter in HDR. The
     * grass of the houses' gardens is not marked as grass: it is what is
     * green. */
    vec3 lit = p3Linear(nightLit(shown, g, !standing(src), !standing(src) && ground.a > 0.999 && ground.g < max(ground.r, ground.b) + 0.02));
    if (effect(MODE_NIGHT)) {
      vec3 glow = texture(uGlow, groundUV(xy)).rgb;
      lit += glow * glow * (HALO_LIGHT * p3Linear(shown) + HALO_HAZE) * (1.0 + uHdrBoost * HALO_HDR);
    }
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
uniform sampler2D uSeaWindows;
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
  vec2 seaAt = (gl_FragCoord.xy + vec2(shift.x, -shift.y)) / (uSeaSize * uSeaScale);
  vec4 sea = texture(uSea, seaAt);
  vec3 shown = graded(hdrBoost(toDisplay(sea.rgb, uP3)) * (1.0 - land.r));
  /* Lit windows reflected (REFLECT_GLOW_ALPHA in common.js): their
   * light, as good as linear, over the night, brighter in HDR. */
  vec3 glow = texture(uSeaWindows, seaAt).rgb;
  if (glow.r > 0.0) shown = p3Encode(p3Linear(shown) + p3Linear(toDisplay(sqrt(glow), uP3)) * REFLECTED_WINDOW * (1.0 + uHdrBoost * WINDOW_GLOW));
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
 * COMPOSITE_SHADER shades a vehicle there: under the clouds' shadows and,
 * but for what stands, those of what is round it, as the ground
 * MIDDLE sprite pixels down is, about under the middle of its side;
 * and at night under the moon and the lamps and, but for what stands
 * (STANDING), the headlights; a light or the money text (GLOW) as bright
 * as HDR goes. */
const MIDDLE = 4;
export const SMOOTH_VEHICLE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ GLOW, MIDDLE, STANDING, ROLL_MARK, LAMP_LIGHT, HEADLIGHT }, { MODE_NIGHT })}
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
uniform bool uP3;
flat in vec4 vFrom;
flat in vec4 vTo;
flat in vec2 vMeta;
in vec2 vAt;
out vec4 fragColor;
${CAMERA_GLSL}
${P3_GLSL}
${EFFECTS_GLSL}
${CLOUD_SHADOW_GLSL}
${GROUND_GLSL}
${GROUND_POINT_GLSL}
${SHADE_GLSL}
${GRADE_GLSL}
${HEADLIGHT_GLSL}
${NIGHT_LIT_GLSL}
${ORDER_GLSL}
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
  if (orderIn(o) > orderAt(vMeta.y, (vAt.x - vTo.z * 0.5) / uSeaScale)) discard;
  vec4 layer = texelFetch(uVehicleLayer, ivec2(land), 0);
  if (abs(layer.a - ROLL_MARK) < 0.1 && vMeta.y < uRollOrder) discard;
  if (abs(vMeta.x - GLOW) < 0.5) {
    fragColor = vec4(p3Encode(p3Linear(toDisplay(c.rgb, uP3)) * (1.0 + uHdrBoost)), 1.0);
    return;
  }
  vec2 at = floor((q - uOrigin) / uSeaScale);
  bool low = abs(vMeta.x - STANDING) > 0.5;
  if (low) c.rgb *= shadeAt(groundPoint(at + vec2(0.0, MIDDLE * uView.x)).xy);
  vec3 shown = toDisplay(c.rgb * cloudShadow(groundUnder(at, 0.0)), uP3);
  shown = lightsOn() ? nightLit(shown, groundPoint(at), low, low) : graded(shown);
  fragColor = vec4(shown, 1.0);
}`;
