/*
 * Trucks, buses, cars and groups of cyclists wandering the roads (roadveh_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { signCanvas } from "../extras/money.js";
import { beamStrength, vehicleLit } from "../page/daylight.js";
import { FLAG_VEHICLE_LIGHTS, SHOW_ROAD_VEHICLES, isOn } from "../page/settings.js";
import { MAX_HEADLIGHTS } from "../render/shaders/citylights.js";
import { directionBySigns } from "../world/map.js";
import { BUS_THROUGH } from "../world/stops.js";
import { ROAD_DIRS } from "../world/towns.js";
import { CARS } from "./cars.js";
import { GROUP_LENGTH, layTracks, rearOf, riderPose, ridersOf } from "./cyclists.js";
import { LAMP_SIZE, lampSprite, onPose } from "./lights.js";
import { Nearby } from "./nearby.js";
import { gateAhead, isYard, parkOn, spurEnd, spurStation, startParking, startTurningBack } from "./parking.js";
import { facingOf, mayShow, placer, poseOf, poseSprite, seat, steepness, turnOf, wayOf } from "./poses.js";
import { POSTS_SEEN, spriteIn, spriteRect } from "./sprites.js";
import { clamp } from "../world/clamp.js";
import { camera, nearness, seenTurn } from "../world/camera.js";

export const truckMethods = {};

/* One MPS Mail Truck carries a sign with the email address, like a
 * station sign in OpenTTD: white small text on the company colour. It
 * starts on the road nearest the start tile, so it is in view, and a
 * click on it or its sign opens MAIL_URL (see main.js). */
export const MAIL_ADDRESS = "lisitsyn@hey.com", MAIL_URL = `mailto:${MAIL_ADDRESS}`;
const MAIL_TRUCK = 0;                // row of the MPS Mail Truck in TRUCK_VIEWS
const SIGN_FILL = "#548414";
const SIGN_RISE = 10;                // px above the road, over the truck

/* Mail and goods trucks and buses of 1985, and cars, wander the roads: at each tile
 * a vehicle picks a random way on, never back unless the road ends. They
 * keep to the left of the road, as in Britain, queue behind one another
 * (see FOLLOW_LOOK), speed up on long straights and slow for turns (see
 * SPRINT_TILES), and round a tile's corner when turning,
 * the way OpenTTD's road vehicles follow _road_drive_data. Per
 * vehicle, trucks first, then buses, 3D models (roadmodels.js), the
 * OpenGFX views they are modelled on for Direction N..NW as [w, h, xoffs,
 * yoffs]. */
const TRUCK_VIEWS = [[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]]];
const truckSeat = seat("road", 0, TRUCK_VIEWS);
/* The types after those are the cars (cars.js), which stand where a bus does. */
export const FIRST_CAR = TRUCK_VIEWS.length;
const seatOf = (type, turn) => truckSeat(Math.min(type, FIRST_CAR - 1), turn);
/* Which model road vehicle k is, not cyclists: { kind, type }, as poseOf() takes them. */
export function roadModel(k) { return k.type < FIRST_CAR ? { kind: "road", type: k.type } : { kind: "car", type: k.type - FIRST_CAR }; }
/* A vehicle's axles are axleOf() world units ahead of its middle and behind
 * it, as its model's wheels are: TRUCK_AXLE, or a car's CAR_AXLE. There it
 * stands on the road, tilted STEEPEST radians at most, and it steers by
 * them (steer()). */
const TRUCK_AXLE = 2.36, CAR_AXLE = 1.43, STEEPEST = 0.25;
function axleOf(k) { return k.type < FIRST_CAR ? TRUCK_AXLE : CAR_AXLE; }
const TRUCK_SPEED = 24;              // world units per second, about 1.5 tiles
const ROAD_TILES_PER_TRUCK = 3, MAX_TRUCKS = 96;
const TRUCK_TYPES = 4, ROAD_TILES_PER_BUS = 6, MAX_BUSES = 48;
const ROAD_TILES_PER_CAR = 6, MAX_CARS = 48;

/* Following: a vehicle looks FOLLOW_LOOK world units ahead, the way it is
 * moving, for the nearest one in its lane, within LANE_HALF of its line,
 * going the same way give or take a right angle (FOLLOW_SAME, the cosine
 * between their ways); oncoming and crossing traffic do not count. It
 * slows as it closes in and stops FOLLOW_GAP behind it, middle to
 * middle. One held up for FOLLOW_PATIENCE seconds drives on through for
 * FOLLOW_GHOST seconds, so no queue can lock up for good. */
const FOLLOW_LOOK = 16, FOLLOW_GAP = 7, LANE_HALF = 2, FOLLOW_SAME = 0.3;
const FOLLOW_PATIENCE = 4, FOLLOW_GHOST = 1.5;

/* Level crossings: a vehicle stops CROSSING_STOP world units before the
 * edge of a crossing a train is coming over (closedCrossings() in
 * trains.js), braking for it as for a turn, and waits there however long
 * it takes, as do those queued behind it: they do not drive on through.
 * One already that close or on the crossing drives on over, through any
 * vehicle in its way, but not one
 * within CROSSING_SLACK of where it stopped, which rounding may put a
 * hair past it. It looks CROSSING_LOOK tiles ahead. */
