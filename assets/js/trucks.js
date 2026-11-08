/*
 * Trucks wandering the roads (roadveh_cmd.cpp).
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
import { ROAD_DIRS } from "./towns.js";

export var truckMethods = {};

/* Mail and goods trucks and buses of 1985 wander the roads: at each tile
 * a vehicle picks a random way on, never back unless the road ends. They
 * keep to the right of the road and cut across a tile's corner when
 * turning, the way OpenTTD's road vehicles follow _road_drive_data. Per
 * vehicle, trucks first, then buses, the OpenGFX views for Direction
 * N..NW as [w, h, xoffs, yoffs]; printed by tools/build_opengfx_trucks.py. */
var TRUCK_VIEWS = [[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]]];
var TRUCK_CELL_W = 32, TRUCK_CELL_H = 32;
var TRUCK_SPEED = 24;              // world units per second, about 1.5 tiles
var TRUCK_LANE = 4;                // world units right of the road's middle
var ROAD_TILES_PER_TRUCK = 12, MAX_TRUCKS = 24;
var TRUCK_TYPES = 4, ROAD_TILES_PER_BUS = 24, MAX_BUSES = 12;

/* Direction (N..NW) of a world movement, by the signs of its steps. */
function directionOf(dx, dy) {
  var sx = Math.sign(Math.round(dx * 100)), sy = Math.sign(Math.round(dy * 100));
  for (var i = 0; i < DIR_DELTA.length; i++) {
    if (DIR_DELTA[i][0] === sx && DIR_DELTA[i][1] === sy) return i;
  }
  return -1;
}

/* A world point on the truck's lane: from the tile middle, `along` units
 * in direction d and TRUCK_LANE units to its right. */
function lanePoint(x, y, d, along) {
  var dir = ROAD_DIRS[d];
  return [x * 16 + 8 + dir[1] * along + dir[2] * TRUCK_LANE, y * 16 + 8 + dir[2] * along - dir[1] * TRUCK_LANE];
}

/* Waypoints through tile (x, y) for a truck heading `from`, leaving by `to`. */
function truckRoute(x, y, from, to) {
  if (to === from) return [lanePoint(x, y, to, 8)];
  var a = ROAD_DIRS[from], b = ROAD_DIRS[to];
  if (to === (from + 2) % 4) return [lanePoint(x, y, from, 0), lanePoint(x, y, to, 0), lanePoint(x, y, to, 8)];
  /* Where the two lanes cross. */
  var corner = [x * 16 + 8 + (a[2] + b[2]) * TRUCK_LANE, y * 16 + 8 - (a[1] + b[1]) * TRUCK_LANE];
  return [corner, lanePoint(x, y, to, 8)];
}

truckMethods.attachTrucks = function (sprites) {
  this.truckSprites = sprites;
  var w = this.world, tiles = [];
  for (var t = 0; t < w.road.length; t++) {
    if (w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length) tiles.push(t);
  }
  var trucks = Math.min(MAX_TRUCKS, Math.round(tiles.length / ROAD_TILES_PER_TRUCK));
  var buses = Math.min(MAX_BUSES, Math.round(tiles.length / ROAD_TILES_PER_BUS));
  this.trucks = [];
  for (var i = 0; i < trucks + buses; i++) {
    var tile = tiles[Math.floor(Math.random() * tiles.length)];
    var x = tile % w.size, y = (tile - x) / w.size, exits = w.roadExits(x, y);
    var d = exits[Math.floor(Math.random() * exits.length)];
    var p = lanePoint(x, y, d, 0);
    this.trucks.push({
      type: i < trucks ? Math.floor(Math.random() * TRUCK_TYPES)
        : TRUCK_TYPES + Math.floor(Math.random() * (TRUCK_VIEWS.length - TRUCK_TYPES)),
      x: p[0], y: p[1], dir: directionOf(ROAD_DIRS[d][1], ROAD_DIRS[d][2]),
      tx: x, ty: y, heading: d, route: [lanePoint(x, y, d, 8)],
    });
  }
  this.updateMode();
};

/* A truck crosses one tile at a time, following `route`, the waypoints
 * through tile (tx, ty). Using up the route means it is at the tile's edge:
 * it enters the next tile in direction `heading` and picks a way on. */
function enterNextTile(w, k) {
  var h = ROAD_DIRS[k.heading], back = (k.heading + 2) % 4;
  k.tx += h[1];
  k.ty += h[2];
  var exits = w.roadExits(k.tx, k.ty).filter(function (d) { return d !== back; });
  var to = exits.length ? exits[Math.floor(Math.random() * exits.length)] : back;
  k.route = truckRoute(k.tx, k.ty, k.heading, to);
  k.heading = to;
}

truckMethods.updateTrucks = function (dt) {
  var w = this.world;
  this.trucks.forEach(function (k) {
    var left = TRUCK_SPEED * dt;
    while (left > 0) {
      if (!k.route.length) enterNextTile(w, k);
      var target = k.route[0], dx = target[0] - k.x, dy = target[1] - k.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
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
  });
};

/* Draw one truck or bus; returns its screen rectangle as [x, y, w, h],
 * or null when it is off screen. */
truckMethods.drawTruck = function (k) {
  var s = this.scale, o = this.origin();
  var v = TRUCK_VIEWS[k.type][k.dir], z = this.world.pixelZ(k.x, k.y);
  var dx = o[0] + Math.round((k.y - k.x) * 2 + v[2]) * s;
  var dy = o[1] + Math.round(k.x + k.y - z + v[3]) * s;
  if (dx + v[0] * s < 0 || dx > this.canvas.width || dy + v[1] * s < 0 || dy > this.canvas.height) return null;
  this.ctx.drawImage(this.truckSprites, k.dir * TRUCK_CELL_W, k.type * TRUCK_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s);
  return [dx, dy, v[0] * s, v[1] * s];
};
