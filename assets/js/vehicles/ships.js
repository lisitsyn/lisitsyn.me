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
import { DIR_DELTA, GROUND_SEA } from "../world/map.js";
import { nextSpeed, speedBeforeTurn } from "./trucks.js";
import { blinkOn, lightSprite, sheetPixels, shipLightPlan, shipLightSpots } from "./lights.js";
import { MODE_NIGHT, SHOW_SHIPS, isOn } from "../page/settings.js";
import { litWindows } from "../render/citylights.js";

export var shipMethods = {};

/* Oil tankers, cargo ships and ferries of 1985 wander the open sea: from
 * each tile's middle a ship sails on to a neighbouring sea tile, mostly
 * straight ahead, otherwise turning by at most 45 degrees, so it sweeps
 * round like OpenTTD's ships. It turns back only when cornered. Like the
 * road vehicles (speedBeforeTurn() in trucks.js), it speeds up on a long
 * straight course and slows for a turn, planning SHIP_PLAN tiles ahead. Per ship,
 * the OpenGFX views for Direction N..NW as [w, h, xoffs, yoffs]; printed
 * by tools/build_opengfx_ships.py. */
var SHIP_VIEWS = [[[19,39,-8,-15],[56,32,-44,-1],[73,18,-35,-6],[56,33,-5,-2],[19,42,-8,-18],[56,33,-44,-4],[73,18,-37,-7],[56,31,-8,0]],[[19,51,-8,-19],[67,41,-62,-3],[86,22,-42,-9],[67,42,-5,-4],[19,53,-8,-25],[66,42,-60,-4],[86,22,-44,-10],[66,42,-3,-3]],[[16,32,-7,-15],[42,28,-44,2],[52,19,-24,-6],[42,25,2,3],[16,26,-7,-12],[42,25,-45,4],[52,19,-26,-8],[42,28,2,1]]];
var SHIP_CELL_W = 96, SHIP_CELL_H = 56;
/* The passenger ships, by row of the sheet, whose windows are lit at
 * night (shipWindows()). */
var PASSENGER_SHIPS = [2];
/* The view whose length is across the screen, sailing E, for lights.js. */
var SHIP_LIGHT_VIEW = 2;
var SHIP_SPEED = 12;               // world units per second, under a tile
var SEA_TILES_PER_SHIP = 200, MAX_SHIPS = 40;
var KEEP_COURSE = 0.75;            // chance to sail straight on when it can
/* A ship with another within SHIP_GAP world units ahead of it, inside
 * AHEAD of straight on (the cosine of the angle), stops, waits
 * SHIP_STOP_SECONDS, then turns round and sails back the way it came.
 * Two ships meeting head on both do. */
var SHIP_GAP = 24, AHEAD = 0.5, SHIP_STOP_SECONDS = 1.5;

/* Anchorages, where cargo ships wait off a port as real ones do: off
 * each town by the sea, the open sea tile nearest its centre within
 * ANCHORAGE_REACH tiles of its edge with open sea ANCHORAGE_OFFSHORE
 * tiles all round it (isSea()) and room for berths round it, and its
 * berths, the open sea tiles within ANCHORAGE_RADIUS of it on a grid
 * BERTH_SPACING apart, ANCHORAGE_MIN_BERTHS of them at least; found once
 * per map, by no random numbers. The tankers and cargo ships (not the
 * ferries, ANCHORING_SHIPS) anchor there: at each tile's middle, a ship
 * within ANCHOR_REACH tiles of an anchorage with a free berth heads for
 * it, one time in ANCHOR_CHANCE, unless it weighed anchor less than
 * ANCHOR_REST seconds ago; it steers there by the shortest turns,
 * slowing to a stop on the berth, and gives up if it gets no nearer or
 * turns back for another ship ANCHOR_TRIES times. It lies at anchor for
 * ANCHOR_TIME seconds, swinging a Direction step every SWING_SECONDS to
 * lie as wind and current hold it: its own YAW Direction steps off the
 * wind, picked afresh every YAW_SHIFT seconds, so ships at anchor
 * together lie roughly, not all exactly, the same way; then it sails on.
 * The wind's Direction shifts a step every WIND_SHIFT seconds, one time
 * in two.
 * ANCHORED_AT_START ships lie at each anchorage from the start. At night
 * a ship at anchor shows white anchor lights, steady, instead of its red
 * ones. */