const CROSSING_STOP = 4, CROSSING_LOOK = 3, CROSSING_SLACK = 0.5;
/* Nor does it drive onto a crossing with a vehicle beyond it going under
 * CROSSING_CRAWL of its own speed, so close it would have to stop on it,
 * looking CROSSING_SEE world units ahead for one; but one held up so
 * FOLLOW_PATIENCE and driving on through (FOLLOW_GHOST) does. */
const CROSSING_CRAWL = 0.3, CROSSING_SEE = 16 * (CROSSING_LOOK + 2) + FOLLOW_GAP;

/* Speeding up and slowing down, as fractions of a vehicle's own speed
 * (TRUCK_SPEED or CYCLIST_SPEED): with SPRINT_TILES or more of straight
 * road ahead it speeds up to SPRINT; it takes turns at CORNER, braking in time to be down to it there, and
 * drives about a station, or turns back at a road's end (parking.js), at YARD_SPEED. It
 * gains ACCELERATION and sheds up to BRAKING of its speed a second. It
 * picks its way PLAN_TILES ahead, so it knows how far the road runs
 * straight: enough for SPRINT_TILES and the braking after them. */
const SPRINT_TILES = 3, SPRINT = 1.5, CORNER = 0.6, YARD_SPEED = 0.42;
const ACCELERATION = 0.5, BRAKING = 1;
const PLAN_TILES = 5;

/* A bus stands BUS_HALT seconds at each of a town's bus stops on its way,
 * in its lane beside the shelter, those behind it waiting; it is there
 * within HALT_SLACK world units. It looks HALT_LOOK tiles ahead. */
const BUS_HALT = 3, HALT_SLACK = 0.3, HALT_LOOK = 3;

/* How many trucks, buses and cars a map with `roadTiles` road tiles gets. */
export function roadVehicleCounts(roadTiles) {
  return {
    trucks: Math.min(MAX_TRUCKS, Math.round(roadTiles / ROAD_TILES_PER_TRUCK)),
    buses: Math.min(MAX_BUSES, Math.round(roadTiles / ROAD_TILES_PER_BUS)),
    cars: Math.min(MAX_CARS, Math.round(roadTiles / ROAD_TILES_PER_CAR)),
  };
}

/* Groups of road cyclists (cyclists.js) ride the roads the same way, slower. */
const CYCLIST_SPEED = 14;
const ROAD_TILES_PER_CYCLISTS = 48, MAX_CYCLISTS = 4;
export const CYCLISTS = -1;               // the type of a group of cyclists

/* Road vehicles are drawn ROAD_SIZE of OpenGFX's size, about the point of
 * the road they are at: beside its houses they look too big. */
const ROAD_SIZE = 0.75;

/* Direction (N..NW) of a world movement, by the signs of its steps; a
 * step less than DIAGONAL of the other counts as none, so a vehicle
 * shows a diagonal view only well into a turn. */
const DIAGONAL = 0.4;
function directionOf(dx, dy) {
  const m = Math.max(Math.abs(dx), Math.abs(dy)) * DIAGONAL;
  return directionBySigns(Math.abs(dx) > m ? Math.sign(dx) : 0, Math.abs(dy) > m ? Math.sign(dy) : 0);
}

/* Where across a straight road a vehicle heading ROAD_DIRS[d] drives, in
 * world units across its tile: on the left, as OpenTTD does with its
 * road side set to the left (_roadveh_drive_data in
 * table/roadveh_movement.h). The road's middle is a little off the
 * tile's, at 7, so the lanes are not 8 either side of it. */
const LANE = [9, 9, 5, 5];

/* A world point on the lane of a vehicle heading d on tile (x, y), `along`
 * units from the tile's middle that way. */
export function lanePoint(x, y, d, along) {
  const dir = ROAD_DIRS[d];
  return [x * 16 + (dir[1] ? 8 + dir[1] * along : LANE[d]), y * 16 + (dir[2] ? 8 + dir[2] * along : LANE[d])];
}

/* Waypoints through tile (x, y) for a truck heading `from`, leaving by
 * `to`. A turn is a curve from lane to lane, TURN_STEPS waypoints along
 * it, bent towards where the lanes cross: a right turn's crossing is out
 * by the tile's corner, which the road's curve leaves as grass. Where the
 * road ends cyclists turn back round a half circle, or one stretched on to
 * TURN_BACK beyond the tile's middle; the rest are too long for it, and
 * turn back in three goes (startTurningBack() in parking.js). */
const TURN_STEPS = 16, TURN_BACK = 4;
function truckRoute(x, y, from, to) {
  if (to === from) return [lanePoint(x, y, to, 8)];
  const a = ROAD_DIRS[from], b = ROAD_DIRS[to];
  if (to === (from + 2) % 4) {
    const p = lanePoint(x, y, from, 0), q = lanePoint(x, y, to, 0), out = [];
    for (let i = 0; i <= TURN_STEPS; i++) {
      const turn = Math.PI * i / TURN_STEPS, across = (1 - Math.cos(turn)) / 2, on = TURN_BACK * Math.sin(turn);
      out.push([p[0] + (q[0] - p[0]) * across + a[1] * on, p[1] + (q[1] - p[1]) * across + a[2] * on]);
    }
    return out.concat([lanePoint(x, y, to, 8)]);
  }
  const p0 = lanePoint(x, y, from, -8), p2 = lanePoint(x, y, to, 8);
  /* Where the two lanes cross. */
  const c = a[1] ? [x * 16 + LANE[to], y * 16 + LANE[from]] : [x * 16 + LANE[from], y * 16 + LANE[to]];
  const out = [];
  for (let i = 1; i <= TURN_STEPS; i++) {
    const t = i / TURN_STEPS, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p2[1]]);
  }
  return out;
}

