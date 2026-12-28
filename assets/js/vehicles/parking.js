/*
 * Parking at the stations roads end at: a vehicle drives in, swings away
 * from the platform, backs into one of the two bays marked on the ground,
 * stands there and drives out again.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { BUS_THROUGH } from "../world/stops.js";
import { ROAD_DIRS } from "../world/towns.js";
import { facingOf, turnOf, wayOf } from "./poses.js";

/* In a station the places are [across, deep] in world units: across from
 * the edge the platform is along, on the left of the way in, and deep from
 * the edge the road comes in by. Per way in, an index into ROAD_DIRS: the
 * lanes in and out, how far across the platform reaches, and how deep the
 * middles of the outer and the inner bay are, as its picture has them. */
const YARDS = [
  { lane: 7, out: 11, platform: 2.9, bays: [8, 11.3] },
  { lane: 7, out: 11, platform: 2.9, bays: [6, 10.2] },
  { lane: 5, out: 9, platform: 2.2, bays: [5.2, 9.4] },
  { lane: 5, out: 9, platform: 2.2, bays: [6.8, 10.7] },
];
const OUTER = 0, INNER = 1;
/* What a long vehicle, a truck or a bus, and a car leave behind their back
 * wheels, and per bay the way they swing in: how far across the front
 * wheels end up (NARROW less where the lane is nearer the platform) and
 * how much deeper than the bay; the bends of the curve there, back and in
 * from its ends; and those of the curve back into the bay, of its length.
 * Found by trying many: none has the wheels leave the ground or touches a
 * bus in the inner bay on its way to the outer one. */
const LONG = { tail: 2, swing: [[14.38, 0.11, 4.41, 11.18, 5.89, 0.41], [14.4, 0.08, 2.83, 15.48, 9.63, 0.41]] };
const SHORT = { tail: 0.9, swing: [[13.43, -1.09, -0.52, 8.65, 4.83, 0.39], [14.03, 0.08, 0.35, 7.7, 7.19, 0.46]] };
const NARROW = 0.7;
const AT_PLATFORM = 0.4;             // between the platform and a parked vehicle
const LEAVING = [3.48, 2.02, 0.27];  // the bends of the curve out, as above
/* Its speeds backwards, in world units a second, and the seconds it
 * stands between ways, and, from the first to the second, in the bay. */
const REVERSE = 6, CHANGE_GEAR = 0.5, STAY = [4, 8], KEPT_IN = 3;
/* How far a vehicle waiting to go in stops before the station, and from
 * how far off one makes sure of its bay. */
const GATE = 1.5, CLAIM = 12;
const SPUR_LONGEST = 64;             // tiles followed looking for a station

/* Whether tile t of world w is a station a road ends at. */
export function isYard(w, t) { return Boolean(w.stopTile) && w.stopTile[t] >= 0 && w.stopTile[t] < BUS_THROUGH; }

/* The station the road out of tile (x, y) by ROAD_DIRS[d] leads to, with no
 * way off it before, or -1. */
const spurs = new WeakMap();
export function spurStation(w, x, y, d) {
  if (!w.stopTile) return -1;
  if (!spurs.has(w)) spurs.set(w, new Map());
  const known = spurs.get(w), key = (x + y * w.size) * 4 + d;
  if (!known.has(key)) known.set(key, followSpur(w, x, y, d));
  return known.get(key);
}
function followSpur(w, x, y, d) {
  for (let i = 0; i < SPUR_LONGEST; i++) {
    x += ROAD_DIRS[d][1];
    y += ROAD_DIRS[d][2];
    if (isYard(w, x + y * w.size)) return x + y * w.size;
    const on = w.roadExits(x, y).filter((e) => e !== (d + 2) % 4);
    if (on.length !== 1) return -1;
    d = on[0];
  }
  return -1;
}

/* A curve from p[0] to p[3] bent towards p[1] and p[2], to be driven along
 * by its length. */
const STEPS = 64;
function curveOf(p) {
  const lengths = [0];
  let last = p[0];
  for (let i = 1; i <= STEPS; i++) {
    const at = pointAt(p, i / STEPS);
    lengths.push(lengths[i - 1] + Math.hypot(at[0] - last[0], at[1] - last[1]));
    last = at;
  }
  return { p, lengths, length: lengths[STEPS] };
}
function pointAt(p, t) {
  const u = 1 - t;
  return [0, 1].map((i) => u * u * u * p[0][i] + 3 * u * u * t * p[1][i] + 3 * u * t * t * p[2][i] + t * t * t * p[3][i]);
}
function wayAt(p, t) {
  const u = 1 - t;
  return [0, 1].map((i) => u * u * (p[1][i] - p[0][i]) + 2 * u * t * (p[2][i] - p[1][i]) + t * t * (p[3][i] - p[2][i]));
}
/* How much of curve c is the first `far` of its length. */
function partOf(c, far) {
  if (far >= c.length) return 1;
  let i = 1;
  while (c.lengths[i] < far) i++;
  return (i - 1 + (far - c.lengths[i - 1]) / (c.lengths[i] - c.lengths[i - 1])) / STEPS;
}

/* Those of `trucks` in the station on tile t, or sure of a bay there. */
function inYard(trucks, t) { return trucks.filter((k) => k.bay !== undefined && k.station === t); }
const stands = (k) => k.park !== undefined && k.park.stage === "stay";

/* Give vehicle k a bay of the station it is coming to, if it can go in: one
 * vehicle moves there at a time, and as one in the outer bay is in the way
 * to the inner, the inner fills first, and the outer only while the one in
 * the inner has over KEPT_IN seconds yet to stay. The first of a queue has it, never one
 * behind it that could not get past. */
