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
import { ATLAS_RAIL, DIR_DELTA } from "../world/map.js";
import { TRACK_LEFT, TRACK_LOWER, TRACK_RIGHT, TRACK_UPPER, TRACK_X, TRACK_Y } from "../world/rails.js";
import { MODE_NIGHT, SHOW_TRAINS, isOn } from "../page/settings.js";
import { lightSprite } from "./lights.js";

export var trainMethods = {};

/* Trains run between the terminus stations of the network (rails.js): a
 * train waits at its platform, then leaves for a station it can reach
 * without reversing, speeds up, slows down to stop at the buffers there,
 * and waits again. Turning round at a terminus, the engine runs round
 * its train while it waits, so it always leads: the cars close up
 * towards the buffers and the engine takes the far end. At night the
 * engine's headlamp shines and lights the track ahead (trainHeadlights()),
 * and the last car shows a red tail lamp.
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
var TRAIN_VIEWS = [[[8,28,-3,-18],[20,22,-14,-15],[29,18,-16,-14],[20,22,-6,-15]],[[8,28,-3,-18],[20,22,-14,-15],[29,18,-16,-14],[20,22,-6,-15]],[[8,22,-3,-12],[20,16,-14,-9],[29,12,-16,-8],[20,16,-6,-9]],[[8,22,-3,-12],[20,16,-14,-9],[29,12,-16,-8],[20,16,-6,-9]],[[8,22,-3,-12],[20,16,-14,-9],[29,12,-16,-8],[20,16,-6,-9]]];
var TRAIN_CELL_W = 32, TRAIN_CELL_H = 32;
var UU_37 = 0, FLOSS_47 = 1, PASSENGER = 2, MAIL = 3, GOODS = 4;
var CONSISTS = [
  [UU_37, PASSENGER, PASSENGER, PASSENGER],
  [FLOSS_47, MAIL, GOODS, GOODS],
];
var VEHICLE_LENGTH = 8;            // world units, as for original vehicles
var BUFFER_GAP = 4;                // world units left before the buffers
var TRAIN_SPEED = 32;              // world units per second, two tiles
var TRAIN_ACCELERATION = 12;       // world units per second squared
var STATION_WAIT = [3, 6];         // seconds at a platform
var ALL_PIECES = [TRACK_X, TRACK_Y, TRACK_UPPER, TRACK_LOWER, TRACK_LEFT, TRACK_RIGHT];
var TRACK_HORZ = TRACK_UPPER | TRACK_LOWER, TRACK_VERT = TRACK_LEFT | TRACK_RIGHT;
var PLATFORM_PIECES = 3;           // a trip's first pieces are its platform

/* Direction (N..NW) of a world movement, by the signs of its steps. */
function directionOf(dx, dy) {
  var sx = Math.sign(Math.round(dx * 100)), sy = Math.sign(Math.round(dy * 100));
  for (var i = 0; i < DIR_DELTA.length; i++) {
    if (DIR_DELTA[i][0] === sx && DIR_DELTA[i][1] === sy) return i;
  }
  return 0;
}

/* A line's route with the distance along it to each point. */
function routeOf(points) {
  var along = [0];
  for (var i = 1; i < points.length; i++) {
    var dx = points[i][0] - points[i - 1][0], dy = points[i][1] - points[i - 1][1];
    along.push(along[i - 1] + Math.sqrt(dx * dx + dy * dy));
  }
  return { points: points, along: along, length: along[along.length - 1] };
}

/* The point at distance d along a route and the direction of the route
 * there, as [x, y, direction]. */
function pointAt(route, d) {
  var p = route.points, a = route.along, lo = 0, hi = a.length - 1;
  d = Math.min(Math.max(d, 0), route.length);
  while (hi - lo > 1) {
    var mid = (lo + hi) >> 1;
    if (a[mid] <= d) lo = mid; else hi = mid;
  }
  var f = a[hi] > a[lo] ? (d - a[lo]) / (a[hi] - a[lo]) : 0;
  var dx = p[hi][0] - p[lo][0], dy = p[hi][1] - p[lo][1];
  return [p[lo][0] + dx * f, p[lo][1] + dy * f, directionOf(dx, dy)];
}

function waitTime() {
  return STATION_WAIT[0] + Math.random() * (STATION_WAIT[1] - STATION_WAIT[0]);
}

