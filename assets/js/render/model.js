/*
 * Draws a low-poly model of a vehicle (vehicles/trainmodels.js and the
 * like) from any side, looking like an OpenGFX sprite: the shader of
 * models/openttd_look.py, on the CPU. A model is a few hundred triangles
 * and the picture some thousand pixels, so the vehicle window needs no
 * WebGL context of its own on a page with several, and the map without a
 * GPU can draw its vehicles too; with one, meshes.js draws them.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { leafShader } from "./leaves.js";
import { clamp } from "../world/clamp.js";

/* Whether the models are drawn as the edges of their faces, dark between
 * them, without leaves: with the advanced window's wireframe (MODE_WIREFRAME in page/settings.js,
 * which the workers that draw them have none of). The edges are EDGE pixels
 * wide in their faces; the shades are those of shaders/wire.js. */
let wireframe = false;
export function setWireframe(on) { wireframe = on; }
const EDGE = 0.6, WIRE_FILL = 0.28, WIRE_EDGE = 0.65, WIRE_WHITE = 89;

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
 * at a quarter turn, in radians (with `out.near`, how near each pixel of it is
 * goes there); `tilt` is how high the viewer looks from,
 * 0 being level with it, and less, from below. The point it turns about
 * is at pixel (cx, cy). Where the set has `leaves`, the leaf shader
 * (leaves.js) draws the faces of the materials that has, by type. */
export function drawModel(out, set, type, turn, tilt, zoom, cx = out.width / 2, cy = out.height / 2) {
  const ct = Math.cos(turn), st = Math.sin(turn), ce = Math.cos(tilt), se = Math.sin(tilt);
  const paint = painter(out, set.light, cx, cy, zoom), faces = set.models[type], rounded = set.smooth && cornerNormals(faces, set.smooth, set.smoothAngle);
  const seen = (dx, dy, z) => {
    const x = dx * ct - dy * st, y = dx * st + dy * ct;
    return [x, y * se + z * ce, z * se - y * ce];
  };
  const leafAt = (leaves) => (x, up, near, facing) => {
    const y = up * se - near * ce;
    return leaves(x * ct + y * st, y * ct - x * st, up * ce + near * se + set.middle, facing);
  }, crowns = new Map(Object.entries(set.leaves?.[type] || {}).map(([k, leaves]) => [Number(k), leafAt(leafShader(leaves))]));
  out.data.fill(0);
  faces.forEach((face, k) => {
    const p = [];
    for (let i = 1; i < face.length; i += 3) p.push(seen(face[i], face[i + 1], face[i + 2] - set.middle));
    paint(p, set.materials[face[0]], null, rounded?.[k]?.map((n) => seen(...n)), crowns.get(face[0]) || null);
  });
}

/* Per face of `faces`, the way the surface looks at each of its corners, or
 * null for a flat one: those of the materials `smooth` (set.smooth) are one
 * round surface where they meet at less than `angle` (set.smoothAngle), so their light
 * runs on from side to side. Kept, as the window draws a model over and over. */
const SMOOTH_ANGLE = 40 * Math.PI / 180, roundings = new WeakMap();
function cornerNormals(faces, smooth, angle = SMOOTH_ANGLE) {
  if (roundings.has(faces)) return roundings.get(faces);
  const meeting = new Map(), cornersOf = (face) => Array.from({ length: (face.length - 1) / 3 }, (_, i) => face.slice(1 + i * 3, 4 + i * 3));
  const normals = faces.map((face) => {
    if (!smooth.includes(face[0])) return null;
    const p = cornersOf(face), normal = facing(p[0], p[1], p[2]), size = Math.hypot(...normal), n = normal.map((v) => v / size);
    p.forEach((q) => { meeting.set(q.join(), [...(meeting.get(q.join()) || []), n]); });
    return n;
  });
  const alike = (m, n) => m[0] * n[0] + m[1] * n[1] + m[2] * n[2];
  const out = faces.map((face, k) => {
    const n = normals[k];
    if (!n) return null;
    const corners = cornersOf(face).map((q) => {
      const sum = meeting.get(q.join()).filter((m) => alike(m, n) > Math.cos(angle)).reduce((a, b) => a.map((v, i) => v + b[i]));
      return sum.map((v) => v / Math.hypot(...sum));
    });
    return corners.some((c) => alike(c, n) < 0.9999) ? corners : null;
  });
  roundings.set(faces, out);
  return out;
}

