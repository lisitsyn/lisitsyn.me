/*
 * The view of the map: camera, drawing and the render loop; money text, aircraft, trucks, ships, trains, the cat and its helicopter add their methods from their modules.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { aircraftMethods } from "./aircraft.js";
import { catMethods } from "./cat.js";
import { ATLAS_TERRAIN } from "./map.js";
import { helicopterMethods } from "./helicopter.js";
import { moneyMethods } from "./money.js";
import { PauseControl } from "./pause.js";
import { shipMethods } from "./ships.js";
import { trainMethods } from "./trains.js";
import { truckMethods } from "./trucks.js";
import { factoryMethods } from "./factory.js";
import { waterMethods } from "./water.js";

/* Sprite entries: atlas, sx, sy, w, h, left, top. */
/* MILLISECONDS_PER_TICK */
var TICK_MS = 27;
var SPRITE_FIELDS = 7;
/* Trees and buildings up to this many tiles away from a vehicle, in x and
 * in y, can hide it; the tallest OpenGFX houses reach about 3 tiles up. */
var OCCLUDER_REACH = 4;

/* The render loop is in one of three modes, and independently a frame is
 * either pending (a requestAnimationFrame callback is queued) or not:
 *   MODE_STILL      nothing moves; frames are drawn only when asked for,
 *                   after a camera move or a resize.
 *   MODE_ANIMATING  something moves; frames keep coming and things advance
 *                   once per tick, timed from the previous tick (lastTick).
 *   MODE_PAUSED     the pause button is down or the tab is in the
 *                   background; nothing advances, and frames are drawn
 *                   only when asked for.
 * updateMode() moves to the mode the scene is in. Entering MODE_ANIMATING
 * restarts the tick clock, so time spent still or paused never turns into
 * movement. */
var MODE_STILL = "still", MODE_ANIMATING = "animating", MODE_PAUSED = "paused";

/* atlases: images indexed by ATLAS_TERRAIN, ATLAS_TREES, ATLAS_TOWN and ATLAS_RAIL;
 * pause: the PauseControl the toolbar's pause button drives. */
export function Viewport(canvas, world, atlases, pause) {
  this.canvas = canvas;
  this.ctx = canvas.getContext("2d");
  this.world = world;
  this.atlases = atlases;
  this.centreOn(world.startTile());
  this.pause = pause || new PauseControl(null);
  /* Render loop state, see MODE_STILL. */
  this.mode = MODE_STILL;
  this.framePending = false;
  this.lastTick = null;
  this.shown = false;
  /* Terrain is drawn once per camera move into this canvas; frames copy it. */
  this.ground = document.createElement("canvas");
  this.groundDirty = true;
  this.aircraft = [];
  this.trucks = [];
  this.mailTruck = null;
  this.factory = null;
  this.ships = [];
  this.trains = [];
  this.signals = [];
  this.cat = null;
  this.helicopter = null;
  this.texts = [];
  this.water = null;
  var self = this;
  this.pause.onChange(function () { self.updateMode(); });
  document.addEventListener("visibilitychange", function () { self.updateMode(); });
  this.cacheTiles();
  this.findMerchants();
}

/* Precompute every sprite to draw: the sea around the map, each tile's
 * ground sprite, then the station platforms, trees and buildings standing
 * on the tiles, all back to front. The sea around the map is flat, so it can go first.
 * parentStart and parentEnd hold where each tile's trees and buildings
 * are in sprites, for drawing them again over vehicles behind them. */
Viewport.prototype.cacheTiles = function () {
  var w = this.world, n = w.size - 1;
  var ground = w.seaBorderSprites(), parents = [];
  var start = new Int32Array(w.size * w.size), end = new Int32Array(w.size * w.size);
  /* Back to front: increasing x + y. */
  for (var sum = 0; sum <= 2 * (n - 1); sum++) {
    for (var x = Math.max(0, sum - (n - 1)); x <= Math.min(sum, n - 1); x++) {
      var y = sum - x;
      var sz = w.slope(x, y);
      ground.push(w.groundSprite(x, y, sz[0], sz[1]));
      Array.prototype.push.apply(ground, w.railJunctionSprites(x, y, (y - x) * 32, (x + y) * 16 - sz[1] * 8));
      start[x + y * w.size] = parents.length;
      Array.prototype.push.apply(parents, w.stationFrontSprites(x, y));
      Array.prototype.push.apply(parents, w.stationRearSprites(x, y, sz[1]));
      Array.prototype.push.apply(parents, w.treeSprites(x, y, sz[0], sz[1]));
      Array.prototype.push.apply(parents, w.houseSprites(x, y, sz[1]));
      end[x + y * w.size] = parents.length;
    }
  }
  this.sprites = new Int32Array((ground.length + parents.length) * SPRITE_FIELDS);
  ground.concat(parents).forEach(function (e, i) { this.sprites.set(e, i * SPRITE_FIELDS); }, this);
  this.parentStart = start.map(function (i) { return (ground.length + i) * SPRITE_FIELDS; });
  this.parentEnd = end.map(function (i) { return (ground.length + i) * SPRITE_FIELDS; });
};

