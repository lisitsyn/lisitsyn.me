/*
 * How aircraft go into the airport's hangar: through its door, never
 * through its walls. What of one is past the door shows through the opening
 * alone, and one too wide for it vanishes as its wings get to the
 * doorposts (dissolve() in aircraft.js).
 *
 * The airport has no hangar any more, and nothing uses this: it is kept for a few days after that goes live, as
 * scripts a browser has kept from before still ask for it.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * Copyright (C) 2026 Sergey Lisitsyn. This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { MODELS, placer } from "./poses.js";
import { COS_VIEW, camera, groundOf, groundUnder, worldWay } from "../world/camera.js";

/* The hangar, in world units from its tile's north corner, heights in
 * sprite pixels (the "hangar" of world/airportmodels.js): its door is
 * open at y = DOOR; the walls stand from OUTER to INNER, WALL_TOP high
 * outside; the opening is OPEN_SIDE high at the walls, and OPEN_TOP
 * between SHOULDERS. BACK is where its back wall stands. */
export const DOOR = 15.4, BACK = 0.3, OUTER = [0.3, 15.2], INNER = [1.05, 14.46], WALL_TOP = 18, OPEN_SIDE = 16.74, OPEN_TOP = 25.11, SHOULDERS = [5.64, 9.87];
/* The outside's, as the opening's. */
const ROOF_TOP = 27, ROOF_SHOULDERS = [5.4, 10.1];

/* Whether (x, z) is under an arch from `walls` in to `shoulders`. */
function underArch(x, z, walls, shoulders, side, top) {
  if (x < walls[0] || x > walls[1]) return false;
  const in0 = (x - walls[0]) / (shoulders[0] - walls[0]), in1 = (walls[1] - x) / (walls[1] - shoulders[1]);
  return z <= side + (top - side) * Math.min(1, in0, in1);
}

/* Whether the hangar leaves point (x, y, z) in sight. The viewer looks
 * along (1, 1, 2): from past the door, out through the opening. SHOWS_GLSL
 * in render/shaders/meshes.js is the same. */
export function inSight(x, y, z) {
  if (camera.redrawn || y >= DOOR || x > OUTER[1]) return true;
  if (x < OUTER[0]) return y + OUTER[0] - x >= DOOR || z + 2 * (OUTER[0] - x) >= WALL_TOP;
  const t = DOOR - y;
  return y > BACK && x >= INNER[0] && x <= INNER[1] && underArch(x + t, z + 2 * t, INNER, SHOULDERS, OPEN_SIDE, OPEN_TOP);
}

/* Whether the walls or the roof are on the map's sprite pixel (u, v) from
 * where the tile's north corner is, and not the opening. */
export function onHangar(u, v) {
  if (camera.redrawn) return false;
  const over = (y, ...arch) => underArch(y - u / 2, 2 * y - u / 2 - v, ...arch);
  if (over(DOOR, INNER, SHOULDERS, OPEN_SIDE, OPEN_TOP) && 2 * DOOR - u / 2 - v >= 0) return false;
  for (let y = BACK; y <= DOOR; y += 0.5) {
    if (2 * y - u / 2 - v >= 0 && over(y, OUTER, ROOF_SHOULDERS, WALL_TOP, ROOF_TOP)) return true;
  }
  return false;
}

/* Where the hangar's north corner is from the origin of `pose`, whose
 * aircraft stands on the ground with its origin on sprite pixel (u, v)
 * from that corner's: as pose.door has it, [x, y, z]. A model's origin is
 * as high as its wheels reach down. */
export function doorFrom(pose, u, v) {
  const up = -MODELS[pose.model].reach[0][2] * COS_VIEW;
  const [x, y] = groundUnder(u, v, up);
  return [-x, -y, -up];
}

/* What a point of `pose`, `right`, `up` and `near`er the viewer from its origin
 * (placer()), is from the hangar's north corner. */
export function fromHangar(pose, right, up, near) {
  const { zoom, sin, cos } = camera, away = (up * sin - near * cos) / zoom, high = (up * cos + near * sin) / zoom, door = pose.door;
  const [x, y] = worldWay(...groundOf(right / zoom, away));
  return [x - door[0], y - door[1], high * COS_VIEW - door[2]];
}

/* Whether any of the aircraft of `pose` would be in the hangar's walls. */
export function touchesWalls(pose) {
  const place = placer(pose), faces = MODELS[pose.model].faces.map((f) => f.points.map((p) => fromHangar(pose, ...place(p))));
  return [[OUTER[0], INNER[0]], [INNER[1], OUTER[1]]].some(([from, to]) => faces.some((face) => {
    let left = face;
    for (const [i, side, at] of [[1, -1, DOOR], [1, 1, BACK], [0, 1, from], [0, -1, to]]) left = cut(left, i, side, at);
    return left.length > 0;
  }));
}

/* What of polygon `points` has coordinate i above `at`, or, `side` -1, below. */
function cut(points, i, side, at) {
  const out = [];
  points.forEach((p, k) => {
    const q = points[(k + 1) % points.length], a = side * (p[i] - at), b = side * (q[i] - at);
    if (a >= 0) out.push(p);
    if (a * b < 0) out.push(p.map((v, n) => v + (q[n] - v) * a / (a - b)));
  });
  return out;
}