/* Per world, how many vehicles are on their way to each station and road's
 * end, or in it, and how many there is room for. */
const bookings = new WeakMap();
const BAYS = 2, AT_END = 1;
function bookStations(w, trucks) {
  const booked = new Map();
  trucks.forEach((k) => { if (k.station !== undefined) booked.set(k.station, (booked.get(k.station) || 0) + 1); });
  bookings.set(w, booked);
}

/* Those of the ways `exits` out of tile (x, y) that vehicle k may take: not
 * to a station with a vehicle coming or parked for each of its bays, nor
 * to a road's end with one coming to turn back, lest a queue for it block
 * the junction, but all of them if there is no other way. Cyclists turn
 * back anywhere, but go to no station at all, rather turning back. */
function openExits(w, k, x, y, exits) {
  const open = exits.filter((d) => {
    if (k.type === CYCLISTS) return spurStation(w, x, y, d) < 0;
    const t = spurEnd(w, x, y, d);
    return t < 0 || (bookings.get(w)?.get(t) || 0) < (isYard(w, t) ? BAYS : AT_END);
  });
  return open.length || k.type === CYCLISTS ? open : exits;
}

/* Vehicle k is on its way to the station or road's end on tile t. */
function book(w, k, t) {
  if (k.station === t) return;
  k.station = t;
  const booked = bookings.get(w);
  if (booked) booked.set(t, (booked.get(t) || 0) + 1);
}

/* A truck of the given type on road tile t, about to drive on. */
export function newTruck(w, t, type) {
  const x = t % w.size, y = (t - x) / w.size, exits = w.roadExits(x, y);
  const d = exits[Math.floor(Math.random() * exits.length)];
  const p = lanePoint(x, y, d, 0);
  return {
    type, x: p[0], y: p[1], dir: directionOf(ROAD_DIRS[d][1], ROAD_DIRS[d][2]),
    tx: x, ty: y, heading: d, route: [lanePoint(x, y, d, 8)],
  };
}

truckMethods.attachTrucks = function () {
  const w = this.world, tiles = [];
  for (let t = 0; t < w.road.length; t++) {
    if (w.road[t] && !isYard(w, t) && w.roadExits(t % w.size, Math.floor(t / w.size)).length) tiles.push(t);
  }
  const { trucks, buses, cars } = roadVehicleCounts(tiles.length);
  this.trucks = [];
  /* `count` of the `types` types from `first` on, at random. */
  const add = (count, first, types) => {
    for (let i = 0; i < count; i++) this.trucks.push(newTruck(w, tiles[Math.floor(Math.random() * tiles.length)], first + Math.floor(Math.random() * types)));
  };
  add(trucks, 0, TRUCK_TYPES);
  add(buses, TRUCK_TYPES, FIRST_CAR - TRUCK_TYPES);
  add(cars, FIRST_CAR, CARS.models.length);
  const cyclists = Math.min(MAX_CYCLISTS, Math.round(tiles.length / ROAD_TILES_PER_CYCLISTS));
  /* Not on a road that only leads to a station, which they keep out of. */
  const rideable = tiles.filter((t) => {
    const x = t % w.size, y = Math.floor(t / w.size), exits = w.roadExits(x, y);
    return exits.length > 2 || exits.every((d) => spurStation(w, x, y, d) < 0);
  });
  for (let i = 0; i < cyclists && rideable.length; i++) this.trucks.push(newTruck(w, rideable[Math.floor(Math.random() * rideable.length)], CYCLISTS));
  this.mailTruck = null;
  if (tiles.length) {
    const st = this.start, near = function (t) { return Math.abs(t % w.size - st[0]) + Math.abs(Math.floor(t / w.size) - st[1]); };
    const nearest = tiles.reduce((a, b) => near(b) < near(a) ? b : a);
    this.mailTruck = newTruck(w, nearest, MAIL_TRUCK);
    this.mailSign = signCanvas(MAIL_ADDRESS, SIGN_FILL);
    this.trucks.push(this.mailTruck);
  }
  this.updateMode();
};

/* Fill truck k's `plan` up to PLAN_TILES tiles past the one it is on:
 * for each, the tile, the way it enters by (`from`) and the way it
 * leaves by (`to`), picked at random, never back unless the road ends;
 * but no further than a station to park at or a road's end to turn back at. */
function planAhead(w, k) {
  const plan = k.plan || (k.plan = []);
  let last = plan[plan.length - 1], x = last ? last.x : k.tx, y = last ? last.y : k.ty, heading = last ? last.to : k.heading;
  while (plan.length < PLAN_TILES) {
    const h = ROAD_DIRS[heading], back = (heading + 2) % 4;
    x += h[1];
    y += h[2];
    if (plan.length && (parksAt(w, k, plan[plan.length - 1]) || turnsBackAt(w, k, plan[plan.length - 1]))) return;
    const exits = openExits(w, k, x, y, w.roadExits(x, y).filter((d) => d !== back));
    const to = exits.length ? exits[Math.floor(Math.random() * exits.length)] : back;
    plan.push({ x, y, from: heading, to });
    if (k.type !== CYCLISTS) {
      const t = to === back ? x + y * w.size : exits.length > 1 ? spurEnd(w, x, y, to) : -1;
      if (t >= 0) book(w, k, t);
    }
    heading = to;
  }
}

