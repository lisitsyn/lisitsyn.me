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
import { DIR_DELTA } from "../world/map.js";
import { glyphSheet, textWidth } from "../extras/money.js";
import { SHOW_ROAD_VEHICLES, isOn } from "../page/settings.js";
import { ROAD_DIRS } from "../world/towns.js";

export var truckMethods = {};

/* One MPS Mail Truck carries a sign with the email address, like a
 * station sign in OpenTTD: white small text on the company colour. It
 * starts on the road nearest the start tile, so it is in view, and a
 * click on it or its sign opens MAIL_URL (see main.js). */
export var MAIL_ADDRESS = "lisitsyn@hey.com", MAIL_URL = "mailto:" + MAIL_ADDRESS;
var MAIL_TRUCK = 0;                // row of the MPS Mail Truck in TRUCK_VIEWS
var SIGN_TEXT = "#fcfcfc", SIGN_FILL = "#548414", SIGN_EDGE = "#101010";
var SIGN_PAD = 3, SIGN_GAP = 2;    // px around the text, and above the truck

/* Mail and goods trucks and buses of 1985 wander the roads: at each tile
 * a vehicle picks a random way on, never back unless the road ends. They
 * keep to the left of the road, as in Britain, and round a tile's corner when turning,
 * the way OpenTTD's road vehicles follow _road_drive_data. Per
 * vehicle, trucks first, then buses, the OpenGFX views for Direction
 * N..NW as [w, h, xoffs, yoffs]; printed by tools/build_opengfx_trucks.py. */
var TRUCK_VIEWS = [[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]]];
var TRUCK_CELL_W = 32, TRUCK_CELL_H = 32;
var TRUCK_SPEED = 24;              // world units per second, about 1.5 tiles
var ROAD_TILES_PER_TRUCK = 12, MAX_TRUCKS = 24;
var TRUCK_TYPES = 4, ROAD_TILES_PER_BUS = 24, MAX_BUSES = 12;

/* Groups of road cyclists ride the roads the same way, slower. Their
 * views, laid out like TRUCK_VIEWS in one row, are printed by
 * tools/build_cyclists_sprite.py. */
var CYCLIST_VIEWS = [[26,22,-13,-14],[26,22,-13,-14],[33,22,-16,-15],[33,22,-16,-15],[33,22,-16,-15],[33,22,-16,-15],[26,22,-13,-14],[26,22,-13,-14]];
var CYCLIST_CELL_W = 40, CYCLIST_CELL_H = 32;
var CYCLIST_SPEED = 14;
var ROAD_TILES_PER_CYCLISTS = 48, MAX_CYCLISTS = 4;
var CYCLISTS = -1;                 // the type of a group of cyclists

function viewOf(k) {
  return k.type === CYCLISTS ? CYCLIST_VIEWS[k.dir] : TRUCK_VIEWS[k.type][k.dir];
}

/* Direction (N..NW) of a world movement, by the signs of its steps; a
 * step less than DIAGONAL of the other counts as none, so a vehicle
 * shows a diagonal view only well into a turn. */
var DIAGONAL = 0.4;
function directionOf(dx, dy) {
  var m = Math.max(Math.abs(dx), Math.abs(dy)) * DIAGONAL;
  var sx = Math.abs(dx) > m ? Math.sign(dx) : 0, sy = Math.abs(dy) > m ? Math.sign(dy) : 0;
  for (var i = 0; i < DIR_DELTA.length; i++) {
    if (DIR_DELTA[i][0] === sx && DIR_DELTA[i][1] === sy) return i;
  }
  return -1;
}

/* Where across a straight road a vehicle heading ROAD_DIRS[d] drives, in
 * world units across its tile: on the left, as OpenTTD does with its
 * road side set to the left (_roadveh_drive_data in
 * table/roadveh_movement.h). The road's middle is a little off the
 * tile's, at 7, so the lanes are not 8 either side of it. */