trainMethods.attachTrains = function (sprites) {
  var w = this.world;
  this.trainSprites = sprites;
  this.reserved = new Map();
  this.trips = w.railStations.map(function (st, i) {
    return w.railTrips(i).map(function (trip) {
      return { to: trip.to, pieces: trip.pieces, route: routeOf(w.tripPoints(trip.pieces)) };
    });
  });
  this.signals = w.railStations.map(function (st) {
    var tx = st.signal.tile % w.size, ty = (st.signal.tile - tx) / w.size;
    return { x: tx * 16 + 8, y: ty * 16 + 8, green: false, sprites: [w.signalSprite(st.signal, false), w.signalSprite(st.signal, true)] };
  });
  this.trains = [];
  this.railClock = 0;
  for (var i = 0; i + 1 < w.railStations.length && this.trips[i].length; i++) {
    var cars = CONSISTS[i % CONSISTS.length], trip = this.trips[i][0];
    var train = {
      station: i, trip: trip, moving: false, head: headAtStart(cars.length), speed: 0, wait: Math.random() * STATION_WAIT[1], ready: 0, held: [], signal: null,
      cars: cars.map(function (type) { return { type: type, x: 0, y: 0, dir: 0 }; }),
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
 * train is going. */
function placeCars(train) {
  train.cars.forEach(function (car, i) {
    var p = pointAt(train.trip.route, train.head - i * VEHICLE_LENGTH);
    car.x = p[0];
    car.y = p[1];
    car.dir = p[2];
  });
}

/* At the buffers, turn the train round with its engine leading: the
 * cars, last first, each move up one place towards the buffers, and the
 * engine runs round to where the last car stood; all face the other way. */
function runRound(train) {
  var at = train.cars.map(function (c) { return [c.x, c.y, c.dir]; }).reverse();
  var engine = train.cars.shift();
  train.cars.reverse();
  train.cars.unshift(engine);
  train.cars.forEach(function (c, i) {
    c.x = at[i][0];
    c.y = at[i][1];
    c.dir = (at[i][2] + 4) % 8;
  });
}

function pieceKey(tile, piece) { return tile * 64 + piece; }

/* The trains holding pieces the train would need for the trip's first
 * `count` pieces, or claimed tiles (a Set) it may not take; stops at the
 * first when `any`. */
trainMethods.blockers = function (train, trip, count, claimed, any) {
  var out = [];
  for (var j = 0; j < count && !(any && out.length); j++) {
    var tile = trip.pieces[j][0], piece = trip.pieces[j][1];
    if (claimed && claimed.has(tile)) out.push(null);
    for (var k = 0; k < ALL_PIECES.length; k++) {
      var other = ALL_PIECES[k], owner = this.reserved.get(pieceKey(tile, other));
      if (!owner || owner === train) continue;
      var both = other | piece;
      if (other === piece || (both !== TRACK_HORZ && both !== TRACK_VERT)) out.push(owner);
    }
  }
  return out;
};

/* Give up what the train holds and reserve the trip's first `count`
 * pieces, each to be freed once the train's tail is past its end. */
trainMethods.reservePath = function (train, trip, count) {
  this.release(train, Infinity);
  var along = trip.route.along;
  for (var j = 0; j < count; j++) {
    var key = pieceKey(trip.pieces[j][0], trip.pieces[j][1]);
    this.reserved.set(key, train);
    train.held.push({ key: key, end: along[j + 1] });
  }
};

/* Free the pieces the train has left behind: those ending before `tail`. */
trainMethods.release = function (train, tail) {
  var reserved = this.reserved;
  train.held = train.held.filter(function (h) {
    if (h.end > tail) return true;
    reserved.delete(h.key);
    return false;
  });
};

/* A waiting train picks, at random, a trip whose path it can reserve,
 * keeping off claimed tiles. */
trainMethods.depart = function (train, claimed) {
  var trips = this.trips[train.station].slice();
  for (var i = trips.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1)), tmp = trips[i];
    trips[i] = trips[j];
    trips[j] = tmp;
  }
  var trip = trips.find(function (t) { return !this.blockers(train, t, t.pieces.length, claimed, true).length; }, this);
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
  var trip = this.trips[train.station].find(function (t) {
    return this.blockers(train, t, t.pieces.length, null, false).every(function (o) { return o.moving; });
  }, this);
  return trip ? new Set(trip.pieces.map(function (p) { return p[0]; })) : null;
};

trainMethods.updateTrains = function (dt) {
  this.railClock += dt;
  var ready = this.trains.filter(function (train) {
    if (train.moving) return false;
    if (train.wait > 0) {
      train.wait -= dt;
      train.ready = this.railClock;
    }
    return train.wait <= 0;
  }, this);
  ready.sort(function (a, b) { return a.ready - b.ready; });
  var claimed = null;
  ready.forEach(function (train) {
    if (!this.depart(train, claimed) && !claimed) claimed = this.claimFor(train);
  }, this);
  this.trains.forEach(function (train) {
    if (!train.moving) return;
    var route = train.trip.route, max = route.length - BUFFER_GAP, left = max - train.head;
    /* Brake in time to stop at the buffers. */
    train.speed = Math.min(train.speed + TRAIN_ACCELERATION * dt, TRAIN_SPEED, Math.sqrt(2 * TRAIN_ACCELERATION * left) + 1);
    var step = Math.min(train.speed * dt, left);
    train.head += step;
    /* The signal turns red once the train is past it. */
    if (train.signal && train.head + VEHICLE_LENGTH / 2 > route.along[PLATFORM_PIECES]) {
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
  }, this);
};

/* Lamps: on the engine's nose, HEAD_LAMP up, and on the last car's
 * tail, TAIL_LAMP up, in world units, half a vehicle from its middle. */
var HEAD_LAMP = 5, TAIL_LAMP = 3, HEADLAMP = [[255, 255, 236], [230, 214, 150]], TAIL_RED = [[255, 150, 140], [210, 30, 30]];
var TRAIN_BEAM = 1.3;

/* The point half a vehicle ahead (side 1) or behind (-1) car k. */
function carEnd(k, side) {
  var d = DIR_DELTA[k.dir], n = Math.hypot(d[0], d[1]);
  return [k.x + side * d[0] / n * VEHICLE_LENGTH / 2, k.y + side * d[1] / n * VEHICLE_LENGTH / 2, d[0] / n, d[1] / n];
}

/* At night, the trains' head and tail lamps on screen as entries like
 * vehicleSprites()' in viewport.js, lit (as bright as HDR goes, behind
 * what is nearer the viewer). */
trainMethods.trainLights = function () {
  if (!this.trains || !isOn(MODE_NIGHT) || !isOn(SHOW_TRAINS)) return [];
  var out = [], s = this.scale, o = this.origin(), w = this.world, W = this.canvas.width, H = this.canvas.height;
  this.trains.forEach(function (train) {
    var cars = train.cars;
    [[carEnd(cars[0], 1), HEAD_LAMP, HEADLAMP], [carEnd(cars[cars.length - 1], -1), TAIL_LAMP, TAIL_RED]].forEach(function (l) {
      var p = this.nearCamera(l[0][0], l[0][1]), z = w.pixelZ(p[0], p[1]) + l[1];
      var px = o[0] + Math.round((p[1] - p[0]) * 2 * s), py = o[1] + Math.round((p[0] + p[1] - z) * s);
      if (px < -4 * s || py < -4 * s || px > W + 4 * s || py > H + 4 * s) return;
      out.push({ e: lightSprite([0, 0], px, py, s, l[2]), lit: true, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: p[0] + p[1] });
    }, this);
  }, this);
  return out;
};

/* At night, where the engines' headlamps are and the way they shine, as
 * [x, y, dx, dy, strength] in world units, for the beams (headlightUniforms()
 * in trucks.js). */
trainMethods.trainHeadlights = function () {
  if (!this.trains || !isOn(MODE_NIGHT) || !isOn(SHOW_TRAINS)) return [];
  return this.trains.map(function (train) {
    var e = carEnd(train.cars[0], 1);
    return [e[0], e[1], e[2], e[3], TRAIN_BEAM];
  });
};

/* A signal's sprite, drawn like a vehicle's as it changes, as
 * drawImage()'s arguments (see truckSprite() in trucks.js), or null when
 * it is off screen. */
trainMethods.signalSprite = function (signal) {
  var s = this.scale, o = this.originAt(signal.x, signal.y), e = signal.sprites[signal.green ? 1 : 0];
  var dx = o[0] + e[5] * s, dy = o[1] + e[6] * s;
  if (dx + e[3] * s < 0 || dx > this.canvas.width || dy + e[4] * s < 0 || dy > this.canvas.height) return null;
  return [this.atlases[ATLAS_RAIL], e[1], e[2], e[3], e[4], dx, dy, e[3] * s, e[4] * s];
};

/* One rail vehicle's sprite as drawImage()'s arguments (see truckSprite()
 * in trucks.js), or null when it is off screen. */
trainMethods.carSprite = function (k) {
  var s = this.scale, o = this.originAt(k.x, k.y), view = k.dir & 3;
  var v = TRAIN_VIEWS[k.type][view], z = this.world.pixelZ(k.x, k.y);
  /* To the screen pixel, so it glides (SMOOTH_VEHICLE_SHADER in land.js). */
  var dx = o[0] + Math.round(((k.y - k.x) * 2 + v[2]) * s);
  var dy = o[1] + Math.round((k.x + k.y - z + v[3]) * s);
  if (dx + v[0] * s < 0 || dx > this.canvas.width || dy + v[1] * s < 0 || dy > this.canvas.height) return null;
  return [this.trainSprites, view * TRAIN_CELL_W, k.type * TRAIN_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s];
};
