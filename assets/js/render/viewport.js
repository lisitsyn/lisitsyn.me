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
import { aircraftMethods } from "../vehicles/aircraft.js";
import { catMethods } from "../extras/cat.js";
import { courierMethods } from "../extras/courier.js";
import { townNameMethods } from "../extras/townnames.js";
import { ATLAS_TERRAIN, ATLAS_TREES } from "../world/map.js";
import { MODE_NIGHT, NIGHT_VEIL, SHOW_ROAD_VEHICLES, SHOW_SHIPS, SHOW_TRAINS, SHOW_TREES, isOn } from "../page/settings.js";
import { cpu, frame as profileFrame, now as profileNow } from "./profile.js";
import { helicopterMethods } from "../vehicles/helicopter.js";
import { moneyMethods } from "../extras/money.js";
import { PauseControl } from "../page/pause.js";
import { shipMethods } from "../vehicles/ships.js";
import { rollViewMethods } from "../extras/swissroll.js";
import { trainMethods } from "../vehicles/trains.js";
import { truckMethods } from "../vehicles/trucks.js";
import { cityLightMethods } from "./citylights.js";
import { waterfrontMethods } from "./waterfront.js";
import { waterMethods } from "./water.js";
import { gpuWaterMethods } from "./watergpu.js";

/* Sprite entries: atlas, sx, sy, w, h, left, top, and for a tree or
 * building the x + y of the tile it is drawn with, which decides what
 * it hides (see vehicleSprites()), or -1 for the ground. */
/* While anything is busy (see frameMs()) the map draws every TICK_MS,
 * 60 times a second, so vehicles move in small, even steps. */
var TICK_MS = 1000 / 60;
/* Left alone for IDLE_AFTER_MS, with nothing pressed into the clouds,
 * the roll still and no vehicle moving on screen, the map draws only
 * every IDLE_FRAME_MS, 30 times a second; everything moves by the time
 * gone, so as far all the same. Any pointer on the map brings it back
 * at once. */
var IDLE_AFTER_MS = 3000, IDLE_FRAME_MS = 1000 / 30;
/* requestAnimationFrame's times wobble by a little: a frame is drawn once
 * this close to its time, or a frame due every second refresh would now
 * and then wait for a third, and the steps would come unevenly. */
var FRAME_SLACK_MS = 4;
/* How fast everything moves, against real time. */
var PACE = 0.75;
var SPRITE_FIELDS = 8;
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

/* atlases: images indexed by ATLAS_TERRAIN, ATLAS_TREES, ATLAS_TOWN, ATLAS_RAIL, ATLAS_AIRPORT, ATLAS_ROLL, ATLAS_FACTORY and ATLAS_STOPS;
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
  /* Without WebGL (see waterMethods.attachWater()), terrain is drawn once
   * per camera move into this canvas; frames copy it. */
  this.ground = document.createElement("canvas");
  this.groundDirty = true;
  this.aircraft = [];
  /* Contrails, which outlast their aircraft, and the time they age by. */
  this.contrails = [];
  this.skyTime = 0;
  this.trucks = [];
  this.mailTruck = null;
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

/* Precompute every sprite to draw: each tile's ground sprite, then the
 * station platforms, airport buildings, trees and buildings standing on the tiles, all back
 * to front. parentStart and parentEnd hold where each tile's trees and
 * buildings are in sprites, for drawing them again over vehicles behind
 * them; groundEnd is where the ground sprites end, and bounds is the
 * screen rectangle all sprites fit in, from the map origin at 1x. */