var LANE = [9, 9, 5, 5];

/* A world point on the lane of a vehicle heading d on tile (x, y), `along`
 * units from the tile's middle that way. */
export function lanePoint(x, y, d, along) {
  var dir = ROAD_DIRS[d];
  return [x * 16 + (dir[1] ? 8 + dir[1] * along : LANE[d]), y * 16 + (dir[2] ? 8 + dir[2] * along : LANE[d])];
}

/* Waypoints through tile (x, y) for a truck heading `from`, leaving by
 * `to`. A turn is a curve from lane to lane, TURN_STEPS waypoints along
 * it, bent towards where the lanes cross: a right turn's crossing is out
 * by the tile's corner, which the road's curve leaves as grass. */
var TURN_STEPS = 6;
function truckRoute(x, y, from, to) {
  if (to === from) return [lanePoint(x, y, to, 8)];
  var a = ROAD_DIRS[from], b = ROAD_DIRS[to];
  if (to === (from + 2) % 4) return [lanePoint(x, y, from, 0), lanePoint(x, y, to, 0), lanePoint(x, y, to, 8)];
  var p0 = lanePoint(x, y, from, -8), p2 = lanePoint(x, y, to, 8);
  /* Where the two lanes cross. */
  var c = a[1] ? [x * 16 + LANE[to], y * 16 + LANE[from]] : [x * 16 + LANE[from], y * 16 + LANE[to]];
  var out = [];
  for (var i = 1; i <= TURN_STEPS; i++) {
    var t = i / TURN_STEPS, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p2[1]]);
  }
  return out;
}

/* A truck of the given type on road tile t, about to drive on. */
function newTruck(w, t, type) {
  var x = t % w.size, y = (t - x) / w.size, exits = w.roadExits(x, y);
  var d = exits[Math.floor(Math.random() * exits.length)];
  var p = lanePoint(x, y, d, 0);
  return {
    type: type, x: p[0], y: p[1], dir: directionOf(ROAD_DIRS[d][1], ROAD_DIRS[d][2]),
    tx: x, ty: y, heading: d, route: [lanePoint(x, y, d, 8)],
  };
}

/* The mail truck's sign, drawn once at 1x: the address over the company
 * colour in a dark frame. */
function mailSign() {
  var sheet = glyphSheet(SIGN_TEXT), glyphs = sheet.canvas;
  var c = document.createElement("canvas"), ctx = c.getContext("2d");
  c.width = textWidth(sheet, MAIL_ADDRESS) + 1 + 2 * SIGN_PAD + 2;
  c.height = glyphs.height + 2;
  ctx.fillStyle = SIGN_EDGE;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = SIGN_FILL;
  ctx.fillRect(1, 1, c.width - 2, c.height - 2);
  for (var k = 0, x = 1 + SIGN_PAD; k < MAIL_ADDRESS.length; k++) {
    var g = sheet.glyphs[MAIL_ADDRESS[k]];
    ctx.drawImage(glyphs, g.sx, 0, g.advance + 1, glyphs.height, x, 1, g.advance + 1, glyphs.height);
    x += g.advance;
  }
  return c;
}

