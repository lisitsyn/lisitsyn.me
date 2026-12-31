/*
 * Road cyclists, in groups of four in line. A group drives the roads as a
 * truck does (trucks.js); the first of it is where that is, and the others
 * ride in its tracks, so the line bends round the corners. 3D models
 * (cyclistmodels.js), pedalling as they go.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * Copyright (C) 2026 Sergey Lisitsyn. This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { mayShow, poseOf, poseSprite, steepness, turnOf } from "./poses.js";
import { clamp } from "../world/clamp.js";
import { seenTurn } from "../world/camera.js";

/* World units from one to the next, and between a bicycle's wheels. */
export const RIDERS = 4, RIDER_GAP = 3.6;
const WHEELS_APART = 2;
/* From the first one to the last one's back wheel. */
export const GROUP_LENGTH = (RIDERS - 1) * RIDER_GAP + WHEELS_APART;
/* Traffic behind keeps its distance from this far back in the group, as
 * it keeps it from the middle of a truck. */
const GROUP_REAR = 8;
/* The tracks are kept as points TRACK_STEP apart, and further than
 * LOST from the last the group is somewhere else altogether. */
const TRACK_STEP = 0.4, LOST = 24;
/* The pedals turn PEDALLING radians a world unit, and each rider's are
 * OUT_OF_STEP ahead of those of the one before. Riders stand on the road
 * STAND sprite pixels below the point they are at, as the trucks do. */
const PEDALLING = 0.55, OUT_OF_STEP = 1.9, STAND = 3, STEEPEST = 0.25;

/* Group k was moved: add where it is now to its tracks, k.tracks, [x, y]
 * from the newest to the oldest. */
export function layTracks(k) {
  const tracks = k.tracks || (k.tracks = []), last = tracks[0], gone = last ? Math.hypot(k.x - last[0], k.y - last[1]) : 0;
  if (gone > LOST) tracks.length = 0;
  if (last && gone < TRACK_STEP) return;
  k.ridden = (k.ridden || 0) + (gone > LOST ? 0 : gone);
  tracks.unshift([k.x, k.y]);
  /* None is nearer than TRACK_STEP to the next. */
  tracks.length = Math.min(tracks.length, Math.ceil(GROUP_LENGTH / TRACK_STEP) + 2);
}

/* The point `back` world units behind the first of group k, along its
 * tracks, and straight on back from where they begin; `way` is the unit
 * vector it is going. */
export function trackPoint(k, back, way) {
  let x = k.x, y = k.y, bx = -way[0], by = -way[1], left = back;
  for (const p of k.tracks || []) {
    const dx = p[0] - x, dy = p[1] - y, d = Math.hypot(dx, dy);
    if (d < 1e-6) continue;
    bx = dx / d;
    by = dy / d;
    if (d >= left) break;
    left -= d;
    x = p[0];
    y = p[1];
  }
  return [x + bx * left, y + by * left];
}

/* Where those behind group k see it. */
export function rearOf(k, way) { return trackPoint(k, GROUP_REAR, way); }

/* The riders of group k, going `way`, as { x, y, type, facing, front,
 * back, pedals }: the middle of each one's bicycle, its model, its turn,
 * where its wheels are, and how far its pedals have turned. */
export function ridersOf(k, way) {
  const last = k.tracks?.[0], ridden = (k.ridden || 0) + (last ? Math.hypot(k.x - last[0], k.y - last[1]) : 0), out = [];
  for (let type = 0; type < RIDERS; type++) {
    const front = trackPoint(k, type * RIDER_GAP, way), back = trackPoint(k, type * RIDER_GAP + WHEELS_APART, way);
    out.push({
      x: (front[0] + back[0]) / 2, y: (front[1] + back[1]) / 2, type, front, back,
      facing: turnOf([front[0] - back[0], front[1] - back[1]]), pedals: (ridden * PEDALLING + type * OUT_OF_STEP) % (2 * Math.PI),
    });
  }
  return out;
}

/* Rider r (ridersOf()) in viewport `view`, tilted as the road under its
 * wheels, as poseSprite() has it; null off screen. */
export function riderPose(view, r) {
  const w = view.world, z = w.pixelZ(r.x, r.y);
  if (!mayShow(view, r.x, r.y, z)) return null;
  const slope = steepness(w.pixelZ(...r.front) - w.pixelZ(...r.back), WHEELS_APART);
  const pose = poseOf("cyclist", r.type, seenTurn(r.facing), { pitch: clamp(slope, -STEEPEST, STEEPEST), spin: r.pedals });
  return poseSprite(view, r, pose, [0, STAND], r.x, r.y, z);
}
