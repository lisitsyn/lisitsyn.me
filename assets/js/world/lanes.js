/*
 * The sea lanes from dock to dock, over the edges of the map, and from the refineries to the oil rigs and the towns of the same island.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clamp } from "./clamp.js";
import { Heap } from "./heap.js";
import { DIAG, DIR_DELTA } from "./map.js";
import { rigDock } from "./oilrigs.js";
import { docksOf, mooringAt } from "./ports.js";
import { makeRandom } from "./random.js";
import { wrap } from "./wrap.js";

/* The map goes on for ever: past each edge it is the same island again. What crosses the edge on
 * one side comes in on the other, GATE_ASIDE tiles at most to either side of the middle of
 * it, and so the lanes cross opposite edges at the same place, in world units, by side of DIAG (NE, SE, SW, NW). */
const GATE_ASIDE = 40, GATE_SEED = 0x6a7e;
export function gatesOf(w) {
  const n = w.size - 1, middle = n >> 1;
  return DIAG.map(([dx, dy], d) => {
    const along = (middle + makeRandom(w.seed * 2 + d % 2 ^ GATE_SEED).range(2 * GATE_ASIDE + 1) - GATE_ASIDE) * 16 + 8, edge = dx + dy > 0 ? n * 16 : 0;
    return dx ? [edge, along] : [along, edge];
  });
}

/* How many tiles each tile is from what a ship cannot sail on or the edge of the map, up to ROOM. */
const ROOM = 6;
function roomAt(w) {
  const n = w.size, out = new Uint8Array(n * n), queue = [];
  for (let t = 0; t < n * n; t++) {
    const x = t % n, y = (t - x) / n;
    if (w.isInner(x, y) && w.isSea(x, y) && !w.isRoll(x, y) && !w.isPier(t) && !w.isRig(t)) out[t] = Math.min(ROOM, x + 1, y + 1, n - 1 - x, n - 1 - y);
    else queue.push(t);
  }
  for (let q = 0; q < queue.length; q++) {
    const t = queue[q], x = t % n, y = (t - x) / n;
    DIR_DELTA.forEach(([dx, dy]) => {
      const u = x + dx + (y + dy) * n;
      if (x + dx < 0 || y + dy < 0 || x + dx >= n || y + dy >= n || out[u] <= out[t] + 1) return;
      out[u] = out[t] + 1;
      queue.push(u);
    });
  }
  return out;
}

/* How far out of a dock its channel goes straight, in tiles: to where there is ROOM all round, CHANNEL at most.
 * With no open water straight ahead it has none, and its lanes go out as the water does. */
const CHANNEL = 12, LEAST_CHANNEL = 4;
export function channelOf(w, dock, room = roomAt(w)) {
  const [dx, dy] = DIAG[dock.d], out = [dock.berth];
  for (let k = 1; k <= CHANNEL; k++) {
    const x = dock.berth[0] + dx * k, y = dock.berth[1] + dy * k, clear = room[x + y * w.size];
    /* No closer to what is on the other side. */
    if (!clear || (k > LEAST_CHANNEL && clear < room[out.at(-1)[0] + out.at(-1)[1] * w.size])) break;
    out.push([x, y]);
    if (k >= LEAST_CHANNEL && clear === ROOM) return out;
  }
  return [dock.berth];
}

/* The lanes from `dock` (docksOf() in ports.js) to each gate it can reach, as
 * { side, gate, points }: the side of the map it leaves by, and where, and the middle of the lane, in world units, LANE_STEP apart. As real ships do, they
 * go out by one channel, straight off the dock; then each on straight legs (legsOf()) along the
 * shortest way by sea, where a tile costs SHORE_COST more for each tile it is nearer than ROOM to land; and
 * the last STRAIGHT tiles straight over the edge, for the lane from the other side to go on from. `room` is roomAt()'s. */
