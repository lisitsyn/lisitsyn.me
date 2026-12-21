/*
 * WebGL 2 helpers shared by the ground and sea (water.js) and the clouds
 * (clouds.js), which have WebGL contexts of their own.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { VERTEX_SHADER } from "./shaders/screen.js";

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

/* Make a texture on texture unit `unit` and leave it bound there. */
export function makeTexture(gl, unit, filter, wrap) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
}

/* A program of the vertex shader `vertex` (VERTEX_SHADER, one triangle
 * covering the target, by default) and fragment shader `fragment`, its
 * attributes at locations 0, 1, ... in the order of `attributes`. */
export function program(gl, fragment, vertex, attributes) {
  const vs = compile(gl, gl.VERTEX_SHADER, vertex || VERTEX_SHADER), fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  (attributes || ["aPos"]).forEach((name, i) => { gl.bindAttribLocation(p, i, name); });
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  p.u = {};
  for (let i = 0, count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < count; i++) {
    const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
    p.u[name] = gl.getUniformLocation(p, name);
  }
  return p;
}

/* Wide colour: a WebGL 2 canvas whose drawing buffer is Display P3, on
 * screens that show it, can show greens, blues and sands more vivid
 * than sRGB has. useDisplayP3(gl) asks for it and returns whether it got
 * it. P3_GLSL (shaders/screen.js) turns the shaders' colours into the
 * canvas's. */
export function useDisplayP3(gl) {
  if (!("drawingBufferColorSpace" in gl)) return false;
  if (!(window.matchMedia && window.matchMedia("(color-gamut: p3)").matches)) return false;
  gl.drawingBufferColorSpace = "display-p3";
  return gl.drawingBufferColorSpace === "display-p3";
}
