/*
 * The wakes ships leave: a V from the bow,
 * and the water churned up behind the stern. They
 * follow the course sailed, so they bend where the ship turned. The V
 * itself is made on the GPU (shaders/wakes.js), in a layer the sea
 * shader draws instead of its own waves.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { VEHICLE_FIELDS } from "../render/shaders/vehicles.js";
import { wakeReach } from "../render/shaders/wakes.js";
import { facingOf, wayOf } from "./poses.js";

/* The V of a wake fades out over WAKE_SECONDS, the churned water, which
 * stays longer, over CHURN_SECONDS. The ship's place is kept every WAKE_STEP world units
 * it sails, for KEPT_SECONDS, for its turns to be evened out (easedWays()). Less of a wake than FAINTEST is none. */
export const WAKE_SECONDS = 7, CHURN_SECONDS = 9;
const KEPT_SECONDS = 14, WAKE_STEP = 3, FAINTEST = 0.002;
/* A ship at FULL_WAKE world units a second or more leaves all of it, a
 * slower one less; how fast it goes is evened out over WAY_SECONDS. */
const FULL_WAKE = 12, WAY_SECONDS = 0.7;

/* Keep up the wake of ship k, as it is after dt more seconds: k.wake, the
 * places it was at, the latest first, as { x, y, way, speed, sailed, age },
 * way the world's unit vector it faced, sailed how far it had come.
 * `period` is the map's in world units: a ship that went off its edge comes
 * back on the other side, and its wake with it. */
export function followWake(k, dt, period) {
  if (!(dt > 0)) return;
  const wake = k.wake || (k.wake = []), last = k.wakeAt || (k.wakeAt = [k.x, k.y]);
  const over = [k.x - last[0], k.y - last[1]].map((d) => Math.round(d / period) * period);
  if (over[0] || over[1]) {
    wake.forEach((p) => {
      p.x += over[0];
      p.y += over[1];
    });
  }
  const gone = Math.hypot(k.x - last[0] - over[0], k.y - last[1] - over[1]), speed = gone / dt;
  k.sailed = (k.sailed || 0) + gone;
  k.wakeAt = [k.x, k.y];
  k.way = (k.way ?? speed) + (speed - (k.way ?? speed)) * Math.min(1, dt / WAY_SECONDS);
  wake.forEach((p) => { p.age += dt; });
  while (wake.length && wake[wake.length - 1].age > KEPT_SECONDS) wake.pop();
  const newest = wake[0];
  if (speed > 0 && (!newest || Math.hypot(k.x - newest.x, k.y - newest.y) >= WAKE_STEP)) wake.unshift(wakePlace(k));
}

function wakePlace(k) {
  return { x: k.x, y: k.y, way: wayOf(facingOf(k)), speed: k.way, sailed: k.sailed, age: 0 };
}

/* What of a wake is left at `age`, where the ship had `speed`, 0 to 1. */
function strength(speed, age, seconds) {
  return Math.min(1, speed / FULL_WAKE) * Math.max(0, 1 - age / seconds);
}

/* The ways a ship faced at `places`, the latest first, each evened out with those EASE of how far back
 * it is, or as far as is known, either side. A wake is wide across the way it faced, the wider
 * the further back, and one that turned as sharply as the ship would fold over itself. */
const EASE = 0.85;
function easedWays(places) {
  const [ax, ay] = places[0].way;
  if (places.every(({ way }) => Math.abs(way[0] - ax) + Math.abs(way[1] - ay) < 1e-6)) return places.map(({ way }) => way);
  const from = places[0].sailed, last = from - places[places.length - 1].sailed;
  return places.map((p, i) => {
    const back = from - p.sailed, reach = Math.min(EASE * back, last - back), sum = [0, 0];
    for (const step of [-1, 1]) {
      for (let j = i; j >= 0 && j < places.length; j += step) {
        const apart = Math.abs(places[j].sailed - p.sailed);
        if (apart >= reach) break;
        /* By how long it faced so, for nothing to jump as places come into reach. */
        const long = Math.abs((places[j - 1] || places[j]).sailed - (places[j + 1] || places[j]).sailed), share = long * (1 - apart / reach);
        sum[0] += places[j].way[0] * share;
        sum[1] += places[j].way[1] * share;
      }
    }
    const l = Math.hypot(...sum);
    return l > 1e-6 ? [sum[0] / l, sum[1] / l] : p.way;
  });
}

/* The wake of ship k, `half` world units long either side of its middle,
 * as spans from each place to the one before it: [end, end further back,
 * churned], an end being { at, way, behind, strong }: the world point the
 * bow or the stern was at, the way it faced, how far it has sailed since
 * and how strong the wake is there. */
export function wakeSpans(k, half) {
  const out = [];
  if (!k.wake?.length) return out;
  const places = [wakePlace(k), ...k.wake], ways = easedWays(places);
  for (const [from, seconds, churned] of [[half, WAKE_SECONDS, false], [-half, CHURN_SECONDS, true]]) {
    const ends = places.map((p, i) => ({
      at: [p.x + ways[i][0] * from, p.y + ways[i][1] * from], way: ways[i], behind: k.sailed - p.sailed, strong: strength(p.speed, p.age, seconds),
    }));
    for (let i = 1; i < ends.length; i++) {
      if (ends[i - 1].strong > FAINTEST || ends[i].strong > FAINTEST) out.push([ends[i - 1], ends[i], churned]);
    }
  }
  return out;
}

/* Write `spans` into `data` from span `n` on, as WAKE_VERTEX_SHADER's
 * instances, `place` taking a world point to the layer's pixel [x, y];
 * those out of a layer w by h left out. Returns how many there are then. */
export function wakeInstances(spans, place, w, h, data, n) {
  spans.forEach(([a, b, churned]) => {
    const p = place(a.at), q = place(b.at), wide = 3 * wakeReach(b.behind);
    if (Math.max(p[0], q[0]) < -wide || Math.min(p[0], q[0]) > w + wide || Math.max(p[1], q[1]) < -wide || Math.min(p[1], q[1]) > h + wide) return;
    const sign = churned ? -1 : 1;
    data.set([...p, Math.atan2(a.way[1], a.way[0]), a.behind, ...q, Math.atan2(b.way[1], b.way[0]), b.behind, sign * a.strong, sign * b.strong], n * VEHICLE_FIELDS);
    n++;
  });
  return n;
}