var ANCHORAGE_REACH = 14, ANCHORAGE_OFFSHORE = 5, ANCHORAGE_RADIUS = 3, BERTH_SPACING = 2, ANCHORAGE_MIN_BERTHS = 4;
var ANCHORING_SHIPS = [0, 1];
var ANCHOR_REACH = 12, ANCHOR_CHANCE = 10, ANCHOR_REST = 60, ANCHOR_TRIES = 2;
var ANCHOR_TIME = [90, 300], SWING_SECONDS = 2.5, WIND_SHIFT = 40, ANCHORED_AT_START = 3;
var YAW = [-2, -1, -1, 0, 1, 1, 2], YAW_SHIFT = [30, 90];
var ANCHOR_LIGHT = [[255, 255, 255], [225, 220, 190]];
/* A ship bound for a berth slows as it nears it: at full speed
 * BERTH_SLOWING world units off, never under BERTH_CREEP a second; it
 * passes those at anchor as close as BERTH_GAP (see SHIP_GAP). */
var BERTH_SLOWING = 40, BERTH_CREEP = 1, BERTH_GAP = 14;

/* Can ships sail on tile (x, y): open sea, and so are the eight tiles
 * round it, so ships keep at least a tile off any land, and off the
 * Swiss roll (swissroll.js); and within SHIP_REACH tiles of the island,
 * of all the open sea round it, so they stay near it, in view? Worked
 * out once per map, as w.shipWater. */
var SHIP_REACH = 30;
function isSea(w, x, y) {
  var n = w.size - 1, wx = x - Math.floor(x / n) * n, wy = y - Math.floor(y / n) * n;
  if (!w.shipWater) w.shipWater = shipWater(w);
  return w.shipWater[wx + wy * n] === 1;
}

function shipWater(w) {
  var n = w.size - 1, out = new Uint8Array(n * n), island = w.island;
  function open(x, y) {
    var wx = (x + n) % n, wy = (y + n) % n;
    return w.isSea(wx, wy) && !w.isRoll(wx, wy);
  }
  function near(x, y) {
    if (!island) return true;
    var lo = island.x - SHIP_REACH, hi = island.x + island.size - 1 + SHIP_REACH;
    return x >= lo && y >= lo && x < hi && y < hi;
  }
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      var clear = near(x, y);
      for (var dy = -1; dy <= 1 && clear; dy++) {
        for (var dx = -1; dx <= 1 && clear; dx++) clear = open(x + dx, y + dy);
      }
      out[x + y * n] = clear ? 1 : 0;
    }
  }
  return out;
}

/* Can a ship sail from tile (x, y) in direction d? Cutting a corner
 * diagonally needs open sea on both sides too. */
function canSail(w, x, y, d) {
  var dd = DIR_DELTA[d];
  if (!isSea(w, x + dd[0], y + dd[1])) return false;
  return dd[0] === 0 || dd[1] === 0 || (isSea(w, x + dd[0], y) && isSea(w, x, y + dd[1]));
}

/* The anchorages of world w (see ANCHORAGE_REACH): [{ x, y, berths:
 * [{ x, y, ship }] }], tile coordinates on the map. */
export function findAnchorages(w) {
  var n = w.size - 1, out = [];
  (w.towns || []).forEach(function (town) {
    var reach = Math.ceil(Math.sqrt(town.radii[0])) + ANCHORAGE_REACH, best = null;
    for (var y = town.y - reach; y <= town.y + reach; y++) {
      for (var x = town.x - reach; x <= town.x + reach; x++) {
        var d = Math.hypot(x - town.x, y - town.y);
        if (d > reach || (best && d >= best.d) || !offshore(w, x, y)) continue;
        var berths = berthsAround(w, x, y);
        if (berths.length >= ANCHORAGE_MIN_BERTHS) best = { x: x, y: y, d: d, berths: berths };
      }
    }
    if (!best) return;
    var wrap = function (v) { return ((v % n) + n) % n; };
    if (out.some(function (a) { return Math.hypot(a.x - wrap(best.x), a.y - wrap(best.y)) < 2 * ANCHORAGE_RADIUS + BERTH_SPACING; })) return;
    out.push({ x: wrap(best.x), y: wrap(best.y), berths: best.berths.map(function (b) { return { x: wrap(b[0]), y: wrap(b[1]), ship: null }; }) });
  });
  return out;
}

