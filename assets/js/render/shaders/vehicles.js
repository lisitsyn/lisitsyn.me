/*
 * The vehicles, the ships' reflections and the Swiss roll, drawn each
 * frame into layers like the land's.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { BALL_LIGHT, BALL_RADIUS } from "../../extras/swissroll.js";
import { EFFECTS_GLSL, GRADE_GLSL, P3_GLSL } from "./screen.js";
import { glsl, glslConsts, glslFloat } from "./source.js";
import { GLOW, GROUND_GLSL, REFLECT_GLASS, REFLECT_GLOW_ALPHA, REFLECT_IDS, REFLECT_TONES, ROLL_MARK, SHADOW, SHADOW_MARK, SHADOW_SOFT, STANDING, STANDING_MARK, TEXT_MARK, ORDER_GLSL } from "./common.js";
import { WINDOW_LIGHT_GLSL, WINDOW_ROOM_GLSL } from "./citylights.js";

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
export const VEHICLE_FIELDS = 10;
export const VEHICLE_VERTEX_SHADER = glsl`#version 300 es
in vec4 aFrom;
in vec4 aTo;
in vec2 aMeta;
uniform vec2 uSize;
flat out vec4 vFrom;
flat out vec4 vTo;
flat out vec2 vMeta;
out vec2 vAt;
void main() {
  int v = gl_VertexID;
  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);
  vec2 at = aTo.xy + corner * aTo.zw;
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
  vAt = corner * aTo.zw;
  vFrom = aFrom;
  vTo = aTo;
  vMeta = aMeta;
}`;
/* As VEHICLE_VERTEX_SHADER, straight onto a WebGL canvas (makePlanes()
 * in water.js), whose rows go up the screen, rather than into a layer. */
export const PLANE_VERTEX_SHADER = glsl`#version 300 es
in vec4 aFrom;
in vec4 aTo;
in vec2 aMeta;
uniform vec2 uSize;
flat out vec4 vFrom;
flat out vec4 vTo;
flat out vec2 vMeta;
out vec2 vAt;
void main() {
  int v = gl_VertexID;
  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);
  vec2 at = aTo.xy + corner * aTo.zw;
  vec2 clip = at / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vAt = corner * aTo.zw;
  vFrom = aFrom;
  vTo = aTo;
  vMeta = aMeta;
}`;
export const VEHICLE_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ GLOW, SHADOW, SHADOW_MARK, SHADOW_SOFT, STANDING, STANDING_MARK, TEXT_MARK })}
uniform sampler2D uVehicles;
uniform sampler2D uRail;
uniform sampler2D uOrder;
uniform vec2 uLowGrid;
uniform float uSeaScale;
flat in vec4 vFrom;
flat in vec4 vTo;
flat in vec2 vMeta;
in vec2 vAt;
out vec4 fragColor;
${GROUND_GLSL}
${ORDER_GLSL}
/* How much of the light the shadow whose sprite is in the middle of its
 * rectangle, 'soft' pixels in from its edges, takes here: the share of the
 * points round this one that are under it. */