export const LANE_STEP = 5;
const SHORE_COST = 1.5, STRAIGHT = 6;
export function lanesFrom(w, dock, room = roomAt(w)) {
  const n = w.size, channel = channelOf(w, dock, room), ways = waysFrom(room, n, [channel.at(-1)]);
  const roomAround = aroundOf(room, n);
  return gatesOf(w).flatMap((gate, side) => {
    const [dx, dy] = DIAG[side], [gx, gy] = [Math.floor((gate[0] - dx) / 16), Math.floor((gate[1] - dy) / 16)], tiles = ways.to([gx - dx * STRAIGHT, gy - dy * STRAIGHT]);
    if (!tiles) return [];
    const corners = [...(channel.length > 1 ? [dock.berth] : []), ...legsOf(tiles, (x, y) => room[x + y * n])].map(([x, y]) => [x * 16 + 8, y * 16 + 8]);
    return [{ side, gate, points: opened(evenly(rounded([...corners, gate], roomAround), LANE_STEP), roomAround) }];
  });
}

/* The room at a place in world units, as far in from the edge of the map as that near it. */
function aroundOf(room, n) { return (x, y) => room[clamp(Math.floor(x / 16), 1, n - 3) + clamp(Math.floor(y / 16), 1, n - 3) * n]; }

/* The shortest ways by sea on the map, n tiles across, from any of the tiles `starts`, where a tile costs as lanesFrom() has it:
 * { cost, to }, what it costs to get to tile [x, y], and the tiles of the way there, or null without one. */
function waysFrom(room, n, starts) {
  const costs = new Float64Array(n * n).fill(Infinity), came = new Int8Array(n * n).fill(-1), heap = new Heap(), price = (t) => 1 + SHORE_COST * (ROOM - room[t]);
  starts.forEach(([x, y]) => {
    costs[x + y * n] = 0;
    heap.push(0, x + y * n);
  });
  while (heap.size) {
    const c = heap.prios[0], t = heap.pop();
    if (c > costs[t]) continue;
    const x = t % n, y = (t - x) / n;
    DIR_DELTA.forEach(([dx, dy], d) => {
      const u = t + dx + dy * n;
      if (!room[u] || (dx && dy && (!room[t + dx] || !room[t + dy * n]))) return;
      const next = c + Math.hypot(dx, dy) * price(u);
      if (next >= costs[u]) return;
      costs[u] = next;
      came[u] = d;
      heap.push(next, u);
    });
  }
  const cost = ([x, y]) => costs[x + y * n];
  function to(goal) {
    if (cost(goal) === Infinity) return null;
    const out = [goal];
    let [x, y] = goal;
    for (let d = came[x + y * n]; d >= 0; d = came[x + y * n]) {
      [x, y] = [x - DIR_DELTA[d][0], y - DIR_DELTA[d][1]];
      out.unshift([x, y]);
    }
    return out;
  }
  return { cost, to };
}

/* The routes that stay by this island. `oil`: { docks, ends, from }, the refineries' docks, the rigs'
 * (rigDock()) and then the towns' docks, and from each dock to each of those ends the middle of the lane, or null
 * without one. `crew`: for the passengers, [{ rig, to, points }], from each rig's dock to that of the towns
 * that is nearest by sea. At both ends it goes along the shore, as a ship lies there (mooringAt()), for up to LEAD tiles; but
 * where it would have to turn more than SHARP to do so, straight off it (channelOf()). */
const LEAD = 3, SHARP = 1.9;
function islandRoutes(w, room) {
  const n = w.size, roomOf = (x, y) => room[x + y * n], roomAround = aroundOf(room, n);
  const docks = (w.refineries || []).map((r) => r.dock), rigs = (w.rigs || []).map(rigDock), towns = w.ports || [], ends = rigs.concat(towns);
  const along = (dock) => mooringAt(dock).moor.map((d) => {
    const [dx, dy] = DIR_DELTA[d];
    let [x, y] = dock.berth;
    for (let k = 0; k < LEAD && roomOf(x + dx, y + dy); k++) [x, y] = [x + dx, y + dy];
    return [x, y];
  }).filter(([x, y]) => roomOf(x, y) && (x !== dock.berth[0] || y !== dock.berth[1]));
  const off = (dock) => [channelOf(w, dock, room).at(-1)].filter(([x, y]) => roomOf(x, y));
  /* The lanes from `dock` to each of `ends`. */
  const lanesTo = (dock, ends) => {
    const searched = new Map(), waysOf = (leads) => searched.get(leads) || searched.set(leads, waysFrom(room, n, leads(dock))).get(leads);
    /* The lane to `end`, leaving and coming in by the ends of the ways that `out` and `into` give. */
    const laneTo = (end, out, into) => {
      const ways = waysOf(out), near = into(end).reduce((a, b) => (a && ways.cost(a) <= ways.cost(b) ? a : b), null), tiles = near && ways.to(near);
      if (!tiles) return null;
      const corners = [mooringAt(dock).at, ...legsOf(tiles, roomOf).map(([x, y]) => [x * 16 + 8, y * 16 + 8]), mooringAt(end).at];
      return opened(evenly(rounded(corners, roomAround), LANE_STEP), roomAround);
    };
    return ends.map((end) => {
      let best = null;
      for (const [out, into] of [[along, along], [off, along], [along, off], [off, off]]) {
        const points = laneTo(end, out, into), turn = points && sharpestTurn(points);
        if (points && (!best || turn < best.turn)) best = { points, turn };
        if (best && best.turn <= SHARP) break;
      }
      return best && best.points;
    });
  };
  const crew = rigs.flatMap((rig) => {
    const near = lanesTo(rig, towns).map((points, i) => ({ rig, to: towns[i], points })).filter(({ points }) => points).sort((a, b) => a.points.length - b.points.length);
    return near.slice(0, 1);
  });
  return { oil: { docks, ends, from: docks.map((dock) => lanesTo(dock, ends)) }, crew };
}