/* The way a face with the corners a, b, c, anticlockwise, looks; not of length 1. */
export function facing(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/* What a face hides but does not show itself. */
export const NOTHING = [];

/* A function that draws convex faces into `out`, the nearest covering the
 * others: paint(p, material, flat), p being its corners on screen, right,
 * up and towards the viewer in sprite pixels from the point at pixel (cx,
 * cy), lit from `light`, or all in the colour `flat`; only what `shows` is
 * true for, as right, up and near, if given. With `normals`, the way the
 * surface looks at each corner, its light runs from corner to corner, and is
 * dithered over a whole step at least, or the ramp's steps show as stripes.
 * `leafAt`, if given, says what leaf is at a point of the face (leafShader()),
 * and the face is seen from behind too, through the gaps in what is nearer. */
export function painter(out, light, cx, cy, zoom, shows = null) {
  const { width, height, data } = out, near = (out.near || new Float32Array(width * height)).fill(-Infinity), bright = Math.hypot(...light);
  return (p, material, flat = null, normals = null, leafAt = null) => {
    if (wireframe) leafAt = null;
    if (leafAt && facing(p[0], p[1], p[2])[2] < 0) {
      p = [...p].reverse();
      normals = normals && [...normals].reverse().map((n) => n.map((v) => -v));
    }
    const a = p[0], [nx, ny, nz] = facing(a, p[1], p[2]);
    if (nz <= 1e-6) return;
    const [ramp, base, gain, across, dither] = material;
    const stepOf = (x, y, z) => base + gain * Math.max((x * light[0] + y * light[1] + z * light[2]) / (Math.hypot(x, y, z) * bright), 0);
    const flatStep = stepOf(nx, ny, nz), spread = normals ? Math.max(dither, 1) : dither;
    const xs = p.map((q) => cx + q[0] * zoom), ys = p.map((q) => cy - q[1] * zoom);
    const x1 = Math.min(Math.ceil(Math.max(...xs)), width), y1 = Math.min(Math.ceil(Math.max(...ys)), height);
    for (let y = Math.max(Math.floor(Math.min(...ys)), 0); y < y1; y++) {
      for (let x = Math.max(Math.floor(Math.min(...xs)), 0); x < x1; x++) {
        if (!inside(xs, ys, x + 0.5, y + 0.5)) continue;
        /* The pixel's middle on the face's plane. */
        const sx = (x + 0.5 - cx) / zoom, sy = (cy - y - 0.5) / zoom;
        const depth = a[2] - (nx * (sx - a[0]) + ny * (sy - a[1])) / nz, at = y * width + x;
        if (depth <= near[at] || (shows && !shows(sx, sy, depth))) continue;
        const way = normals ? between(p, normals, sx, sy) : null;
        const leaf = leafAt && leafAt(sx, sy, depth, way ? way[2] / Math.hypot(...way) : nz / Math.hypot(nx, ny, nz));
        if (leafAt && !leaf) continue;
        near[at] = depth;
        const grain = 0.3 * ((x + y) & 1) + 0.7 * noise(x, y) - 0.5;
        const step = way ? stepOf(...way) : flatStep;
        const level = Math.floor(step + across * sx / 27 + (leaf ? leaf[1] : spread * grain));
        const inks = leaf && leaf[0] ? leaf[0][0] : ramp;
        const colour = flat || inks[clamp(level, 0, inks.length - 1)];
        data[at * 4] = colour[0];
        data[at * 4 + 1] = colour[1];
        data[at * 4 + 2] = colour[2];
        data[at * 4 + 3] = colour === NOTHING ? 0 : 255;
        if (!wireframe || colour === NOTHING) continue;
        const edge = fromEdge(xs, ys, x + 0.5, y + 0.5) < EDGE;
        for (let i = 0; i < 3; i++) data[at * 4 + i] = edge ? colour[i] * WIRE_EDGE + WIRE_WHITE : colour[i] * WIRE_FILL;
      }
    }
  };
}

/* `normals`, one to each corner of the convex face `p`, at its point (x, y) on
 * screen: in proportion in the triangle of a fan from its first corner that
 * holds the point. */
function between(p, normals, x, y) {
  const a = p[0];
  let i = 1, s = 0, t = 0;
  for (; i < p.length - 1; i++) {
    const b = p[i], c = p[i + 1], bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1], area = bx * cy - by * cx;
    s = ((x - a[0]) * cy - (y - a[1]) * cx) / area;
    t = (bx * (y - a[1]) - by * (x - a[0])) / area;
    if (s >= 0 || i === p.length - 2) break;
  }
  return normals[0].map((v, k) => v * (1 - s - t) + normals[i][k] * s + normals[i + 1][k] * t);
}

/* How far (x, y), in the convex polygon of corners (xs, ys), is from the nearest of its sides. */
function fromEdge(xs, ys, x, y) {
  let least = Infinity;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    const dx = xs[i] - xs[j], dy = ys[i] - ys[j], long = Math.hypot(dx, dy);
    if (long) least = Math.min(least, Math.abs(dx * (y - ys[j]) - dy * (x - xs[j])) / long);
  }
  return least;
}

/* Whether (x, y) is in the convex polygon of corners (xs, ys), which run
 * anticlockwise on screen, where y goes down. */
function inside(xs, ys, x, y) {
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if ((xs[i] - xs[j]) * (y - ys[j]) - (ys[i] - ys[j]) * (x - xs[j]) > 1e-6) return false;
  }
  return true;
}
