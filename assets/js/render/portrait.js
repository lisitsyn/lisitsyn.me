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
import { gpuContext, gpuProgram, gpuTexture } from "./gpu.js";
import { HDR_BOOST, HDR_FORMAT, hdrCanvas, hdrDevice, hdrWanted, onHdrChange } from "./hdr.js";
import { newCanvas, penOf } from "./pen.js";
import { PORTRAIT_SHADER } from "./shaders/portrait.js";
import { showsP3 } from "../page/browser.js";

/* Show the portrait `img` brighter than white where the screen can. Returns a function that
 * goes back to the <img> for good, for when the browser's graphics fail: a canvas may
 * then be blank with its device not said to be lost. */
export function attachHdrPortrait(img) {
  let dropped = false, drop = () => { dropped = true; };
  if (!img) return drop;
  hdrDevice().then((device) => {
    if (!device) return null;
    return img.decode().then(() => drawPortrait(device, img));
  }).then((drawn) => {
    if (!drawn || dropped) return;
    const canvas = drawn.canvas;
    function show(on) {
      if (dropped) return;
      canvas.hidden = !on;
      img.hidden = on;
    }
    show(hdrWanted());
    onHdrChange(show);
    drop = () => {
      dropped = true;
      canvas.remove();
      img.hidden = false;
    };
    drawn.device.lost.then(drop);
  }).catch(() => { /* the <img> stays */ });
  return () => { drop(); };
}

/* The colours of `img`, w by h, four bytes a pixel. Read through a 2D canvas,
 * as copyExternalImageToTexture() has given a cached <img> wrong: darker, and
 * its green for its blue. */
function pixelsOf(img, w, h) {
  const pen = penOf(newCanvas(w, h));
  pen.drawImage(img, 0, 0);
  return pen.getImageData(0, 0, w, h).data;
}

/* The portrait drawn onto a canvas next to `img`, hidden, as
 * { canvas, device }; null where it cannot be. */
function drawPortrait(device, img) {
  const p3 = showsP3();
  const target = hdrCanvas(device, p3, true);
  if (!target) return null;
  const w = img.naturalWidth, h = img.naturalHeight, gpu = gpuContext(device);
  return gpuProgram(gpu, PORTRAIT_SHADER, null, [HDR_FORMAT]).then((program) => {
    if (!program) return null;
    const canvas = target.canvas;
    canvas.width = w;
    canvas.height = h;
    canvas.hidden = true;
    canvas.removeAttribute("aria-hidden");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", img.alt);
    const texture = gpuTexture(gpu, w, h, "rgba8unorm", "nearest", "clamp");
    device.queue.writeTexture({ texture: texture.texture }, pixelsOf(img, w, h), { bytesPerRow: w * 4 }, [w, h]);
    program.give({ uP3: p3, uHdrBoost: HDR_BOOST });
    const encoder = device.createCommandEncoder();
    program.draw(encoder, [target.ctx.getCurrentTexture().createView()], [[0, 0, 0, 1]], { uPortrait: texture });
    device.queue.submit([encoder.finish()]);
    img.parentNode.insertBefore(canvas, img.nextSibling);
    return { canvas, device };
  });
}
