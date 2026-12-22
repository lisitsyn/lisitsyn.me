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
import { showsP3 } from "../page/browser.js";

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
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
/* Programs are made in two steps: startProgram() hands the shaders to
 * the driver, and finishProgram() asks whether they linked. Asking makes
 * the page wait for the GPU process, so programs() starts every program
 * before asking after any: the driver compiles them all meanwhile, at
 * once where it can (KHR_parallel_shader_compile), rather than one at a
 * time with a wait after each. A shader that does not compile fails the
 * link, so only the link is asked about. */
function startProgram(gl, fragment, vertex, attributes) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vertex || VERTEX_SHADER));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fragment));
  (attributes || ["aPos"]).forEach((name, i) => { gl.bindAttribLocation(p, i, name); });
  gl.linkProgram(p);
  return p;
}

/* Program p, once linked, with its uniforms' locations as p.u; or null. */
function finishProgram(gl, p) {
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  p.u = {};
  for (let i = 0, count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < count; i++) {
    const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
    p.u[name] = gl.getUniformLocation(p, name);
  }
  return p;
}

/* A program from a fragment shader, and a vertex shader (VERTEX_SHADER
 * when none) with `attributes` (["aPos"] when none) at locations 0, 1,
 * ...; null if it does not compile or link. */
export function program(gl, fragment, vertex, attributes) {
  return finishProgram(gl, startProgram(gl, fragment, vertex, attributes));
}

/* programs(gl, { name: [fragment, vertex, attributes], ... }): each as
 * program() makes it, all compiled together; null if any fails. */
export function programs(gl, sources) {
  gl.getExtension("KHR_parallel_shader_compile");
  const started = {}, out = {};
  for (const name in sources) started[name] = startProgram(gl, ...sources[name]);
  for (const name in sources) {
    out[name] = finishProgram(gl, started[name]);
    if (!out[name]) return null;
  }
  return out;
}

/* Wide colour: a WebGL 2 canvas whose drawing buffer is Display P3, on
 * screens that show it, can show greens, blues and sands more vivid
 * than sRGB has. useDisplayP3(gl) asks for it and returns whether it got
 * it. P3_GLSL (shaders/screen.js) turns the shaders' colours into the
 * canvas's. */
export function useDisplayP3(gl) {
  if (!("drawingBufferColorSpace" in gl)) return false;
  if (!showsP3()) return false;
  gl.drawingBufferColorSpace = "display-p3";
  return gl.drawingBufferColorSpace === "display-p3";
}
