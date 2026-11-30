/*
 * A helicopter that now and then flies the cat (cat.js) somewhere else.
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

export var helicopterMethods = {};

/* The Tricario Helicopter, the one OpenTTD sells in 1985, flies in from
 * off screen, hovers down over the cat and hooks it on a rope, carries it
 * to a free spot in view, lowers it to the ground, where the cat says
 * MEOW in rising green text like the GMV (money.js), and flies off. Its
 * rotor is a separate sprite ROTOR_Z_OFFSET above it, turning through
 * three frames (aircraft_cmd.cpp HelicopterTickHandler()).
 * The OpenGFX views for Direction N..NW and the rotor frames as [w, h,
 * xoffs, yoffs]; printed by tools/build_opengfx_helicopter.py. */
var HELICOPTER_VIEWS = [[12,16,-7,-8],[24,14,-14,-5],[33,10,-21,-4],[28,18,-17,-9],[12,22,-6,-13],[25,19,-9,-11],[33,13,-16,-6],[28,14,-14,-7]];
var ROTOR_VIEWS = [[22,10,-10,-3],[30,14,-14,-5],[30,14,-14,-5],[30,14,-14,-5]];
var HELICOPTER_CELL_W = 40, HELICOPTER_CELL_H = 32;
var ROTOR_Z_OFFSET = 5;            // aircraft.h
var ROTOR_FRAME_TIME = 0.05;       // seconds per rotor frame
var CRUISE_HEIGHT = 120;           // world units above the ground
var ROPE = 24;                     // world units from the helicopter to the cat
var FLY_SPEED = 64;                // world units per second
var CLIMB_SPEED = 32;              // world units per second
var MIN_HOP = 96;                  // world units, six tiles: the shortest move
export var CAT_MOVE_INTERVAL = [10000, 20000];   // ms between visits
export var FIRST_CAT_MOVE_DELAY = 1000;          // ms, and between retries
var NEAR_START = 48;               // world units from the cat on the first visit

/* The Direction (N..NW) closest to world movement (dx, dy). */
function directionOf(dx, dy) {
  var best = 0, bestDot = -Infinity;
  DIR_DELTA.forEach(function (d, i) {
    var dot = (d[0] * dx + d[1] * dy) / Math.sqrt(d[0] * d[0] + d[1] * d[1]);
    if (dot > bestDot) { bestDot = dot; best = i; }
  });
  return best;
}

helicopterMethods.attachHelicopter = function (sprites) {
  this.helicopterSprites = sprites;
  /* A black silhouette for the shadow, as in aircraftMethods.attachAircraft(). */
  var sil = document.createElement("canvas");
  sil.width = sprites.width;
  sil.height = sprites.height;
  var c = sil.getContext("2d");
  c.drawImage(sprites, 0, 0);
  c.globalCompositeOperation = "source-in";
  c.fillStyle = "#000";
  c.fillRect(0, 0, sil.width, sil.height);
  this.helicopterShadow = sil;
};

/* Send the helicopter for the cat, if there is somewhere in view far
 * enough away to take it. It flies in from off screen, or on the first
 * visit starts just by the cat, so it is picked up within seconds of the
 * page opening; if it is still flying off after the last visit, it turns
 * back. Returns whether it went. */
helicopterMethods.launchHelicopter = function (nearby) {
  var cat = this.cat, h = this.helicopter;
  if (!cat || cat.z !== null || !this.helicopterSprites) return false;
  if (h && (h.carrying || h.steps.length > 1)) return false;
  /* Fly within the copy of the map in view (Viewport.prototype.period()). */
  var near = this.nearCamera(cat.x, cat.y);
  cat.x = near[0];
  cat.y = near[1];
  if (h) {
    near = this.nearCamera(h.x, h.y);
    h.x = near[0];
    h.y = near[1];
  }
  var spots = this.catSpots().filter(function (p) { return Math.hypot(p[0] - cat.x, p[1] - cat.y) >= MIN_HOP; });
  if (!spots.length) return false;
  var to = spots[Math.floor(Math.random() * spots.length)];
  var reach = this.offScreenReach(), start = nearby ? NEAR_START : reach;
  var away = DIR_DELTA[Math.floor(Math.random() * 8)], len = Math.hypot(away[0], away[1]);
  var from = h ? [h.x, h.y] : [cat.x + away[0] / len * start, cat.y + away[1] / len * start];
  var dx = to[0] - cat.x, dy = to[1] - cat.y, hop = Math.hypot(dx, dy);
  var exit = [to[0] + dx / hop * reach, to[1] + dy / hop * reach];
  var w = this.world, self = this;
  function hookZ(p) { return w.pixelZ(p[0], p[1]) + self.catHeight() + ROPE; }
  this.helicopter = {
    x: from[0], y: from[1], z: h ? h.z : w.pixelZ(from[0], from[1]) + CRUISE_HEIGHT,
    dir: directionOf(cat.x - from[0], cat.y - from[1]), time: h ? h.time : 0,
    steps: [
      { fly: [cat.x, cat.y] },
      { down: hookZ([cat.x, cat.y]) },
      { hook: true },
      { up: true },
      { fly: to },
      { down: hookZ(to) },
      { hook: false },
      { up: true },
      { fly: exit },
    ],
  };
  this.updateMode();
  return true;
};