/* Whether the open sea reaches ANCHORAGE_OFFSHORE tiles all round
 * (x, y), so an anchorage there lies out in it. */
function offshore(w, x, y) {
  for (var dy = -ANCHORAGE_OFFSHORE; dy <= ANCHORAGE_OFFSHORE; dy++) {
    for (var dx = -ANCHORAGE_OFFSHORE; dx <= ANCHORAGE_OFFSHORE; dx++) if (!isSea(w, x + dx, y + dy)) return false;
  }
  return true;
}

/* The open sea tiles round (cx, cy) a ship may anchor on (see ANCHORAGE_RADIUS), as [x, y]. */
function berthsAround(w, cx, cy) {
  var out = [];
  for (var y = cy - ANCHORAGE_RADIUS; y <= cy + ANCHORAGE_RADIUS; y++) {
    for (var x = cx - ANCHORAGE_RADIUS; x <= cx + ANCHORAGE_RADIUS; x++) {
      if ((x - cx) % BERTH_SPACING || (y - cy) % BERTH_SPACING || Math.hypot(x - cx, y - cy) > ANCHORAGE_RADIUS) continue;
      if (isSea(w, x, y)) out.push([x, y]);
    }
  }
  return out;
}

/* From tile a to tile b, across the map's wrap, n tiles a side: [dx, dy]. */
function across(ax, ay, bx, by, n) {
  var dx = bx - ax, dy = by - ay;
  return [dx - Math.round(dx / n) * n, dy - Math.round(dy / n) * n];
}

/* The direction to leave tile (x, y) by, coming in direction d, for a
 * ship bound for berth b: the one that brings it nearest, turning the
 * least, of those turning 90 degrees at most if any can; -1 on the
 * berth; null if none brings it nearer. */
function courseToBerth(w, x, y, d, b) {
  var n = w.size - 1, to = across(x, y, b.x, b.y, n), now = Math.hypot(to[0], to[1]);
  if (!to[0] && !to[1]) return -1;
  var best = null;
  for (var wide = 0; wide < 2 && best === null; wide++) {
    for (var turn = 0; turn <= 4; turn++) {
      if (!wide && turn > 2) break;
      [(d + turn) % 8, (d + 8 - turn) % 8].forEach(function (c) {
        if (!canSail(w, x, y, c)) return;
        var dd = DIR_DELTA[c], left = Math.hypot(to[0] - dd[0], to[1] - dd[1]);
        if (left < now - 0.5 && (best === null || left < best.left - 1e-9)) best = { d: c, left: left };
      });
    }
  }
  return best && best.d;
}

/* Move ship k off the map's edge to the same place on the map. */
function wrapShip(w, k) {
  var n = w.size - 1, kx = Math.floor(k.tx / n) * n, ky = Math.floor(k.ty / n) * n;
  k.tx -= kx;
  k.ty -= ky;
  k.x -= kx * 16;
  k.y -= ky * 16;
}

/* The direction to leave tile (x, y) by, coming in direction d. */
function nextCourse(w, x, y, d) {
  if (Math.random() < KEEP_COURSE && canSail(w, x, y, d)) return d;
  for (var turn = 1; turn <= 4; turn++) {
    var ways = [(d + turn) % 8, (d + 8 - turn) % 8].filter(function (n) { return canSail(w, x, y, n); });
    if (turn === 1 && canSail(w, x, y, d)) ways.push(d);
    if (ways.length) return ways[Math.floor(Math.random() * ways.length)];
  }
  return -1;
}