function claimBay(trucks, k) {
  if (trucks.some((o) => o !== k && o.station === k.station && o.toGate < k.toGate)) return;
  const others = inYard(trucks, k.station);
  if (others.some((o) => !stands(o) || o.bay === OUTER || o.park.left <= KEPT_IN)) return;
  k.bay = others.length ? OUTER : INNER;
}

/* How far vehicle k, `left` world units from the edge of the station it is
 * coming to, can go before it must wait: Infinity once it has a bay. Its
 * front wheels are `axle` ahead of it. */
export function gateAhead(trucks, k, left, axle) {
  k.toGate = left;
  if (k.bay === undefined && left < CLAIM) claimBay(trucks, k);
  return k.bay === undefined ? Math.max(0, left - axle - GATE) : Infinity;
}

/* Vehicle k, its front wheels `past` the edge of the station on tile (x, y),
 * which it enters by ROAD_DIRS[from], starts to park. */
export function startParking(k, x, y, from, past, axle, long) {
  const yard = YARDS[from], a = ROAD_DIRS[from], kind = long ? LONG : SHORT;
  const place = (across, deep) => [x * 16 + 8 + a[1] * (deep - 8) - a[2] * (8 - across), y * 16 + 8 + a[2] * (deep - 8) + a[1] * (8 - across)];
  const bay = yard.bays[k.bay], [across, deeper, bend, bendIn, bendOff, back] = kind.swing[k.bay];
  const end = [across - (yard.lane === YARDS[0].lane ? 0 : NARROW), bay + deeper];
  const rear = yard.platform + AT_PLATFORM + kind.tail, front = rear + 2 * axle;
  const [bendOut, deepOut, aside] = LEAVING;
  k.toGate = undefined;
  k.tx = x;
  k.ty = y;
  k.route = [];
  k.turning = true;                  // as for the traffic: it is on no straight road
  k.park = {
    stage: "in", gone: past, wait: 0, left: STAY[0] + Math.random() * (STAY[1] - STAY[0]), axle, back,
    way: curveOf([place(yard.lane, 0), place(yard.lane - bend, bendIn), place(end[0] - bendOff, end[1]), place(end[0], end[1])]),
    rear: place(rear, bay), into: place(rear + 1, bay),
    out: curveOf([place(front, bay), place(front + bendOut, bay), place(yard.out + aside, deepOut), place(yard.out, 0)]),
    exit: { route: [place(yard.out, 0)], heading: (from + 2) % 4, at: (over) => place(yard.out, axle - over) },
  };
}

/* The curve vehicle k's back wheels take from where they are into its bay. */
function backwards(k) {
  const { rear, into, back } = k.park, way = wayOf(facingOf(k)), bend = back * Math.hypot(rear[0] - k.rear[0], rear[1] - k.rear[1]);
  return curveOf([
    k.rear.slice(), [k.rear[0] - way[0] * bend, k.rear[1] - way[1] * bend],
    [rear[0] + (into[0] - rear[0]) * bend, rear[1] + (into[1] - rear[1]) * bend], rear,
  ]);
}

/* Its front wheels are at `front`: they pull the back ones after them. */
function pull(k, front) {
  const dx = front[0] - k.rear[0], dy = front[1] - k.rear[1], d = Math.hypot(dx, dy), apart = 2 * k.park.axle;
  if (d < 1e-6) return;
  k.rear = [front[0] - dx / d * apart, front[1] - dy / d * apart];
  k.facing = turnOf([dx, dy]);
}

/* Move parking vehicle k on by dt seconds: its front wheels keep to the
 * curves in and out, its back ones to the one back, so none slides.
 * `forward(k, left)` is its speed with `left` world units to its next
 * stop. It is on the road again once k.park is gone. */
export function parkOn(k, trucks, dt, forward) {
  const s = k.park;
  if (s.stage === "stay") {
    s.left -= dt;
    k.speed = 0;
    if (s.left > 0 || inYard(trucks, k.station).some((o) => o !== k && (!stands(o) || (k.bay === INNER && o.bay === OUTER)))) return;
    s.stage = "out";
    s.way = s.out;
    s.gone = 0;
  }
  if (s.wait > 0) {
    s.wait -= dt;
    k.speed = 0;
    return;
  }
  const left = s.way.length - s.gone;
  k.speed = s.stage === "back" ? Math.min(REVERSE, Math.max(0.5, 2 * Math.min(left, s.gone + 0.2) + 0.5)) : forward(k, s.stage === "in" ? left : Infinity);
  /* The last of a way in small steps would take for ever. */
  const over = Math.max(0, k.speed * dt - left);
  s.gone = left < 0.05 ? s.way.length : Math.min(s.way.length, s.gone + Math.max(k.speed, 0.5) * dt);
  const part = partOf(s.way, s.gone), at = pointAt(s.way.p, part);
  if (s.stage === "back") {
    const way = wayAt(s.way.p, part);
    k.rear = at;
    k.facing = turnOf([-way[0], -way[1]]);
  } else {
    pull(k, at);
  }
  const way = wayOf(facingOf(k));
  k.x = k.rear[0] + way[0] * s.axle;
  k.y = k.rear[1] + way[1] * s.axle;
  if (s.gone < s.way.length) return;
  if (s.stage === "in") {
    s.stage = "back";
    s.way = backwards(k);
    s.gone = 0;
    s.wait = CHANGE_GEAR;
  } else if (s.stage === "back") {
    s.stage = "stay";
  } else {
    [k.x, k.y] = s.exit.at(over);
    k.route = s.exit.route;
    k.heading = s.exit.heading;
    k.turning = false;
    k.park = k.bay = k.station = undefined;
  }
}
