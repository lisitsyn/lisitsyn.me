/*
 * The roads and the railway laid on the land: which colour is at a point
 * of it, from their pictures as seen from above (waysTexture() in
 * render/ways.js). It goes by the point on the map alone, not by where on
 * the screen that is.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { WAY_TEXELS } from "../texels.js";
import { WAYS_ACROSS, WAYS_TOP, WAY_LIGHT, WAY_SAMPLES } from "../ways.js";
import { glsl, glslConsts } from "./source.js";

/* After LAND_GLSL. wayNumber(w): the number of the picture at world point
 * w, or 0; wayAt(w): its colour there, clear where it leaves the grass;
 * fieldAt(w): whether it is a field's, to be lit as the hills are, not as a
 * road is; and wayOver(w, across, up): what a pixel whose middle is at w shows,
 * which is `across` and `up` of the map from edge to edge. */
export const WAYS_GLSL = glsl`${glslConsts({ WAYS_ACROSS, WAYS_TOP, WAY_LIGHT, WAY_SAMPLES, WAY_TEXELS })}
uniform sampler2D uWays;
float wayNumber(vec2 w) {
  vec4 k = floor(texelFetch(uWays, ivec2(mod(floor(w / 16.0), uPeriod / 16.0)), 0) * 255.0 + 0.5);
  return k.r + k.g * 256.0;
}
bool fieldAt(vec2 w) { return texelFetch(uWays, ivec2(mod(floor(w / 16.0), uPeriod / 16.0)), 0).b > 0.5; }
vec4 wayAt(vec2 w) {
  float k = wayNumber(w) - 1.0;
  if (k < 0.0) return vec4(0.0);
  vec2 at = min(floor(fract(w / 16.0) * WAY_TEXELS), WAY_TEXELS - 1.0);
  return texelFetch(uWays, ivec2(vec2(mod(k, WAYS_ACROSS), floor(k / WAYS_ACROSS)) * WAY_TEXELS + vec2(0.0, WAYS_TOP) + at), 0);
}
vec4 wayOver(vec2 w, vec2 across, vec2 up) {
  vec4 sum = vec4(0.0);
  float count = 0.0;
  for (int k = 0; k < int(WAY_SAMPLES * WAY_SAMPLES); k++) {
    vec2 o = (vec2(mod(float(k), WAY_SAMPLES), floor(float(k) / WAY_SAMPLES)) + 0.5) / WAY_SAMPLES - 0.5, at = w + across * o.x + up * o.y;
    if (wayNumber(at) < 0.5) continue;
    vec4 c = wayAt(at);
    sum += vec4(c.rgb * c.a, c.a);
    count += 1.0;
  }
  if (sum.a * 2.0 <= count) return vec4(0.0);
  if (fieldAt(w)) return vec4(sum.rgb / sum.a, 1.0);
  return vec4(min(sum.rgb / sum.a * (1.0 + dot(WAY_LIGHT, hillFace(w).yz)), 1.0), 1.0);
}
`;