float shadowHere(float soft) {
  vec2 size = vTo.zw - 2.0 * soft, at = floor(vAt) + 0.5 - soft;
  float under = 0.0, total = 0.0;
  for (int i = 0; i < 24; i++) {
    float r = sqrt((float(i) + 0.5) / 24.0), a = 2.399963 * float(i), near = 1.2 - r;
    vec2 q = at + r * soft * vec2(cos(a), sin(a));
    total += near;
    if (q.x < 0.0 || q.y < 0.0 || q.x >= size.x || q.y >= size.y) continue;
    under += near * step(0.5, texelFetch(uVehicles, ivec2(vFrom.xy + floor(q * vFrom.zw / size)), 0).a);
  }
  return fract(vMeta.y) * under / total;
}
void main() {
  if (abs(vMeta.x - SHADOW) < 0.5) {
    float dim = shadowHere(floor((vMeta.x - SHADOW) / SHADOW_SOFT + 0.5));
    if (dim < 0.01) discard;
    fragColor = vec4(dim, 0.0, 0.0, SHADOW_MARK);
    return;
  }
  ivec2 p = ivec2(vFrom.xy + floor(floor(vAt) * vFrom.zw / vTo.zw));
  vec4 c = abs(vMeta.x - 1.0) < 0.5 ? texelFetch(uRail, p, 0) : texelFetch(uVehicles, p, 0);
  if (c.a < 0.5) discard;
  vec4 o = texture(uOrder, groundUV(uLowGrid + (floor(gl_FragCoord.xy) - 0.5) * uSeaScale));
  if (orderIn(o) > orderAt(vMeta.y, vAt.x - vTo.z * 0.5)) discard;
  fragColor = vec4(c.rgb, abs(vMeta.x - GLOW) < 0.5 ? TEXT_MARK
    : abs(vMeta.x - STANDING) < 0.5 ? STANDING_MARK : 1.0);
}`;

/* The ships' reflections, into the reflection layer the sea shader looks
 * them up in (see reflectionInstances()): from the vehicles' atlas as
 * VEHICLE_SHADER draws, with VEHICLE_VERTEX_SHADER, but blended, alpha
 * premultiplied, as their alpha fades. */
export const REFLECTION_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ REFLECT_GLASS, REFLECT_GLOW_ALPHA, REFLECT_IDS, REFLECT_TONES })}
uniform sampler2D uVehicles;
uniform float uRoomsLit;
${WINDOW_ROOM_GLSL}
${WINDOW_LIGHT_GLSL}
flat in vec4 vFrom;
flat in vec4 vTo;
flat in vec2 vMeta;
in vec2 vAt;
out vec4 fragColor;
void main() {
  vec4 c = texelFetch(uVehicles, ivec2(vFrom.xy + floor(vAt)), 0);
  if (c.a == 0.0) discard;
  /* A window's reflection (REFLECT_GLOW_ALPHA): its light alone, as good
   * as linear, if the window is lit, as the sprite shader has it for the
   * building at aFrom.zw, aMeta.x of whose rooms are lit all night; or
   * its dark glass. */
  if (abs(c.a * 255.0 - REFLECT_GLOW_ALPHA) < 0.5) {
    vec3 held = floor(c.rgb * 51.0 + 0.5);
    float more = floor(held.b / REFLECT_TONES), tone = (held.b - more * REFLECT_TONES + REFLECT_GLASS) * 5.0, fade = held.r / 51.0;
    vec3 glass = vec3(tone, tone, tone + 32.0) / 255.0;
    float room = windowRoom(held.g + more * REFLECT_IDS, vFrom.zw, vMeta.x == 0.0);
    vec3 light = windowLight(glass, vec4(0.0, 0.0, vMeta.x, room), uRoomsLit);
    fragColor = light.r > 0.0 ? vec4(light * light * fade, 0.0) : vec4(glass * fade, fade);
    return;
  }
  fragColor = vec4(c.rgb * c.a, c.a);
}`;

/* The aircraft over the clouds and their lights (skySprites() in
 * aircraft.js): onto a canvas of their own over the clouds', as
 * VEHICLE_SHADER draws, in canvas pixels, under the moon at night
 * (graded()); with VEHICLE_VERTEX_SHADER by WebGPU (watergpu.js), with
 * PLANE_VERTEX_SHADER by WebGL (makePlanes() in water.js). Where the
 * screen shows brighter than white (WebGPU), sunlit metal high in the sky
 * shines brighter than anything on the ground: their light up to 1 +
 * uHdrBoost times, as
 * the brightest cloud's, AIRCRAFT_GLOW of that everywhere and the rest
 * growing with the square of their brightness, so the white fuselages
 * shine most; all of it times how sunlit each is (aMeta.y, sunlit() in
 * aircraft.js), so one coming down dims as it nears the clouds. */
