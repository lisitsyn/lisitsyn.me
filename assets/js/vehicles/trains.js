/*
 * Trains running the railway network, kept apart by path reservation and
 * path signals (train_cmd.cpp, pbs.cpp, signal.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_RAIL, directionBySigns } from "../world/map.js";
import { PLATFORM_LENGTH, TRACK_LEFT, TRACK_LOWER, TRACK_RIGHT, TRACK_UPPER, TRACK_X, TRACK_Y } from "../world/rails.js";
import { CURVE_STEPS } from "../world/track.js";
import { SHOW_TRAINS, isOn } from "../page/settings.js";
import { vehicleLit } from "../page/daylight.js";
import { litWindows } from "../render/citylights.js";
import { lightSprite } from "./lights.js";
import { spriteIn, spriteRect } from "./sprites.js";

export const trainMethods = {};

/* Trains run between the terminus stations of the network (rails.js): a
 * train waits at its platform, then leaves for a station it can reach
 * without reversing, speeds up, slows down to stop at the buffers there,
 * and waits again. Turning round at a terminus, the engine runs round
 * its train while it waits, so it always leads: the cars close up
 * towards the buffers and the engine takes the far end. At night the
 * engine's headlamp shines and lights the track ahead (trainHeadlights()),
 * and the last car shows a red tail lamp; the passenger carriages'
 * windows are lit (trainWindows()).
 *
 * As with path signals in OpenTTD, a train only leaves once it has
 * reserved every track piece to the far platform, which is its next safe
 * waiting position (TryPathReserve(), IsSafeWaitingPosition()). A piece
 * cannot be reserved while another train holds it or a piece on the same
 * tile it would cross (TracksOverlap()). The one-way path signal at the
 * platform's exit stays red until then, shows green for the reserved
 * path, and goes red again once the train passes it. Each piece is freed
 * once the last vehicle has left it (ClearPathReservation()). With one
 * train fewer than stations, some station always has its platform free,
 * so some waiting train can always go: the trains never lock each other
 * out.
 *
 * So that a train with a long way to go is not kept waiting for ever by
 * trains on short trips, trains ready to leave try in the order they got
 * ready, and the first of them that is held only by moving trains claims
 * the tiles of its path: no train after it may reserve them meanwhile.
 *
 * Diesel engines of 1985 with passenger carriages, or mail and goods vans.
 * Per vehicle, the OpenGFX views for Direction N..E as [w, h, xoffs,
 * yoffs]; S..W use the same sprites (_engine_sprite_and is 3). Printed by
 * tools/build_opengfx_rail.py. */
const TRAIN_VIEWS = [[[8,28,-3,-18],[20,22,-14,-15],[29,18,-16,-14],[20,22,-6,-15]],[[8,28,-3,-18],[20,22,-14,-15],[29,18,-16,-14],[20,22,-6,-15]],[[8,22,-3,-12],[20,16,-14,-9],[29,12,-16,-8],[20,16,-6,-9]],[[8,22,-3,-12],[20,16,-14,-9],[29,12,-16,-8],[20,16,-6,-9]],[[8,22,-3,-12],[20,16,-14,-9],[29,12,-16,-8],[20,16,-6,-9]]];
const TRAIN_CELL_W = 32, TRAIN_CELL_H = 32;
const UU_37 = 0, FLOSS_47 = 1, PASSENGER = 2, MAIL = 3, GOODS = 4;
/* Each as long as fits a platform (PLATFORM_LENGTH tiles, rails.js) with
 * BUFFER_GAP to spare: seven vehicles. */
