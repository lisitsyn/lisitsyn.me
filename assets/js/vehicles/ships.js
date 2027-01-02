/*
 * Ships sailing the sea (ship_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIR_DELTA } from "../world/map.js";
import { Heap } from "../world/heap.js";
import { routesOf } from "../world/lanes.js";
import { rigDock } from "../world/oilrigs.js";
import { mooringAt } from "../world/ports.js";
import { nextSpeed, speedBeforeTurn } from "./trucks.js";
import { blinkOn, lightSprite, onPose } from "./lights.js";
import { LIVE, REFLECTION, WINDOWS, easeTurn, endOf, facingOf, mayShow, partOf, pixelOf, placer, poseOf, poseSprite, seat, steepness, turnBetween, turnOfDir, wayOf } from "./poses.js";
import { SIGN_TEXT, TEXT_HEIGHT } from "../extras/money.js";
import { EFFECT_WAVES, FLAG_SWELL, FLAG_WAKES, SHOW_CALLS, SHOW_SHIPS, isOn } from "../page/settings.js";
import { vehicleLit } from "../page/daylight.js";
import { VEHICLE_FIELDS } from "../render/shaders/vehicles.js";
import { swellHeight } from "../render/swell.js";
import { followWake, wakeInstances, wakeSpans } from "./wakes.js";
import { camera, nearness, screenOf, seenTurn } from "../world/camera.js";
import { shortWay, wrap } from "../world/wrap.js";

export const shipMethods = {};

/* Oil tankers, cargo ships and ferries of 1985 sail the open sea, each with work to do (attachShips()), from
 * each tile's middle to that of the next along its planned way. One with no way planned
 * sails mostly straight ahead, otherwise turning by at most 45 degrees, and turns back only when cornered. Like the
 * road vehicles (speedBeforeTurn() in trucks.js), it speeds up on a long
 * straight course and slows for a turn, planning SHIP_PLAN tiles ahead. Per ship,
 * a 3D model (shipmodels.js), the OpenGFX views it is modelled on for
 * Direction N..NW as [w, h, xoffs, yoffs]. */
const SHIP_VIEWS = [[[19,39,-8,-15],[56,32,-44,-1],[73,18,-35,-6],[56,33,-5,-2],[19,42,-8,-18],[56,33,-44,-4],[73,18,-37,-7],[56,31,-8,0]],[[19,51,-8,-19],[67,41,-62,-3],[86,22,-42,-9],[67,42,-5,-4],[19,53,-8,-25],[66,42,-60,-4],[86,22,-44,-10],[66,42,-3,-3]],[[16,32,-7,-15],[42,28,-44,2],[52,19,-24,-6],[42,25,2,3],[16,26,-7,-12],[42,25,-45,4],[52,19,-26,-8],[42,28,2,1]]];
/* The passenger ships, by type, whose windows are lit at
 * night (shipWindows()). */
const PASSENGER_SHIPS = [2];
/* A ship swings round to its Direction at TURN_SPEED radians a second, and
 * TURN_HASTE a second faster for each radian it is off it; at anchor, at
 * SWING_SPEED. */
const TURN_SPEED = 0.6, TURN_HASTE = 0.5, SWING_SPEED = Math.PI / 10;
const SHIP_SPEED = 12;               // world units per second, under a tile
const KEEP_COURSE = 0.75;            // chance to sail straight on when it can
/* A ship with another within SHIP_GAP world units ahead of it, inside
 * AHEAD of straight on (the cosine of the angle), stops, waits
 * SHIP_STOP_SECONDS, then turns round and sails back the way it came.
 * Two ships meeting head on both do. One that has turned round HEMMED_IN times without reaching the middle of a
 * tile, with ships either way, sails on through for PASS_TIME, as a ferry does. */
const SHIP_GAP = 24, AHEAD = 0.5, SHIP_STOP_SECONDS = 1.5, HEMMED_IN = 2;

/* Anchorages, where cargo ships wait off a port as real ones do: off
 * each town by the sea, the open sea tile nearest its centre within
 * ANCHORAGE_REACH tiles of its edge with open sea ANCHORAGE_OFFSHORE
 * tiles all round it (isSea()) and room for berths round it, and its
 * berths, the open sea tiles within ANCHORAGE_RADIUS of it on a grid
 * BERTH_SPACING apart and LANE_CLEAR world units or more from the middle of every sea lane (lanes.js),
 * out of the way of the ships there, ANCHORAGE_MIN_BERTHS of them at least; found once
 * per map, by no random numbers. The traders, TRADERS of a ship for each berth, tankers
 * and cargo ships (TRADING_SHIPS), carry goods along the coast from one to another:
 * each books a berth free off another town on the same water before it sails, goes
 * there by a route planned as the ferries' are (ferryRoute()), and within ANCHOR_REACH tiles of
 * it steers for the berth by the shortest turns, slowing to a stop on it. It lies at anchor, loading, for
 * ANCHOR_TIME seconds, swinging a Direction step every SWING_SECONDS to
 * lie as wind and current hold it: its own YAW Direction steps off the
 * wind, picked afresh every YAW_SHIFT seconds, so ships at anchor
 * together lie roughly, not all exactly, the same way; then it sails on, or waits ANCHOR_WAIT
 * seconds more while no berth is free elsewhere.
 * The wind's Direction shifts a step every WIND_SHIFT seconds, one time
 * in two.
 * ANCHORED_AT_START of them lie at anchor at the start, the rest are on their way. At night
 * a ship at anchor shows white anchor lights, steady, instead of its red
 * ones. */
const ANCHORAGE_REACH = 26, ANCHORAGE_OFFSHORE = 5, ANCHORAGE_RADIUS = 4, BERTH_SPACING = 2, ANCHORAGE_MIN_BERTHS = 8, LANE_CLEAR = 40;
const TRADING_SHIPS = 2, TRADERS = 0.7;
const ANCHOR_REACH = 12, ANCHOR_WAIT = 10;
const ANCHOR_TIME = [90, 300], SWING_SECONDS = 2.5, WIND_SHIFT = 40, ANCHORED_AT_START = 0.5;
const YAW = [-2, -1, -1, 0, 1, 1, 2], YAW_SHIFT = [30, 90];
const ANCHOR_LIGHT = [[255, 255, 255], [225, 220, 190]];
/* A ship bound for a berth slows as it nears it: at full speed
 * BERTH_SLOWING world units off, never under BERTH_CREEP a second; it
 * passes those at anchor as close as BERTH_GAP (see SHIP_GAP). */
const BERTH_SLOWING = 40, BERTH_CREEP = 1, BERTH_GAP = 14;

/* Can ships sail on tile (x, y): open sea, and so are the eight tiles
 * round it, so ships keep at least a tile off any land, and off the
 * Swiss roll (swissroll.js) and the oil rigs (oilrigs.js); and within SHIP_REACH tiles of the island,
 * of all the open sea round it, so they stay near it, in view? Worked
 * out once per map, as w.shipWater. */
const SHIP_REACH = 30;
function isSea(w, x, y) {
  const n = w.size - 1, wx = wrap(x, n), wy = wrap(y, n);
  if (!w.shipWater) w.shipWater = shipWater(w);
  return w.shipWater[wx + wy * n] === 1;
}

