/*
 * Trains running the railway lines (train_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIR_DELTA } from "./map.js";

export var trainMethods = {};

/* One train shuttles along each line (rails.js) between its two terminus
 * stations: it speeds up, slows down to stop at the buffers, waits, and
 * goes back. As in OpenTTD a train turning round at a terminus does not
 * run round: it reverses, so on the way back the engine is at the rear.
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
  this.trainSprites = sprites;
  this.trains = this.world.railLines.map(function (points, i) {
    var route = routeOf(points), cars = CONSISTS[i % CONSISTS.length];
    var min = BUFFER_GAP + (cars.length - 1) * VEHICLE_LENGTH, max = route.length - BUFFER_GAP;
    var train = {
      route: route, min: min, max: max, head: min, heading: 1, speed: 0, wait: Math.random() * STATION_WAIT[1],
      cars: cars.map(function (type) { return { type: type, x: 0, y: 0, dir: 0 }; }),
    };
    placeCars(train);
    return train;
  });
  this.updateMode();
};

/* Car i sits i vehicle lengths behind the end of the train nearest
 * station b, facing the way the train is going. */
function placeCars(train) {
  train.cars.forEach(function (car, i) {
    var p = pointAt(train.route, train.head - i * VEHICLE_LENGTH);
    car.x = p[0];
    car.y = p[1];
    car.dir = train.heading > 0 ? p[2] : (p[2] + 4) % 8;
  });
}

trainMethods.updateTrains = function (dt) {
  this.trains.forEach(function (train) {
    if (train.wait > 0) {
      train.wait -= dt;
      return;
    }
    var left = train.heading > 0 ? train.max - train.head : train.head - train.min;
    /* Brake in time to stop at the buffers. */
    train.speed = Math.min(train.speed + TRAIN_ACCELERATION * dt, TRAIN_SPEED, Math.sqrt(2 * TRAIN_ACCELERATION * left) + 1);
    var step = Math.min(train.speed * dt, left);
    train.head += step * train.heading;
    if (step === left) {
      train.heading = -train.heading;
      train.speed = 0;
      train.wait = waitTime();
    }
    placeCars(train);
  });
};

/* Draw one rail vehicle; returns its screen rectangle as [x, y, w, h],
 * or null when it is off screen. */
trainMethods.drawCar = function (k) {
  var s = this.scale, o = this.origin(), view = k.dir & 3;
  var v = TRAIN_VIEWS[k.type][view], z = this.world.pixelZ(k.x, k.y);
  var dx = o[0] + Math.round((k.y - k.x) * 2 + v[2]) * s;
  var dy = o[1] + Math.round(k.x + k.y - z + v[3]) * s;
  if (dx + v[0] * s < 0 || dx > this.canvas.width || dy + v[1] * s < 0 || dy > this.canvas.height) return null;
  this.ctx.drawImage(this.trainSprites, view * TRAIN_CELL_W, k.type * TRAIN_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s);
  return [dx, dy, v[0] * s, v[1] * s];
};
