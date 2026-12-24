/*
 * Whether WebGL draws on a GPU here, or in software. Apart from the
 * other WebGL helpers (gl.js) as the worker (world/worker.js) asks too.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
/* Whether context gl draws in software, on the processor, as browsers do
 * without a GPU they can use: SwiftShader in Chrome, llvmpipe or softpipe
 * on Linux, Microsoft's Basic Render Driver on Windows. The map's shaders
 * hold the page up for seconds there. Asked by name, as Chrome gives a
 * context all the same when told not to
 * (failIfMajorPerformanceCaveat). */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
export function drawsInSoftware(gl) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return SOFTWARE.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
}

/* As drawsInSoftware(), for a worker, on a context made to ask it: without
 * a GPU a browser can take seconds over its first context, which would
 * hold the page up. Null where a worker has no WebGL to ask. */
export function workerDrawsInSoftware() {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
    if (!gl) return null;
    const software = drawsInSoftware(gl);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return software;
  } catch (e) {
    return null;
  }
}