function shipWater(w) {
  const n = w.size - 1, out = new Uint8Array(n * n);
  function open(x, y) {
    const wx = wrap(x, n), wy = wrap(y, n);
    return w.isSea(wx, wy) && !w.isRoll(wx, wy) && !w.isRig(wx + wy * w.size);
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let clear = nearIsland(w, x, y);
      for (let dy = -1; dy <= 1 && clear; dy++) {
        for (let dx = -1; dx <= 1 && clear; dx++) clear = open(x + dx, y + dy);
      }
      out[x + y * n] = clear ? 1 : 0;
    }
  }
  return out;
}

/* Is tile (x, y), on the map, within SHIP_REACH tiles of the island? */
function nearIsland(w, x, y) {
  const island = w.island;
  if (!island) return true;
  const lo = island.x - SHIP_REACH, hi = island.x + island.size - 1 + SHIP_REACH;
  return x >= lo && y >= lo && x < hi && y < hi;
}

/* Can a ship sail from tile (x, y) in direction d? Cutting a corner
 * diagonally needs open sea on both sides too. */
function canSail(w, x, y, d) {
  const dd = DIR_DELTA[d];
  if (!isSea(w, x + dd[0], y + dd[1])) return false;
  return dd[0] === 0 || dd[1] === 0 || (isSea(w, x + dd[0], y) && isSea(w, x, y + dd[1]));
}

/* The anchorages of world w (see ANCHORAGE_REACH): [{ x, y, berths:
 * [{ x, y, ship }] }], tile coordinates on the map. */
export function findAnchorages(w) {
  const n = w.size - 1, out = [], lanes = nearLanes(w);
  (w.towns || []).forEach((town) => {
    let reach = Math.ceil(Math.sqrt(town.radii[0])) + ANCHORAGE_REACH, best = null;
    for (let y = town.y - reach; y <= town.y + reach; y++) {
      for (let x = town.x - reach; x <= town.x + reach; x++) {
        const d = Math.hypot(x - town.x, y - town.y);
        if (d > reach || (best && d >= best.d) || !offshore(w, x, y)) continue;
        const berths = berthsAround(w, x, y, lanes);
        if (berths.length >= ANCHORAGE_MIN_BERTHS) best = { x, y, d, berths };
      }
    }
    if (!best) return;
    if (out.some((a) => Math.hypot(a.x - wrap(best.x, n), a.y - wrap(best.y, n)) < 2 * ANCHORAGE_RADIUS + BERTH_SPACING)) return;
    out.push({ x: wrap(best.x, n), y: wrap(best.y, n), berths: best.berths.map((b) => ({ x: wrap(b[0], n), y: wrap(b[1], n), ship: null })) });
  });
  return out;
}

/* Whether the open sea reaches ANCHORAGE_OFFSHORE tiles all round
 * (x, y), so an anchorage there lies out in it. */
function offshore(w, x, y) {
  for (let dy = -ANCHORAGE_OFFSHORE; dy <= ANCHORAGE_OFFSHORE; dy++) {
    for (let dx = -ANCHORAGE_OFFSHORE; dx <= ANCHORAGE_OFFSHORE; dx++) if (!isSea(w, x + dx, y + dy)) return false;
  }
  return true;
}

/* Which tiles of the map have their middle within LANE_CLEAR of that of a sea lane, 1 for each. */
function nearLanes(w) {
  const n = w.size - 1, out = new Uint8Array(n * n), { from, oil, crew } = routesOf(w), reach = Math.ceil(LANE_CLEAR / 16);
  [...from.flat(), ...crew].map(({ points }) => points).concat(oil.from.flat().filter(Boolean)).flat().forEach(([px, py]) => {
    const tx = Math.floor(px / 16), ty = Math.floor(py / 16);
    for (let y = ty - reach; y <= ty + reach; y++) {
      for (let x = tx - reach; x <= tx + reach; x++) if (Math.hypot(x * 16 + 8 - px, y * 16 + 8 - py) < LANE_CLEAR) out[wrap(x, n) + wrap(y, n) * n] = 1;
    }
  });
  return out;
}

/* The open sea tiles round (cx, cy) a ship may anchor on (see ANCHORAGE_RADIUS), clear of `lanes` (nearLanes()), as [x, y]. */
function berthsAround(w, cx, cy, lanes) {
  const n = w.size - 1;
  const out = [];
  for (let y = cy - ANCHORAGE_RADIUS; y <= cy + ANCHORAGE_RADIUS; y++) {
    for (let x = cx - ANCHORAGE_RADIUS; x <= cx + ANCHORAGE_RADIUS; x++) {
      if ((x - cx) % BERTH_SPACING || (y - cy) % BERTH_SPACING || Math.hypot(x - cx, y - cy) > ANCHORAGE_RADIUS) continue;
      if (isSea(w, x, y) && !lanes[wrap(x, n) + wrap(y, n) * n]) out.push([x, y]);
    }
  }
  return out;
}

/* From tile a to tile b, across the map's wrap, n tiles a side: [dx, dy]. */
function across(ax, ay, bx, by, n) {
  return [shortWay(bx - ax, n), shortWay(by - ay, n)];
}

/* The direction to leave tile (x, y) by, coming in direction d, for a
 * ship bound for berth b: the one that brings it nearest, turning the
 * least, of those turning 90 degrees at most if any can, and not over a ship at anchor; -1 on the
 * berth; null if none brings it nearer. */
function courseToBerth(w, x, y, d, b) {
  const n = w.size - 1, to = across(x, y, b.x, b.y, n), now = Math.hypot(to[0], to[1]);
  if (!to[0] && !to[1]) return -1;
  const taken = (u, v) => b.off?.berths.some((c) => c !== b && c.ship?.anchored > 0 && c.x === wrap(u, n) && c.y === wrap(v, n));
  let best = null;
  for (let wide = 0; wide < 2 && best === null; wide++) {
    for (let turn = 0; turn <= 4; turn++) {
      if (!wide && turn > 2) break;
      [(d + turn) % 8, (d + 8 - turn) % 8].forEach((c) => {
        if (!canSail(w, x, y, c)) return;
        const dd = DIR_DELTA[c], left = Math.hypot(to[0] - dd[0], to[1] - dd[1]);
        if (taken(x + dd[0], y + dd[1])) return;
        if (left < now - 0.5 && (best === null || left < best.left - 1e-9)) best = { d: c, left };
      });
    }
  }
  return best && best.d;
}

/* Move ship k off the map's edge to the same place on the map. */
export function wrapShip(w, k) {
  const n = w.size - 1, kx = Math.floor(k.tx / n) * n, ky = Math.floor(k.ty / n) * n;
  k.tx -= kx;
  k.ty -= ky;
  k.x -= kx * 16;
  k.y -= ky * 16;
}