/* Whether vehicle k parks on tile p of its plan. */
function parksAt(w, k, p) { return k.type !== CYCLISTS && isYard(w, p.x + p.y * w.size); }

/* Whether vehicle k turns back on tile p of its plan, in three goes, as its road ends there. */
function turnsBackAt(w, k, p) { return k.type !== CYCLISTS && p.to === (p.from + 2) % 4 && !parksAt(w, k, p); }

/* A truck crosses one tile at a time, following `route`, the waypoints
 * through tile (tx, ty). Using up the route means it is at the tile's edge:
 * it enters the next tile in direction `heading`, the way it planned. */
function enterNextTile(w, k) {
  planAhead(w, k);
  const next = k.plan.shift();
  k.tx = next.x;
  k.ty = next.y;
  k.route = truckRoute(next.x, next.y, next.from, next.to);
  k.heading = next.to;
  k.turning = next.to !== next.from;
  k.halt = haltsAt(w, k, next) ? BUS_HALT : 0;
}

/* Whether vehicle k is a bus and stops on tile p of its plan. */
function haltsAt(w, k, p) {
  return k.type >= TRUCK_TYPES && k.type < FIRST_CAR && Boolean(w.stopTile) && w.stopTile[p.x + p.y * w.size] >= BUS_THROUGH;
}

/* How far vehicle k is from the edge of its tile, along its way. */
function routeLeft(k) {
  let d = 0, x = k.x, y = k.y;
  k.route.forEach((p) => {
    d += Math.hypot(p[0] - x, p[1] - y);
    [x, y] = p;
  });
  return d;
}

/* Whether tile p is a level crossing. */
function isCrossing(w, p) { return Boolean(w.rail?.[p.x + p.y * w.size] && w.road[p.x + p.y * w.size]); }

/* How far vehicle k can go before it stops at a bus stop, or to wait for a
 * bay of the station it parks at next, or for the end of its road to be
 * clear to turn back at: Infinity if it does none. */
function stopAhead(w, k, trucks) {
  planAhead(w, k);
  const d = routeLeft(k);
  if (k.halt > 0) return Math.max(0, d - 8);
  if (k.plan.length && parksAt(w, k, k.plan[0])) return gateAhead(trucks, k, d, axleOf(k));
  for (let i = 0; i < Math.min(HALT_LOOK, k.plan.length); i++) {
    const p = k.plan[i];
    if (haltsAt(w, k, p)) return d + 16 * i + 8;
    if (!turnsBackAt(w, k, p)) continue;
    /* It waits before a crossing just before the end, not on it. */
    let first = i;
    while (first > 0 && isCrossing(w, k.plan[first - 1])) first--;
    return gateAhead(trucks, k, d + 16 * first, axleOf(k), true);
  }
  return Infinity;
}

/* How far truck k can drive straight on before its next turn, in world
 * units: 0 while turning, and at most to the end of its plan. */
function straightAhead(w, k) {
  if (k.turning) return 0;
  planAhead(w, k);
  let d = 0, x = k.x, y = k.y;
  k.route.forEach((p) => {
    d += Math.hypot(p[0] - x, p[1] - y);
    x = p[0];
    y = p[1];
  });
  for (let i = 0; i < k.plan.length && k.plan[i].to === k.plan[i].from; i++) d += 16;
  return d;
}

/* The speed a vehicle whose own speed is `base` wants `d` world units
 * before its next turn: SPRINT with SPRINT_TILES of straight ahead, else
 * its own, and never so fast that braking at BRAKING cannot bring it
 * down to CORNER by the turn. Ships (ships.js) go by it too. */
export function speedBeforeTurn(d, base) {
  const top = d >= SPRINT_TILES * 16 ? SPRINT : 1;
  return base * Math.min(top, Math.sqrt(CORNER * CORNER + 2 * BRAKING * d / base));
}

/* Speed `speed` moved towards `want` over dt seconds, for a vehicle
 * whose own speed is `base`; braking follows the curve in
 * speedBeforeTurn(), and twice BRAKING here keeps it on the curve
 * between frames. */
export function nextSpeed(speed, want, base, dt) {
  return speed < want ? Math.min(want, speed + ACCELERATION * base * dt) : Math.max(want, speed - 2 * BRAKING * base * dt);
}

/* The way truck k is moving, as a unit vector: to its next waypoint, or
 * its heading at a tile's edge. */
function motionOf(k) {
  if (k.park) return wayOf(facingOf(k));
  const t = k.route[0], dx = t ? t[0] - k.x : 0, dy = t ? t[1] - k.y : 0, d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1e-6) {
    const h = ROAD_DIRS[k.heading];
    return [h[1], h[2]];
  }
  return [dx / d, dy / d];
}

/* The point `far` world units on along truck k's way. */
function pointOn(w, k, far) {
  let x = k.x, y = k.y, left = far;
  const along = (route) => route.some((p) => {
    const d = Math.hypot(p[0] - x, p[1] - y);
    if (d >= left) {
      x += (p[0] - x) / d * left;
      y += (p[1] - y) / d * left;
      return true;
    }
    left -= d;
    [x, y] = p;
    return false;
  });
  if (along(k.route)) return [x, y];
  planAhead(w, k);
  k.plan.some((next) => along(truckRoute(next.x, next.y, next.from, next.to)));
  return [x, y];
}

/* Turn truck k as it rolls: its front wheels are on its way, axleOf() ahead,
 * and pull the back ones, k.rear, after them, twice that behind, so it
 * swings round as far as it drives and never on the spot. */
