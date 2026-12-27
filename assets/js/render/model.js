/*
 * Draws a low-poly model of a vehicle (vehicles/trainmodels.js,
 * vehicles/aircraftmodels.js) from any side, looking like an OpenGFX
 * sprite: the shader of models/openttd_look.py, on the CPU. A model is a
 * few hundred triangles and the picture some thousand pixels, so it needs
 * no GPU, nor one more WebGL context on a page with several.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* A number from 0 to 1 for pixel (x, y), always the same one. */
function noise(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/* How far the farthest corner of model `type` of `set` is from the middle
 * it turns about, in sprite pixels. */
export function modelRadius(set, type) {
  let most = 0;
  for (const face of set.models[type]) {
    for (let i = 1; i < face.length; i += 3) most = Math.max(most, Math.hypot(face[i], face[i + 1], face[i + 2] - set.middle));
  }
  return most;
}

/* Draw model `type` of `set` (TRAINS or AIRCRAFT) into `out`, an ImageData
 * or the like, `zoom` pixels to a sprite pixel, transparent around it. Its
 * front points right on screen when `turn` is 0 and away from the viewer
 * at a quarter turn, in radians; `tilt` is how high the viewer looks from,
 * 0 being level with it, and less, from below. */
export function drawModel(out, set, type, turn, tilt, zoom) {
  const light = set.light, bright = Math.hypot(...light);
  const { width, height, data } = out, near = new Float32Array(width * height).fill(-Infinity);
  const ct = Math.cos(turn), st = Math.sin(turn), ce = Math.cos(tilt), se = Math.sin(tilt);
  data.fill(0);
  for (const face of set.models[type]) {
    /* On screen: right, up and towards the viewer, in sprite pixels. */
    const p = [];
    for (let i = 1; i < face.length; i += 3) {
      const x = face[i] * ct - face[i + 1] * st, y = face[i] * st + face[i + 1] * ct, z = face[i + 2] - set.middle;
      p.push([x, y * se + z * ce, z * se - y * ce]);
    }
    const a = p[0], b = p[1], c = p[2];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nz <= 1e-6) continue;
    const [ramp, base, gain, across, dither] = set.materials[face[0]];
    const lit = (nx * light[0] + ny * light[1] + nz * light[2]) / (Math.hypot(nx, ny, nz) * bright);
    const step = base + gain * Math.max(lit, 0);
    const xs = p.map((q) => width / 2 + q[0] * zoom), ys = p.map((q) => height / 2 - q[1] * zoom);
    const x1 = Math.min(Math.ceil(Math.max(...xs)), width), y1 = Math.min(Math.ceil(Math.max(...ys)), height);
    for (let y = Math.max(Math.floor(Math.min(...ys)), 0); y < y1; y++) {
      for (let x = Math.max(Math.floor(Math.min(...xs)), 0); x < x1; x++) {
        if (!inside(xs, ys, x + 0.5, y + 0.5)) continue;
        /* The pixel's middle on the face's plane. */
        const sx = (x + 0.5 - width / 2) / zoom, sy = (height / 2 - y - 0.5) / zoom;
        const depth = a[2] - (nx * (sx - a[0]) + ny * (sy - a[1])) / nz, at = y * width + x;
        if (depth <= near[at]) continue;
        near[at] = depth;
        const grain = 0.3 * ((x + y) & 1) + 0.7 * noise(x, y) - 0.5;
        const level = Math.floor(step + across * sx / 27 + dither * grain);
        const colour = ramp[Math.min(Math.max(level, 0), ramp.length - 1)];
        data[at * 4] = colour[0];
        data[at * 4 + 1] = colour[1];
        data[at * 4 + 2] = colour[2];
        data[at * 4 + 3] = 255;
      }
    }
  }
}

/* Whether (x, y) is in the convex polygon of corners (xs, ys), which run
 * anticlockwise on screen, where y goes down. */
function inside(xs, ys, x, y) {
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if ((xs[i] - xs[j]) * (y - ys[j]) - (ys[i] - ys[j]) * (x - xs[j]) > 1e-6) return false;
  }
  return true;
}