/* The direction to leave tile (x, y) by, coming in direction d. */
function nextCourse(w, x, y, d) {
  if (Math.random() < KEEP_COURSE && canSail(w, x, y, d)) return d;
  for (let turn = 1; turn <= 4; turn++) {
    const ways = [(d + turn) % 8, (d + 8 - turn) % 8].filter((n) => canSail(w, x, y, n));
    if (turn === 1 && canSail(w, x, y, d)) ways.push(d);
    if (ways.length) return ways[Math.floor(Math.random() * ways.length)];
  }
  return -1;
}

/* Passenger ships, the ferries (FERRIES), sail from port to port (ports.js)
 * where a map has two or more: one fewer than there are ports, so one is
 * always free to sail to, starting moored, one at each port but the last.
 * A ferry lies at its berth, the tile beyond the pier's end, along the
 * shore, for DOCK_TIME seconds (from, to), drawn in a little
 * from the tile's middle, towards the pier (mooringAt() in ports.js); then it sails for another
 * port that no ferry lies at or is bound for, by a route planned over the
 * sea (ferryRoute()), slowing as it nears the berth as ships do for
 * theirs at an anchorage. Without two ports there are none. */
const FERRIES = 2, DOCK_TIME = [25, 50], DOCK_WAIT = 8, MOOR_SPEED = 3;
/* A ferry does not turn back for a ship in its way, which would lose it
 * its route, and two ferries meeting in a narrow channel would only meet
 * again: it waits FERRY_PATIENCE seconds for the way to clear, then sails
 * on through for PASS_TIME seconds, as OpenTTD's ships pass through each
 * other. */
const FERRY_PATIENCE = 4, PASS_TIME = 6;

/* Oil tankers, TANKERS, carry the rigs' oil (oilrigs.js) to the
 * refineries' docks (refineries.js) just as the ferries sail from port to
 * port, one more of them than there are refineries: each lies LOAD_TIME
 * seconds beside a rig, or at a refinery's dock, then sails for one of
 * the other kind that no tanker lies at or is bound for. `oil` tells
 * these from the other ships of their type. */
const TANKERS = 0, LOAD_TIME = [45, 80];

/* A ferry's route keeps to the sea, but for the piers, as near the island
 * as ships keep (SHIP_REACH); off the open sea that other ships keep to
 * (isSea()), only to come and go from a port, each tile costing
 * NEAR_LAND more. It turns by 45 degrees a tile at most, each turn costing
 * TURN_COST, but where it cannot, by 90 at TURN_SHARP, and arrives along
 * the shore. The search gives up after ROUTE_STATES states. */
const NEAR_LAND = 2, TURN_COST = 0.3, TURN_SHARP = 4, ROUTE_STATES = 400000;
/* The search aims ROUTE_GREED times as hard for the berth as A* would:
 * a route at most that much dearer than the best, in a fraction of the
 * time. */
const ROUTE_GREED = 1.2;
/* How far a step in each direction goes, in tiles. */
const STEP = DIR_DELTA.map((dd) => Math.hypot(dd[0], dd[1]));

/* Can a ferry be on tile (x, y), across the map's wrap? Worked out once
 * per map, as w.ferryWater. */
function ferryWater(w, x, y) {
  const n = w.size - 1;
  if (!w.ferryWater) {
    w.ferryWater = new Uint8Array(n * n);
    for (let v = 0; v < n; v++) {
      for (let u = 0; u < n; u++) w.ferryWater[u + v * n] = w.isSea(u, v) && !w.isRoll(u, v) && !w.isPier(u + v * w.size) && !w.isRig(u + v * w.size) && nearIsland(w, u, v) ? 1 : 0;
    }
  }
  return w.ferryWater[wrap(x, n) + wrap(y, n) * n] === 1;
}

/* Can a ferry sail from tile (x, y) in direction d (see canSail())? */
function canFerry(w, x, y, d) {
  const dd = DIR_DELTA[d];
  if (!ferryWater(w, x + dd[0], y + dd[1])) return false;
  return dd[0] === 0 || dd[1] === 0 || (ferryWater(w, x + dd[0], y) && ferryWater(w, x, y + dd[1]));
}

/* The courses a ferry sailing into tile (x, y) in direction d leaves
 * each tile middle by, the first that one's, to arrive on `port`'s berth
 * along the shore (port.moor); [] already there so; null if it cannot.
 * A* over (tile, direction), the map's wrap and all. */
export function ferryRoute(w, x, y, d, port) {
  const n = w.size - 1, bx = port.berth[0], by = port.berth[1];
  if (wrap(x, n) === bx && wrap(y, n) === by && port.moor.includes(d)) return [];
  /* The search's state, kept per map: cost and where from per (tile,
   * direction), valid in the round they were set. */
  const search = w.ferrySearch || (w.ferrySearch = { cost: new Float64Array(n * n * 8), from: new Int32Array(n * n * 8), seen: new Int32Array(n * n * 8), done: new Int32Array(n * n * 8), round: 0 });
  const { cost, from, seen, done } = search, round = ++search.round, heap = new Heap();
  /* What is left at least: the cost to the berth by tiles, turning as
   * it likes (berthCosts()). */
  const field = berthCosts(w, port), guess = (tx, ty) => field[tx + ty * n];
  if (guess(wrap(x, n), wrap(y, n)) === Infinity) return null;
  const start = (wrap(x, n) + wrap(y, n) * n) * 8 + d;
  cost[start] = 0;
  seen[start] = round;
  heap.push(guess(x, y), start);
  let goal = -1;
  for (let states = 0; heap.size && states < ROUTE_STATES; states++) {
    if (goal >= 0 && heap.prios[0] >= cost[goal]) break;
    const k = heap.pop();
    if (done[k] === round) continue;
    done[k] = round;
    const dir = k % 8, t = (k - dir) / 8, tx = t % n, ty = (t - tx) / n, c = cost[k];
    for (let turn = -2; turn <= 2; turn++) {
      const e = (dir + turn + 8) % 8;
      if (!canFerry(w, tx, ty, e)) continue;
      const dd = DIR_DELTA[e], nx = wrap(tx + dd[0], n), ny = wrap(ty + dd[1], n), nk = (nx + ny * n) * 8 + e;
      const nc = c + Math.hypot(dd[0], dd[1]) + (isSea(w, nx, ny) ? 0 : NEAR_LAND) + (turn === 0 ? 0 : Math.abs(turn) === 1 ? TURN_COST : TURN_SHARP);
      if (guess(nx, ny) === Infinity || (seen[nk] === round && cost[nk] <= nc)) continue;
      seen[nk] = round;
      cost[nk] = nc;
      from[nk] = k;
      if (nx === bx && ny === by && port.moor.includes(e)) {
        if (goal < 0 || nc < cost[goal]) goal = nk;
        continue;
      }
      heap.push(nc + ROUTE_GREED * guess(nx, ny), nk);
    }
  }
  if (goal < 0) return null;
  const out = [];
  for (let k = goal; k !== start; k = from[k]) out.unshift(k % 8);
  return out;
}

/* The least a ferry's route from each tile to `port`'s berth can cost,
 * as ferryRoute() counts it but for the turns, per tile of the map;
 * Infinity where it cannot get there. Dijkstra back from the berth, once
 * a port. */