function steer(w, k) {
  const axle = axleOf(k), front = pointOn(w, k, axle);
  if (!k.rear) {
    const m = motionOf(k);
    k.rear = [k.x - m[0] * axle, k.y - m[1] * axle];
  }
  const dx = front[0] - k.rear[0], dy = front[1] - k.rear[1], d = Math.hypot(dx, dy);
  if (d < 1e-6) return;
  k.rear = [front[0] - dx / d * 2 * axle, front[1] - dy / d * 2 * axle];
  k.facing = turnOf([dx, dy]);
}

/* Where the middle of truck k is, between its wheels: in a turn a little
 * inside its way, which only its front wheels keep to. Drawn on its way
 * instead, it would slide sideways. */
export function middleOf(k) {
  if (!k.rear) return [k.x, k.y];
  const way = wayOf(facingOf(k)), axle = axleOf(k);
  return [k.rear[0] + way[0] * axle, k.rear[1] + way[1] * axle];
}

/* Where the middle of its body is: a truck's or bus's wheels are WHEELS_ON
 * world units further forward than its body, as in its model. */
const WHEELS_ON = 0.64;
export function bodyOf(k) {
  const [x, y] = middleOf(k), way = wayOf(facingOf(k)), back = k.type >= 0 && k.type < FIRST_CAR ? WHEELS_ON : 0;
  return [x - way[0] * back, y - way[1] * back];
}

/* How far truck k can go before a crossing it must not drive onto, among
 * the next CROSSING_LOOK tiles of its plan, in world units: one closed
 * (`closed`, a Set of tiles), or one it would have to stop on behind the
 * traffic beyond (`full(d)`, whether a slow vehicle is in its lane less
 * than d ahead), stopping before the first of the crossings running up
 * to it, so it never waits on one. Infinity with none, and less than 0
 * when it is too close to stop or already on them. */
function crossingAhead(w, k, closed, full) {
  planAhead(w, k);
  let d = 0, x = k.x, y = k.y;
  k.route.forEach((p) => {
    d += Math.hypot(p[0] - x, p[1] - y);
    x = p[0];
    y = p[1];
  });
  const crossing = (p) => isCrossing(w, p);
  const look = Math.min(CROSSING_LOOK, k.plan.length);
  for (let i = 0; i < look; i++) {
    if (!crossing(k.plan[i]) || (i > 0 && crossing(k.plan[i - 1]))) continue;
    let end = i;
    while (end + 1 < k.plan.length && crossing(k.plan[end + 1])) end++;
    const on = i === 0 && crossing({ x: k.tx, y: k.ty });
    let shut = false;
    for (let j = i; j <= end; j++) shut = shut || closed.has(k.plan[j].x + k.plan[j].y * w.size);
    if (!shut && !(full && full(d + 16 * (end + 1) + FOLLOW_GAP + (k.type === CYCLISTS ? GROUP_LENGTH : 0)))) continue;
    if (on) return -1;
    const stop = d + 16 * i - CROSSING_STOP;
    return stop > -CROSSING_SLACK ? Math.max(0, stop) : stop;
  }
  return Infinity;
}

/* Per road vehicle, its place and the way it is moving (motionOf()), as
 * [x, y, mx, my] one after another, with a group of cyclists where its
 * rear is: every vehicle looks at those near it each frame, and reading
 * them from here is several times faster than from the vehicles
 * themselves. */
const PLACE_FIELDS = 4;
function placesOf(trucks) {
  const places = new Float64Array(trucks.length * PLACE_FIELDS);
  trucks.forEach((k, i) => {
    const m = motionOf(k), p = i * PLACE_FIELDS, at = seenAt(k, m);
    places[p] = at[0];
    places[p + 1] = at[1];
    places[p + 2] = m[0];
    places[p + 3] = m[1];
  });
  return places;
}

/* Where the vehicles behind k, which moves the way m, see it. */
function seenAt(k, m) { return k.type === CYCLISTS ? rearOf(k, m) : [k.x, k.y]; }

/* The vehicles of `places` in a grid (nearby.js). */
export function gridOf(places) {
  const grid = new Nearby(places.length / PLACE_FIELDS);
  for (let p = 0; p < places.length; p += PLACE_FIELDS) grid.place(p / PLACE_FIELDS, places[p], places[p + 1]);
  return grid;
}

/* How far ahead of vehicle i of `places` the nearest one in its lane
 * going its way is, along its way, and which: [gap, j], the first of any
 * as near; [Infinity, -1] if none is within `look`. `grid` has them all
 * where `places` does; its own front is at (x, y). */
export function gapAhead(places, grid, i, look, x = places[i * PLACE_FIELDS], y = places[i * PLACE_FIELDS + 1]) {
  const at = i * PLACE_FIELDS, mx = places[at + 2], my = places[at + 3];
  const endX = x + mx * look, endY = y + my * look;
  let gap = Infinity, ahead = -1;
  grid.within(Math.min(x, endX) - LANE_HALF, Math.min(y, endY) - LANE_HALF, Math.max(x, endX) + LANE_HALF, Math.max(y, endY) + LANE_HALF, (j) => {
    const p = j * PLACE_FIELDS, rx = places[p] - x, ry = places[p + 1] - y, along = rx * mx + ry * my;
    if (j === i || along <= 0 || along > look || along > gap || (along === gap && j > ahead)) return;
    if (Math.abs(rx * my - ry * mx) > LANE_HALF) return;
    if (places[p + 2] * mx + places[p + 3] * my < FOLLOW_SAME) return;
    gap = along;
    ahead = j;
  });
  return [gap, ahead];
}