/* Each view's reflection in calm water, all in one sheet laid out as
 * the ships' sheet, a row per type and a column per direction, in cells
 * SHIP_CELL_W wide and tall enough for the tallest view and its
 * reflection; as { sheet, cells }, cells[type][dir] the view's
 * [x, y, w, h] in the sheet, the sprite's top left at the cell's. A
 * point's reflection lies as far below the water under it as the point
 * is above it. The sprites hold no
 * depth, so the water under a pixel is guessed from the hull's outline:
 *
 *   - the near edge, in each column the lowest pixel, where the hull's
 *     near side meets the water;
 *   - the waterline's middle: the hull's footprint on the water is taken
 *     to be symmetric about its centre, which lies halfway between the
 *     bottoms of the outline's leftmost and rightmost columns (bow and
 *     stern, or the two sides when the ship is seen head on), so its far
 *     edge is the near edge turned round that centre.
 *
 * Pixels below the middle, the hull's near side, are mirrored about the
 * near edge; all others, the decks, superstructure, masts and cranes,
 * about the middle. Most of those land behind the hull, which is drawn
 * over its reflection, so, as seen from high above, only the hull's side
 * and what stands tall shows. Lower pixels are mirrored last, so they
 * cover what stands behind them. The reflection fades away from the
 * water.
 *
 * Seen head on (Direction N or S), the outline's leftmost and rightmost
 * columns are the two sides, which give no middle to mirror about; there
 * the reflection is cut HEAD_ON_REFLECTION pixels below the near end, as
 * the hull hides what stands behind that. */
var HEAD_ON_REFLECTION = 9;
/* Reflections reach this many times further below the water than the
 * ship stands above it, more than a calm mirror would, so that from high
 * above more of them shows past the hull. */
var REFLECTION_STRETCH = 1.4;
var DIR_N = 0, DIR_S = 4;
function reflections(sprites) {
  var sheet = document.createElement("canvas");
  sheet.width = sprites.width;
  sheet.height = sprites.height;
  var sctx = sheet.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(sprites, 0, 0);
  var cellH = Math.max.apply(null, SHIP_VIEWS.map(function (views) {
    return Math.max.apply(null, views.map(function (v) { return reflectionHeight(v[1]); }));
  }));
  var out = document.createElement("canvas");
  out.width = SHIP_CELL_W * Math.max.apply(null, SHIP_VIEWS.map(function (views) { return views.length; }));
  out.height = cellH * SHIP_VIEWS.length;
  var ctx = out.getContext("2d");
  var cells = SHIP_VIEWS.map(function (views, type) {
    return views.map(function (v, dir) {
      var w = v[0], h = v[1], src = sctx.getImageData(dir * SHIP_CELL_W, type * SHIP_CELL_H, w, h).data;
      var top = [], bottom = [], left = -1, right = -1;
      for (var x = 0; x < w; x++) {
        top[x] = bottom[x] = -1;
        for (var y = 0; y < h; y++) {
          if (!src[(y * w + x) * 4 + 3]) continue;
          if (top[x] < 0) top[x] = y;
          bottom[x] = y;
        }
        if (bottom[x] >= 0) {
          if (left < 0) left = x;
          right = x;
        }
      }
      var headOn = dir === DIR_N || dir === DIR_S;
      var cx = (left + right) / 2, cy = (bottom[left] + bottom[right]) / 2, tall = Math.max.apply(null, bottom) - Math.min.apply(null, top.filter(function (t) { return t >= 0; })) + 1;
      var height = reflectionHeight(h), img = ctx.createImageData(w, height), d = img.data;
      for (x = 0; x < w; x++) {
        if (bottom[x] < 0) continue;
        var across = bottom[Math.max(left, Math.min(right, Math.round(2 * cx - x)))];
        var middle = across < 0 || headOn ? bottom[x] : Math.min(bottom[x], cy + (bottom[x] - across) / 2);
        /* Each reflection row from the pixel it mirrors, the lower of the
         * two candidates, mirrored about the near edge or the middle. */
        var length = headOn ? HEAD_ON_REFLECTION : height;
        for (var ry = bottom[x] + 1; ry < height && ry <= bottom[x] + length; ry++) {
          var y = -1, water = 0;
          [bottom[x], middle].forEach(function (wl) {
            var sy = Math.round(wl - (ry - 1 - wl) / REFLECTION_STRETCH);
            if (sy > y && sy >= top[x] && (wl === middle ? sy <= middle : sy > middle) && src[(sy * w + x) * 4 + 3]) {
              y = sy;
              water = wl;
            }
          });
          if (y < 0) continue;
          var a = (y * w + x) * 4, b = (ry * w + x) * 4;
          d[b] = src[a];
          d[b + 1] = src[a + 1];
          d[b + 2] = src[a + 2];
          d[b + 3] = src[a + 3] * Math.max(0, 1 - 0.7 * (ry - water) / (headOn ? HEAD_ON_REFLECTION : tall * REFLECTION_STRETCH));
        }
      }
      ctx.putImageData(img, dir * SHIP_CELL_W, type * cellH);
      return [dir * SHIP_CELL_W, type * cellH, w, height];
    });
  });
  return { sheet: out, cells: cells };
}

