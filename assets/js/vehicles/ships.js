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

/* Can ships sail on tile (x, y): open sea, and so are the eight tiles
 * round it, so ships keep at least a tile off any land, and off the
 * Swiss roll (swissroll.js)? The map wraps around (see
 * Viewport.prototype.period()), so ships sail off one edge and come back
 * on at the opposite one. Worked out once per map, as w.shipWater. */
function isSea(w, x, y) {
  var n = w.size - 1, wx = x - Math.floor(x / n) * n, wy = y - Math.floor(y / n) * n;
  if (!w.shipWater) w.shipWater = shipWater(w);
  return w.shipWater[wx + wy * n] === 1;
}

function shipWater(w) {
  var n = w.size - 1, out = new Uint8Array(n * n);
  function open(x, y) {
    var wx = (x + n) % n, wy = (y + n) % n;
    return w.isSea(wx, wy) && !w.isRoll(wx, wy);
  }
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      var clear = true;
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
    var d = Math.hypot(dx, dy);
    return d < SHIP_GAP && (dx * dd[0] + dy * dd[1]) / dl > AHEAD * d;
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
    d = nextCourse(w, x, y, d);
    plan.push(d);
  }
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
  var w = this.world, ships = this.ships, period = (w.size - 1) * 16;
  this.ships.forEach(function (k) {
    if (k.dir < 0) return;
    /* Stopped for a ship ahead: wait, then turn round. */
    if (k.stopped > 0) {
      k.stopped -= dt;
      if (k.stopped <= 0) turnBack(w, k);
      return;
    }
    if (blocked(ships, k, period)) {
      k.stopped = SHIP_STOP_SECONDS;
      return;
    }
    var want = speedBeforeTurn(straightAhead(w, k), SHIP_SPEED);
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
  return [o[0] + Math.round((k.y - k.x) * 2 - v[0] / 2) * s, o[1] + Math.round(k.x + k.y + SHIP_RISE[k.type] - v[1] / 2) * s];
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
 * from the middle of their sprites (shipSprite()), while they blink on. */
shipMethods.navLights = function () {
  if (!this.ships || !this.shipLightPlans || !isOn(SHOW_SHIPS) || !isOn(MODE_NIGHT)) return [];
  var out = [], s = this.scale;
  this.ships.forEach(function (k) {
    var e = this.shipSprite(k);
    if (!e || !blinkOn(k.blink)) return;
    var mx = e[5] + Math.round(e[3] / 2) * s, my = e[6] + Math.round(e[4] / 2) * s;
    shipLightSpots(this.shipLightPlans[k.type], k.dir).forEach(function (p) { out.push(lightSprite(p, mx, my, s)); });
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
