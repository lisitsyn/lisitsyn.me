/*
 * The ships that sail the sea lanes (world/lanes.js), from one dock over the edge of the map to another and back,
 * lying at anchor a while off each, and keeping to starboard (inLane()). Drawn, lit and hailed as every ship is (ships.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clamp } from "../world/clamp.js";
import { DIR_DELTA } from "../world/map.js";
import { shortWay } from "../world/wrap.js";
import { LANE_OPENS, LANE_STEP, alongLane, inLane, routesOf } from "../world/lanes.js";
import { easeTurn, facingOf, turnBetween, turnOf, wayOf } from "./poses.js";
import { CLEAR, blocked, moor, portOf, wrapShip } from "./ships.js";
import { nextSpeed } from "./trucks.js";

export const linerMethods = {};

/* LINERS of them on each route over the edge, a tanker on each from a refinery, and a
 * ferry on each from a rig. */
const LINERS = 2, TYPES = 3, TANKER = 0, FERRY = 2;
const LINER_SPEED = 14;              // world units per second
/* It lies where the lane is not open yet to both sides, LAY_OFF world units from the end of its lane, for LAY_TIME seconds, slowing to a
 * stop over SLOWING, and no slower than CREEP; and looks LOOK ahead along the lane to steer. */
const ANCHORS = [-26, 0, 26];       // world units off the middle of the lane
const LAY_OFF = LANE_OPENS, LAY_TIME = [20, 45], SLOWING = 60, CREEP = 1.5, LOOK = 12;
/* It turns at TURN_SPEED radians a second, TURN_HASTE faster for each radian it is off its way, but TURN_MOST at most, slowing the more it is off. */
const TURN_SPEED = 0.25, TURN_HASTE = 0.6, TURN_MOST = 0.7;
/* A tanker leaves its berth astern, if it must, ASTERN world units at ASTERN_SPEED at most, and only then swings round. */
const ASTERN = 64, ASTERN_SPEED = 5;
/* Behind another ship it stops for PATIENCE seconds, or till that is GONE_ON further off than it stops at, then sails on past it for PASSING. */
const PATIENCE = 4, PASSING = 8, GONE_ON = 4;
/* For one coming the other way within MEET world units it makes way to starboard instead, at WAY_SPEED units a
 * second, as far as it takes to pass clear, and comes back once that is ASTERN_OF behind. It goes WAY_MOST over at most,
 * and no more than WAY_OPEN, with what its anchorage is to that side, of which there is less the narrower the
 * water, to none; and none at its lane's ends, over BERTH_WAY. */
const MEET = 110, WAY_MOST = 12, WAY_OPEN = 17, WAY_SPEED = 3, ASTERN_OF = 16, BERTH_WAY = 40;

/* Put the ships on the routes (routesOf()), anywhere along them: on those out by NE and SE, as the others are
 * the same ones, turned round. */
linerMethods.attachLiners = function () {
  if (!this.ships?.length) return;
  const { from, oil, crew } = routesOf(this.world), round = from.flat().filter(({ side }) => side < 2).map(({ points }) => ({ points, count: LINERS }));
  const fuel = oil.from.flat().filter(Boolean).map((points) => ({ points, count: 1, type: TANKER }));
  round.concat(fuel, crew.map(({ points }) => ({ points, count: 1, type: FERRY }))).forEach(({ points, count, type }) => {
    for (let i = 0; i < count; i++) {
      const k = { type: type ?? Math.floor(Math.random() * TYPES), lane: points, bound: Math.random() < 0.5 ? 1 : -1, anchorAt: ANCHORS[Math.floor(Math.random() * ANCHORS.length)], blink: Math.random() };
      k.at = (points.length - 1) * (0.05 + 0.9 * Math.random());
      k.speed = LINER_SPEED;
      place(k, this.world);
      this.ships.push(k);
    }
  });
};

linerMethods.sailLiner = function (k, dt) { sailLane(this.ships, k, dt, this.world); };

/* Which way ship k's lane goes where it is, as a turn (turnOf()). */
function heading(k) {
  const ahead = spot(k, k.at + k.bound * LOOK / LANE_STEP), behind = spot(k, k.at - k.bound * LOOK / LANE_STEP / 4);
  return turnOf([ahead[0] - behind[0], ahead[1] - behind[1]]);
}