export const AIRCRAFT_GLOW = 0.4;
export const AIRCRAFT_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ AIRCRAFT_GLOW, GLOW })}
uniform sampler2D uPlanes;
uniform bool uP3;
flat in vec4 vFrom;
flat in vec4 vTo;
flat in vec2 vMeta;
in vec2 vAt;
out vec4 fragColor;
${P3_GLSL}
${EFFECTS_GLSL}
${GRADE_GLSL}
void main() {
  vec4 c = texelFetch(uPlanes, ivec2(vFrom.xy + floor(floor(vAt) * vFrom.zw / vTo.zw)), 0);
  if (c.a < 0.5) discard;
  vec3 shown = toDisplay(c.rgb, uP3);
  if (abs(vMeta.x - GLOW) < 0.5) {
    fragColor = vec4(p3Encode(p3Linear(shown) * (1.0 + uHdrBoost)), 1.0);
    return;
  }
  float peak = max(max(shown.r, shown.g), shown.b);
  fragColor = vec4(graded(p3Encode(p3Linear(shown) * (1.0 + uHdrBoost * vMeta.y * (AIRCRAFT_GLOW + (1.0 - AIRCRAFT_GLOW) * peak * peak)))), 1.0);
}`;

/* The Swiss roll's balls (ballInstances() in swissroll.js), far ones
 * first, each an instance of a quad round its middle aBall.xy, sprite
 * pixels from uBase, of colour aBall.zw and aTint (r, g, b, alpha):
 * shaded as a lit ball, as drawPoints() in swissroll.js draws them where
 * there is no GPU. Upright into the vehicles' layer, marked ROLL_MARK,
 * behind the trees and buildings nearer the viewer than uRollOrder (see
 * VEHICLE_SHADER); or reflected, into the reflection layer, blended,
 * alpha premultiplied. */
export const BALL_FIELDS = 6;
export const BALL_VERTEX_SHADER = glsl`#version 300 es
${glslConsts({ BALL_RADIUS })}
in vec2 aBall;
in vec4 aTint;
uniform vec2 uSize;
uniform vec2 uBase;
flat out vec2 vMiddle;
flat out vec4 vTint;
void main() {
  int v = gl_VertexID;
  vec2 corner = vec2(v == 1 || v == 2 || v == 4 ? 1.0 : 0.0, v == 2 || v == 4 || v == 5 ? 1.0 : 0.0);
  vec2 middle = uBase + aBall;
  vec2 at = floor(middle) - ceil(BALL_RADIUS) + corner * (2.0 * ceil(BALL_RADIUS) + 1.0);
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
  vMiddle = middle;
  vTint = aTint;
}`;
export const BALL_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ BALL_RADIUS, ROLL_MARK })}
uniform sampler2D uOrder;
uniform vec2 uLowGrid;
uniform float uSeaScale;
uniform float uRollOrder;
uniform bool uReflected;
uniform vec4 uView;
flat in vec2 vMiddle;
flat in vec4 vTint;
out vec4 fragColor;
${GROUND_GLSL}
${ORDER_GLSL}
void main() {
  vec2 d = (gl_FragCoord.xy - vMiddle) / max(BALL_RADIUS * uView.x, 0.6);
  float rr = dot(d, d);
  if (rr > 1.0) discard;
  float lit = max(0.0, dot(vec3(d, sqrt(1.0 - rr)), vec3(${BALL_LIGHT.map(glslFloat).join(", ")})));
  vec3 c = min(vTint.rgb * (0.45 + 0.75 * lit) + pow(lit, 12.0) * 0.6, 1.0);
  if (uReflected) {
    fragColor = vec4(c * vTint.a, vTint.a);
    return;
  }
  vec4 o = texture(uOrder, groundUV(uLowGrid + (floor(gl_FragCoord.xy) - 0.5) * uSeaScale));
  if (orderIn(o) > uRollOrder) discard;
  fragColor = vec4(c, ROLL_MARK);
}`;