Viewport.prototype.cacheTiles = function () {
  var w = this.world, n = w.size - 1;
  var ground = [], parents = [];
  var start = new Int32Array(w.size * w.size), end = new Int32Array(w.size * w.size);
  /* Back to front: increasing x + y. */
  for (var sum = 0; sum <= 2 * (n - 1); sum++) {
    for (var x = Math.max(0, sum - (n - 1)); x <= Math.min(sum, n - 1); x++) {
      var y = sum - x;
      var sz = w.slope(x, y);
      ground.push(w.groundSprite(x, y, sz[0], sz[1]));
      Array.prototype.push.apply(ground, w.quaySprites(x, y, sz[1]));
      Array.prototype.push.apply(ground, w.railJunctionSprites(x, y, (y - x) * 32, (x + y) * 16 - sz[1] * 8));
      Array.prototype.push.apply(ground, w.airportFlatSprites(x, y, sz[1]));
      start[x + y * w.size] = parents.length;
      Array.prototype.push.apply(parents, w.stationFrontSprites(x, y));
      Array.prototype.push.apply(parents, w.stationRearSprites(x, y, sz[1]));
      Array.prototype.push.apply(parents, w.airportSprites(x, y, sz[1]));
      Array.prototype.push.apply(parents, w.factorySprites(x, y, sz[1]));
      Array.prototype.push.apply(parents, w.stopSprites(x, y, sz[1]));
      Array.prototype.push.apply(parents, w.rollSprites(x, y));
      Array.prototype.push.apply(parents, w.treeSprites(x, y, sz[0], sz[1]));
      Array.prototype.push.apply(parents, w.houseSprites(x, y, sz[1]));
      end[x + y * w.size] = parents.length;
    }
  }
  this.sprites = new Int32Array((ground.length + parents.length) * SPRITE_FIELDS);
  var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  var tileOf = new Int32Array(parents.length);
  for (var t = 0; t < w.size * w.size; t++) {
    for (var i = start[t]; i < end[t]; i++) tileOf[i] = t % w.size + Math.floor(t / w.size);
  }
  ground.concat(parents).forEach(function (e, i) {
    this.sprites.set(e, i * SPRITE_FIELDS);
    this.sprites[i * SPRITE_FIELDS + 7] = i < ground.length ? -1 : tileOf[i - ground.length];
    lo = [Math.min(lo[0], e[5]), Math.min(lo[1], e[6])];
    hi = [Math.max(hi[0], e[5] + e[3]), Math.max(hi[1], e[6] + e[4])];
  }, this);
  this.groundEnd = ground.length * SPRITE_FIELDS;
  this.bounds = [lo[0], lo[1], hi[0] - lo[0], hi[1] - lo[1]];
  this.parentStart = start.map(function (i) { return (ground.length + i) * SPRITE_FIELDS; });
  this.parentEnd = end.map(function (i) { return (ground.length + i) * SPRITE_FIELDS; });
};

Viewport.prototype.resize = function () {
  var dpr = window.devicePixelRatio || 1;
  var cssW = window.innerWidth, cssH = window.innerHeight;
  this.canvas.width = Math.round(cssW * dpr);
  this.canvas.height = Math.round(cssH * dpr);
  this.overlayKey = null;
  /* WebGL draws the ground without it. */
  this.ground.width = this.water ? 1 : this.canvas.width;
  this.ground.height = this.water ? 1 : this.canvas.height;
  /* Whole device pixels per sprite pixel keeps the pixel art crisp. */
  this.scale = Math.max(1, Math.round(dpr));
  this.wrap();
  this.invalidate();
};

/* The map wraps around in x and in y, like the earth around its axis:
 * going off one edge comes back on at the opposite one. The world repeats
 * every period() world units along both axes, and the map's edges are
 * always open sea at height 0 (coastLines() in tgp.js), so copies of the
 * map side by side meet without a seam. */
Viewport.prototype.period = function () {
  return (this.world.size - 1) * 16;
};

/* The world point under the middle of the screen, at height 0: the
 * inverse of RemapCoords(). */
Viewport.prototype.cameraPoint = function () {
  return [(this.cv - this.cu / 2) / 2, (this.cv + this.cu / 2) / 2];
};

/* Keep the camera over the map itself rather than one of its copies. */
Viewport.prototype.wrap = function () {
  var P = this.period(), c = this.cameraPoint();
  var x = c[0] - Math.floor(c[0] / P) * P, y = c[1] - Math.floor(c[1] / P) * P;
  if (x === c[0] && y === c[1]) return;
  this.cu = (y - x) * 2;
  this.cv = x + y;
};

/* The copy of world point (wx, wy) nearest the camera, as the number of
 * periods [k, m] to add to it in x and in y. */
Viewport.prototype.nearestCopy = function (wx, wy) {
  var P = this.period(), c = this.cameraPoint();
  return [Math.round((c[0] - wx) / P), Math.round((c[1] - wy) / P)];
};

