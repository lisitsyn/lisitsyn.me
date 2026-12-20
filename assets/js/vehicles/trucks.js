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
import { signCanvas } from "../extras/money.js";
import { MODE_NIGHT, SHOW_ROAD_VEHICLES, isOn } from "../page/settings.js";
import { MAX_HEADLIGHTS } from "../render/citylights.js";
import { ROAD_DIRS } from "../world/towns.js";

export var truckMethods = {};

/* One MPS Mail Truck carries a sign with the email address, like a
 * station sign in OpenTTD: white small text on the company colour. It
 * starts on the road nearest the start tile, so it is in view, and a
 * click on it or its sign opens MAIL_URL (see main.js). */
export var MAIL_ADDRESS = "lisitsyn@hey.com", MAIL_URL = "mailto:" + MAIL_ADDRESS;
var MAIL_TRUCK = 0;                // row of the MPS Mail Truck in TRUCK_VIEWS
var SIGN_FILL = "#548414";
var SIGN_GAP = 2;                  // px above the truck

/* Mail and goods trucks and buses of 1985 wander the roads: at each tile
 * a vehicle picks a random way on, never back unless the road ends. They
 * keep to the left of the road, as in Britain, queue behind one another
 * (see FOLLOW_LOOK), speed up on long straights and slow for turns (see
 * SPRINT_TILES), and round a tile's corner when turning,
 * the way OpenTTD's road vehicles follow _road_drive_data. Per
 * vehicle, trucks first, then buses, the OpenGFX views for Direction
 * N..NW as [w, h, xoffs, yoffs]; printed by tools/build_opengfx_trucks.py. */
var TRUCK_VIEWS = [[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]]];
var TRUCK_CELL_W = 32, TRUCK_CELL_H = 32;
var TRUCK_SPEED = 24;              // world units per second, about 1.5 tiles
var ROAD_TILES_PER_TRUCK = 3, MAX_TRUCKS = 96;
var TRUCK_TYPES = 4, ROAD_TILES_PER_BUS = 6, MAX_BUSES = 48;

/* Following: a vehicle looks FOLLOW_LOOK world units ahead, the way it is
 * moving, for the nearest one in its lane, within LANE_HALF of its line,
 * going the same way give or take a right angle (FOLLOW_SAME, the cosine
 * between their ways); oncoming and crossing traffic do not count. It
 * slows as it closes in and stops FOLLOW_GAP behind it, middle to
 * middle. One held up for FOLLOW_PATIENCE seconds drives on through for
 * FOLLOW_GHOST seconds, so no queue can lock up for good. */
var FOLLOW_LOOK = 16, FOLLOW_GAP = 9, LANE_HALF = 2, FOLLOW_SAME = 0.3;
var FOLLOW_PATIENCE = 4, FOLLOW_GHOST = 1.5;

/* Speeding up and slowing down, as fractions of a vehicle's own speed
 * (TRUCK_SPEED or CYCLIST_SPEED): with SPRINT_TILES or more of straight
 * road ahead it speeds up to SPRINT; it takes turns, and turns back at a
 * road's end, at CORNER, braking in time to be down to it there. It
 * gains ACCELERATION and sheds up to BRAKING of its speed a second. It
 * picks its way PLAN_TILES ahead, so it knows how far the road runs
 * straight: enough for SPRINT_TILES and the braking after them. */
var SPRINT_TILES = 3, SPRINT = 1.5, CORNER = 0.6;
var ACCELERATION = 0.5, BRAKING = 1;
var PLAN_TILES = 5;

/* How many trucks and buses a map with `roadTiles` road tiles gets. */
export function roadVehicleCounts(roadTiles) {
  return {
    trucks: Math.min(MAX_TRUCKS, Math.round(roadTiles / ROAD_TILES_PER_TRUCK)),
    buses: Math.min(MAX_BUSES, Math.round(roadTiles / ROAD_TILES_PER_BUS)),
  };
}

/* Groups of road cyclists ride the roads the same way, slower. Their
 * views, laid out like TRUCK_VIEWS in one row, are printed by
 * tools/build_cyclists_sprite.py. */
