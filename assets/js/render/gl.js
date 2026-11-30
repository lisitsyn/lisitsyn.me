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

/* One triangle covering the whole target. */
export var VERTEX_SHADER = glsl`#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

function compile(gl, type, source) {
  var shader = gl.createShader(type);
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
  var vs = compile(gl, gl.VERTEX_SHADER, vertex || VERTEX_SHADER), fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  var p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  (attributes || ["aPos"]).forEach(function (name, i) { gl.bindAttribLocation(p, i, name); });
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  p.u = {};
  for (var i = 0, count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < count; i++) {
    var name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
    p.u[name] = gl.getUniformLocation(p, name);
  }
  return p;
}

/* A WebGL 2 shader's GLSL for number v. */
export function glslFloat(v) { return Number.isInteger(v) ? v.toFixed(1) : String(v); }

/* GLSL constants from JavaScript values, one declaration a line: each of
 * `floats` a float, or a vecN for an array of N numbers; each of `ints`
 * an int. As glslConsts({ TREE_SWAY }, { ATLAS_TREES }), so a shader uses
 * the JavaScript names and the values are set in one place. */
export function glslConsts(floats, ints) {
  var out = [];
  Object.keys(floats || {}).forEach(function (k) {
    var v = floats[k];
    out.push(Array.isArray(v) ? "const vec" + v.length + " " + k + " = vec" + v.length + "(" + v.map(glslFloat).join(", ") + ");"
      : "const float " + k + " = " + glslFloat(v) + ";");
  });
  Object.keys(ints || {}).forEach(function (k) { out.push("const int " + k + " = " + ints[k] + ";"); });
  return out.join("\n");
}

/* The tag for a shader's template string: the shader, with a constant
 * declared again the same way (by a chunk of GLSL and the shader that
 * takes it in, as glslConsts() writes them) left out after the first. */
export function glsl(strings) {
  var text = strings[0];
  for (var i = 1; i < arguments.length; i++) text += arguments[i] + strings[i];
  var seen = {};
  return text.split("\n").filter(function (line) {
    if (!/^const \w+ \w+ = .*;$/.test(line)) return true;
    if (seen[line]) return false;
    seen[line] = true;
    return true;
  }).join("\n");
}

/* Wide colour: a WebGL 2 canvas whose drawing buffer is Display P3, on
 * screens that show it, can show greens, blues and sands more vivid
 * than sRGB has. useDisplayP3(gl) asks for it and returns whether it got
 * it. The shaders work in sRGB, as the sprites are; P3_GLSL's
 * toDisplay(c, p3) turns their final sRGB colour c into the canvas's:
 * as it is, or, on a P3 canvas, the same colour in P3, then made
 * VIVIDNESS times as colourful, which takes the most colourful past
 * what sRGB can show. */
var VIVIDNESS = 1.18;
export function useDisplayP3(gl) {
  if (!("drawingBufferColorSpace" in gl)) return false;
  if (!(window.matchMedia && window.matchMedia("(color-gamut: p3)").matches)) return false;
  gl.drawingBufferColorSpace = "display-p3";
  return gl.drawingBufferColorSpace === "display-p3";
}
export var P3_GLSL = glsl`${glslConsts({ VIVIDNESS })}
vec3 p3Linear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 p3Encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
/* On a screen that shows brighter than white, drawn with WebGPU
 * (watergpu.js), colour e as the canvas has it, brightened by up to
 * 1 + uHdrBoost where it is nearly white already: the sun's glitter,
 * foam, sunlit cloud. hdrBoostAs(e, ref) brightens e as much as
 * colour ref would be. WebGL leaves uHdrBoost 0. */
uniform float uHdrBoost;
vec3 hdrBoostAs(vec3 e, vec3 ref) {
  if (uHdrBoost <= 0.0) return e;
  float peak = max(max(ref.r, ref.g), ref.b);
  float k = smoothstep(0.65, 1.0, peak);
  return p3Encode(p3Linear(e) * (1.0 + uHdrBoost * k * k));
}
vec3 hdrBoost(vec3 e) { return hdrBoostAs(e, e); }
vec3 toDisplay(vec3 c, bool p3) {
  if (!p3) return c;
  /* Linear sRGB to linear Display P3: the same white, D65. */
  vec3 l = mat3(0.8224621, 0.0331941, 0.0170827, 0.1775380, 0.9668058, 0.0723974, 0.0, 0.0, 0.9105199) * p3Linear(clamp(c, 0.0, 1.0));
  float y = dot(l, vec3(0.2289746, 0.6917385, 0.0792869));
  l = max(y + (l - y) * VIVIDNESS, 0.0);
  return p3Encode(min(l, 1.0));
}`;
