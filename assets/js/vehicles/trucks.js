/*
 * Trucks, buses and groups of cyclists wandering the roads (roadveh_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { directionBySigns } from "../world/map.js";
import { signCanvas } from "../extras/money.js";
import { SHOW_ROAD_VEHICLES, isOn } from "../page/settings.js";
import { beamStrength, vehicleLit } from "../page/daylight.js";
import { MAX_HEADLIGHTS } from "../render/shaders/citylights.js";
import { ROAD_DIRS } from "../world/towns.js";
import { GROUP_LENGTH, layTracks, rearOf, riderPose, ridersOf } from "./cyclists.js";
import { LAMP_SIZE, lampSprite, onPose } from "./lights.js";
import { Nearby } from "./nearby.js";
import { facingOf, placer, poseOf, poseSprite, seat, steepness, turnOf, wayOf } from "./poses.js";
import { spriteIn, spriteRect } from "./sprites.js";

export const truckMethods = {};

/* One MPS Mail Truck carries a sign with the email address, like a
 * station sign in OpenTTD: white small text on the company colour. It
 * starts on the road nearest the start tile, so it is in view, and a
 * click on it or its sign opens MAIL_URL (see main.js). */
export const MAIL_ADDRESS = "lisitsyn@hey.com", MAIL_URL = `mailto:${MAIL_ADDRESS}`;
const MAIL_TRUCK = 0;                // row of the MPS Mail Truck in TRUCK_VIEWS
const SIGN_FILL = "#548414";
const SIGN_RISE = 10;                // px above the road, over the truck

/* Mail and goods trucks and buses of 1985 wander the roads: at each tile
 * a vehicle picks a random way on, never back unless the road ends. They
 * keep to the left of the road, as in Britain, queue behind one another
 * (see FOLLOW_LOOK), speed up on long straights and slow for turns (see
 * SPRINT_TILES), and round a tile's corner when turning,
 * the way OpenTTD's road vehicles follow _road_drive_data. Per
 * vehicle, trucks first, then buses, 3D models (roadmodels.js), the
 * OpenGFX views they are modelled on for Direction N..NW as [w, h, xoffs,
 * yoffs]; printed by tools/build_opengfx_trucks.py. */
const TRUCK_VIEWS = [[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]]];
const seatOf = seat("road", 0, TRUCK_VIEWS);
/* A vehicle's axles are AXLE world units ahead of its middle and behind it,
 * where it stands on the road, tilted STEEPEST radians at most. It steers
 * by them (steer()). */
const AXLE = 3, STEEPEST = 0.25;
const TRUCK_SPEED = 24;              // world units per second, about 1.5 tiles
const ROAD_TILES_PER_TRUCK = 3, MAX_TRUCKS = 96;
const TRUCK_TYPES = 4, ROAD_TILES_PER_BUS = 6, MAX_BUSES = 48;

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
 * road ahead it speeds up to SPRINT; it takes turns, and turns back at a
 * road's end, at CORNER, braking in time to be down to it there. It
 * gains ACCELERATION and sheds up to BRAKING of its speed a second. It
 * picks its way PLAN_TILES ahead, so it knows how far the road runs
 * straight: enough for SPRINT_TILES and the braking after them. */
const SPRINT_TILES = 3, SPRINT = 1.5, CORNER = 0.6;
const ACCELERATION = 0.5, BRAKING = 1;
const PLAN_TILES = 5;