function reflectionHeight(h) {
  return h + Math.ceil(h * REFLECTION_STRETCH) + 1;
}

shipMethods.attachShips = function (sprites) {
  this.shipSprites = sprites;
  this.shipReflections = reflections(sprites);
  this.shipWindowSheet = litWindows(sprites, PASSENGER_SHIPS, SHIP_CELL_H);
  /* Where each type's lights go (lights.js), from its view sailing E. */
  var pix = sheetPixels(sprites);
  this.shipLightPlans = SHIP_VIEWS.map(function (views, type) {
    return shipLightPlan(pix, SHIP_LIGHT_VIEW * SHIP_CELL_W, type * SHIP_CELL_H, views[SHIP_LIGHT_VIEW][0], views[SHIP_LIGHT_VIEW][1]);
  });
  var w = this.world, tiles = [];
  for (var t = 0; t < w.ground.length; t++) {
    var x = t % w.size, y = Math.floor(t / w.size);
    if (isSea(w, x, y) && DIR_DELTA.some(function (dd, d) { return canSail(w, x, y, d); })) tiles.push(t);
  }
  var count = Math.min(MAX_SHIPS, Math.round(tiles.length / SEA_TILES_PER_SHIP));
  this.ships = [];
  for (var i = 0; i < count; i++) {
    var tile = tiles[Math.floor(Math.random() * tiles.length)];
    var tx = tile % w.size, ty = (tile - tx) / w.size;
    var dir = nextCourse(w, tx, ty, Math.floor(Math.random() * 8));
    this.ships.push({
      type: Math.floor(Math.random() * SHIP_VIEWS.length),
      x: tx * 16 + 8, y: ty * 16 + 8, tx: tx, ty: ty, dir: dir, blink: Math.random(),
    });
  }
  /* Ships already lying at each anchorage. */
  this.anchorages = findAnchorages(w);
  this.shipWind = Math.floor(Math.random() * 8);
  var free = this.ships.filter(function (k) { return ANCHORING_SHIPS.indexOf(k.type) >= 0; });
  this.anchorages.forEach(function (a) {
    for (var i = 0; i < ANCHORED_AT_START && free.length; i++) {
      var open = a.berths.filter(function (b) { return !b.ship; });
      if (!open.length) break;
      var k = free.shift(), b = open[Math.floor(Math.random() * open.length)];
      Object.assign(k, { tx: b.x, ty: b.y, x: b.x * 16 + 8, y: b.y * 16 + 8, dir: this.shipWind, berth: b });
      b.ship = k;
      dropAnchor(k);
      k.anchored *= Math.random();
      lieAtAnchor(w, k, 0, this.shipWind, 0);
      k.dir = (this.shipWind + k.yaw + 8) % 8;
    }
  }, this);
  this.updateMode();
};

/* A ship sails from the middle of tile (tx, ty) to the middle of the next
 * tile in direction `dir`, then picks its next course there. */
