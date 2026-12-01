/*
 * The manager's portrait in the manager window, on a screen that shows
 * brighter than white (hdr.js): drawn once onto a WebGPU canvas of its
 * own beside its <img>, what is nearly white in it brighter than white:
 * the shirt most, and glints on the forehead and the glasses. While HDR
 * is wanted the canvas
 * shows and the <img> hides; otherwise, or once the GPU is lost, the
 * <img> shows. main.js starts it with attachHdrPortrait().
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { P3_GLSL, glsl, glslConsts } from "./gl.js";
import { gpuContext, gpuProgram, gpuTexture } from "./gpu.js";
import { HDR_BOOST, HDR_FORMAT, hdrCanvas, hdrDevice, hdrWanted, onHdrChange } from "./hdr.js";

/* A pixel shines by how white it is, its least channel, from
 * PORTRAIT_WHITE up: up to 1 + uHdrBoost times as bright as white,
 * growing with the square of the smoothstep, as hdrBoost() in gl.js.
 * Its brightest channel, as hdrBoost() goes by, would light up the
 * warm skin as much as the shirt. One canvas pixel per portrait pixel;
 * gl_FragCoord runs down from the canvas's top, as the portrait's rows
 * do (see glsl.js). */
var PORTRAIT_WHITE = 0.5;
var PORTRAIT_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ PORTRAIT_WHITE })}
uniform sampler2D uPortrait;
uniform bool uP3;
out vec4 fragColor;
${P3_GLSL}
void main() {
  vec3 c = texelFetch(uPortrait, ivec2(gl_FragCoord.xy), 0).rgb;
  float k = smoothstep(PORTRAIT_WHITE, 1.0, min(min(c.r, c.g), c.b));
  fragColor = vec4(p3Encode(p3Linear(toDisplay(c, uP3)) * (1.0 + uHdrBoost * k * k)), 1.0);
}`;

/* Show the portrait `img` brighter than white where the screen can. */
export function attachHdrPortrait(img) {
  if (!img) return;
  hdrDevice().then(function (device) {
    if (!device) return null;
    return img.decode().then(function () { return drawPortrait(device, img); });
  }).then(function (drawn) {
    if (!drawn) return;
    var canvas = drawn.canvas;
    function show(on) {
      canvas.hidden = !on;
      img.hidden = on;
    }
    show(hdrWanted());
    onHdrChange(show);
    drawn.device.lost.then(function () {
      canvas.remove();
      img.hidden = false;
    });
  }).catch(function () { /* the <img> stays */ });
}

/* The portrait drawn onto a canvas next to `img`, hidden, as
 * { canvas, device }; null where it cannot be. */
function drawPortrait(device, img) {
  var p3 = !!(window.matchMedia && window.matchMedia("(color-gamut: p3)").matches);
  var target = hdrCanvas(device, p3, true);
  if (!target) return null;
  var w = img.naturalWidth, h = img.naturalHeight, gpu = gpuContext(device);
  return gpuProgram(gpu, PORTRAIT_SHADER, null, [HDR_FORMAT]).then(function (program) {
    if (!program) return null;
    var canvas = target.canvas;
    canvas.width = w;
    canvas.height = h;
    canvas.hidden = true;
    canvas.removeAttribute("aria-hidden");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", img.alt);
    var texture = gpuTexture(gpu, w, h, "rgba8unorm", "nearest", "clamp");
    device.queue.copyExternalImageToTexture({ source: img }, { texture: texture.texture }, [w, h]);
    program.set("uP3", p3 ? 1 : 0).set("uHdrBoost", HDR_BOOST);
    var encoder = device.createCommandEncoder();
    program.draw(encoder, [target.ctx.getCurrentTexture().createView()], [[0, 0, 0, 1]], { uPortrait: texture });
    device.queue.submit([encoder.finish()]);
    img.parentNode.insertBefore(canvas, img.nextSibling);
    return { canvas: canvas, device: device };
  });
}