/* The brake lights of truck, bus or car k, which rolled `rolled` world units
 * in dt seconds: `braking`, on while it slows down by more than BRAKES_FROM
 * of its own speed a second, until by less than a quarter of that, and while
 * it stands, but not PARKED seconds into standing in a bay, when the driver's
 * foot comes off. Its speed is evened out over BRAKES_EVEN seconds, and they
 * stay on for BRAKES_HELD at least, so they do not flicker in a queue. */
const BRAKES_FROM = 0.8, BRAKES_EVEN = 0.2, BRAKES_HELD = 0.3, STANDS = 0.04, PARKED = 1.5;
export function brakeLights(k, rolled, dt) {
  if (!(dt > 0)) return;
  const speed = rolled / dt / TRUCK_SPEED, was = k.rolling ?? speed;
  k.rolling = was + (speed - was) * Math.min(1, dt / BRAKES_EVEN);
  const stands = k.rolling < STANDS;
  k.stood = stands ? (k.stood || 0) + dt : 0;
  const on = stands ? !k.park || k.stood < PARKED : (was - k.rolling) / dt > (k.braking ? BRAKES_FROM / 4 : BRAKES_FROM);
  k.brakes = on ? BRAKES_HELD : Math.max(0, (k.brakes || 0) - dt);
  k.braking = k.brakes > 0;
}

truckMethods.updateTrucks = function (dt) {
  const w = this.world, trucks = this.trucks, places = placesOf(trucks), grid = gridOf(places);
  bookStations(w, trucks);
  /* In a station, `left` world units before it stops. */
  const forward = (k, left) => nextSpeed(k.speed, Math.min(YARD_SPEED * TRUCK_SPEED, Math.sqrt(2 * BRAKING * TRUCK_SPEED * left)), TRUCK_SPEED, dt);
  const closed = this.closedCrossings ? this.closedCrossings() : new Set();
  const before = trucks.map((k) => [k.x, k.y]);
  trucks.forEach((k, i) => {
    const base = k.type === CYCLISTS ? CYCLIST_SPEED : TRUCK_SPEED;
    if (k.park) {
      const out = ROAD_DIRS[k.park.exit.heading];
      parkOn(k, trucks, dt, forward, closed.has(k.tx + out[1] + (k.ty + out[2]) * w.size));
      k.waitsFor = null;
      k.atCrossing = false;
      const p = i * PLACE_FIELDS;
      [places[p], places[p + 1]] = [k.x, k.y];
      [places[p + 2], places[p + 3]] = motionOf(k);
      grid.place(i, k.x, k.y);
      return;
    }
    /* The nearest ahead as far as CROSSING_SEE, which is further than FOLLOW_LOOK. */
    const [far, beyond] = k.ghost > 0 ? [Infinity, -1] : gapAhead(places, grid, i, CROSSING_SEE, k.x, k.y);
    const stop = crossingAhead(w, k, closed, (d) => far < d && trucks[beyond].speed < CROSSING_CRAWL * base);
    const train = stop < Infinity ? crossingAhead(w, k, closed, null) : Infinity;
    const halt = stopAhead(w, k, trucks);
    let want = speedBeforeTurn(straightAhead(w, k), base);
    if (halt < Infinity) want = Math.min(want, Math.sqrt(2 * BRAKING * base * halt));
    if (stop >= 0 && stop < Infinity) want = Math.min(want, Math.sqrt(2 * BRAKING * base * stop));
    if (k.speed === undefined) k.speed = Math.min(base, want);
    k.speed = nextSpeed(k.speed, want, base, dt);
    let full = k.speed * dt, left = full;
    if (halt <= HALT_SLACK && k.halt > 0) k.halt -= dt;
    /* At a closed crossing, a bus stop or a full station, or queued behind
     * one that is: `waitsFor`, the one at the head of its queue. */
    k.atCrossing = (train >= 0 && train < Infinity && train <= full + 0.5) || halt <= full + 0.5;
    k.waitsFor = k.atCrossing ? k : null;
    if (stop >= 0) left = Math.min(left, stop);
    left = Math.min(left, halt);
    /* Caught on a crossing as it closes, it gets off it, through any
     * vehicle in its way. */
    if (closed.has(k.tx + k.ty * w.size)) k.ghost = Math.max(k.ghost || 0, FOLLOW_GHOST);
    if (k.ghost > 0) {
      k.ghost -= dt;
    } else {
      const gap = far <= FOLLOW_LOOK ? far : Infinity;
      if (gap < Infinity) left = Math.min(left, full * clamp((gap - FOLLOW_GAP) / (FOLLOW_LOOK - FOLLOW_GAP), 0, 1), Math.max(0, gap - FOLLOW_GAP));
      const head = gap < Infinity ? trucks[beyond].waitsFor : null;
      if (head && head !== k && head.atCrossing && left <= full * 0.05) k.waitsFor = head;
      /* Held up, it pulls away again from the speed it was held to. */
      if (dt > 0) k.speed = Math.min(k.speed, left / dt);
      k.waited = left <= full * 0.05 && !k.waitsFor ? (k.waited || 0) + dt : 0;
      if (k.waited > FOLLOW_PATIENCE) {
        k.ghost = FOLLOW_GHOST;
        k.waited = 0;
      }
    }
    while (left > 0) {
      if (!k.route.length) enterNextTile(w, k);
      const target = k.route[0], dx = target[0] - k.x, dy = target[1] - k.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 0) k.dir = directionOf(dx, dy);
      if (dist <= left) {
        k.x = target[0];
        k.y = target[1];
        left -= dist;
        k.route.shift();
      } else {
        k.x += dx / dist * left;
        k.y += dy / dist * left;
        left = 0;
      }
    }
    steer(w, k);
    const toEdge = routeLeft(k);
    const parks = k.plan.length && parksAt(w, k, k.plan[0]);
    if (k.bay !== undefined && toEdge <= axleOf(k) && (parks || (k.plan.length && turnsBackAt(w, k, k.plan[0])))) {
      const { x, y, from } = k.plan.shift();
      (parks ? startParking : startTurningBack)(k, x, y, from, axleOf(k) - toEdge, axleOf(k), k.type < FIRST_CAR);
    }
    if (k.type === CYCLISTS) layTracks(k);
    /* Those after it see it where it is now. */
    const [x, y] = seenAt(k, motionOf(k));
    places[i * PLACE_FIELDS] = x;
    places[i * PLACE_FIELDS + 1] = y;
    grid.place(i, x, y);
  });
  trucks.forEach((k, i) => {
    if (k.type !== CYCLISTS) brakeLights(k, Math.hypot(k.x - before[i][0], k.y - before[i][1]), dt);
  });
};