/* World point (wx, wy) moved to its copy nearest the camera. */
Viewport.prototype.nearCamera = function (wx, wy) {
  var P = this.period(), k = this.nearestCopy(wx, wy);
  return [wx + k[0] * P, wy + k[1] * P];
};

/* The origin of copy [k, m] of the map, in canvas pixels. */
Viewport.prototype.copyOrigin = function (k, m) {
  var P = this.period(), s = this.scale, o = this.origin();
  return [o[0] + (m - k) * 2 * P * s, o[1] + (k + m) * P * s];
};

/* The origin to draw world point (wx, wy) from, so it shows at its copy
 * nearest the camera. Things on the map are drawn once, there: the screen
 * is smaller than the map, so no other copy of them is in view. */
Viewport.prototype.originAt = function (wx, wy) {
  var k = this.nearestCopy(wx, wy);
  return this.copyOrigin(k[0], k[1]);
};

/* originAt() for a point given in screen pixels from the map origin at 1x,
 * taken at height 0. */
Viewport.prototype.originAtScreen = function (u, v) {
  return this.originAt((v - u / 2) / 2, (v + u / 2) / 2);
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
  this.wrap();
  this.invalidate();
};

Viewport.prototype.pan = function (dxCss, dyCss) {
  var k = (window.devicePixelRatio || 1) / this.scale;
  this.cu -= dxCss * k;
  this.cv -= dyCss * k;
  this.wrap();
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
  return this.aircraft.length || (this.contrails && this.contrails.length) || (this.dissolves && this.dissolves.length) || this.trucks.length || this.ships.length || this.trains.length || this.helicopter || this.texts.length || this.water || this.rollMoving() ? MODE_ANIMATING : MODE_STILL;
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

/* The copies [k, m] of the map that reach into the screen, or within
 * `pad` canvas pixels of it, back to front. */
Viewport.prototype.copiesInView = function (pad) {
  var s = this.scale, b = this.bounds, p = pad || 0, W = this.canvas.width + p, H = this.canvas.height + p, out = [];
  for (var k = -2; k <= 2; k++) {
    for (var m = -2; m <= 2; m++) {
      var o = this.copyOrigin(k, m), x = o[0] + b[0] * s, y = o[1] + b[1] * s;
      if (x + b[2] * s >= -p && x <= W && y + b[3] * s >= -p && y <= H) out.push([k, m]);
    }
  }
  return out.sort(function (a, b) { return a[0] + a[1] - b[0] - b[1]; });
};

/* Ground sprites first, then trees and buildings on top of them, as
 * OpenTTD draws parent sprites after the ground (ViewportDrawParentSprites()),
 * each layer in every copy of the map in view. */
Viewport.prototype.drawGround = function () {
  var ctx = this.ground.getContext("2d"), s = this.scale, t = this.sprites;
  var w = this.ground.width, h = this.ground.height;
  var atlases = this.atlases.slice();
  atlases[ATLAS_TERRAIN] = this.terrainAtlas();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  var copies = this.copiesInView().map(function (c) { return this.copyOrigin(c[0], c[1]); }, this);
  var trees = isOn(SHOW_TREES);
  [[0, this.groundEnd], [this.groundEnd, t.length]].forEach(function (layer) {
    copies.forEach(function (o) {
      for (var i = layer[0]; i < layer[1]; i += SPRITE_FIELDS) {
        if (!trees && t[i] === ATLAS_TREES) continue;
        var sw = t[i + 3], sh = t[i + 4];
        var dx = o[0] + t[i + 5] * s, dy = o[1] + t[i + 6] * s;
        if (dx + sw * s < 0 || dx > w || dy + sh * s < 0 || dy > h) continue;
        ctx.drawImage(atlases[t[i]], t[i + 1], t[i + 2], sw, sh, dx, dy, sw * s, sh * s);
      }
    });
  });
  this.groundDirty = false;
};

/* The sprites of the trucks, buses, ships, rail vehicles, signals and the
 * cat in view, back to front, as { e, tx, ty }: e as drawImage()'s
 * arguments (see truckSprite() in trucks.js), and the tile it is on, at
 * its copy of the map nearest the camera. OpenTTD sorts vehicles in among
 * the parent sprites (ViewportSortParentSprites()): trees and buildings
 * on tiles nearer the viewer, with a bigger x + y, cover them. Where the
 * GPU draws the ground it draws these too (see VEHICLE_SHADER in
 * water.js); else drawVehicles() does. Aircraft fly above everything but
 * when they land (landingSprites() in aircraft.js). */
Viewport.prototype.vehicleSprites = function () {
  var list = [];
  /* Road vehicles, ships and trains the settings menu hides still run, unseen. */
  if (isOn(SHOW_ROAD_VEHICLES)) this.trucks.forEach(function (k) { list.push([k, this.truckSprite]); }, this);
  if (isOn(SHOW_SHIPS)) this.ships.forEach(function (k) { list.push([k, this.shipSprite]); }, this);
  if (isOn(SHOW_TRAINS)) {
    this.trains.forEach(function (train) {
      train.cars.forEach(function (k) { list.push([k, this.carSprite]); }, this);
    }, this);
  }
  this.signals.forEach(function (k) { list.push([k, this.signalSprite]); }, this);
  if (this.cat && this.cat.z === null) list.push([this.cat, this.catSpriteAt]);
  var roll = this.rollEntry(), out = roll ? [roll] : [];
  /* Signals and the sitting cat hold still; anything else on screen
   * keeps the frame rate up (frameMs()). */
  var moving = false;
  list.forEach(function (v) {
    var e = v[1].call(this, v[0]);
    if (!e) return;
    if (v[1] !== this.signalSprite && v[1] !== this.catSpriteAt) moving = true;
    var p = this.nearCamera(v[0].x, v[0].y);
    out.push({ e: e, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: p[0] + p[1], standing: v[1] === this.catSpriteAt });
  }, this);
  /* Aircraft landing on the airport, once on the ground (aircraft.js). */
  this.landingSprites().forEach(function (v) {
    if (v.over) return;
    out.push(v);
    moving = true;
  });
  this.movingInView = moving;
  /* By how near the viewer each is, x + y in world units, not by tile:
   * two wagons either side of a tile's edge would sort the wrong way
   * round, and swap as the train rolls. */
  return out.sort(function (a, b) { return a.depth - b.depth; });
};

/* Draw `vehicles` (from vehicleSprites()) on the page's canvas, over the
 * ground, each followed by the trees and buildings nearer the viewer
 * that cover it: the ground already has them, and drawing them again
 * over the vehicle puts it behind them. */
Viewport.prototype.drawVehicles = function (vehicles) {
  var ctx = this.ctx;
  ctx.imageSmoothingEnabled = false;
  vehicles.forEach(function (v) {
    /* The Swiss roll's place (rollEntry()): the ground has it here. */
    if (!v.e) return;
    ctx.drawImage.apply(ctx, v.e);
    this.drawOccluders(v.tx, v.ty, v.e.slice(5));
  }, this);
};

/* What goes over the vehicles but under the clouds, as entries like
 * vehicleSprites()': { shadows, over }, the shadows of the aircraft and
 * the helicopter, and then aircraft coming in to land, the mail truck's
 * sign, the helicopter and the town names. */
Viewport.prototype.flyingSprites = function () {
  var heli = this.helicopterSpriteList(), sign = this.mailSignSprite();
  var landing = this.landingSprites().filter(function (v) { return v.over; });
  return {
    shadows: this.aircraftShadowSprites().concat(heli.filter(function (v) { return v.shadow; })),
    over: landing.concat(sign ? [sign] : [], heli.filter(function (v) { return !v.shadow; }), this.townLabelSprites()),
  };
};

/* Draw entries like vehicleSprites()' on the page's canvas, shadows as
 * black at a quarter alpha; where the GPU does not. */
Viewport.prototype.drawSprites = function (list) {
  var ctx = this.ctx;
  ctx.imageSmoothingEnabled = false;
  list.forEach(function (v) {
    ctx.globalAlpha = v.shadow ? 0.25 : 1;
    ctx.drawImage.apply(ctx, v.e);
  });
  ctx.globalAlpha = 1;
};

/* Draw entries like vehicleSprites()' on the page's canvas under the
 * night's veil (NIGHT_VEIL), as it covers what was drawn before it. */
Viewport.prototype.drawVeiled = function (list) {
  var ctx = this.ctx, c = this.veilCanvas || (this.veilCanvas = document.createElement("canvas"));
  list.forEach(function (v) {
    var e = v.e, w = Math.ceil(e[7]), h = Math.ceil(e[8]);
    if (c.width < w) c.width = w;
    if (c.height < h) c.height = h;
    var g = c.getContext("2d");
    g.clearRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = false;
    g.globalCompositeOperation = "source-over";
    g.drawImage(e[0], e[1], e[2], e[3], e[4], 0, 0, e[7], e[8]);
    g.globalCompositeOperation = "source-atop";
    g.fillStyle = NIGHT_VEIL;
    g.fillRect(0, 0, w, h);
    ctx.drawImage(c, 0, 0, w, h, e[5], e[6], w, h);
  });
};

/* With the GPU drawing everything else, the page's canvas holds only the
 * airport's approach chart (aircraft.js), which moves only with the
 * camera, and the outline of the courier's landing spot (courier.js),
 * which blinks: drawn again only when either changes, and otherwise left
 * as it is. */
Viewport.prototype.drawOverlay = function (now) {
  var key = [this.canvas.width, this.canvas.height, this.scale, this.approachChartKey(), this.courierKey(now)].join();
  if (key === this.overlayKey) return;
  this.overlayKey = key;
  this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  this.drawApproachChart();
  this.drawCourierTarget(now);
};

/* Draw again, back to front and only inside the screen rectangle rect,
 * the trees and buildings nearer the viewer than tile (tx, ty), that is
 * on tiles with a bigger x + y. Clipping keeps a redrawn tree from
 * covering a nearer one beside the vehicle. The tile may be on a copy of
 * the map, and so may the tiles in front of it. Only without the GPU:
 * with it, the GPU puts vehicles behind them itself. */
Viewport.prototype.drawOccluders = function (tx, ty, rect) {
  var w = this.world, t = this.sprites, ctx = this.ctx, s = this.scale, n = w.size - 1;
  var r = OCCLUDER_REACH, trees = isOn(SHOW_TREES);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect[0], rect[1], rect[2], rect[3]);
  ctx.clip();
  for (var d = 1; d <= 2 * r; d++) {
    for (var dx = Math.max(-r, d - r); dx <= r; dx++) {
      var cx = tx + dx, cy = ty + d - dx;
      var x = cx - Math.floor(cx / n) * n, y = cy - Math.floor(cy / n) * n;
      var o = this.copyOrigin((cx - x) / n, (cy - y) / n);
      for (var i = this.parentStart[x + y * w.size]; i < this.parentEnd[x + y * w.size]; i += SPRITE_FIELDS) {
        if (!trees && t[i] === ATLAS_TREES) continue;
        var sw = t[i + 3] * s, sh = t[i + 4] * s, px = o[0] + t[i + 5] * s, py = o[1] + t[i + 6] * s;
        if (px >= rect[0] + rect[2] || px + sw <= rect[0] || py >= rect[1] + rect[3] || py + sh <= rect[1]) continue;
        ctx.drawImage(this.atlases[t[i]], t[i + 1], t[i + 2], t[i + 3], t[i + 4], px, py, sw, sh);
      }
    }
  }
  ctx.restore();
};