/* Is another of `ships` close ahead of ship k (see SHIP_GAP)? Positions
 * are compared across the map's wrap, `period` world units. */
function blocked(ships, k, period) {
  var dd = DIR_DELTA[k.dir], dl = Math.hypot(dd[0], dd[1]);
  return ships.some(function (j) {
    if (j === k || j.dir < 0) return false;
    var dx = j.x - k.x, dy = j.y - k.y;
    dx -= Math.round(dx / period) * period;
    dy -= Math.round(dy / period) * period;
    var d = Math.hypot(dx, dy), gap = k.berth && j.anchored > 0 ? BERTH_GAP : SHIP_GAP;
    return d < gap && (dx * dd[0] + dy * dd[1]) / dl > AHEAD * d;
  });
}

/* Ship k turns round, to sail back to the middle of the tile it left,
 * pulling away from a standstill and planning its course afresh. */
function turnBack(w, k) {
  var dd = DIR_DELTA[k.dir];
  k.tx += dd[0];
  k.ty += dd[1];
  k.dir = (k.dir + 4) % 8;
  k.plan = [];
  k.speed = 0;
  wrapShip(w, k);
}

/* Fill ship k's `plan` with the courses it will leave the next SHIP_PLAN
 * tile middles by (nextCourse()), the first the one it is sailing to;
 * planning stops at one with no way on (-1). */
var SHIP_PLAN = 5;
function planCourse(w, k) {
  var plan = k.plan || (k.plan = []), x = k.tx, y = k.ty, d = k.dir;
  for (var i = 0; i < plan.length && d >= 0; i++) {
    x += DIR_DELTA[d][0];
    y += DIR_DELTA[d][1];
    d = plan[i];
  }
  while (plan.length < SHIP_PLAN && d >= 0) {
    x += DIR_DELTA[d][0];
    y += DIR_DELTA[d][1];
    if (k.berth) {
      var c = courseToBerth(w, x, y, d, k.berth);
      /* No nearer from there: give the berth up. */
      if (c === null) {
        leaveBerth(k);
        d = nextCourse(w, x, y, d);
      } else d = c;
    } else d = nextCourse(w, x, y, d);
    plan.push(d);
  }
}

/* Ship k gives up the berth it is bound for, or lies at. */
function leaveBerth(k) {
  if (k.berth) k.berth.ship = null;
  k.berth = null;
}

/* At a tile's middle: a free berth for ship k within ANCHOR_REACH among
 * `anchorages`, now and then (see ANCHOR_CHANCE), taken; or nothing. */
function maybeAnchor(w, k, anchorages, now) {
  if (!anchorages || !anchorages.length || k.berth || ANCHORING_SHIPS.indexOf(k.type) < 0) return;
  if (now - (k.weighed === undefined ? -Infinity : k.weighed) < ANCHOR_REST || Math.random() * ANCHOR_CHANCE >= 1) return;
  var n = w.size - 1, best = null;
  anchorages.forEach(function (a) {
    a.berths.forEach(function (b) {
      if (b.ship) return;
      var to = across(k.tx, k.ty, b.x, b.y, n), d = Math.hypot(to[0], to[1]);
      if (d <= ANCHOR_REACH && (!best || d < best.d) && reaches(w, k, b)) best = { b: b, d: d };
    });
  });
  if (!best) return;
  k.berth = best.b;
  best.b.ship = k;
  k.tries = 0;
  k.plan = [];
}

/* Whether ship k, at a tile's middle, can steer to berth b
 * (courseToBerth()), its way clear of land. */