/* A truck, bus or car, turned as it is and tilted as the road under it, as
 * poseSprite() has it, or null off screen. */
truckMethods.truckSprite = function (k) {
  const w = this.world, [x, y] = bodyOf(k), z = w.pixelZ(x, y);
  if (!mayShow(this, x, y, z)) return null;
  const facing = facingOf(k), turn = seenTurn(facing), way = wayOf(facing), axle = axleOf(k), ax = way[0] * axle, ay = way[1] * axle;
  const slope = steepness(w.pixelZ(x + ax, y + ay) - w.pixelZ(x - ax, y - ay), 2 * axle);
  const model = roadModel(k), pose = poseOf(model.kind, model.type, turn, { pitch: clamp(slope, -STEEPEST, STEEPEST) });
  return poseSprite(this, k, pose, seatOf(k.type, turn).map((v) => v * ROAD_SIZE), x, y, z, ROAD_SIZE);
};

/* All the cyclists, each on its own (ridersOf() in cyclists.js). */
truckMethods.riders = function () {
  return this.trucks.filter((k) => k.type === CYCLISTS).flatMap((k) => ridersOf(k, motionOf(k)));
};
truckMethods.riderSprite = function (r) { return riderPose(this, r); };

/* The road vehicles in view's lists, as [vehicle, the method that draws it]. */
truckMethods.roadSprites = function () {
  return this.trucks.filter((k) => k.type !== CYCLISTS).map((k) => [k, this.truckSprite]).concat(this.riders().map((r) => [r, this.riderSprite]));
};

/* The cyclist drawn at canvas pixel (px, py), give or take RIDER_SLOP
 * sprite pixels, the one in front if several, or null. */
const RIDER_SLOP = 3;
truckMethods.riderAt = function (px, py) {
  if (!isOn(SHOW_ROAD_VEHICLES)) return null;
  return this.riders().sort((a, b) => nearness(b.x, b.y) - nearness(a.x, a.y)).find((r) => {
    const e = this.riderSprite(r);
    return e && onPose(e, px, py, RIDER_SLOP);
  }) || null;
};

/* The truck, bus or car drawn at canvas pixel (px, py), give or take TRUCK_SLOP
 * sprite pixels, the one in front if several, or null; not cyclists. */
const TRUCK_SLOP = 2;
truckMethods.truckAt = function (px, py) {
  if (!isOn(SHOW_ROAD_VEHICLES)) return null;
  let front = null;
  this.trucks.forEach((k) => {
    if (k.type === CYCLISTS || (front && nearness(front.x, front.y) >= nearness(k.x, k.y))) return;
    const e = this.truckSprite(k);
    if (e && onPose(e, px, py, TRUCK_SLOP)) front = k;
  });
  return front;
};

/* From dusk (vehicleLit() in page/daylight.js), the headlights of the road vehicles and trains' engines
 * (trainHeadlights() in trains.js) on screen or a beam's length off it,
 * those on screen first and then the nearest, up to MAX_HEADLIGHTS, for
 * the shaders (HEADLIGHT_GLSL in render/shaders/citylights.js), at the copy of the map
 * nearest the camera: HEADLIGHT_FRONT ahead of each road vehicle's
 * middle, CAR_FRONT of a car's, the cyclists' CYCLIST_LIGHT as strong. As { data, count }, or
 * null. */