var CYCLIST_VIEWS = [[26,22,-13,-14],[26,22,-13,-14],[33,22,-16,-15],[33,22,-16,-15],[33,22,-16,-15],[33,22,-16,-15],[26,22,-13,-14],[26,22,-13,-14]];
var CYCLIST_CELL_W = 40, CYCLIST_CELL_H = 32;
var CYCLIST_SPEED = 14;
var ROAD_TILES_PER_CYCLISTS = 48, MAX_CYCLISTS = 4;
export var CYCLISTS = -1;               // the type of a group of cyclists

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
export function newTruck(w, t, type) {
  var x = t % w.size, y = (t - x) / w.size, exits = w.roadExits(x, y);
  var d = exits[Math.floor(Math.random() * exits.length)];
  var p = lanePoint(x, y, d, 0);
  return {
    type: type, x: p[0], y: p[1], dir: directionOf(ROAD_DIRS[d][1], ROAD_DIRS[d][2]),
    tx: x, ty: y, heading: d, route: [lanePoint(x, y, d, 8)],
  };
}

truckMethods.attachTrucks = function (sprites, cyclistSprites) {
  this.truckSprites = sprites;
  this.cyclistSprites = cyclistSprites;
  var w = this.world, tiles = [];
  for (var t = 0; t < w.road.length; t++) {
    if (w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length) tiles.push(t);
  }
  var counts = roadVehicleCounts(tiles.length), trucks = counts.trucks, buses = counts.buses;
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
    this.mailSign = signCanvas(MAIL_ADDRESS, SIGN_FILL);
    this.trucks.push(this.mailTruck);
  }
  this.updateMode();
};

/* Fill truck k's `plan` up to PLAN_TILES tiles past the one it is on:
 * for each, the tile, the way it enters by (`from`) and the way it
 * leaves by (`to`), picked at random, never back unless the road ends. */
function planAhead(w, k) {
  var plan = k.plan || (k.plan = []);
  var last = plan[plan.length - 1], x = last ? last.x : k.tx, y = last ? last.y : k.ty, heading = last ? last.to : k.heading;
  while (plan.length < PLAN_TILES) {
    var h = ROAD_DIRS[heading], back = (heading + 2) % 4;
    x += h[1];
    y += h[2];
    var exits = w.roadExits(x, y).filter(function (d) { return d !== back; });
    var to = exits.length ? exits[Math.floor(Math.random() * exits.length)] : back;
    plan.push({ x: x, y: y, from: heading, to: to });
    heading = to;
  }
}

/* A truck crosses one tile at a time, following `route`, the waypoints
 * through tile (tx, ty). Using up the route means it is at the tile's edge:
 * it enters the next tile in direction `heading`, the way it planned. */
function enterNextTile(w, k) {
  planAhead(w, k);
  var next = k.plan.shift();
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
  var d = 0, x = k.x, y = k.y;
  k.route.forEach(function (p) {
    d += Math.hypot(p[0] - x, p[1] - y);
    x = p[0];
    y = p[1];
  });
  for (var i = 0; i < k.plan.length && k.plan[i].to === k.plan[i].from; i++) d += 16;
  return d;
}

/* The speed a vehicle whose own speed is `base` wants `d` world units
 * before its next turn: SPRINT with SPRINT_TILES of straight ahead, else
 * its own, and never so fast that braking at BRAKING cannot bring it
 * down to CORNER by the turn. Ships (ships.js) go by it too. */
export function speedBeforeTurn(d, base) {
  var top = d >= SPRINT_TILES * 16 ? SPRINT : 1;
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
  var t = k.route[0], dx = t ? t[0] - k.x : 0, dy = t ? t[1] - k.y : 0, d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1e-6) {
    var h = ROAD_DIRS[k.heading];
    return [h[1], h[2]];
  }
  return [dx / d, dy / d];
}

/* How far ahead of truck k, moving way m, the nearest truck in its lane
 * going its way is, along m; Infinity if none is within FOLLOW_LOOK. */
function gapAhead(trucks, ways, i) {
  var k = trucks[i], m = ways[i], gap = Infinity;
  for (var j = 0; j < trucks.length; j++) {
    if (j === i) continue;
    var o = trucks[j], rx = o.x - k.x, ry = o.y - k.y;
    var along = rx * m[0] + ry * m[1];
    if (along <= 0 || along >= gap || along > FOLLOW_LOOK) continue;
    if (Math.abs(rx * m[1] - ry * m[0]) > LANE_HALF) continue;
    if (ways[j][0] * m[0] + ways[j][1] * m[1] < FOLLOW_SAME) continue;
    gap = along;
  }
  return gap;
}