function berthCosts(w, port) {
  if (port.costs) return port.costs;
  const n = w.size - 1, out = new Float64Array(n * n).fill(Infinity), heap = new Heap(), b = port.berth[0] + port.berth[1] * n;
  ferryWater(w, 0, 0);
  if (!w.shipWater) w.shipWater = shipWater(w);
  const water = w.ferryWater, open = w.shipWater;
  out[b] = 0;
  heap.push(0, b);
  while (heap.size) {
    const c = heap.prios[0], t = heap.pop();
    if (c > out[t]) continue;
    const tx = t % n, ty = (t - tx) / n, here = c + (open[t] ? 0 : NEAR_LAND);
    for (let e = 0; e < 8; e++) {
      /* From the tile behind, sailing e into this one: canFerry(). */
      const dd = DIR_DELTA[e], ux = wrap(tx - dd[0], n), uy = wrap(ty - dd[1], n), u = ux + uy * n;
      if (!water[u] || (dd[0] && dd[1] && (!water[tx + uy * n] || !water[ux + ty * n]))) continue;
      const uc = here + STEP[e];
      if (uc >= out[u]) continue;
      out[u] = uc;
      heap.push(uc, u);
    }
  }
  port.costs = out;
  return out;
}

/* The ports of world w for the ferries, any of them to any other. */
function ferryPorts(w) {
  return callingPorts(w, w.ports || [], () => true);
}

/* The refineries' docks and the oil rigs, for the tankers, from one kind
 * to the other. */
function oilPorts(w) {
  const docks = (w.refineries || []).map((r) => r.dock);
  return callingPorts(w, docks.concat((w.rigs || []).map(rigDock)), (p, q) => !p.rig !== !q.rig);
}

/* `list` as ports to call at: each as ports.js has it, with the
 * directions a ship lies along the shore at its berth, `moor`, where in
 * the world it lies, `at`, the ship lying there, `ship`, or bound there,
 * `coming`, and the ports a ship can sail to from it, `others`: those
 * `joined` allows on the same water, which the Swiss roll may cut in two. */
function callingPorts(w, list, joined) {
  const ports = list.map((p) => {
    return { ...p, ...mooringAt(p), ship: null, coming: null };
  });
  const n = w.size - 1, water = waters(w);
  ports.forEach((p) => {
    p.water = water[p.berth[0] + p.berth[1] * n];
  });
  ports.forEach((p) => {
    p.others = ports.filter((q) => q !== p && q.water && q.water === p.water && joined(p, q));
  });
  return ports;
}

/* Which water each tile of the map is on, for ferries: the same number
 * where a ferry can sail from one to the other (canFerry() cuts a corner
 * only between two tiles it can be on, so sailing straight joins them
 * all), from 1; 0 where it cannot be. Worked out once per map. */
function waters(w) {
  if (w.ferryWaters) return w.ferryWaters;
  ferryWater(w, 0, 0);
  const n = w.size - 1, water = w.ferryWater, out = new Int32Array(n * n), queue = [];
  let count = 0;
  for (let t = 0; t < n * n; t++) {
    if (!water[t] || out[t]) continue;
    out[t] = ++count;
    queue.length = 0;
    queue.push(t);
    for (let q = 0; q < queue.length; q++) {
      const u = queue[q], ux = u % n, uy = (u - ux) / n;
      [(ux + 1) % n + uy * n, (ux + n - 1) % n + uy * n, ux + ((uy + 1) % n) * n, ux + ((uy + n - 1) % n) * n].forEach((v) => {
        if (water[v] && !out[v]) {
          out[v] = count;
          queue.push(v);
        }
      });
    }
  }
  w.ferryWaters = out;
  return out;
}

/* Ferry k lies at `port` for DOCK_TIME, or tanker k for LOAD_TIME, facing along the shore. */
export function moor(k, port, dir) {
  port.ship = k;
  port.coming = null;
  k.port = port;
  const time = k.oil ? LOAD_TIME : DOCK_TIME;
  k.docked = time[0] + Math.random() * (time[1] - time[0]);
  k.dir = dir;
  k.speed = 0;
  k.plan = [];
  k.route = null;
}

/* Ferry or tanker k, at its berth, for dt seconds: drawing in to it, then off for
 * another port, if one is free and it can get there; else it waits
 * DOCK_WAIT seconds more. */
function lieAtPort(w, k, dt) {
  const port = k.port, [ax, ay] = port.at, gx = ax - k.x, gy = ay - k.y, gap = Math.hypot(gx, gy), step = Math.min(gap, MOOR_SPEED * dt);
  if (gap > 0) {
    k.x += gx / gap * step;
    k.y += gy / gap * step;
  }
  k.docked -= dt;
  if (k.docked > 0) return;
  const free = port.others.filter((p) => !p.ship && !p.coming);
  while (free.length) {
    if (sailFor(w, k, free.splice(Math.floor(Math.random() * free.length), 1)[0])) {
      port.ship = null;
      return;
    }
  }
  k.docked = DOCK_WAIT;
}

/* Ferry or tanker k, at a tile's middle, sets off for `port` if it can get there:
 * its course from here the first of its route. One lying at a berth
 * swings round first if that way is shorter, or the only way out. */
function sailFor(w, k, port) {
  if (k.oil && k.port?.ship === k && oilLane(w, k, port)) return true;
  const length = (r) => (r && r.length ? r.length : Infinity);
  let route = ferryRoute(w, k.tx, k.ty, k.dir, port);
  if (k.docked > 0 || k.port?.ship === k) {
    const back = ferryRoute(w, k.tx, k.ty, (k.dir + 4) % 8, port);
    /* Swung round before it is seen to leave: there is no room to at the berth. */
    if (length(back) < length(route)) {
      route = back;
      k.facing = undefined;
    }
  }
  if (!route || !route.length) return false;
  port.coming = k;
  k.port = port;
  k.docked = 0;
  k.dir = route.shift();
  k.route = route;
  k.plan = [];
  return true;
}

/* Tanker k, at its berth, sets off for `port` by their lane (routesOf() in lanes.js), if there is one: along
 * it `bound` 1 or -1, `at` steps from its start (sailLane() in liners.js). */
function oilLane(w, k, port) {
  const { docks, ends, from } = routesOf(w).oil, [dock, rig] = k.port.rig ? [port, k.port] : [k.port, port], index = (list, p) => list.findIndex((q) => q.x === p.x && q.y === p.y);
  const lane = from[index(docks, dock)]?.[index(ends, rig)];
  if (!lane) return false;
  const bound = k.port.rig ? -1 : 1;
  Object.assign(k, { lane, bound, at: bound > 0 ? 0 : lane.length - 1, leaving: true, docked: 0, port });
  port.coming = k;
  return true;
}

/* A ferry or tanker that is bound nowhere, at a tile's middle, now and
 * then (FERRY_CHANCE) makes for the nearest port free of `ports`, its
 * kind's; returns whether it did. */