const CONSISTS = [
  [UU_37, PASSENGER, PASSENGER, PASSENGER, PASSENGER, PASSENGER, PASSENGER],
  [FLOSS_47, MAIL, MAIL, GOODS, GOODS, GOODS, GOODS],
];
const VEHICLE_LENGTH = 8;            // world units, as for original vehicles
const BUFFER_GAP = 4;                // world units left before the buffers
const TRAIN_SPEED = 32;              // world units per second, two tiles
const TRAIN_ACCELERATION = 12;       // world units per second squared
const STATION_WAIT = [3, 6];         // seconds at a platform
const ALL_PIECES = [TRACK_X, TRACK_Y, TRACK_UPPER, TRACK_LOWER, TRACK_LEFT, TRACK_RIGHT];
const TRACK_HORZ = TRACK_UPPER | TRACK_LOWER, TRACK_VERT = TRACK_LEFT | TRACK_RIGHT;
const PLATFORM_PIECES = PLATFORM_LENGTH; // a trip's first pieces are its platform

/* The Direction (N..NW) nearest a world movement's. */
function directionOf(dx, dy) {
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4;
  return Math.max(directionBySigns(Math.round(Math.cos(a)), Math.round(Math.sin(a))), 0);
}

/* A line's route with the distance along it to each point, and to where
 * each piece of track (CURVE_STEPS points) starts and the last ends. */
function routeOf(points) {
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0], dy = points[i][1] - points[i - 1][1];
    along.push(along[i - 1] + Math.sqrt(dx * dx + dy * dy));
  }
  return { points, along, ends: along.filter((_, i) => i % CURVE_STEPS === 0), length: along[along.length - 1] };
}

/* The point at distance d along a route, as [x, y]. */
function pointAt(route, d) {
  let p = route.points, a = route.along, lo = 0, hi = a.length - 1;
  d = Math.min(Math.max(d, 0), route.length);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= d) lo = mid; else hi = mid;
  }
  const f = a[hi] > a[lo] ? (d - a[lo]) / (a[hi] - a[lo]) : 0;
  const dx = p[hi][0] - p[lo][0], dy = p[hi][1] - p[lo][1];
  return [p[lo][0] + dx * f, p[lo][1] + dy * f];
}

function waitTime() {
  return STATION_WAIT[0] + Math.random() * (STATION_WAIT[1] - STATION_WAIT[0]);
}

trainMethods.attachTrains = function (sprites) {
  const w = this.world;
  this.trainSprites = sprites;
  this.reserved = new Map();
  this.trips = w.railStations.map((st, i) => w.railTrips(i).map((trip) => ({ to: trip.to, pieces: trip.pieces, route: routeOf(w.tripPoints(trip.pieces)) })));
  this.signals = w.railStations.map((st) => {
    const tx = st.signal.tile % w.size, ty = (st.signal.tile - tx) / w.size;
    return { x: tx * 16 + 8, y: ty * 16 + 8, green: false, sprites: [w.signalSprite(st.signal, false), w.signalSprite(st.signal, true)] };
  });
  this.trains = [];
  this.railClock = 0;
  for (let i = 0; i + 1 < w.railStations.length && this.trips[i].length; i++) {
    const cars = CONSISTS[i % CONSISTS.length], trip = this.trips[i][0];
    const train = {
      station: i, trip, moving: false, head: headAtStart(cars.length), speed: 0, wait: Math.random() * STATION_WAIT[1], ready: 0, held: [], signal: null,
      cars: cars.map((type) => ({ type, x: 0, y: 0, way: [1, 0], dir: 0 })),
    };
    this.reservePath(train, trip, PLATFORM_PIECES);
    placeCars(train);
    this.trains.push(train);
  }
  this.updateMode();
};

/* Where the leading vehicle stands at the start of a trip, the last one
 * BUFFER_GAP from the buffers behind. */
function headAtStart(count) { return BUFFER_GAP + (count - 1) * VEHICLE_LENGTH; }

/* Car i sits i vehicle lengths behind the leading one, facing the way the
 * train is going: `way`, a unit vector, from its rear bogie to its front
 * one, BOGIE either side of its middle, and the view nearest that. */
