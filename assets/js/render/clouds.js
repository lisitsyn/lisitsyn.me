/*
 * Clouds: fair-weather cumulus drifting with the wind over the map,
 * growing, merging and fading as they go, lit by the sun, casting soft
 * shadows on the land and the sea (water.js), and reflected in it. The
 * shaders are in shaders/clouds.js.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { makeTexture, program, programs, useDisplayP3 } from "./gl.js";
import { mipLevels } from "./gpu.js";
import { mark } from "./profile.js";
import { effectsOn } from "../page/settings.js";
import { lightNow, sunKey, sunNow } from "../page/daylight.js";
import { CLOUDS_GLSL, CLOUD_LOOP_SECONDS, CLOUD_TEXELS, WIND_MODES } from "./shaders/clouds.js";

/* The noise (shaders/clouds.js) is worked out into a texture CLOUD_KEYS
 * times a loop (every 3 seconds), and blended between the last two: the
 * fastest octave changes over 30 seconds, so this does not blur it. As it
 * is the noise that is blended, before it is cut off, clouds grow and
 * shrink between the two, not fade. */
const CLOUD_KEYS = 240;
/* A cloud pixel is CLOUD_PIXEL sprite pixels: clouds are soft, and at 3
 * they cost under half what they did at 2 (see ?profile=1, profile.js). */
const CLOUD_PIXEL = 3;

/* The wind the clouds move with (WIND_MODES in shaders/clouds.js), in
 * world units a second at world point (x, y), `seconds` in, for a map
 * repeating every `period`; the same as cloudWind() in CLOUD_GLSL. */
export function cloudWindAt(x, y, seconds, period) {
  const t = (seconds % CLOUD_LOOP_SECONDS) / CLOUD_LOOP_SECONDS * 2 * Math.PI, v = [0, 0];
  WIND_MODES.forEach((m) => {
    const k = Math.hypot(m[0], m[1]), c = m[2] * Math.cos(2 * Math.PI * (m[0] * x + m[1] * y) / period + m[3] + m[4] * t);
    v[0] += c * m[1] / k;
    v[1] -= c * m[0] / k;
  });
  return v;
}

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

/* The clouds of context gl, which must render to float textures
 * (EXT_color_buffer_float): two key frames of them (see CLOUD_KEYS), on
 * texture units unit and unit + 1, repeating, with mipmaps for soft
 * shadows: red the noise, green the sunlight on the clouds' tops. Unit
 * unit + 2 is used while they are worked out. update(seconds) works out
 * the key frames that time falls between, if they are new or the sun has moved, binds the
 * earlier on unit and the later on unit + 1, and returns how far between
 * them it is. Null where they cannot be made. */
export function cloudKeys(gl, unit) {
  const made = programs(gl, { shape: [CLOUDS_GLSL.shape], light: [CLOUDS_GLSL.light] });
  if (!made) return null;
  const { shape, light } = made;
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
  let sunFor = null;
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
    gl.uniform4fv(light.u.uSun, sunNow());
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
      if (sunFor !== sunKey()) {
        keys.fill(-1);
        sunFor = sunKey();
      }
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

/* What the clouds are drawn with, for the WebGPU renderer (watergpu.js). */
export const CLOUD_SETUP = { TEXELS: CLOUD_TEXELS, KEYS: CLOUD_KEYS, LOOP_SECONDS: CLOUD_LOOP_SECONDS, PIXEL: CLOUD_PIXEL };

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
  /* The road vehicles' headlights (HEADLIGHT_GLSL in shaders/citylights.js), for the land. */
  const lights = sky && sky.headlights;
  if (p.u.uHeadlightCount) gl.uniform1i(p.u.uHeadlightCount, lights ? lights.count : 0);
  if (lights && p.u.uHeadlights) gl.uniform4fv(p.u.uHeadlights, lights.data);
  if (p.u.uSun) gl.uniform4fv(p.u.uSun, sunNow());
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
  const draw = program(gl, CLOUDS_GLSL.draw), keys = cloudKeys(gl, UNIT_CLOUDS);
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
   * { data, count } (see MAX_TRAILS and MAX_PUSHES in shaders/clouds.js), or null. */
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
    gl.uniform4fv(draw.u.uLight, lightNow());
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