truckMethods.updateTrucks = function (dt) {
  var w = this.world, trucks = this.trucks, ways = trucks.map(motionOf);
  trucks.forEach(function (k, i) {
    var base = k.type === CYCLISTS ? CYCLIST_SPEED : TRUCK_SPEED, want = speedBeforeTurn(straightAhead(w, k), base);
    if (k.speed === undefined) k.speed = Math.min(base, want);
    k.speed = nextSpeed(k.speed, want, base, dt);
    var full = k.speed * dt, left = full;
    if (k.ghost > 0) {
      k.ghost -= dt;
    } else {
      var gap = gapAhead(trucks, ways, i);
      if (gap < Infinity) left = Math.min(full * Math.max(0, Math.min(1, (gap - FOLLOW_GAP) / (FOLLOW_LOOK - FOLLOW_GAP))), Math.max(0, gap - FOLLOW_GAP));
      /* Held up, it pulls away again from the speed it was held to. */
      if (dt > 0) k.speed = Math.min(k.speed, left / dt);
      k.waited = left < full * 0.05 ? (k.waited || 0) + dt : 0;
      if (k.waited > FOLLOW_PATIENCE) {
        k.ghost = FOLLOW_GHOST;
        k.waited = 0;
      }
    }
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
  /* To the screen pixel, not the sprite pixel, so it glides (SMOOTH_VEHICLE_SHADER). */
  return [o[0] + Math.round(((k.y - k.x) * 2 + v[2]) * s), o[1] + Math.round((k.x + k.y - z + v[3]) * s), v[0] * s, v[1] * s];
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

/* At night, the headlights of the road vehicles and trains' engines
 * (trainHeadlights() in trains.js) on screen or a beam's length off it,
 * those on screen first and then the nearest, up to MAX_HEADLIGHTS, for
 * the shaders (HEADLIGHT_GLSL in citylights.js), at the copy of the map
 * nearest the camera: HEADLIGHT_FRONT ahead of each road vehicle's
 * middle, the cyclists' CYCLIST_LIGHT as strong. As { data, count }, or
 * null. */
var HEADLIGHT_FRONT = 5, CYCLIST_LIGHT = 0.45, HEADLIGHT_MARGIN = 70;
truckMethods.headlightUniforms = function () {
  if (!isOn(MODE_NIGHT)) return null;
  var lights = [];
  if (this.trucks && isOn(SHOW_ROAD_VEHICLES)) {
    this.trucks.forEach(function (k) {
      var d = DIR_DELTA[k.dir], len = Math.hypot(d[0], d[1]), dx = d[0] / len, dy = d[1] / len;
      lights.push([k.x + dx * HEADLIGHT_FRONT, k.y + dy * HEADLIGHT_FRONT, dx, dy, k.type === CYCLISTS ? CYCLIST_LIGHT : 1]);
    });
  }
  if (this.trainHeadlights) lights = lights.concat(this.trainHeadlights());
  var data = this.headlightData || (this.headlightData = new Float32Array(MAX_HEADLIGHTS * 4)), n = 0;
  var c = this.canvas, s = this.scale, m = HEADLIGHT_MARGIN * s, o = this.origin(), near = [];
  lights.forEach(function (l) {
    var p = this.nearCamera(l[0], l[1]), px = o[0] + (p[1] - p[0]) * 2 * s, py = o[1] + (p[0] + p[1] - this.world.pixelZ(p[0], p[1])) * s;
    /* How far off the screen it is, in canvas pixels: 0 on it. */
    var off = Math.max(0, -px, px - c.width, -py, py - c.height);
    if (off <= m) near.push({ p: p, l: l, off: off });
  }, this);
  near.sort(function (a, b) { return a.off - b.off; });
  for (var i = 0; i < near.length && n < MAX_HEADLIGHTS; i++) {
    var e = near[i], strength = e.l[4];
    data.set([e.p[0], e.p[1], e.l[2] * strength, e.l[3] * strength], n * 4);
    n++;
  }
  return n ? { data: data, count: n } : null;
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