const BOGIE = 3;
function placeCars(train) {
  train.cars.forEach((car, i) => {
    const p = pointAt(train.trip.route, train.head - i * VEHICLE_LENGTH);
    const d = train.head - i * VEHICLE_LENGTH, a = pointAt(train.trip.route, d - BOGIE), b = pointAt(train.trip.route, d + BOGIE);
    const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy);
    car.x = p[0];
    car.y = p[1];
    car.way = [dx / n, dy / n];
    car.dir = directionOf(dx, dy);
  });
}

/* At the buffers, turn the train round with its engine leading: the
 * cars, last first, each move up one place towards the buffers, and the
 * engine runs round to where the last car stood; all face the other way. */
function runRound(train) {
  const at = train.cars.map((c) => [c.x, c.y, c.way, c.dir]).reverse();
  const engine = train.cars.shift();
  train.cars.reverse();
  train.cars.unshift(engine);
  train.cars.forEach((c, i) => {
    c.x = at[i][0];
    c.y = at[i][1];
    c.way = at[i][2].map((v) => -v);
    c.dir = (at[i][3] + 4) % 8;
  });
}

function pieceKey(tile, piece) { return tile * 64 + piece; }

/* The trains holding pieces the train would need for the trip's first
 * `count` pieces, or claimed tiles (a Set) it may not take; stops at the
 * first when `any`. */
trainMethods.blockers = function (train, trip, count, claimed, any) {
  const out = [];
  for (let j = 0; j < count && !(any && out.length); j++) {
    const tile = trip.pieces[j][0], piece = trip.pieces[j][1];
    if (claimed?.has(tile)) out.push(null);
    for (const other of ALL_PIECES) {
      const owner = this.reserved.get(pieceKey(tile, other));
      if (!owner || owner === train) continue;
      const both = other | piece;
      if (other === piece || (both !== TRACK_HORZ && both !== TRACK_VERT)) out.push(owner);
    }
  }
  return out;
};

/* Give up what the train holds and reserve the trip's first `count`
 * pieces, each to be freed once the train's tail is past its end. */
trainMethods.reservePath = function (train, trip, count) {
  this.release(train, Infinity);
  const ends = trip.route.ends;
  for (let j = 0; j < count; j++) {
    const key = pieceKey(trip.pieces[j][0], trip.pieces[j][1]);
    this.reserved.set(key, train);
    train.held.push({ key, start: ends[j], end: ends[j + 1] });
  }
};

/* Free the pieces the train has left behind: those ending before `tail`. */
trainMethods.release = function (train, tail) {
  const reserved = this.reserved;
  train.held = train.held.filter((h) => {
    if (h.end > tail) return true;
    reserved.delete(h.key);
    return false;
  });
};

/* A waiting train picks, at random, a trip whose path it can reserve,
 * keeping off claimed tiles. */
trainMethods.depart = function (train, claimed) {
  const trips = this.trips[train.station].slice();
  for (let i = trips.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)), tmp = trips[i];
    trips[i] = trips[j];
    trips[j] = tmp;
  }
  const trip = trips.find((t) => !this.blockers(train, t, t.pieces.length, claimed, true).length);
  if (!trip) return false;
  this.reservePath(train, trip, trip.pieces.length);
  train.trip = trip;
  train.head = headAtStart(train.cars.length);
  train.moving = true;
  train.signal = this.signals[train.station];
  train.signal.green = true;
  return true;
};

/* The tiles of a trip the train could take once the trains now moving
 * are out of the way, or null. */
trainMethods.claimFor = function (train) {
  const trip = this.trips[train.station].find((t) => this.blockers(train, t, t.pieces.length, null, false).every((o) => o.moving));
  return trip ? new Set(trip.pieces.map((p) => p[0])) : null;
};