function reaches(w, k, b) {
  var x = k.tx, y = k.ty, d = k.dir;
  for (var i = 0; i <= 2 * ANCHOR_REACH; i++) {
    var c = courseToBerth(w, x, y, d, b);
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
  k.swing = 0;
  k.yawFor = 0;
}

/* Ship k, at anchor, for dt seconds: swinging to lie as the wind holds it (YAW), then
 * weighing anchor and sailing on from its berth. */
function lieAtAnchor(w, k, dt, wind, now) {
  k.yawFor -= dt;
  if (k.yawFor <= 0) {
    k.yaw = YAW[Math.floor(Math.random() * YAW.length)];
    k.yawFor = YAW_SHIFT[0] + Math.random() * (YAW_SHIFT[1] - YAW_SHIFT[0]);
  }
  var to = (wind + k.yaw + 8) % 8;
  k.swing += dt;
  if (k.dir !== to && k.swing >= SWING_SECONDS) {
    k.swing = 0;
    k.dir = (k.dir + ((to - k.dir + 8) % 8 <= 4 ? 1 : 7)) % 8;
  }
  k.anchored -= dt;
  if (k.anchored > 0) return;
  k.anchored = 0;
  leaveBerth(k);
  k.weighed = now;
  var d = canSail(w, k.tx, k.ty, k.dir) ? k.dir : nextCourse(w, k.tx, k.ty, k.dir);
  if (d >= 0) k.dir = d;
}

/* How far ship k sails straight on before its next turn, in world units,
 * at most to the end of its plan. */
function straightAhead(w, k) {
  planCourse(w, k);
  var dd = DIR_DELTA[k.dir], step = 16 * Math.hypot(dd[0], dd[1]);
  var d = Math.hypot((k.tx + dd[0]) * 16 + 8 - k.x, (k.ty + dd[1]) * 16 + 8 - k.y);
  for (var i = 0; i < k.plan.length && k.plan[i] === k.dir; i++) d += step;
  return d;
}

shipMethods.updateShips = function (dt) {
  var w = this.world, ships = this.ships, period = (w.size - 1) * 16, anchorages = this.anchorages;
  var now = this.shipTime = (this.shipTime || 0) + dt;
  /* The wind the ships at anchor face. */
  if (this.shipWind === undefined) this.shipWind = Math.floor(Math.random() * 8);
  this.windAge = (this.windAge || 0) + dt;
  if (this.windAge >= WIND_SHIFT) {
    this.windAge = 0;
    if (Math.random() < 0.5) this.shipWind = (this.shipWind + (Math.random() < 0.5 ? 1 : 7)) % 8;
  }
  var wind = this.shipWind;
  this.ships.forEach(function (k) {
    if (k.dir < 0) return;
    if (k.anchored > 0) return lieAtAnchor(w, k, dt, wind, now);
    /* Stopped for a ship ahead: wait, then turn round. */
    if (k.stopped > 0) {
      k.stopped -= dt;
      if (k.stopped <= 0) {
        turnBack(w, k);
        if (k.berth && ++k.tries >= ANCHOR_TRIES) leaveBerth(k);
      }
      return;
    }
    if (blocked(ships, k, period)) {
      k.stopped = SHIP_STOP_SECONDS;
      return;
    }
    var want = speedBeforeTurn(straightAhead(w, k), SHIP_SPEED);
    /* Bound for a berth: slowing to a stop on it over BERTH_SLOWING. */
    if (k.berth) {
      var to = across(k.x / 16 - 0.5, k.y / 16 - 0.5, k.berth.x, k.berth.y, w.size - 1);
      want = Math.min(want, Math.max(BERTH_CREEP, SHIP_SPEED * Math.hypot(to[0], to[1]) * 16 / BERTH_SLOWING));
    }
    if (k.speed === undefined) k.speed = Math.min(SHIP_SPEED, want);
    k.speed = nextSpeed(k.speed, want, SHIP_SPEED, dt);
    var left = k.speed * dt;
    while (left > 0 && k.dir >= 0) {
      var dd = DIR_DELTA[k.dir];
      var gx = (k.tx + dd[0]) * 16 + 8, gy = (k.ty + dd[1]) * 16 + 8;
      var dx = gx - k.x, dy = gy - k.y, dist = Math.sqrt(dx * dx + dy * dy);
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
        maybeAnchor(w, k, anchorages, now);
        planCourse(w, k);
        k.dir = k.plan.shift();
      } else {
        k.x += dx / dist * left;
        k.y += dy / dist * left;
        left = 0;
      }
    }
  });
};

