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
import { DIR_DELTA, GROUND_SEA } from "./map.js";

export var shipMethods = {};

/* Oil tankers, cargo ships and ferries of 1985 wander the open sea: from
 * each tile's middle a ship sails on to a neighbouring sea tile, mostly
 * straight ahead, otherwise turning by at most 45 degrees, so it sweeps
 * round like OpenTTD's ships. It turns back only when cornered. Per ship,
 * the OpenGFX views for Direction N..NW as [w, h, xoffs, yoffs]; printed
 * by tools/build_opengfx_ships.py. */
var SHIP_VIEWS = [[[19,39,-8,-15],[56,32,-44,-1],[73,18,-35,-6],[56,33,-5,-2],[19,42,-8,-18],[56,33,-44,-4],[73,18,-37,-7],[56,31,-8,0]],[[19,51,-8,-19],[67,41,-62,-3],[86,22,-42,-9],[67,42,-5,-4],[19,53,-8,-25],[66,42,-60,-4],[86,22,-44,-10],[66,42,-3,-3]],[[16,32,-7,-15],[42,28,-44,2],[52,19,-24,-6],[42,25,2,3],[16,26,-7,-12],[42,25,-45,4],[52,19,-26,-8],[42,28,2,1]]];
var SHIP_CELL_W = 96, SHIP_CELL_H = 56;
var SHIP_SPEED = 12;               // world units per second, under a tile
var SEA_TILES_PER_SHIP = 200, MAX_SHIPS = 40;
var KEEP_COURSE = 0.75;            // chance to sail straight on when it can

/* Is tile (x, y) open sea? The map wraps around (see
 * Viewport.prototype.period()), so ships sail off one edge and come back
 * on at the opposite one. */
function isSea(w, x, y) {
  var n = w.size - 1;
  return w.isSea(x - Math.floor(x / n) * n, y - Math.floor(y / n) * n);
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

/* Each view's reflection in calm water, as canvases [type][dir] as wide
 * as the sprite and twice as tall: every column of the sprite turned
 * upside down about its lowest pixel, where the hull meets the water, so
 * the reflection hangs under the ship, fading away from the hull. */
function reflections(sprites) {
  var sheet = document.createElement("canvas");
  sheet.width = sprites.width;
  sheet.height = sprites.height;
  var sctx = sheet.getContext("2d");
  sctx.drawImage(sprites, 0, 0);
  return SHIP_VIEWS.map(function (views, type) {
    return views.map(function (v, dir) {
      var w = v[0], h = v[1], src = sctx.getImageData(dir * SHIP_CELL_W, type * SHIP_CELL_H, w, h).data;
      var out = document.createElement("canvas");
      out.width = w;
      out.height = 2 * h;
      var ctx = out.getContext("2d"), img = ctx.createImageData(w, 2 * h), d = img.data;
      for (var x = 0; x < w; x++) {
        var top = -1, bottom = -1;
        for (var y = 0; y < h; y++) {
          if (!src[(y * w + x) * 4 + 3]) continue;
          if (top < 0) top = y;
          bottom = y;
        }
        for (var i = 0; bottom >= 0 && i <= bottom - top; i++) {
          var a = ((bottom - i) * w + x) * 4, b = ((bottom + 1 + i) * w + x) * 4;
          d[b] = src[a];
          d[b + 1] = src[a + 1];
          d[b + 2] = src[a + 2];
          d[b + 3] = src[a + 3] * (1 - 0.7 * i / (bottom - top + 1));
        }
      }
      ctx.putImageData(img, 0, 0);
      return out;
    });
  });
}

shipMethods.attachShips = function (sprites) {
  this.shipSprites = sprites;
  this.shipReflections = reflections(sprites);
  var w = this.world, tiles = [];
  for (var t = 0; t < w.ground.length; t++) {
    var x = t % w.size, y = Math.floor(t / w.size);
    if (w.isSea(x, y) && DIR_DELTA.some(function (dd, d) { return canSail(w, x, y, d); })) tiles.push(t);
  }
  var count = Math.min(MAX_SHIPS, Math.round(tiles.length / SEA_TILES_PER_SHIP));
  this.ships = [];
  for (var i = 0; i < count; i++) {
    var tile = tiles[Math.floor(Math.random() * tiles.length)];
    var tx = tile % w.size, ty = (tile - tx) / w.size;
    var dir = nextCourse(w, tx, ty, Math.floor(Math.random() * 8));
    this.ships.push({
      type: Math.floor(Math.random() * SHIP_VIEWS.length),
      x: tx * 16 + 8, y: ty * 16 + 8, tx: tx, ty: ty, dir: dir,
    });
  }
  this.updateMode();
};

/* A ship sails from the middle of tile (tx, ty) to the middle of the next
 * tile in direction `dir`, then picks its next course there. */
shipMethods.updateShips = function (dt) {
  var w = this.world;
  this.ships.forEach(function (k) {
    var left = SHIP_SPEED * dt;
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
        k.dir = nextCourse(w, k.tx, k.ty, k.dir);
      } else {
        k.x += dx / dist * left;
        k.y += dy / dist * left;
        left = 0;
      }
    }
  });
};

/* Where ship k's sprite goes on the canvas, [x, y], at its copy nearest
 * the camera. */
shipMethods.shipAt = function (k) {
  var s = this.scale, o = this.originAt(k.x, k.y), v = SHIP_VIEWS[k.type][k.dir];
  return [o[0] + Math.round((k.y - k.x) * 2 + v[2]) * s, o[1] + Math.round(k.x + k.y + v[3]) * s];
};

/* Draw one ship; returns its screen rectangle as [x, y, w, h], or null
 * when it is off screen. */
shipMethods.drawShip = function (k) {
  if (k.dir < 0) return null;
  var s = this.scale, v = SHIP_VIEWS[k.type][k.dir], at = this.shipAt(k), dx = at[0], dy = at[1];
  if (dx + v[0] * s < 0 || dx > this.canvas.width || dy + v[1] * s < 0 || dy > this.canvas.height) return null;
  this.ctx.drawImage(this.shipSprites, k.dir * SHIP_CELL_W, k.type * SHIP_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s);
  return [dx, dy, v[0] * s, v[1] * s];
};

/* Draw the ships' reflections into ctx, a canvas at one pixel per sprite
 * pixel; returns whether any is in view. */
shipMethods.drawShipReflections = function (ctx) {
  var s = this.scale, any = false;
  this.ships.forEach(function (k) {
    if (k.dir < 0) return;
    var r = this.shipReflections[k.type][k.dir], at = this.shipAt(k);
    var x = Math.floor(at[0] / s), y = Math.floor(at[1] / s);
    if (x + r.width < 0 || x > ctx.canvas.width || y + r.height < 0 || y > ctx.canvas.height) return;
    ctx.drawImage(r, x, y);
    any = true;
  }, this);
  return any;
};