/* The most a lane's `points` turn within two tiles, in radians. */
export function sharpestTurn(points) {
  const way = (i) => Math.atan2(points[i + 1][1] - points[i][1], points[i + 1][0] - points[i][0]), over = Math.round(32 / LANE_STEP);
  let most = 0;
  for (let i = 0; i + over + 1 < points.length; i++) {
    const by = way(i + over) - way(i);
    most = Math.max(most, Math.abs(Math.atan2(Math.sin(by), Math.cos(by))));
  }
  return most;
}

/* The ends of the straight legs of a way over `tiles`: each as long as it can be and nowhere
 * with less room round it (roomAt()) than that part of the way has, or than CLEAR, if that is less. */
const CLEAR = 4;
function legsOf(tiles, room) {
  const out = [tiles[0]], rooms = tiles.map((t) => room(...t));
  for (let i = 0; i < tiles.length - 1;) {
    const least = [Math.min(CLEAR, rooms[i])];
    for (let j = i + 1; j < tiles.length; j++) least.push(Math.min(least.at(-1), rooms[j]));
    let far = tiles.length - 1;
    while (far > i + 1 && !clearLeg(tiles[i], tiles[far], room, least[far - i])) far--;
    out.push(tiles[far]);
    i = far;
  }
  return out;
}

/* Does every tile on the straight line from a to b, or within GRAZE of it, in tiles, have `least` room? */
const GRAZE = 0.1;
function clearLeg(a, b, room, least) {
  const dx = b[0] - a[0], dy = b[1] - a[1], steps = 8 * Math.max(Math.abs(dx), Math.abs(dy));
  for (let k = 1; k < steps; k++) {
    const x = a[0] + dx * k / steps, y = a[1] + dy * k / steps;
    for (const i of [-GRAZE, GRAZE]) for (const j of [-GRAZE, GRAZE]) if (room(Math.round(x + i), Math.round(y + j)) < least) return false;
  }
  return true;
}

/* The line through `corners`, each rounded from up to ROUNDING world units before it to as
 * many after, but no more than half way to the next, nor where that is nearer land than the
 * corner and the legs are (roomAround()). */
const ROUNDING = 72, LEAST_ROUNDING = 4, ROUND_STEPS = 16;
function rounded(corners, roomAround) {
  const out = [corners[0]];
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, b, c] = corners.slice(i - 1, i + 2), before = Math.hypot(a[0] - b[0], a[1] - b[1]), after = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const bend = (by) => Array.from({ length: ROUND_STEPS + 1 }, (_, s) => {
      const f = s / ROUND_STEPS, from = (k) => b[k] + (a[k] - b[k]) * by / before, to = (k) => b[k] + (c[k] - b[k]) * by / after;
      return [0, 1].map((k) => from(k) * (1 - f) ** 2 + 2 * b[k] * f * (1 - f) + to(k) * f * f);
    });
    let by = Math.min(ROUNDING, before / 2, after / 2), round = bend(by);
    while (by > LEAST_ROUNDING && round.some((p) => roomAround(...p) < Math.min(2, roomAround(...b)))) {
      by *= 0.75;
      round = bend(by);
    }
    out.push(...round);
  }
  out.push(corners.at(-1));
  return out;
}