trainMethods.updateTrains = function (dt) {
  this.railClock += dt;
  const ready = this.trains.filter((train) => {
    if (train.moving) return false;
    if (train.wait > 0) {
      train.wait -= dt;
      train.ready = this.railClock;
    }
    return train.wait <= 0;
  });
  ready.sort((a, b) => a.ready - b.ready);
  let claimed = null;
  ready.forEach((train) => {
    if (!this.depart(train, claimed) && !claimed) claimed = this.claimFor(train);
  });
  this.trains.forEach((train) => {
    if (!train.moving) return;
    const route = train.trip.route, max = route.length - BUFFER_GAP, left = max - train.head;
    /* Brake in time to stop at the buffers. */
    train.speed = Math.min(train.speed + TRAIN_ACCELERATION * dt, TRAIN_SPEED, Math.sqrt(2 * TRAIN_ACCELERATION * left) + 1);
    const step = Math.min(train.speed * dt, left);
    train.head += step;
    /* The signal turns red once the train is past it. */
    if (train.signal && train.head + VEHICLE_LENGTH / 2 > route.ends[PLATFORM_PIECES]) {
      train.signal.green = false;
      train.signal = null;
    }
    this.release(train, train.head - (train.cars.length - 0.5) * VEHICLE_LENGTH);
    if (step === left) {
      train.moving = false;
      train.station = train.trip.to;
      train.speed = 0;
      train.wait = waitTime();
      placeCars(train);
      runRound(train);
      return;
    }
    placeCars(train);
  });
};

/* Level crossings are closed to the road (as OpenTTD bars a crossing a
 * path is reserved over) from when a train holding the track across one
 * is CROSSING_WARNING world units from it till its last car has left it:
 * the closed crossings' tiles, a Set, for the road vehicles (trucks.js). */
const CROSSING_WARNING = 96;
trainMethods.closedCrossings = function () {
  const out = new Set(), w = this.world;
  (this.trains || []).forEach((train) => {
    if (!train.moving) return;
    train.held.forEach((h) => {
      const tile = Math.floor(h.key / 64);
      if (w.road[tile] && h.start - train.head < CROSSING_WARNING) out.add(tile);
    });
  });
  return out;
};

/* Lamps: on the engine's nose, HEAD_LAMP up, and on the last car's
 * tail, TAIL_LAMP up, in world units, half a vehicle from its middle. */
const HEAD_LAMP = 5, TAIL_LAMP = 3, HEADLAMP = [[255, 255, 236], [230, 214, 150]], TAIL_RED = [[255, 150, 140], [210, 30, 30]];
const TRAIN_BEAM = 1.3;

/* The point half a vehicle ahead (side 1) or behind (-1) car k. */
function carEnd(k, side) {
  const d = k.way;
  return [k.x + side * d[0] * VEHICLE_LENGTH / 2, k.y + side * d[1] * VEHICLE_LENGTH / 2, d[0], d[1]];
}

/* From dusk (vehicleLit() in page/daylight.js), the trains' head and tail lamps on screen as entries like
 * vehicleSprites()' in viewport.js, lit (as bright as HDR goes, behind
 * what is nearer the viewer). */
trainMethods.trainLights = function () {
  if (!this.trains || !isOn(SHOW_TRAINS)) return [];
  const out = [], s = this.scale, o = this.origin(), w = this.world, W = this.canvas.width, H = this.canvas.height;
  this.trains.forEach((train, i) => {
    if (!vehicleLit(i)) return;
    const cars = train.cars;
    [[carEnd(cars[0], 1), HEAD_LAMP, HEADLAMP], [carEnd(cars[cars.length - 1], -1), TAIL_LAMP, TAIL_RED]].forEach((l) => {
      const p = this.nearCamera(l[0][0], l[0][1]), z = w.pixelZ(p[0], p[1]) + l[1];
      const px = o[0] + Math.round((p[1] - p[0]) * 2 * s), py = o[1] + Math.round((p[0] + p[1] - z) * s);
      if (px < -4 * s || py < -4 * s || px > W + 4 * s || py > H + 4 * s) return;
      out.push({ e: lightSprite([0, 0], px, py, s, l[2]), lit: true, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: p[0] + p[1] });
    });
  });
  return out;
};