Viewport.prototype.resize = function () {
  var dpr = window.devicePixelRatio || 1;
  var cssW = window.innerWidth, cssH = window.innerHeight;
  this.canvas.width = this.ground.width = Math.round(cssW * dpr);
  this.canvas.height = this.ground.height = Math.round(cssH * dpr);
  /* Whole device pixels per sprite pixel keeps the pixel art crisp. */
  this.scale = Math.max(1, Math.round(dpr));
  this.clamp();
  this.invalidate();
};

/* viewport.cpp ClampViewportToMap(): the centre of the screen stays over
 * the map. Its world x and y are clamped one at a time, so pushing against
 * an edge slides along it, and the sea around the map (SEA_BORDER) shows
 * beyond. The map's edges are at sea level, so the inverse of
 * RemapCoords() at height 0 is exact where clamping happens. */
Viewport.prototype.clamp = function () {
  var max = (this.world.size - 1) * 16 - 1;
  var x = (this.cv - this.cu / 2) / 2, y = (this.cv + this.cu / 2) / 2;
  var cx = Math.min(Math.max(x, 0), max), cy = Math.min(Math.max(y, 0), max);
  if (cx === x && cy === y) return;
  this.cu = (cy - cx) * 2;
  this.cv = cx + cy;
};

/* Put the start tile midway between the window and the status bar, so the
 * town is not hidden behind it (on phones the window fills the top). */
/* Make tile start the start tile and put the camera centre on it, in
 * OpenTTD screen pixels at 1x zoom (RemapCoords()). */
Viewport.prototype.centreOn = function (start) {
  this.cu = (start[1] - start[0]) * 32;
  this.cv = (start[0] + start[1]) * 16 - this.world.tileHeight(start[0], start[1]) * 8;
  this.start = start;
};

Viewport.prototype.showStartBelow = function (topCss, bottomCss) {
  var dpr = window.devicePixelRatio || 1, H = this.canvas.height;
  var y = (topCss * dpr + Math.min(bottomCss * dpr, H)) / 2;
  if (topCss * dpr > H * 0.8) return;
  var st = this.start;
  var v = (st[0] + st[1]) * 16 - this.world.tileHeight(st[0], st[1]) * 8;
  this.cv = v - (y - H / 2) / this.scale;
  this.clamp();
  this.invalidate();
};

Viewport.prototype.pan = function (dxCss, dyCss) {
  var k = (window.devicePixelRatio || 1) / this.scale;
  this.cu -= dxCss * k;
  this.cv -= dyCss * k;
  this.clamp();
  this.invalidate();
};

Viewport.prototype.invalidate = function () {
  this.groundDirty = true;
  this.requestFrame();
};

Viewport.prototype.requestFrame = function () {
  if (this.framePending) return;
  this.framePending = true;
  var self = this;
  window.requestAnimationFrame(function (now) { self.framePending = false; self.frame(now); });
};

Viewport.prototype.nextMode = function () {
  if (this.pause.isPaused() || document.hidden) return MODE_PAUSED;
  return this.aircraft.length || this.trucks.length || this.ships.length || this.trains.length || this.helicopter || this.texts.length || this.water ? MODE_ANIMATING : MODE_STILL;
};

Viewport.prototype.updateMode = function () {
  var mode = this.nextMode();
  if (mode === MODE_ANIMATING && this.mode !== MODE_ANIMATING) this.lastTick = null;
  this.mode = mode;
  if (mode === MODE_ANIMATING) this.requestFrame();
};

/* Callers that want to be able to spawn something new: not while paused,
 * nor while the tab is in the background. */
Viewport.prototype.canSpawn = function () {
  return this.mode !== MODE_PAUSED && !document.hidden;
};

Viewport.prototype.origin = function () {
  var s = this.scale;
  return [Math.round(this.canvas.width / 2 - this.cu * s), Math.round(this.canvas.height / 2 - this.cv * s)];
};

/* Ground sprites first, then trees and buildings on top of them, as
 * OpenTTD draws parent sprites after the ground (ViewportDrawParentSprites()). */
Viewport.prototype.drawGround = function () {
  var ctx = this.ground.getContext("2d"), s = this.scale, t = this.sprites;
  var w = this.ground.width, h = this.ground.height;
  var o = this.origin();
  var atlases = this.atlases.slice();
  atlases[ATLAS_TERRAIN] = this.terrainAtlas();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  for (var i = 0; i < t.length; i += SPRITE_FIELDS) {
    var sw = t[i + 3], sh = t[i + 4];
    var dx = o[0] + t[i + 5] * s, dy = o[1] + t[i + 6] * s;
    if (dx + sw * s < 0 || dx > w || dy + sh * s < 0 || dy > h) continue;
    ctx.drawImage(atlases[t[i]], t[i + 1], t[i + 2], sw, sh, dx, dy, sw * s, sh * s);
  }
  this.groundDirty = false;
};

