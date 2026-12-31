/*
 * The airport's approach chart (vehicles/aircraft.js) on a screen that shows
 * brighter than white (hdr.js): a WebGPU canvas showing what its 2D canvas has,
 * the white of it brighter than white. Drawn only when the chart is.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { gpuContext, gpuProgram, gpuTexture } from "./gpu.js";
import { HDR_BOOST, HDR_FORMAT, hdrCanvas, hdrDevice } from "./hdr.js";
import { CHART_SHADER } from "./shaders/chart.js";
import { showsP3 } from "../page/browser.js";

/* Such a canvas, as { canvas, show(from), lost }: show() shows what the 2D canvas
 * `from` has, saying whether it could, and `lost` resolves once the GPU is lost.
 * Resolves to null where there can be none. */
export function hdrChart() {
  return hdrDevice().then((device) => {
    const target = device && hdrCanvas(device, showsP3(), false);
    if (!target) return null;
    const gpu = gpuContext(device), { canvas, ctx } = target;
    return gpuProgram(gpu, CHART_SHADER, null, [HDR_FORMAT]).then((program) => program && {
      canvas, lost: device.lost,
      show(from) {
        const w = from.width, h = from.height;
        if (Math.max(w, h) > device.limits.maxTextureDimension2D) return false;
        canvas.width = w;
        canvas.height = h;
        const texture = gpuTexture(gpu, w, h, "rgba8unorm", "nearest", "clamp"), encoder = device.createCommandEncoder();
        device.queue.copyExternalImageToTexture({ source: from }, { texture: texture.texture, premultipliedAlpha: true }, [w, h]);
        program.give({ uHdrBoost: HDR_BOOST });
        program.draw(encoder, [ctx.getCurrentTexture().createView()], [[0, 0, 0, 0]], { uChart: texture });
        device.queue.submit([encoder.finish()]);
        texture.destroy();
        return true;
      },
    });
  }).catch(() => null);
}