/* The reflection on the carriages' panes, besides WINDOW_COLOURS. */
const PANE_SHINE = [[88, 96, 112]];
/* Side on, a carriage going E or W, view SIDE_ON, shows three times the
 * glass it does on the diagonals; only the top row of its panes is lit
 * there, so it is no brighter: those SIDE_DARK [row, rows] down its cell
 * are not. */
const SIDE_ON = 2, SIDE_DARK = [6, 2];

/* With those, the passenger carriages' windows, every one lit (litWindows()
 * in citylights.js), over their sprites, as entries like trainLights()',
 * marked windows. */
trainMethods.trainWindows = function () {
  if (!this.trainSprites || !isOn(SHOW_TRAINS) || !this.trains.some((_, i) => vehicleLit(i))) return [];
  if (!this.trainWindowSheet) {
    this.trainWindowSheet = litWindows(this.trainSprites, [PASSENGER], TRAIN_CELL_H, 1, PANE_SHINE);
    this.trainWindowSheet.getContext("2d").clearRect(SIDE_ON * TRAIN_CELL_W, PASSENGER * TRAIN_CELL_H + SIDE_DARK[0], TRAIN_CELL_W, SIDE_DARK[1]);
  }
  const out = [];
  this.trains.forEach((train, i) => {
    if (!vehicleLit(i)) return;
    train.cars.forEach((k) => {
      const e = k.type === PASSENGER ? this.carSprite(k) : null;
      if (!e) return;
      e[0] = this.trainWindowSheet;
      const p = this.nearCamera(k.x, k.y);
      out.push({ e, lit: true, windows: true, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: p[0] + p[1] });
    });
  });
  return out;
};

/* From dusk, where the engines' headlamps are and the way they shine, as
 * [x, y, dx, dy, strength] in world units, for the beams (headlightUniforms()
 * in trucks.js). */
trainMethods.trainHeadlights = function () {
  if (!this.trains || !isOn(SHOW_TRAINS)) return [];
  return this.trains.filter((_, i) => vehicleLit(i)).map((train) => {
    const e = carEnd(train.cars[0], 1);
    return [e[0], e[1], e[2], e[3], TRAIN_BEAM];
  });
};

/* A signal's sprite, drawn like a vehicle's as it changes, as
 * drawImage()'s arguments (see truckSprite() in trucks.js), or null when
 * it is off screen. */
trainMethods.signalSprite = function (signal) {
  const s = this.scale, o = this.originAt(signal.x, signal.y), e = signal.sprites[signal.green ? 1 : 0];
  return spriteIn(this, this.atlases[ATLAS_RAIL], e[1], e[2], e[3], e[4], [o[0] + e[5] * s, o[1] + e[6] * s, e[3] * s, e[4] * s]);
};

/* The engine or car drawn at canvas pixel (px, py), give or take CAR_SLOP
 * sprite pixels, or null: the one whose middle is nearest, as the sprites
 * of a train's cars overlap. */
const CAR_SLOP = 2;
trainMethods.carAt = function (px, py) {
  if (!this.trainSprites || !isOn(SHOW_TRAINS)) return null;
  const pad = CAR_SLOP * this.scale;
  let best = null, least = Infinity;
  this.trains.forEach((train) => train.cars.forEach((k) => {
    const e = this.carSprite(k);
    if (!e || px < e[5] - pad || py < e[6] - pad || px >= e[5] + e[7] + pad || py >= e[6] + e[8] + pad) return;
    const d = Math.hypot(px - e[5] - e[7] / 2, py - e[6] - e[8] / 2);
    if (d >= least) return;
    best = k;
    least = d;
  }));
  return best;
};

/* One rail vehicle's sprite as drawImage()'s arguments (see truckSprite()
 * in trucks.js), or null when it is off screen. */
trainMethods.carSprite = function (k) {
  const view = k.dir & 3, v = TRAIN_VIEWS[k.type][view], r = spriteRect(this, k, v, k.x, k.y, this.world.pixelZ(k.x, k.y));
  return spriteIn(this, this.trainSprites, view * TRAIN_CELL_W, k.type * TRAIN_CELL_H, v[0], v[1], r);
};