const FERRY_CHANCE = 0.1;
function maybeSail(w, k, ports) {
  if ((k.type !== FERRIES && !k.oil) || k.port || ports.length < 2 || Math.random() >= FERRY_CHANCE) return false;
  const n = w.size - 1, far = (p) => Math.hypot(...across(k.tx, k.ty, p.berth[0], p.berth[1], n));
  const here = waters(w)[k.tx + k.ty * n];
  const free = ports.filter((p) => !p.ship && !p.coming && p.water === here).sort((a, b) => far(a) - far(b));
  return free.length > 0 && sailFor(w, k, free[0]);
}

/* Every ship has work: the ferries, the tankers that carry oil and the traders, and those on the sea lanes (liners.js). */
shipMethods.attachShips = function () {
  this.ships = [];
  this.shipWind = Math.floor(Math.random() * 8);
  this.placeFerries();
  this.placeTankers();
  this.placeTraders();
  this.updateMode();
};

/* The traders, at anchor or anywhere on their way. */
shipMethods.placeTraders = function () {
  const w = this.world, n = w.size - 1;
  this.anchorages = tradingPosts(w, findAnchorages(w));
  const berths = this.anchorages.filter((a) => a.others.length).flatMap((a) => a.berths), count = Math.floor(berths.length * TRADERS);
  for (let i = 0; i < count; i++) {
    const free = berths.filter((b) => !b.ship), b = free[Math.floor(Math.random() * free.length)];
    const k = { type: Math.floor(Math.random() * TRADING_SHIPS), tx: b.x, ty: b.y, x: b.x * 16 + 8, y: b.y * 16 + 8, dir: this.shipWind, blink: Math.random(), berth: b };
    this.ships.push(k);
    b.ship = k;
    dropAnchor(k);
    k.anchored *= Math.random();
    if (Math.random() < ANCHORED_AT_START || !sailToTrade(w, k)) {
      lieAtAnchor(w, k, 0, this.shipWind);
      k.dir = (this.shipWind + k.yaw + 8) % 8;
      continue;
    }
    /* Some of the way there already. */
    for (let left = Math.floor(Math.random() * k.route.length * 0.8); left > 0; left--) {
      k.tx = wrap(k.tx + DIR_DELTA[k.dir][0], n);
      k.ty = wrap(k.ty + DIR_DELTA[k.dir][1], n);
      k.dir = k.route.shift();
    }
    k.x = k.tx * 16 + 8;
    k.y = k.ty * 16 + 8;
  }
};

/* `anchorages`, each with what ferryRoute() needs to plan a way to its middle, `port`, and the `others`
 * on the same water. */
function tradingPosts(w, anchorages) {
  const water = waters(w), on = (a) => water[a.x + a.y * (w.size - 1)];
  anchorages.forEach((a) => {
    a.port = { berth: [a.x, a.y], moor: [0, 1, 2, 3, 4, 5, 6, 7] };
    a.others = anchorages.filter((b) => b !== a && on(b) && on(b) === on(a));
    a.berths.forEach((b) => { b.off = a; });
  });
  return anchorages;
}

/* Trader k, at anchor, sets off for a berth it books at another anchorage (k.goal), if one is free that
 * it can get to. */
function sailToTrade(w, k) {
  const free = (k.berth.off?.others || []).filter((a) => a.berths.some((b) => !b.ship));
  while (free.length) {
    const a = free.splice(Math.floor(Math.random() * free.length), 1)[0], route = ferryRoute(w, k.tx, k.ty, k.dir, a.port);
    if (!route || !route.length) continue;
    const open = a.berths.filter((b) => !b.ship), goal = open[Math.floor(Math.random() * open.length)];
    k.berth.ship = null;
    goal.ship = k;
    Object.assign(k, { berth: null, goal, dir: route.shift(), route, plan: [], anchored: 0 });
    return true;
  }
  return false;
}

/* Ferries, on each water with ports, one fewer than its ports, lying at
 * all of them but the last, their first sailings spread over DOCK_TIME. */
shipMethods.placeFerries = function () {
  this.ports = ferryPorts(this.world);
  const homes = this.ports.filter((p) => p.others.some((q) => this.ports.indexOf(q) > this.ports.indexOf(p)));
  homes.forEach((port) => {
    const k = { type: FERRIES, tx: port.berth[0], ty: port.berth[1], x: port.at[0], y: port.at[1], blink: Math.random() };
    this.ships.push(k);
    moor(k, port, port.moor[Math.floor(Math.random() * 2)]);
    k.docked *= Math.random();
  });
};

/* The tankers that carry oil (TANKERS): one lying at each refinery's dock, and one at a rig. */
shipMethods.placeTankers = function () {
  this.oilPorts = oilPorts(this.world);
  const joined = this.oilPorts.filter((p) => p.others.length), docks = joined.filter((p) => !p.rig), rigs = joined.filter((p) => p.rig);
  if (!docks.length) return;
  docks.concat(rigs[Math.floor(Math.random() * rigs.length)]).forEach((port) => {
    const k = { type: TANKERS, oil: true, tx: port.berth[0], ty: port.berth[1], x: port.at[0], y: port.at[1], blink: Math.random() };
    this.ships.push(k);
    moor(k, port, port.moor[Math.floor(Math.random() * 2)]);
    k.docked *= Math.random();
  });
};

/* How far to port of ship k, in world units, ship j, [dx, dy] from it, is to pass it, less than 0 to
 * starboard, if it comes the other way, within ONCOMING (a cosine) of straight at it; or null if
 * it does not, or lies still. At least CLEAR to either side they pass clear of each other. */
const ONCOMING = -0.5;
export const CLEAR = 9;
export function portOf(k, j, dx, dy) {
  if (j.anchored > 0 || j.docked > 0) return null;
  const [ax, ay] = wayOf(facingOf(k)), [bx, by] = wayOf(facingOf(j));
  return ax * bx + ay * by < ONCOMING ? dy * ax - dx * ay : null;
}

/* A ship sails from the middle of tile (tx, ty) to the middle of the next
 * tile in direction `dir`, then picks its next course there. */
/* Is another of `ships` close ahead of ship k (see SHIP_GAP)? Positions
 * are compared across the map's wrap, `period` world units, and `more` is how much further
 * ahead than SHIP_GAP it may be. One coming the other way is not in
 * the way if it passes clear (portOf()), nor if either is on a lane, as that one makes way as it sails (makeWay() in liners.js). */
export function blocked(ships, k, period, more = 0) {
  const dd = DIR_DELTA[k.dir], dl = Math.hypot(dd[0], dd[1]);
  return ships.some((j) => {
    if (j === k || j.dir < 0) return false;
    const dx = shortWay(j.x - k.x, period), dy = shortWay(j.y - k.y, period), d = Math.hypot(dx, dy), gap = k.berth && j.anchored > 0 ? BERTH_GAP : SHIP_GAP;
    if (d >= gap + more || (dx * dd[0] + dy * dd[1]) / dl <= AHEAD * d) return false;
    const port = portOf(k, j, dx, dy);
    return port === null || (!k.lane && !j.lane && Math.abs(port) < CLEAR);
  });
}

/* Ship k turns round, to sail back to the middle of the tile it left,
 * pulling away from a standstill and planning its course afresh. */
function turnBack(w, k) {
  const dd = DIR_DELTA[k.dir];
  k.tx += dd[0];
  k.ty += dd[1];
  k.dir = (k.dir + 4) % 8;
  k.plan = [];
  k.route = null;
  k.speed = 0;
  wrapShip(w, k);
}