/* A pointer is on the map: draw at the full rate for a while (see IDLE_AFTER_MS). */
Viewport.prototype.touched = function () {
  this.lastTouch = performance.now();
};

/* How long to wait between frames at time `now`. */
Viewport.prototype.frameMs = function (now) {
  var pressed = this.water && this.water.pushes && this.water.pushes.length;
  /* Aircraft in view keep the rate up; those out of it fly on unseen. */
  var flying = this.aircraft.length > 0 && (this.aircraftSprites().length > 0 || this.landingSprites().length > 0);
  var busy = now - (this.lastTouch || 0) < IDLE_AFTER_MS || pressed || this.rollMoving() || this.piloting() || this.movingInView || flying;
  return busy ? TICK_MS : IDLE_FRAME_MS;
};

Viewport.prototype.frame = function (now) {
  if (this.mode === MODE_ANIMATING) {
    /* Move things at most 60 times a second rather than every display
     * frame, which saves battery on faster screens, and 30 times when
     * nothing is busy (see frameMs()); camera moves still draw at once. */
    if (this.lastTick !== null && now - this.lastTick < this.frameMs(now) - FRAME_SLACK_MS && !this.groundDirty) {
      this.requestFrame();
      return;
    }
    /* Everything moves at PACE of real time (the sky slower still, CLOUD_PACE in clouds.js). */
    var dt = this.lastTick === null ? 0 : Math.min((now - this.lastTick) / 1000, 0.1) * PACE;
    this.lastTick = now;
    var t = profileNow();
    this.updateTrucks(dt);
    this.updateShips(dt);
    this.updateTrains(dt);
    this.updateHelicopter(dt);
    this.updateAircraft(dt);
    this.updateRoll(dt);
    this.updateTexts(dt);
    this.updateWater(dt);
    cpu("move", t);
  }
  /* With ?profile=1, the frame's parts are timed (see profile.js). */
  profileFrame(now);
  var t0 = profileNow();
  var vehicles = this.vehicleSprites(), flying = this.flyingSprites();
  cpu("vehicles", t0);
  t0 = profileNow();
  /* With the ground on the GPU (water.js, watergpu.js), the vehicles,
   * the Swiss roll, the shadows, the helicopter, the signs and the money
   * text are drawn there too, and this canvas has only the factory's
   * blueprint (drawOverlay()). */
  /* The runway's lights, and at night the towns' lamps among the
   * vehicles, and the ships' and low aircraft's lights over everything,
   * as bright as HDR goes. */
  var lamps = this.lampSprites().concat(this.trainLights()), lights = this.shipWindows().concat(this.navLights(), this.aircraftLights(false), this.helicopterLights());
  /* The runway's lights, flush with the ground, under every vehicle; the
   * other lamps among them by depth, so what is nearer covers them. */
  var flush = lamps.filter(function (v) { return v.flush; });
  var among = vehicles.concat(lamps.filter(function (v) { return !v.flush; })).sort(function (a, b) { return a.depth - b.depth; });
  /* The ground and sea's own parts are timed in drawWater() (water.js). */
  cpu("lights", t0);
  t0 = profileNow();
  var onGpu = this.drawWater(flying.shadows.concat(flush, among, flying.over, lights.map(function (e) { return { e: e, glow: true }; }), this.textSprites()));
  if (!onGpu) {
    if (this.groundDirty) this.drawGround();
    this.ctx.drawImage(this.ground, 0, 0);
    this.drawVehicles(vehicles);
    cpu("ground and sea on the CPU", t0);
  }
  t0 = profileNow();
  if (onGpu) {
    this.drawOverlay(now);
  } else {
    this.overlayKey = null;
    this.drawApproachChart();
    this.drawCourierTarget(now);
    this.drawSprites(flying.shadows.concat(flying.over));
    if (isOn(MODE_NIGHT)) {
      this.ctx.fillStyle = NIGHT_VEIL;
      this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    /* What glows at night (town labels) again over the night. */
    this.drawSprites(flush);
    /* Aircraft on the runway over its lights, under the night as before. */
    if (flush.length) this.drawVeiled(vehicles.filter(function (v) { return v.aircraft; }));
    this.drawSprites(lamps.filter(function (v) { return !v.flush; }).concat(lights.map(function (e) { return { e: e }; }), flying.over.filter(function (v) { return v.glow; })));
    this.drawTexts();
  }
  this.drawAircraft();
  if (this.onFrame) this.onFrame();
  cpu("overlays", t0);
  if (!this.shown) {
    /* Fade in once the first frame is on the canvas (see #terrain.ready in css/main.css). */
    this.shown = true;
    this.canvas.classList.add("ready");
    if (this.water) this.water.shader.canvas.classList.add("ready");
    if (this.water && this.water.clouds) this.water.clouds.canvas.classList.add("ready");
    if (this.gpuWater && this.gpuWater.active) [this.gpuWater.canvas, this.gpuWater.clouds].forEach(function (c) { c.classList.add("ready"); });
  }
  this.updateMode();
};

Object.assign(Viewport.prototype, cityLightMethods, waterfrontMethods, moneyMethods, aircraftMethods, truckMethods, shipMethods, rollViewMethods, trainMethods, catMethods, courierMethods, townNameMethods, helicopterMethods, waterMethods, gpuWaterMethods);
