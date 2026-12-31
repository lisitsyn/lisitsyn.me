/*
 * How aircraft on the ground are drawn turning. flyLanding() in aircraft.js
 * takes them along straight stretches, turning at once at each corner; as
 * drawn, each is steered after that like the real thing: towards the point
 * of its way STEER_AHEAD further on, rolling only the way its nose points,
 * so it curves through the corners. Only the drawing goes by this.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * Copyright (C) 2026 Sergey Lisitsyn. This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { facingOf, turnBetween, turnOf, turnOfDir, wayOf } from "./poses.js";
import { clamp } from "../world/clamp.js";

/* World units; the further, the wider the curves. */
const STEER_AHEAD = 8;
/* Standing more than PIVOT_FROM radians off its way, or rolling more than
 * PIVOT_ROLLING, until within PIVOT_TO, it turns on the spot at up to PIVOT_SPEED radians a second.
 * How fast it turns changes by TURN_PICKUP a second at most, or rolling
 * by STEER_PICKUP, quick enough that it does not weave. */
const PIVOT_FROM = 0.9, PIVOT_ROLLING = 2.8, PIVOT_TO = 0.05, PIVOT_SPEED = 1.8, TURN_PICKUP = 5, STEER_PICKUP = 12;
/* Behind, it rolls up to CATCH_UP times as fast; further off than LOST it starts afresh. */
const CATCH_UP = 1.5, LOST = 40;
/* Off the ground, what is left off its path goes at this rate a second. */
const LIFT_OFF_EASE = 3;

/* The point STEER_AHEAD along aircraft a's way: round its corners, but
 * straight on past where it stops. */
function aheadOf(a) {
  let x = a.x, y = a.y, left = STEER_AHEAD, way = wayOf(turnOfDir(a.dir));
  for (const q of a.route) {
    const dx = q.x - x, dy = q.y - y, d = Math.hypot(dx, dy);
    if (d > 1e-6) way = [dx / d, dy / d];
    if (d >= left) break;
    left -= d;
    x = q.x;
    y = q.y;
    if (q.v === 0) break;
  }
  return [x + way[0] * left, y + way[1] * left];
}

/* Steer aircraft a, as drawn, for dt seconds, in which it went `moved`
 * world units along its route: sets a.facing, and a.off, [x, y] world units
 * from where it is to where it is drawn. */
export function steerAfter(a, moved, dt) {
  if (dt <= 0) return;
  if (!a.route) {
    if (a.off) a.off = Math.hypot(...a.off) < 0.01 ? null : a.off.map((v) => v * Math.exp(-LIFT_OFF_EASE * dt));
    a.steer = null;
    return;
  }
  let s = a.steer;
  if (!s || Math.hypot(s.x - a.x, s.y - a.y) > LOST) s = a.steer = { x: a.x + (a.off ? a.off[0] : 0), y: a.y + (a.off ? a.off[1] : 0), spin: 0, pivots: false };
  const before = facingOf(a), nose = wayOf(before), ahead = aheadOf(a), dx = ahead[0] - s.x, dy = ahead[1] - s.y;
  const standing = a.hold > 0 || moved < 1e-9;
  const err = turnBetween(before, standing ? turnOfDir(a.hold > 0 && a.face !== undefined ? a.face : a.dir) : turnOf([dx, dy]));
  if (Math.abs(err) > (standing ? PIVOT_FROM : PIVOT_ROLLING)) s.pivots = true;
  else if (Math.abs(err) < PIVOT_TO) s.pivots = false;
  const step = standing || s.pivots ? 0 : Math.max(0, Math.min(Math.hypot(dx, dy) - STEER_AHEAD * Math.cos(err / 2), CATCH_UP * moved));
  /* On the spot, slowing in time to stop turning when it is round; rolling, along the arc through the point ahead. */
  let want = 0;
  if (s.pivots) want = Math.sign(err) * Math.min(PIVOT_SPEED, Math.sqrt(2 * TURN_PICKUP * Math.abs(err)) * 0.9);
  else if (!standing) want = 2 * Math.sin(err) / STEER_AHEAD * step / dt;
  const pickup = (s.pivots || standing ? TURN_PICKUP : STEER_PICKUP) * dt;
  s.spin += clamp(want - s.spin, -pickup, pickup);
  a.facing = before + s.spin * dt;
  const way = wayOf(a.facing);
  s.x += way[0] * step;
  s.y += way[1] * step;
  a.off = [s.x - a.x, s.y - a.y];
}