/* Fill ship k's `plan` with the courses it will leave the next SHIP_PLAN
 * tile middles by (nextCourse()), the first the one it is sailing to;
 * planning stops at one with no way on (-1). */
const SHIP_PLAN = 5;
function planCourse(w, k) {
  let plan = k.plan || (k.plan = []), x = k.tx, y = k.ty, d = k.dir;
  for (let i = 0; i < plan.length && d >= 0; i++) {
    x += DIR_DELTA[d][0];
    y += DIR_DELTA[d][1];
    d = plan[i];
  }
  /* A ferry bound for a port, with its way there planned afresh where it
   * was lost (turnBack()); given up if it cannot get there. */
  if (k.port && !k.route && !plan.length && d >= 0) {
    k.route = ferryRoute(w, x + DIR_DELTA[d][0], y + DIR_DELTA[d][1], d, k.port);
    if (!k.route) {
      k.port.coming = null;
      k.port = null;
    }
  }
  while (plan.length < SHIP_PLAN && d >= 0) {
    x += DIR_DELTA[d][0];
    y += DIR_DELTA[d][1];
    /* A trader's way is planned afresh where it was lost, or has come to its end short of the berth. */
    if (k.goal && !k.berth && !k.route?.length) k.route = ferryRoute(w, x, y, d, k.goal.off.port);
    if (k.route && !(k.goal && !k.route.length)) {
      d = k.route.length ? k.route.shift() : -1;
    } else if (k.berth) {
      const c = courseToBerth(w, x, y, d, k.berth);
      /* No nearer from there: round again. */
      if (c === null) {
        k.berth = null;
        d = nextCourse(w, x, y, d);
      } else d = c;
    } else d = nextCourse(w, x, y, d);
    plan.push(d);
  }
}

/* At a tile's middle: trader k steers for the berth it has booked, once within ANCHOR_REACH of it and able to. */
function maybeAnchor(w, k) {
  if (!k.goal || k.berth) return;
  if (Math.hypot(...across(k.tx, k.ty, k.goal.x, k.goal.y, w.size - 1)) > ANCHOR_REACH || !reaches(w, k, k.goal)) return;
  k.berth = k.goal;
  k.route = null;
  /* The course to leave this tile by; the rest planCourse() plans from the next one on. */
  const c = courseToBerth(w, k.tx, k.ty, k.dir, k.berth);
  if (c === -1) dropAnchor(k);
  else k.plan = [c];
}

/* Whether ship k, at a tile's middle, can steer to berth b
 * (courseToBerth()), its way clear of land. */
function reaches(w, k, b) {
  let x = k.tx, y = k.ty, d = k.dir;
  for (let i = 0; i <= 2 * ANCHOR_REACH; i++) {
    const c = courseToBerth(w, x, y, d, b);
    if (c === -1) return true;
    if (c === null) return false;
    x += DIR_DELTA[c][0];
    y += DIR_DELTA[c][1];
    d = c;
  }
  return false;
}

/* Ship k drops anchor on its berth, for ANCHOR_TIME seconds. */
function dropAnchor(k) {
  k.anchored = ANCHOR_TIME[0] + Math.random() * (ANCHOR_TIME[1] - ANCHOR_TIME[0]);
  k.speed = 0;
  k.plan = [];
  k.goal = null;
  k.swing = 0;
  k.yawFor = 0;
}

/* Trader k, at anchor, for dt seconds: swinging to lie as the wind holds it (YAW), then
 * weighing anchor and sailing for another berth (sailToTrade()). */
function lieAtAnchor(w, k, dt, wind) {
  k.yawFor -= dt;
  if (k.yawFor <= 0) {
    k.yaw = YAW[Math.floor(Math.random() * YAW.length)];
    k.yawFor = YAW_SHIFT[0] + Math.random() * (YAW_SHIFT[1] - YAW_SHIFT[0]);
  }
  const to = (wind + k.yaw + 8) % 8;
  k.swing += dt;
  if (k.dir !== to && k.swing >= SWING_SECONDS) {
    k.swing = 0;
    k.dir = (k.dir + ((to - k.dir + 8) % 8 <= 4 ? 1 : 7)) % 8;
  }
  k.anchored -= dt;
  if (k.anchored > 0) return;
  if (!sailToTrade(w, k)) k.anchored = ANCHOR_WAIT;
}

/* How far ship k sails straight on before its next turn, in world units,
 * at most to the end of its plan. */
function straightAhead(w, k) {
  planCourse(w, k);
  const dd = DIR_DELTA[k.dir], step = 16 * Math.hypot(dd[0], dd[1]);
  let d = Math.hypot((k.tx + dd[0]) * 16 + 8 - k.x, (k.ty + dd[1]) * 16 + 8 - k.y);
  for (let i = 0; i < k.plan.length && k.plan[i] === k.dir; i++) d += step;
  return d;
}

/* Turn ship k, as it is drawn, towards its Direction for dt seconds. */
function face(k, dt) {
  const to = turnOfDir(k.dir), off = k.facing === undefined ? 0 : Math.abs(turnBetween(k.facing, to));
  k.facing = easeTurn(k.facing, to, (k.anchored > 0 ? SWING_SPEED : TURN_SPEED + TURN_HASTE * off) * dt);
}