/* The routes of world w: { docks, from, oil, crew }, the last two as islandRoutes() has them, and its towns' docks that a ship can sail round the map from, in
 * a ring, and the four routes from each, by side, as { side, to, points }: out by that side, and in
 * again by the other, to dock `to` of the ring (dockBeyond()). `points` go on past the edge, to that
 * dock on the next copy of the map. Each route is the one back from there by the other side, turned round. */
export function routesOf(w) {
  if (w.routes) return w.routes;
  const room = roomAt(w), P = (w.size - 1) * 16, all = (w.ports || []).map((dock) => ({ dock, lanes: lanesFrom(w, dock, room) })).filter(({ lanes }) => lanes.length === DIAG.length);
  const from = all.map(({ lanes }, k) => lanes.map(({ points }, side) => {
    const to = dockBeyond(k, side, all.length), [dx, dy] = DIAG[side], on = all[to].lanes[(side + 2) % 4].points;
    return { side, to, points: points.concat(on.map(([x, y, open]) => [x + dx * P, y + dy * P, open]).reverse().slice(1)) };
  }));
  w.routes = { docks: all.map(({ dock }) => dock), from, ...islandRoutes(w, room) };
  return w.routes;
}

/* Which dock of a ring of `count` a ship from dock k comes to, out by side `side`: NE the next, SW the
 * one before; SE and NW two on and two back, or as NE and SW in a ring of two. So going back undoes it, the order of the sides
 * does not matter, and any way sailed again and again comes home. */
export function dockBeyond(k, side, count) {
  const step = side % 2 && count > 2 ? 2 : 1;
  return wrap(k + (side < 2 ? step : -step), count);
}

/* `points` with how far open the lane is at each, 0 to 1 (inLane()): less in narrow water, for
 * OPENS points round it. */
const OPENS = 12;
function opened(points, roomAround) {
  const about = (list, k, of) => of(list.slice(Math.max(k - OPENS, 0), k + OPENS + 1));
  const open = points.map((p) => clamp((roomAround(...p) - 1) / 2, 0, 1)), least = open.map((_, k) => about(open, k, (l) => Math.min(...l)));
  return points.map((p, k) => [...p, about(least, k, (l) => l.reduce((a, b) => a + b, 0) / l.length)]);
}

/* Points `step` apart along the line through `points`, from its first to its last; the last EASED of them a little
 * more or less, to end there. */
const EASED = 20;
function evenly(points, step) {
  const longs = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1])), all = longs.reduce((a, b) => a + b, 0), count = Math.max(Math.round(all / step), 1), out = [];
  for (let i = 0, k = 0, before = 0; i < count; i++) {
    const d = i * step + (all - count * step) * Math.max(1 - (count - i) / Math.min(EASED, count), 0);
    for (; k < longs.length - 1 && d > before + longs[k]; k++) before += longs[k];
    const f = longs[k] ? clamp((d - before) / longs[k], 0, 1) : 0;
    out.push([0, 1].map((c) => points[k][c] * (1 - f) + points[k + 1][c] * f));
  }
  return [...out, points.at(-1)];
}

/* The point `at` steps along a lane's `points`, and how far open the lane is there (opened()). */
export function alongLane(points, at) {
  const k = clamp(Math.floor(at), 0, points.length - 2), f = clamp(at - k, 0, 1), a = points[k], b = points[k + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/* Where one bound `way` (1 or -1) along a lane's `points` is, `at` steps along it: LANE_ASIDE
 * world units to starboard of its middle, so those bound either way pass port to port; but in the
 * middle up to LANE_OPENS from either end, and out to the side over as far again. */
const LANE_ASIDE = 12.5;
export const LANE_OPENS = 80;
export function inLane(points, at, way) {
  const p = alongLane(points, at), a = alongLane(points, at - 2), b = alongLane(points, at + 2), dx = (b[0] - a[0]) * way, dy = (b[1] - a[1]) * way, long = Math.hypot(dx, dy) || 1;
  const end = Math.min(at, points.length - 1 - at) * LANE_STEP, f = clamp(end / LANE_OPENS - 1, 0, 1), aside = LANE_ASIDE * p[2] * f * f * (3 - 2 * f);
  return [p[0] + dy / long * aside, p[1] - dx / long * aside];
}