/* Trucks, buses, ships, rail vehicles, signals and the cat back to front, each followed by the trees and
 * buildings nearer the viewer that cover it, as OpenTTD sorts vehicles in
 * among the parent sprites (ViewportSortParentSprites()). The ground
 * layer already has those trees and buildings; drawing them again over
 * the vehicle puts it behind them. Aircraft fly above everything. */
Viewport.prototype.drawVehicles = function () {
  var list = [];
  this.trucks.forEach(function (k) { list.push([k, this.drawTruck]); }, this);
  this.ships.forEach(function (k) { list.push([k, this.drawShip]); }, this);
  this.trains.forEach(function (train) {
    train.cars.forEach(function (k) { list.push([k, this.drawCar]); }, this);
  }, this);
  this.signals.forEach(function (k) { list.push([k, this.drawSignal]); }, this);
  if (this.cat && this.cat.z === null) list.push([this.cat, this.drawCat]);
  /* By tile depth first, as drawOccluders() goes by tiles. */
  function depth(k) { return Math.floor(k.x / 16) + Math.floor(k.y / 16); }
  list.sort(function (a, b) { return depth(a[0]) - depth(b[0]) || a[0].x + a[0].y - b[0].x - b[0].y; });
  this.ctx.imageSmoothingEnabled = false;
  list.forEach(function (e) {
    var rect = e[1].call(this, e[0]);
    if (rect) this.drawOccluders(Math.floor(e[0].x / 16), Math.floor(e[0].y / 16), rect);
  }, this);
};

/* Draw again, back to front and only inside the screen rectangle rect,
 * the trees and buildings nearer the viewer than tile (tx, ty), that is
 * on tiles with a bigger x + y. Clipping keeps a redrawn tree from
 * covering a nearer one beside the vehicle. */
Viewport.prototype.drawOccluders = function (tx, ty, rect) {
  var w = this.world, t = this.sprites, ctx = this.ctx, s = this.scale, o = this.origin();
  var r = OCCLUDER_REACH;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect[0], rect[1], rect[2], rect[3]);
  ctx.clip();
  for (var d = 1; d <= 2 * r; d++) {
    for (var dx = Math.max(-r, d - r); dx <= r; dx++) {
      var x = tx + dx, y = ty + d - dx;
      if (!w.isInner(x, y)) continue;
      for (var i = this.parentStart[x + y * w.size]; i < this.parentEnd[x + y * w.size]; i += SPRITE_FIELDS) {
        var sw = t[i + 3] * s, sh = t[i + 4] * s, px = o[0] + t[i + 5] * s, py = o[1] + t[i + 6] * s;
        if (px >= rect[0] + rect[2] || px + sw <= rect[0] || py >= rect[1] + rect[3] || py + sh <= rect[1]) continue;
        ctx.drawImage(this.atlases[t[i]], t[i + 1], t[i + 2], t[i + 3], t[i + 4], px, py, sw, sh);
      }
    }
  }
  ctx.restore();
};

Viewport.prototype.frame = function (now) {
  if (this.mode === MODE_ANIMATING) {
    /* Move things at OpenTTD's tick rate rather than every display frame,
     * which saves battery; camera moves still draw at once. */
    if (this.lastTick !== null && now - this.lastTick < TICK_MS && !this.groundDirty) {
      this.requestFrame();
      return;
    }
    var dt = this.lastTick === null ? 0 : Math.min((now - this.lastTick) / 1000, 0.1);
    this.lastTick = now;
    this.updateTrucks(dt);
    this.updateShips(dt);
    this.updateTrains(dt);
    this.updateHelicopter(dt);
    this.updateAircraft(dt);
    this.updateTexts(dt);
    this.updateWater(dt);
  }
  if (this.groundDirty) this.drawGround();
  this.ctx.drawImage(this.ground, 0, 0);
  this.drawVehicles();
  this.drawFactory();
  this.drawMailSign();
  this.drawHelicopter();
  this.drawAircraft();
  this.drawTexts();
  if (!this.shown) {
    /* Fade in once the first frame is on the canvas (see #terrain.ready in css/main.css). */
    this.shown = true;
    this.canvas.classList.add("ready");
  }
  this.updateMode();
};

Object.assign(Viewport.prototype, factoryMethods, moneyMethods, aircraftMethods, truckMethods, shipMethods, trainMethods, catMethods, helicopterMethods, waterMethods);