shipMethods.updateShips = function (dt) {
  const w = this.world, ships = this.ships, period = (w.size - 1) * 16;
  this.shipTime = (this.shipTime || 0) + dt;
  /* The wind the ships at anchor face. */
  if (this.shipWind === undefined) this.shipWind = Math.floor(Math.random() * 8);
  this.windAge = (this.windAge || 0) + dt;
  if (this.windAge >= WIND_SHIFT) {
    this.windAge = 0;
    if (Math.random() < 0.5) this.shipWind = (this.shipWind + (Math.random() < 0.5 ? 1 : 7)) % 8;
  }
  const wind = this.shipWind;
  this.ships.forEach((k) => {
    if (k.dir < 0) return;
    /* One on a sea lane (liners.js). */
    if (k.lane) return this.sailLiner(k, dt);
    face(k, dt);
    if (k.anchored > 0) return lieAtAnchor(w, k, dt, wind);
    if (k.port && k.port.ship === k) return lieAtPort(w, k, dt);
    /* Stopped for a ship ahead: wait, then turn round; one bound
     * for a port or a berth waits longer, then sails on through (FERRY_PATIENCE). */
    if (k.stopped > 0) {
      k.stopped -= dt;
      if (k.stopped <= 0 && (k.port || k.goal || k.turned >= HEMMED_IN)) {
        k.passing = PASS_TIME;
        k.turned = 0;
      } else if (k.stopped <= 0) {
        turnBack(w, k);
        k.turned = (k.turned || 0) + 1;
      }
      return;
    }
    if (k.passing > 0) k.passing -= dt;
    else if (blocked(ships, k, period)) {
      k.stopped = k.port || k.goal ? FERRY_PATIENCE : SHIP_STOP_SECONDS;
      return;
    }
    let want = speedBeforeTurn(straightAhead(w, k), SHIP_SPEED);
    /* Bound for a berth, or for a port's: slowing to a stop on it over BERTH_SLOWING. */
    const berth = k.berth || (k.port && { x: k.port.berth[0], y: k.port.berth[1] });
    if (berth) {
      const to = across(k.x / 16 - 0.5, k.y / 16 - 0.5, berth.x, berth.y, w.size - 1);
      want = Math.min(want, Math.max(BERTH_CREEP, SHIP_SPEED * Math.hypot(to[0], to[1]) * 16 / BERTH_SLOWING));
    }
    if (k.speed === undefined) k.speed = Math.min(SHIP_SPEED, want);
    k.speed = nextSpeed(k.speed, want, SHIP_SPEED, dt);
    let left = k.speed * dt;
    while (left > 0 && k.dir >= 0) {
      const dd = DIR_DELTA[k.dir];
      const gx = (k.tx + dd[0]) * 16 + 8, gy = (k.ty + dd[1]) * 16 + 8;
      const dx = gx - k.x, dy = gy - k.y, dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= left) {
        k.x = gx;
        k.y = gy;
        k.tx += dd[0];
        k.ty += dd[1];
        wrapShip(w, k);
        left -= dist;
        if (k.berth && k.tx === k.berth.x && k.ty === k.berth.y) {
          dropAnchor(k);
          break;
        }
        if (k.port && k.tx === k.port.berth[0] && k.ty === k.port.berth[1] && k.port.moor.includes(k.dir)) {
          moor(k, k.port, k.dir);
          break;
        }
        if (maybeSail(w, k, (k.oil ? this.oilPorts : this.ports) || [])) continue;
        k.turned = 0;
        maybeAnchor(w, k);
        if (k.anchored > 0) break;
        /* planCourse() plans from the next middle on, so not here. */
        k.dir = k.plan.length ? k.plan.shift() : nextCourse(w, k.tx, k.ty, k.dir);
      } else {
        k.x += dx / dist * left;
        k.y += dy / dist * left;
        left = 0;
      }
    }
  });
  hail(this, dt, period);
  this.ships.forEach((k) => { followWake(k, dt, period); });
};

/* Two ships under way that come within HAIL_RANGE world units of each other,
 * nearing and not both going much the same way (HAIL_SAME, the cosine between their
 * courses), greet each other with a short blast of the horn: one, and
 * ANSWER_SECONDS later the other. They do not again until they have been
 * HAIL_OVER apart, and no ship sounds its horn twice in HORN_REST seconds.
 * One short blast means "I am turning to starboard": meeting head on,
 * each within HEAD_ON (a cosine) of straight ahead of the other, they do
 * if they can, as the rule of the road has it, and pass port to port.
 * One bound for a berth or a port keeps to its way there. */
const HAIL_RANGE = 80, HAIL_OVER = 130, HAIL_SAME = 0.5, HEAD_ON = 0.9, ANSWER_SECONDS = 1.3, HORN_REST = 20;

function underWay(k) {
  return k.dir >= 0 && !(k.anchored > 0) && !(k.docked > 0) && !(k.stopped > 0) && !(k.port && k.port.ship === k);
}

/* Ship k is to leave the next tile's middle a step to starboard, if there is sea there, a trader with its way planned on from there. */
function giveWay(w, k) {
  if (k.berth || k.port || k.lane) return;
  const dd = DIR_DELTA[k.dir], right = (k.dir + 1) % 8;
  const x = k.tx + dd[0], y = k.ty + dd[1];
  if (!canSail(w, x, y, right)) return;
  if (k.goal) {
    const route = ferryRoute(w, x + DIR_DELTA[right][0], y + DIR_DELTA[right][1], right, k.goal.off.port);
    if (!route) return;
    k.route = route;
  }
  k.plan = [right];
}

function hail(view, dt, period) {
  const ships = view.ships, now = view.shipTime;
  ships.forEach((a, i) => {
    for (let j = i + 1; j < ships.length; j++) {
      const b = ships[j], known = a.met?.has(b);
      const dx = shortWay(b.x - a.x, period), dy = shortWay(b.y - a.y, period), d = Math.hypot(dx, dy);
      if (known && d > HAIL_OVER) a.met.delete(b);
      if (known || d > HAIL_RANGE || d < 1e-6 || !underWay(a) || !underWay(b)) continue;
      const p = DIR_DELTA[a.dir], q = DIR_DELTA[b.dir], pl = Math.hypot(p[0], p[1]), ql = Math.hypot(q[0], q[1]);
      const aheadA = (dx * p[0] + dy * p[1]) / (d * pl), aheadB = -(dx * q[0] + dy * q[1]) / (d * ql);
      if (aheadA + aheadB <= 0 || (p[0] * q[0] + p[1] * q[1]) / (pl * ql) > HAIL_SAME) continue;
      (a.met || (a.met = new Set())).add(b);
      if (aheadA > HEAD_ON && aheadB > HEAD_ON) [a, b].forEach((k) => { giveWay(view.world, k); });
      [a, b].forEach((k, answer) => {
        if (k.tootIn === undefined && now - (k.tooted ?? -Infinity) >= HORN_REST) k.tootIn = answer * ANSWER_SECONDS;
      });
    }
  });
  ships.forEach((k) => {
    if (k.tootIn === undefined) return;
    k.tootIn -= dt;
    if (k.tootIn > 0) return;
    k.tootIn = undefined;
    k.tooted = now;
    if (view.texts) view.toot(k);
  });
}

/* Ship k sounds its horn: "TOOT" rises from it, where it can be read. */
shipMethods.toot = function (k) {
  if (!isOn(SHOW_SHIPS) || !isOn(SHOW_CALLS)) return;
  const turn = seenTurn(facingOf(k)), off = seatOf(k.type, turn), top = placer(poseOf("ship", k.type, turn))(HORNS[k.type]);
  /* The horn, in screen pixels from the map origin at 1x. */
  const at = screenOf(k.x, k.y), u = at[0] + off[0] * camera.zoom + top[0], v = at[1] + off[1] * camera.zoom - top[1];
  if (this.textPointShows([u, v])) this.addTextAt([u, v - TEXT_HEIGHT], "TOOT", SIGN_TEXT, -1);
};

/* OpenGFX puts a ship's position at its stern, the hull reaching out
 * ahead, so turning swung it round there and its middle jumped some 20
 * pixels at each turn. Ships are drawn with their middle on their position
 * instead, so a turn turns them where they are; raised by the middle of
 * all its views' offsets on average, so they sit as high as before. */
const seatOf = seat("ship", 0, SHIP_VIEWS.map((views) => {
  const rise = views.reduce((sum, v) => sum + v[3] + v[1] / 2, 0) / views.length;
  return views.map((v) => [v[0], v[1], -v[0] / 2, rise - v[1] / 2]);
}), true);

/* How ship k rides the swell (render/swell.js), as { z, pitch, roll }: up
 * and down with the mean of it under the hull, and leaning with the water
 * from stern to bow and from side to side, HALF_BEAM each way, RIDE of the
 * way, as a hull that long is slow to. Level where the sea is still:
 * without a GPU, or with the waves off. */