/* OpenGFX puts a ship's position at its stern, the hull reaching out
 * ahead, so turning swung it round there and its middle jumped some 20
 * pixels at each turn. Ships are drawn with the middle of their view on
 * their position instead, so a turn turns them where they are; raised
 * by SHIP_RISE[type], the middle of all its views' offsets on average,
 * so they sit as high as before. */
var SHIP_RISE = SHIP_VIEWS.map(function (views) {
  return views.reduce(function (sum, v) { return sum + v[3] + v[1] / 2; }, 0) / views.length;
});

/* Where ship k's sprite goes on the canvas, [x, y], at its copy nearest
 * the camera. */
shipMethods.shipAt = function (k) {
  var s = this.scale, o = this.originAt(k.x, k.y), v = SHIP_VIEWS[k.type][k.dir];
  /* To the screen pixel, so it glides (SMOOTH_VEHICLE_SHADER in land.js). */
  return [o[0] + Math.round(((k.y - k.x) * 2 - v[0] / 2) * s), o[1] + Math.round((k.x + k.y + SHIP_RISE[k.type] - v[1] / 2) * s)];
};

/* A ship's sprite as drawImage()'s arguments (see truckSprite()), or
 * null off screen. */
shipMethods.shipSprite = function (k) {
  if (k.dir < 0) return null;
  var s = this.scale, v = SHIP_VIEWS[k.type][k.dir], at = this.shipAt(k), dx = at[0], dy = at[1];
  if (dx + v[0] * s < 0 || dx > this.canvas.width || dy + v[1] * s < 0 || dy > this.canvas.height) return null;
  return [this.shipSprites, k.dir * SHIP_CELL_W, k.type * SHIP_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s];
};

/* At night, the passenger ships' lit windows (litWindows() in
 * citylights.js), over their sprites, as bright as the buildings', as
 * drawImage()'s arguments marked glow. */
shipMethods.shipWindows = function () {
  if (!this.ships || !this.shipWindowSheet || !isOn(SHOW_SHIPS) || !isOn(MODE_NIGHT)) return [];
  var out = [];
  this.ships.forEach(function (k) {
    if (PASSENGER_SHIPS.indexOf(k.type) < 0) return;
    var e = this.shipSprite(k);
    if (!e) return;
    e[0] = this.shipWindowSheet;
    e.glow = true;
    out.push(e);
  }, this);
  return out;
};

/* At night, the red lights on the ships' bows and sterns (lights.js),
 * from the middle of their sprites (shipSprite()), while they blink on;
 * a ship at anchor's white, steady (ANCHOR_LIGHT). */
shipMethods.navLights = function () {
  if (!this.ships || !this.shipLightPlans || !isOn(SHOW_SHIPS) || !isOn(MODE_NIGHT)) return [];
  var out = [], s = this.scale;
  this.ships.forEach(function (k) {
    var e = this.shipSprite(k), anchored = k.anchored > 0;
    if (!e || !(anchored || blinkOn(k.blink))) return;
    var mx = e[5] + Math.round(e[3] / 2) * s, my = e[6] + Math.round(e[4] / 2) * s;
    shipLightSpots(this.shipLightPlans[k.type], k.dir).forEach(function (p) { out.push(lightSprite(p, mx, my, s, anchored ? ANCHOR_LIGHT : null)); });
  }, this);
  return out;
};

/* The ships' reflections in view of a screen w by h sprite pixels, as
 * [sheet, sx, sy, sw, sh, x, y]: the cell in the reflections' sheet and
 * where it goes, in sprite pixels (see reflectionLayer() in water.js). */
shipMethods.shipReflectionSprites = function (w, h) {
  var s = this.scale, out = [], sheet = this.shipReflections.sheet;
  this.ships.forEach(function (k) {
    if (k.dir < 0) return;
    var c = this.shipReflections.cells[k.type][k.dir], at = this.shipAt(k);
    var x = Math.floor(at[0] / s), y = Math.floor(at[1] / s);
    if (x + c[2] < 0 || x > w || y + c[3] < 0 || y > h) return;
    out.push([sheet, c[0], c[1], c[2], c[3], x, y]);
  }, this);
  return out;
};