const HEADLIGHT_FRONT = 5 * ROAD_SIZE, CAR_FRONT = 3.2 * ROAD_SIZE, CYCLIST_LIGHT = 0.45, HEADLIGHT_MARGIN = 70;
truckMethods.headlightUniforms = function () {
  if (!isOn(FLAG_VEHICLE_LIGHTS)) return null;
  const beam = beamStrength();
  let lights = [];
  if (this.trucks && isOn(SHOW_ROAD_VEHICLES)) {
    this.trucks.forEach((k, i) => {
      if (!vehicleLit(i)) return;
      const [dx, dy] = wayOf(facingOf(k)), [x, y] = bodyOf(k), front = k.type < FIRST_CAR ? HEADLIGHT_FRONT : CAR_FRONT;
      lights.push([x + dx * front, y + dy * front, dx, dy, k.type === CYCLISTS ? CYCLIST_LIGHT : 1]);
    });
  }
  if (this.trainHeadlights) lights = lights.concat(this.trainHeadlights());
  let data = this.headlightData || (this.headlightData = new Float32Array(MAX_HEADLIGHTS * 4)), n = 0;
  const c = this.canvas, s = this.scale, m = HEADLIGHT_MARGIN * s, near = [];
  lights.forEach((l) => {
    const p = this.nearCamera(l[0], l[1]), [px, py] = this.canvasPoint(p[0], p[1], this.world.pixelZ(p[0], p[1]));
    /* How far off the screen it is, in canvas pixels: 0 on it. */
    const off = Math.max(0, -px, px - c.width, -py, py - c.height);
    if (off <= m) near.push({ p, l, off });
  });
  near.sort((a, b) => a.off - b.off);
  for (let i = 0; i < near.length && n < MAX_HEADLIGHTS; i++) {
    const e = near[i], strength = e.l[4] * beam;
    data.set([e.p[0], e.p[1], e.l[2] * strength, e.l[3] * strength], n * 4);
    n++;
  }
  return n ? { data, count: n } : null;
};

/* With those, the tail lamps, as entries like trainLights()' in trains.js:
 * two on the back of each truck and bus, at TAIL_LAMPS of its model, of
 * TAIL_SIZE sprite pixels, and of each car, at CAR_LAMPS, of CAR_LAMP_SIZE, and one under each cyclist's saddle, at
 * CYCLE_LAMP, of CYCLE_LAMP_SIZE. While it brakes (brakeLights()) they are of
 * BRAKE_COLOUR, much lighter, and on by day too. They are
 * hidden unless its back is turned to the viewer, by TAIL_SEEN, the sine of
 * its turn. */
const TAIL_LAMPS = [[-14, 3.1, 3], [-14, -3.1, 3]], TAIL_SIZE = 1.5, TAIL_SEEN = 0.1, TAIL_COLOUR = [150, 18, 14], BRAKE_COLOUR = [255, 88, 88];
const CAR_LAMPS = [[-8.7, 2.3, 2.9], [-8.7, -2.3, 2.9]], CAR_LAMP_SIZE = 1.2;
const CYCLE_LAMP = [-3, 0, 4.4], CYCLE_LAMP_SIZE = 1;
truckMethods.tailLights = function () {
  if (!this.trucks || !isOn(SHOW_ROAD_VEHICLES) || !isOn(FLAG_VEHICLE_LIGHTS)) return [];
  const out = [], s = this.scale;
  /* On vehicle or rider k, drawn as `e`, `size` of its model's full size. */
  const add = (k, e, size, lamps, across) => {
    if (!e) return;
    const colour = k.braking ? BRAKE_COLOUR : TAIL_COLOUR;
    const place = placer(e.pose), [left, top] = e.pose.box, p = this.nearCamera(k.x, k.y);
    lamps.forEach((lamp) => {
      const at = place(lamp), x = e[5] + (at[0] - left) * s * size, y = e[6] + (-at[1] - top) * s * size;
      const lit = lampSprite(Math.round(x - across * camera.zoom * s / 2), Math.round(y - across * camera.zoom * s / 2), s * across / LAMP_SIZE, colour);
      out.push({ e: lit, lit: true, tail: true, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: nearness(...p) });
    });
  };
  const away = (k) => Math.sin(seenTurn(facingOf(k))) >= TAIL_SEEN;
  this.trucks.forEach((k, i) => {
    if (!vehicleLit(i) && !k.braking) return;
    if (k.type === CYCLISTS) ridersOf(k, motionOf(k)).filter(away).forEach((r) => { add(r, this.riderSprite(r), 1, [CYCLE_LAMP], CYCLE_LAMP_SIZE); });
    else if (away(k)) add(k, this.truckSprite(k), ROAD_SIZE, ...(k.type < FIRST_CAR ? [TAIL_LAMPS, TAIL_SIZE] : [CAR_LAMPS, CAR_LAMP_SIZE]));
  });
  return out;
};

/* The mail truck's sign, centred above it. */
truckMethods.mailSignRect = function () {
  const k = this.mailTruck, c = this.mailSign;
  return spriteRect(this, k, [c.width, c.height, -c.width / 2, -c.height - SIGN_RISE], k.x, k.y, this.world.pixelZ(k.x, k.y));
};

/* The sign, as an entry like vehicleSprites()' in viewport.js, or null:
 * it goes over the vehicles and trees (over: true), as OpenTTD draws
 * signs last. */
truckMethods.mailSignSprite = function () {
  if (!this.mailTruck || !isOn(SHOW_ROAD_VEHICLES) || camera.zoom < POSTS_SEEN) return null;
  const c = this.mailSign, e = spriteIn(this, c, 0, 0, c.width, c.height, this.mailSignRect());
  return e && { e, over: true };
};

/* Is canvas pixel (px, py) on the mail truck or its sign? */
truckMethods.hitsMailTruck = function (px, py) {
  if (!this.mailTruck || !isOn(SHOW_ROAD_VEHICLES)) return false;
  const e = this.truckSprite(this.mailTruck);
  return [e ? e.slice(5) : [0, 0, 0, 0], this.mailSignRect()].some((r) => px >= r[0] && py >= r[1] && px < r[0] + r[2] && py < r[1] + r[3]);
};