const HALF_BEAM = 4, RIDE = 0.6;
shipMethods.rideOf = function (k) {
  if (!this.water || !isOn(EFFECT_WAVES) || !isOn(FLAG_SWELL)) return { z: 0, pitch: 0, roll: 0 };
  const [fx, fy] = wayOf(facingOf(k)), half = HALF_LENGTH[k.type] * 0.7, at = (a, b) => swellHeight(this.world, k.x + fx * a - fy * b, k.y + fy * a + fx * b, this.water.ms / 1000);
  const bow = at(half, 0), stern = at(-half, 0), left = at(0, HALF_BEAM), right = at(0, -HALF_BEAM);
  return { z: (bow + stern + left + right) / 4, pitch: steepness(bow - stern, 2 * half) * RIDE, roll: steepness(left - right, 2 * HALF_BEAM) * RIDE };
};

/* A ship as poseSprite() has it, or null off screen. */
shipMethods.shipSprite = function (k) {
  if (k.dir < 0 || !mayShow(this, k.x, k.y, 0)) return null;
  const turn = seenTurn(facingOf(k)), ride = this.rideOf(k);
  return poseSprite(this, k, poseOf("ship", k.type, turn, ride), seatOf(k.type, turn), k.x, k.y, ride.z);
};

/* The ship drawn at canvas pixel (px, py), give or take SHIP_SLOP sprite
 * pixels, the one in front if several, or null. */
const SHIP_SLOP = 2;
shipMethods.shipOn = function (px, py) {
  if (!isOn(SHOW_SHIPS)) return null;
  let front = null;
  this.ships.forEach((k) => {
    if (front && nearness(front.x, front.y) >= nearness(k.x, k.y)) return;
    const e = this.shipSprite(k);
    if (e && onPose(e, px, py, SHIP_SLOP)) front = k;
  });
  return front;
};

/* From dusk (vehicleLit() in page/daylight.js), the passenger ships' lit
 * windows (WINDOWS in poses.js), over them, as bright as the buildings',
 * as drawImage()'s arguments marked glow. */
shipMethods.shipWindows = function () {
  if (!this.ships || !isOn(SHOW_SHIPS)) return [];
  const out = [];
  this.ships.forEach((k, i) => {
    if (!PASSENGER_SHIPS.includes(k.type) || !vehicleLit(i)) return;
    const body = this.shipSprite(k);
    if (!body) return;
    const e = partOf(body, WINDOWS);
    e.glow = true;
    out.push(e);
  });
  return out;
};

/* Each type's horn, at the top of it. */
const HORNS = SHIP_VIEWS.map((_, type) => endOf("ship", type, [0, 0, 1]));

/* Where each type's lights go on its model: on the middle line, SHIP_INSET
 * of the way in from its bow and its stern, as high as the hull is there. */
const SHIP_INSET = 0.08;
const LIGHTS = SHIP_VIEWS.map((_, type) => [1, -1].map((side) => {
  const [x, , z] = endOf("ship", type, [side, 0, 0.1]);
  return [x * (1 - 2 * SHIP_INSET), 0, z];
}));

/* From dusk, the red lights on the ships' bows and sterns (LIGHTS), while
 * they blink on; a ship at anchor's white, steady (ANCHOR_LIGHT). */
shipMethods.navLights = function () {
  if (!this.ships || !isOn(SHOW_SHIPS)) return [];
  const out = [];
  this.ships.forEach((k, i) => {
    if (!vehicleLit(i)) return;
    const anchored = k.anchored > 0 || k.docked > 0, e = anchored || blinkOn(k.blink) ? this.shipSprite(k) : null;
    if (!e) return;
    LIGHTS[k.type].forEach((p) => { out.push(lightSprite(pixelOf(e, p), e[5], e[6], this.scale, anchored ? ANCHOR_LIGHT : null)); });
  });
  return out;
};

/* Half of how long each type of ship is, in world units: its model is
 * turned as wayOf() has it, 2 sqrt(2) sprite pixels to a world unit. */
const HALF_LENGTH = SHIP_VIEWS.map((_, type) => endOf("ship", type, [1, 0, 0])[0] / (2 * Math.SQRT2));

/* The ships' wakes (wakes.js) in view, for a layer a pixel per sprite
 * pixel (WAKE_VERTEX_SHADER), as { data, count }, or null without any. */
let wakeData = new Float32Array(0);
shipMethods.shipWakes = function () {
  if (!this.ships || !isOn(SHOW_SHIPS) || !isOn(FLAG_WAKES)) return null;
  const s = this.scale, w = Math.ceil(this.canvas.width / s), h = Math.ceil(this.canvas.height / s);
  const wakes = this.ships.map((k) => (k.dir < 0 ? [] : wakeSpans(k, HALF_LENGTH[k.type]))), most = wakes.reduce((sum, l) => sum + l.length, 0) * VEHICLE_FIELDS;
  if (wakeData.length < most) wakeData = new Float32Array(most * 2);
  let count = 0;
  wakes.forEach((spans, i) => {
    if (!spans.length) return;
    /* Where shipSprite() has the ship. */
    const k = this.ships[i], at = this.originAt(k.x, k.y), off = seatOf(k.type, seenTurn(facingOf(k)));
    const copies = this.everywhere([at[0] / s + off[0] * camera.zoom, at[1] / s + off[1] * camera.zoom], 1);
    if (wakeData.length < (count + spans.length * copies.length) * VEHICLE_FIELDS) {
      const longer = new Float32Array((count + spans.length * copies.length) * VEHICLE_FIELDS * 2);
      longer.set(wakeData);
      wakeData = longer;
    }
    copies.forEach(([ox, oy]) => { count = wakeInstances(spans, (p) => { const [u, v] = screenOf(p[0], p[1]); return [ox + u, oy + v]; }, w, h, wakeData, count); });
  });
  return count ? { data: wakeData, count } : null;
};

/* The ships' reflections in view of a screen w by h sprite pixels, their
 * models mirrored in the water (REFLECTION in poses.js), fading away from
 * it, as [sheet, sx, sy, sw, sh, x, y], where each goes in sprite pixels
 * (see reflectionLayer() in water.js). */
shipMethods.shipReflectionSprites = function (w, h) {
  const out = [], s = this.scale;
  this.ships.forEach((k) => {
    if (k.dir < 0) return;
    const turn = seenTurn(facingOf(k)), pose = poseOf("ship", k.type, turn, { ...this.rideOf(k), part: REFLECTION }), off = seatOf(k.type, turn), at = this.originAt(k.x, k.y);
    /* Where shipSprite() has the ship, to the sprite pixel. */
    const [u, v] = screenOf(k.x, k.y), x = Math.floor(at[0] / s + u + off[0]) + pose.box[0], y = Math.floor(at[1] / s + v + off[1]) + pose.box[1];
    if (x + pose.box[2] < 0 || x > w || y + pose.box[3] < 0 || y > h) return;
    const p = [LIVE, 0, 0, pose.box[2], pose.box[3], x, y, 1];
    p.pose = pose;
    out.push(p);
  });
  return out;
};
