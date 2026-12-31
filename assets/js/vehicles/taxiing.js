/*
 * How aircraft on the ground are drawn turning. flyLanding() in aircraft.js
 * takes them along straight stretches, turning at once at each corner; as
 * drawn, each goes round the corners in curves, its nose always the way it
 * rolls. Only the drawing goes by this.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * Copyright (C) 2026 Sergey Lisitsyn. This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { facingOf, turnBetween, turnOf, turnOfDir } from "./poses.js";
import { clamp } from "../world/clamp.js";

/* A corner is rounded from this many world units before it to as many after,
 * less where it stops sooner: the further, the wider the curve. */
const ROUNDED = 14;
/* Standing, it turns on the spot at up to PIVOT_SPEED radians a second, which
 * changes by PIVOT_PICKUP a second at most. Rolling, what it is still off its
 * way goes smoothly, faster the higher SETTLE. */
const PIVOT_SPEED = 2.2, PIVOT_PICKUP = 6, SETTLE = 6;
/* Off the ground, what is left off its path goes at this rate a second. */
const LIFT_OFF_EASE = 3;

/* The corners of `route` from (x, y), as { length, first, corners }: its
 * length, the way it sets off, and for each corner how far along it is, how
 * much the way, a unit vector, changes there, and how far it is rounded. */
function cornersOf(x, y, route) {
  let length = 0, first = null, way = null;
  const corners = [], stops = [];
  for (const q of route) {
    const dx = q.x - x, dy = q.y - y, d = Math.hypot(dx, dy);
    if (d > 1e-6) {
      const next = [dx / d, dy / d];
      if (way) corners.push({ at: length, turn: [next[0] - way[0], next[1] - way[1]] });
      way = next;
      first ??= next;
      length += d;
    }
    if (q.v === 0) stops.push(length);
    [x, y] = [q.x, q.y];
  }
  for (const c of corners) c.round = Math.min(ROUNDED, c.at, ...stops.map((at) => Math.abs(at - c.at)));
  return { length, first: first ?? [1, 0], corners: corners.filter((c) => Math.hypot(...c.turn) > 1e-9) };
}

/* Where an aircraft `at` along `way` (cornersOf()) is drawn, as { off, ahead }:
 * how far from the corners' straight stretches, and the way it rolls. It is
 * drawn at the mean of the way round it, weighed less the further, so the
 * curve bends and straightens gradually. */
function roundedAt(way, at) {
  const off = [0, 0], ahead = way.first.slice();
  for (const { at: corner, turn, round } of way.corners) {
    const past = round ? clamp((at - corner) / round, -1, 1) : at > corner ? 1 : -1, near = 1 - Math.abs(past);
    const share = past < 0 ? near * near / 2 : 1 - near * near / 2, aside = round * near * near * near / 6;
    for (const k of [0, 1]) {
      off[k] += turn[k] * aside;
      ahead[k] += turn[k] * share;
    }
  }
  return { off, ahead };
}

/* What is left of aircraft a's route. */
function leftOf(a) {
  let { x, y } = a, left = 0;
  for (const q of a.route) {
    left += Math.hypot(q.x - x, q.y - y);
    [x, y] = [q.x, q.y];
  }
  return left;
}

/* Turn aircraft a, as drawn, for dt seconds along its route: sets a.facing,
 * and a.off, [x, y] world units from where it is to where it is drawn. */
export function steerAfter(a, dt) {
  if (dt <= 0) return;
  if (!a.route) {
    if (a.off) a.off = Math.hypot(...a.off) < 0.01 ? null : a.off.map((v) => v * Math.exp(-LIFT_OFF_EASE * dt));
    a.steer = null;
    return;
  }
  if (a.steer?.route !== a.route) a.steer = { route: a.route, way: cornersOf(a.x, a.y, a.route), spin: 0, aim: null };
  const s = a.steer, before = facingOf(a), { off, ahead } = roundedAt(s.way, s.way.length - leftOf(a)), p = a.route[0];
  a.off = off;
  if (a.stood) {
    /* On the spot, slowing in time to stop turning when it is round. */
    const to = a.hold > 0 || !p || a.next !== p.node ? turnOfDir(a.hold > 0 && a.face !== undefined ? a.face : a.dir) : turnOf([p.x - a.x, p.y - a.y]);
    const err = turnBetween(before, to), want = Math.sign(err) * Math.min(PIVOT_SPEED, Math.sqrt(2 * PIVOT_PICKUP * Math.abs(err)) * 0.9);
    s.spin += clamp(want - s.spin, -PIVOT_PICKUP * dt, PIVOT_PICKUP * dt);
    a.facing = before + s.spin * dt;
    /* Round, and as good as still. */
    if (Math.abs(err) < 0.005 && Math.abs(s.spin) <= PIVOT_PICKUP * dt) [a.facing, s.spin] = [to, 0];
    s.aim = null;
    s.turning = 0;
    return;
  }
  /* The way it rolls, and on top what it is still off that. */
  const aim = turnOf(ahead), turning = s.aim === null ? 0 : turnBetween(s.aim, aim) / dt;
  let err = turnBetween(s.aim ?? aim, before), rate = s.spin - (s.turning ?? 0);
  rate -= (SETTLE * SETTLE * err + 2 * SETTLE * rate) * dt;
  err += rate * dt;
  if (Math.abs(err) < 1e-5 && Math.abs(rate) < 1e-4) err = rate = 0;
  a.facing = aim + err;
  s.aim = aim;
  s.turning = turning;
  s.spin = turning + rate;
}