/* World units from the middle of the screen to past its corners: a
 * world unit moves at least 2 screen pixels, and the helicopter flies
 * CRUISE_HEIGHT pixels above its ground spot. */
helicopterMethods.offScreenReach = function () {
  var halfW = this.canvas.width / this.scale / 2, halfH = this.canvas.height / this.scale / 2;
  return Math.sqrt(halfW * halfW + halfH * halfH) / 2 + CRUISE_HEIGHT;
};

helicopterMethods.updateHelicopter = function (dt) {
  var h = this.helicopter, w = this.world;
  if (!h) return;
  h.time += dt;
  var left = dt;
  while (h && left > 0) {
    var step = h.steps[0], cruise = w.pixelZ(h.x, h.y) + CRUISE_HEIGHT;
    if (step.fly) {
      var dx = step.fly[0] - h.x, dy = step.fly[1] - h.y, dist = Math.hypot(dx, dy);
      var move = Math.min(dist, FLY_SPEED * left);
      if (dist > 0) {
        h.dir = directionOf(dx, dy);
        h.x += dx / dist * move;
        h.y += dy / dist * move;
      }
      /* Follow the lie of the land at cruise height. */
      var dz = w.pixelZ(h.x, h.y) + CRUISE_HEIGHT - h.z;
      h.z += Math.sign(dz) * Math.min(Math.abs(dz), CLIMB_SPEED * left);
      left -= move / FLY_SPEED;
      if (move < dist) break;
    } else if (step.down !== undefined || step.up) {
      var target = step.up ? cruise : step.down, gap = target - h.z, climb = Math.min(Math.abs(gap), CLIMB_SPEED * left);
      h.z += Math.sign(gap) * climb;
      left -= climb / CLIMB_SPEED;
      if (climb < Math.abs(gap)) break;
    } else {
      /* Hook the cat on, or set it down where it hangs. */
      h.carrying = step.hook;
      if (!step.hook) {
        this.cat.x = h.x;
        this.cat.y = h.y;
        this.cat.z = null;
        this.showMeow();
      }
    }
    h.steps.shift();
    if (!h.steps.length) this.helicopter = h = null;
  }
  if (h && h.carrying) {
    this.cat.x = h.x;
    this.cat.y = h.y;
    this.cat.z = h.z - ROPE - this.catHeight();
  }
};

/* A helicopter sprite or its shadow, as drawImage()'s arguments: row 0
 * the body in view `col`, row 1 the rotor in frame `col`, at world
 * (x, y, z). */
helicopterMethods.helicopterSprite = function (img, row, col, x, y, z) {
  var v = (row ? ROTOR_VIEWS : HELICOPTER_VIEWS)[col], s = this.scale, o = this.originAt(this.helicopter.x, this.helicopter.y);
  var dx = o[0] + Math.round((y - x) * 2 + v[2]) * s;
  var dy = o[1] + Math.round(x + y - z + v[3]) * s;
  return [img, col * HELICOPTER_CELL_W, row * HELICOPTER_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s];
};

/* One pixel of the rope's colour, stretched along it. */
var rope = null;
function ropePixel() {
  if (!rope) {
    rope = document.createElement("canvas");
    rope.width = rope.height = 1;
    var ctx = rope.getContext("2d");
    ctx.fillStyle = "#101010";
    ctx.fillRect(0, 0, 1, 1);
  }
  return rope;
}

/* The helicopter, as entries like vehicleSprites()' in viewport.js:
 * its shadow (shadow: true, see drawSprites()), then, over everything
 * but aircraft (over: true), the cat it carries on a rope, its body and
 * its rotor. */
helicopterMethods.helicopterSpriteList = function () {
  var h = this.helicopter, w = this.world;
  if (!h) return [];
  /* Shadow placement as in SetAircraftPosition(). */
  var gy = h.y - (h.z - w.pixelZ(h.x, h.y)) / 8;
  var out = [{ e: this.helicopterSprite(this.helicopterShadow, 0, h.dir, h.x, gy, w.pixelZ(h.x, gy)), shadow: true }];
  if (h.carrying) {
    var r = this.catRect(), s = this.scale, o = this.originAt(h.x, h.y);
    var top = o[1] + Math.round((h.x + h.y - h.z) * s), cat = this.catSpriteAt();
    out.push({ e: [ropePixel(), 0, 0, 1, 1, Math.round(r[0] + r[2] / 2 - s / 2), top, s, r[1] - top], over: true });
    if (cat) out.push({ e: cat, over: true });
  }
  var frame = 1 + Math.floor(h.time / ROTOR_FRAME_TIME) % 3;
  out.push({ e: this.helicopterSprite(this.helicopterSprites, 0, h.dir, h.x, h.y, h.z), over: true });
  out.push({ e: this.helicopterSprite(this.helicopterSprites, 1, frame, h.x, h.y, h.z + ROTOR_Z_OFFSET), over: true });
  return out;
};