truckMethods.attachTrucks = function (sprites, cyclistSprites) {
  this.truckSprites = sprites;
  this.cyclistSprites = cyclistSprites;
  var w = this.world, tiles = [];
  for (var t = 0; t < w.road.length; t++) {
    if (w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length) tiles.push(t);
  }
  var trucks = Math.min(MAX_TRUCKS, Math.round(tiles.length / ROAD_TILES_PER_TRUCK));
  var buses = Math.min(MAX_BUSES, Math.round(tiles.length / ROAD_TILES_PER_BUS));
  this.trucks = [];
  for (var i = 0; i < trucks + buses; i++) {
    this.trucks.push(newTruck(w, tiles[Math.floor(Math.random() * tiles.length)], i < trucks
      ? Math.floor(Math.random() * TRUCK_TYPES)
      : TRUCK_TYPES + Math.floor(Math.random() * (TRUCK_VIEWS.length - TRUCK_TYPES))));
  }
  var cyclists = cyclistSprites ? Math.min(MAX_CYCLISTS, Math.round(tiles.length / ROAD_TILES_PER_CYCLISTS)) : 0;
  for (i = 0; i < cyclists; i++) this.trucks.push(newTruck(w, tiles[Math.floor(Math.random() * tiles.length)], CYCLISTS));
  this.mailTruck = null;
  if (tiles.length) {
    var st = this.start, near = function (t) { return Math.abs(t % w.size - st[0]) + Math.abs(Math.floor(t / w.size) - st[1]); };
    var nearest = tiles.reduce(function (a, b) { return near(b) < near(a) ? b : a; });
    this.mailTruck = newTruck(w, nearest, MAIL_TRUCK);
    this.mailSign = mailSign();
    this.trucks.push(this.mailTruck);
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
    var left = (k.type === CYCLISTS ? CYCLIST_SPEED : TRUCK_SPEED) * dt;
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

/* A truck's screen rectangle as [x, y, w, h]. */
truckMethods.truckRect = function (k) {
  var s = this.scale, o = this.originAt(k.x, k.y);
  var v = viewOf(k), z = this.world.pixelZ(k.x, k.y);
  return [o[0] + Math.round((k.y - k.x) * 2 + v[2]) * s, o[1] + Math.round(k.x + k.y - z + v[3]) * s, v[0] * s, v[1] * s];
};

function offScreen(r, canvas) {
  return r[0] + r[2] < 0 || r[0] > canvas.width || r[1] + r[3] < 0 || r[1] > canvas.height;
}

/* Draw one truck, bus or group of cyclists; returns its screen rectangle
 * as [x, y, w, h], or null when it is off screen. */
/* A truck's, bus's or cyclists' sprite as [image, sx, sy, sw, sh, dx,
 * dy, dw, dh], drawImage()'s arguments, or null off screen. */
truckMethods.truckSprite = function (k) {
  var r = this.truckRect(k), v = viewOf(k);
  if (offScreen(r, this.canvas)) return null;
  if (k.type === CYCLISTS) return [this.cyclistSprites, k.dir * CYCLIST_CELL_W, 0, v[0], v[1], r[0], r[1], r[2], r[3]];
  return [this.truckSprites, k.dir * TRUCK_CELL_W, k.type * TRUCK_CELL_H, v[0], v[1], r[0], r[1], r[2], r[3]];
};

/* The mail truck's sign, centred above it. */
truckMethods.mailSignRect = function () {
  var s = this.scale, r = this.truckRect(this.mailTruck), c = this.mailSign;
  return [Math.round(r[0] + (r[2] - c.width * s) / 2), r[1] - (c.height + SIGN_GAP) * s, c.width * s, c.height * s];
};

/* The sign, as an entry like vehicleSprites()' in viewport.js, or null:
 * it goes over the vehicles and trees (over: true), as OpenTTD draws
 * signs last. */
truckMethods.mailSignSprite = function () {
  if (!this.mailTruck || !isOn(SHOW_ROAD_VEHICLES)) return null;
  var r = this.mailSignRect(), c = this.mailSign;
  if (offScreen(r, this.canvas)) return null;
  return { e: [c, 0, 0, c.width, c.height, r[0], r[1], r[2], r[3]], over: true };
};

/* Is canvas pixel (px, py) on the mail truck or its sign? */
truckMethods.hitsMailTruck = function (px, py) {
  if (!this.mailTruck || !isOn(SHOW_ROAD_VEHICLES)) return false;
  return [this.truckRect(this.mailTruck), this.mailSignRect()].some(function (r) {
    return px >= r[0] && py >= r[1] && px < r[0] + r[2] && py < r[1] + r[3];
  });
};