/* How many trucks and buses a map with `roadTiles` road tiles gets. */
export function roadVehicleCounts(roadTiles) {
  return {
    trucks: Math.min(MAX_TRUCKS, Math.round(roadTiles / ROAD_TILES_PER_TRUCK)),
    buses: Math.min(MAX_BUSES, Math.round(roadTiles / ROAD_TILES_PER_BUS)),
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
 * road ends it turns back round a half circle, or one stretched on to
 * TURN_BACK beyond the tile's middle. */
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
    if (w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length) tiles.push(t);
  }
  const counts = roadVehicleCounts(tiles.length), trucks = counts.trucks, buses = counts.buses;
  this.trucks = [];
  for (let i = 0; i < trucks + buses; i++) {
    this.trucks.push(newTruck(w, tiles[Math.floor(Math.random() * tiles.length)], i < trucks
      ? Math.floor(Math.random() * TRUCK_TYPES)
      : TRUCK_TYPES + Math.floor(Math.random() * (TRUCK_VIEWS.length - TRUCK_TYPES))));
  }
  const cyclists = Math.min(MAX_CYCLISTS, Math.round(tiles.length / ROAD_TILES_PER_CYCLISTS));
  for (let i = 0; i < cyclists; i++) this.trucks.push(newTruck(w, tiles[Math.floor(Math.random() * tiles.length)], CYCLISTS));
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
 * leaves by (`to`), picked at random, never back unless the road ends. */
function planAhead(w, k) {
  const plan = k.plan || (k.plan = []);
  let last = plan[plan.length - 1], x = last ? last.x : k.tx, y = last ? last.y : k.ty, heading = last ? last.to : k.heading;
  while (plan.length < PLAN_TILES) {
    const h = ROAD_DIRS[heading], back = (heading + 2) % 4;
    x += h[1];
    y += h[2];
    const exits = w.roadExits(x, y).filter((d) => d !== back);
    const to = exits.length ? exits[Math.floor(Math.random() * exits.length)] : back;
    plan.push({ x, y, from: heading, to });
    heading = to;
  }
}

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

/* Turn truck k as it rolls: its front wheels are on its way, AXLE ahead,
 * and pull the back ones, k.rear, after them, twice AXLE behind, so it
 * swings round as far as it drives and never on the spot. */
function steer(w, k) {
  const front = pointOn(w, k, AXLE);
  if (!k.rear) {
    const m = motionOf(k);
    k.rear = [k.x - m[0] * AXLE, k.y - m[1] * AXLE];
  }
  const dx = front[0] - k.rear[0], dy = front[1] - k.rear[1], d = Math.hypot(dx, dy);
  if (d < 1e-6) return;
  k.rear = [front[0] - dx / d * 2 * AXLE, front[1] - dy / d * 2 * AXLE];
  k.facing = turnOf([dx, dy]);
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
  const crossing = (p) => w.rail?.[p.x + p.y * w.size] && w.road[p.x + p.y * w.size];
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

truckMethods.updateTrucks = function (dt) {
  const w = this.world, trucks = this.trucks, places = placesOf(trucks), grid = gridOf(places);
  const closed = this.closedCrossings ? this.closedCrossings() : new Set();
  trucks.forEach((k, i) => {
    const base = k.type === CYCLISTS ? CYCLIST_SPEED : TRUCK_SPEED;
    /* The nearest ahead as far as CROSSING_SEE, which is further than FOLLOW_LOOK. */
    const [far, beyond] = k.ghost > 0 ? [Infinity, -1] : gapAhead(places, grid, i, CROSSING_SEE, k.x, k.y);
    const stop = crossingAhead(w, k, closed, (d) => far < d && trucks[beyond].speed < CROSSING_CRAWL * base);
    const train = stop < Infinity ? crossingAhead(w, k, closed, null) : Infinity;
    let want = speedBeforeTurn(straightAhead(w, k), base);
    if (stop >= 0 && stop < Infinity) want = Math.min(want, Math.sqrt(2 * BRAKING * base * stop));
    if (k.speed === undefined) k.speed = Math.min(base, want);
    k.speed = nextSpeed(k.speed, want, base, dt);
    let full = k.speed * dt, left = full;
    /* At a closed crossing, or queued behind one that is: `waitsFor`,
     * the one at the crossing at the head of its queue. */
    k.atCrossing = train >= 0 && train < Infinity && train <= full + 0.5;
    k.waitsFor = k.atCrossing ? k : null;
    if (stop >= 0) left = Math.min(left, stop);
    /* Caught on a crossing as it closes, it gets off it, through any
     * vehicle in its way. */
    if (closed.has(k.tx + k.ty * w.size)) k.ghost = Math.max(k.ghost || 0, FOLLOW_GHOST);
    if (k.ghost > 0) {
      k.ghost -= dt;
    } else {
      const gap = far <= FOLLOW_LOOK ? far : Infinity;
      if (gap < Infinity) left = Math.min(left, full * Math.max(0, Math.min(1, (gap - FOLLOW_GAP) / (FOLLOW_LOOK - FOLLOW_GAP))), Math.max(0, gap - FOLLOW_GAP));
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
    if (k.type === CYCLISTS) layTracks(k);
    /* Those after it see it where it is now. */
    const [x, y] = seenAt(k, motionOf(k));
    places[i * PLACE_FIELDS] = x;
    places[i * PLACE_FIELDS + 1] = y;
    grid.place(i, x, y);
  });
};

/* A truck or bus, turned as it is and tilted as the road under it, as
 * poseSprite() has it, or null off screen. */
truckMethods.truckSprite = function (k) {
  const w = this.world, z = w.pixelZ(k.x, k.y);
  const turn = facingOf(k), way = wayOf(turn), ax = way[0] * AXLE, ay = way[1] * AXLE;
  const slope = steepness(w.pixelZ(k.x + ax, k.y + ay) - w.pixelZ(k.x - ax, k.y - ay), 2 * AXLE);
  const pose = poseOf("road", k.type, turn, { pitch: Math.max(-STEEPEST, Math.min(STEEPEST, slope)) });
  return poseSprite(this, k, pose, seatOf(k.type, turn).map((v) => v * ROAD_SIZE), k.x, k.y, z, ROAD_SIZE);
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
  return this.riders().sort((a, b) => b.x + b.y - a.x - a.y).find((r) => {
    const e = this.riderSprite(r);
    return e && onPose(e, px, py, RIDER_SLOP);
  }) || null;
};

/* The truck or bus drawn at canvas pixel (px, py), give or take TRUCK_SLOP
 * sprite pixels, the one in front if several, or null; not cyclists. */
const TRUCK_SLOP = 2;
truckMethods.truckAt = function (px, py) {
  if (!isOn(SHOW_ROAD_VEHICLES)) return null;
  let front = null;
  this.trucks.forEach((k) => {
    if (k.type === CYCLISTS || (front && front.x + front.y >= k.x + k.y)) return;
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
 * middle, the cyclists' CYCLIST_LIGHT as strong. As { data, count }, or
 * null. */
const HEADLIGHT_FRONT = 5 * ROAD_SIZE, CYCLIST_LIGHT = 0.45, HEADLIGHT_MARGIN = 70;
truckMethods.headlightUniforms = function () {
  const beam = beamStrength();
  let lights = [];
  if (this.trucks && isOn(SHOW_ROAD_VEHICLES)) {
    this.trucks.forEach((k, i) => {
      if (!vehicleLit(i)) return;
      const [dx, dy] = wayOf(facingOf(k));
      lights.push([k.x + dx * HEADLIGHT_FRONT, k.y + dy * HEADLIGHT_FRONT, dx, dy, k.type === CYCLISTS ? CYCLIST_LIGHT : 1]);
    });
  }
  if (this.trainHeadlights) lights = lights.concat(this.trainHeadlights());
  let data = this.headlightData || (this.headlightData = new Float32Array(MAX_HEADLIGHTS * 4)), n = 0;
  const c = this.canvas, s = this.scale, m = HEADLIGHT_MARGIN * s, o = this.origin(), near = [];
  lights.forEach((l) => {
    const p = this.nearCamera(l[0], l[1]), px = o[0] + (p[1] - p[0]) * 2 * s, py = o[1] + (p[0] + p[1] - this.world.pixelZ(p[0], p[1])) * s;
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
 * TAIL_SIZE sprite pixels, and one under each cyclist's saddle, at
 * CYCLE_LAMP, of CYCLE_LAMP_SIZE. They are hidden unless its back is
 * turned to the viewer, by TAIL_SEEN, the sine of its turn. */
const TAIL_LAMPS = [[-14, 3.1, 3], [-14, -3.1, 3]], TAIL_SIZE = 1.5, TAIL_SEEN = 0.1, TAIL_COLOUR = [255, 45, 35];
const CYCLE_LAMP = [-3, 0, 4.4], CYCLE_LAMP_SIZE = 1;
truckMethods.tailLights = function () {
  if (!this.trucks || !isOn(SHOW_ROAD_VEHICLES)) return [];
  const out = [], s = this.scale;
  /* On vehicle or rider k, drawn as `e`, `size` of its model's full size. */
  const add = (k, e, size, lamps, across) => {
    if (!e) return;
    const place = placer(e.pose), [left, top] = e.pose.box, p = this.nearCamera(k.x, k.y);
    lamps.forEach((lamp) => {
      const at = place(lamp), x = e[5] + (at[0] - left) * s * size, y = e[6] + (-at[1] - top) * s * size;
      const lit = lampSprite(Math.round(x - across * s / 2), Math.round(y - across * s / 2), s * across / LAMP_SIZE, TAIL_COLOUR);
      out.push({ e: lit, lit: true, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: p[0] + p[1] });
    });
  };
  const away = (k) => Math.sin(facingOf(k)) >= TAIL_SEEN;
  this.trucks.forEach((k, i) => {
    if (!vehicleLit(i)) return;
    if (k.type === CYCLISTS) ridersOf(k, motionOf(k)).filter(away).forEach((r) => { add(r, this.riderSprite(r), 1, [CYCLE_LAMP], CYCLE_LAMP_SIZE); });
    else if (away(k)) add(k, this.truckSprite(k), ROAD_SIZE, TAIL_LAMPS, TAIL_SIZE);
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
  if (!this.mailTruck || !isOn(SHOW_ROAD_VEHICLES)) return null;
  const c = this.mailSign, e = spriteIn(this, c, 0, 0, c.width, c.height, this.mailSignRect());
  return e && { e, over: true };
};

/* Is canvas pixel (px, py) on the mail truck or its sign? */
truckMethods.hitsMailTruck = function (px, py) {
  if (!this.mailTruck || !isOn(SHOW_ROAD_VEHICLES)) return false;
  const e = this.truckSprite(this.mailTruck);
  return [e ? e.slice(5) : [0, 0, 0, 0], this.mailSignRect()].some((r) => px >= r[0] && py >= r[1] && px < r[0] + r[2] && py < r[1] + r[3]);
};