/* Where ship k is, `at` steps along its lane: off to the side it anchors on (ANCHORS), near either end, and as far over as it makes way (makeWay()). */
function spot(k, at) {
  const [x, y] = inLane(k.lane, at, k.bound), [, , open] = alongLane(k.lane, at), a = alongLane(k.lane, at - 2), b = alongLane(k.lane, at + 2), dx = b[0] - a[0], dy = b[1] - a[1], long = Math.hypot(dx, dy) || 1;
  const f = clamp(Math.min(at, k.lane.length - 1 - at) * LANE_STEP / LANE_OPENS - 1, 0, 1), aside = (k.anchorAt || 0) * open * (1 - f * f * (3 - 2 * f));
  const over = aside + k.bound * Math.min(k.way || 0, Math.max(WAY_OPEN * open - Math.max(k.bound * aside, 0), 0)) * clamp(Math.min(at, k.lane.length - 1 - at) * LANE_STEP / BERTH_WAY, 0, 1);
  return [x + dy / long * over, y - dx / long * over];
}

/* Ship k moves over to starboard for those of `ships` it meets, or back, for dt seconds: k.way, how far over it is. */
function makeWay(ships, k, dt, period) {
  const [ax, ay] = wayOf(facingOf(k));
  let want = 0;
  if (!k.astern) ships.forEach((j) => {
    if (j === k || j.dir < 0) return;
    const dx = shortWay(j.x - k.x, period), dy = shortWay(j.y - k.y, period);
    if (Math.hypot(dx, dy) > MEET || dx * ax + dy * ay < -ASTERN_OF) return;
    const port = portOf(k, j, dx, dy);
    if (port !== null && port > -CLEAR) want = Math.max(want, (k.way || 0) + CLEAR - port);
  });
  /* Only as it sails. */
  const by = Math.min(want, WAY_MOST) - (k.way || 0), most = WAY_SPEED * dt * k.speed / LINER_SPEED;
  k.way = (k.way || 0) + clamp(by, -most, most);
}

/* Ship k is where it has come to along its lane, on the tile there, on the map itself, facing the Direction nearest its way. */
function place(k, w) {
  [k.x, k.y] = spot(k, k.at);
  k.tx = Math.floor(k.x / 16);
  k.ty = Math.floor(k.y / 16);
  const way = heading(k), off = DIR_DELTA.map((dd) => Math.abs(turnBetween(turnOf(dd), way)));
  k.dir = off.indexOf(Math.min(...off));
  wrapShip(w, k);
}

/* Ship k, one of these or a tanker bound for its berth (oilLane() in ships.js), sails on along its lane for dt seconds, among `ships` on world w. */
export function sailLane(ships, k, dt, w) {
  if (k.anchored > 0) {
    k.anchored -= dt;
    if (k.anchored > 0) return;
    k.bound = -k.bound;
    place(k, w);
  }
  const gone = (k.bound > 0 ? k.at : k.lane.length - 1 - k.at) * LANE_STEP, ahead = heading(k);
  if (k.leaving) k.astern = Math.cos(turnBetween(k.facing ?? ahead, ahead)) < 0;
  k.leaving = false;
  if (gone >= ASTERN) k.astern = false;
  const way = k.astern ? ahead + Math.PI : ahead, off = Math.abs(turnBetween(k.facing ?? way, way));
  const left = (k.bound > 0 ? k.lane.length - 1 - k.at : k.at) * LANE_STEP - (k.oil ? 0 : LAY_OFF);
  if (k.passing > 0) k.passing -= dt;
  const period = (w.size - 1) * 16, held = !(k.passing > 0) && blocked(ships, k, period, k.stopped > 0 ? GONE_ON : 0);
  if (!held) makeWay(ships, k, dt, period);
  k.stopped = held ? (k.stopped > 0 ? k.stopped : PATIENCE) - dt : 0;
  if (held && k.stopped <= 0) k.passing = PASSING;
  const want = held ? 0 : Math.max(CREEP, (k.astern ? ASTERN_SPEED : LINER_SPEED) * Math.min(1, left / SLOWING) * Math.max(0, 1 - off));
  k.speed = Math.max(0, nextSpeed(k.speed, want, LINER_SPEED, dt));
  /* It turns only as it moves, or from where it lay at anchor. */
  k.facing = easeTurn(k.facing, way, Math.min(TURN_SPEED + TURN_HASTE * off, TURN_MOST) * dt);
  k.at += k.bound * k.speed * dt / LANE_STEP;
  place(k, w);
  if (left > k.speed * dt) return;
  if (k.oil) {
    const off = (d) => Math.abs(turnBetween(k.facing, turnOf(DIR_DELTA[d])));
    k.lane = null;
    k.stopped = 0;
    moor(k, k.port, k.port.moor.reduce((a, b) => (off(b) < off(a) ? b : a)));
    return;
  }
  k.anchored = LAY_TIME[0] + Math.random() * (LAY_TIME[1] - LAY_TIME[0]);
  k.speed = k.stopped = 0;
}
