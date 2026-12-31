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
import { sunKey, sunNow } from "../page/daylight.js";
import { camera } from "../world/camera.js";
import { twoSteps } from "./keyframes.js";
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
/* That for `frame` (frame.js), in canvas pixels, and how many the canvas is wide and high. */
export function cloudGrid({ width, height, scale }) {
  const pixel = scale * CLOUD_PIXEL;
  return [pixel, Math.ceil(width / pixel), Math.ceil(height / pixel)];
}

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
  const scratch = target(unit + 2), slots = [target(unit), target(unit + 1)];
  let sunFor = null;
  if (!scratch || !slots[0] || !slots[1]) return null;
  light.give({ uShape: unit + 2 });
  /* Key frame `key` into slot `slot`, leaving the context as it was. */
  function make(key, slot) {
    const viewport = gl.getParameter(gl.VIEWPORT), framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const current = gl.getParameter(gl.CURRENT_PROGRAM), active = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.viewport(0, 0, n, n);
    shape.give({ uTime: key / CLOUD_KEYS });
    gl.bindFramebuffer(gl.FRAMEBUFFER, scratch.fb);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0 + unit + 2);
    gl.bindTexture(gl.TEXTURE_2D, scratch.texture);
    light.give({ uSun: sunNow() });
    gl.bindFramebuffer(gl.FRAMEBUFFER, slots[slot].fb);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, slots[slot].texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    gl.useProgram(current);
    gl.activeTexture(active);
  }
  const keys = twoSteps(CLOUD_KEYS, make);
  return {
    update (seconds) {
      const sun = `${sunKey()} ${camera.values.uTurn} ${camera.values.uView}`;
      if (sunFor !== sun) keys.forget();
      sunFor = sun;
      const { now, next, blend } = keys.at((seconds % CLOUD_LOOP_SECONDS) / CLOUD_LOOP_SECONDS);
      const active = gl.getParameter(gl.ACTIVE_TEXTURE);
      [now, next].forEach((slot, i) => {
        gl.activeTexture(gl.TEXTURE0 + unit + i);
        gl.bindTexture(gl.TEXTURE_2D, slots[slot].texture);
      });
      gl.activeTexture(active);
      return blend;
    },
  };
}

/* What the clouds are drawn with, for the WebGPU renderer (watergpu.js). */
export const CLOUD_SETUP = { TEXELS: CLOUD_TEXELS, KEYS: CLOUD_KEYS, LOOP_SECONDS: CLOUD_LOOP_SECONDS };

const UNIT_CLOUDS = 0, UNIT_CITY_GLOW = 5;

/* The clouds' own WebGL 2 canvas, to go over the page's, or null where
 * it cannot be made. render(frame) draws them over a frame of the map
 * (frameOf() in frame.js). Its context can be lost, after which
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
  /* The towns' glow (cityGlow() in citylights.js). */
  makeTexture(gl, UNIT_CITY_GLOW, gl.LINEAR, gl.REPEAT);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, glow.n, glow.n, 0, gl.RED, gl.UNSIGNED_BYTE, glow.data);
  draw.give({ uClouds: UNIT_CLOUDS, uCloudsNext: UNIT_CLOUDS + 1, uCityGlow: UNIT_CITY_GLOW, uP3: p3, uPeriod: period });
  const clouds = { canvas, lost: false };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    clouds.lost = true;
  });
  clouds.render = function (frame) {
    const [pixel, w, h] = cloudGrid(frame);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    mark(gl, "cloud keys");
    const uCloudBlend = keys.update(frame.cloudTime);
    mark(gl, "clouds");
    gl.viewport(0, 0, w, h);
    draw.give(frame.values, { uCloudBlend, uPixel: pixel, uLow: [w, h] });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, null);
  };
  return clouds;
}
