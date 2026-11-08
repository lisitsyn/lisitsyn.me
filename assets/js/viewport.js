/*
 * The view of the map: camera, drawing and the render loop; money text, aircraft, trucks and ships add their methods from their modules.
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
import { moneyMethods } from "./money.js";
import { PauseControl } from "./pause.js";
import { shipMethods } from "./ships.js";
import { truckMethods } from "./trucks.js";

/* Keep this many tiles between the screen edge and the map edge; hills
 * lift edge tiles by up to MAX_HEIGHT_LEVEL * 8 px. */
var EDGE_MARGIN = 6;
/* Sprite entries: atlas, sx, sy, w, h, left, top. */
/* MILLISECONDS_PER_TICK */
var TICK_MS = 27;
var SPRITE_FIELDS = 7;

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

/* atlases: images indexed by ATLAS_TERRAIN, ATLAS_TREES and ATLAS_TOWN;
 * pause: the PauseControl the toolbar's pause button drives. */
export function Viewport(canvas, world, atlases, pause) {
  this.canvas = canvas;
  this.ctx = canvas.getContext("2d");
  this.world = world;
  this.atlases = atlases;
  var start = world.startTile();
  /* Camera centre in OpenTTD screen pixels at 1x zoom (RemapCoords()). */
  this.cu = (start[1] - start[0]) * 32;
  this.cv = (start[0] + start[1]) * 16 - world.tileHeight(start[0], start[1]) * 8;
  this.start = start;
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
  this.ships = [];
  this.texts = [];
  var self = this;
  this.pause.onChange(function () { self.updateMode(); });
  document.addEventListener("visibilitychange", function () { self.updateMode(); });
  this.cacheTiles();
  this.findMerchants();
}

/* Precompute every sprite to draw: each tile's ground sprite, then the
 * trees and buildings standing on the tiles, both back to front. */
Viewport.prototype.cacheTiles = function () {
  var w = this.world, n = w.size - 1;
  var ground = [], parents = [];
  /* Back to front: increasing x + y. */
  for (var sum = 0; sum <= 2 * (n - 1); sum++) {
    for (var x = Math.max(0, sum - (n - 1)); x <= Math.min(sum, n - 1); x++) {
      var y = sum - x;
      var sz = w.slope(x, y);
      ground.push(w.groundSprite(x, y, sz[0], sz[1]));
      Array.prototype.push.apply(parents, w.treeSprites(x, y, sz[0], sz[1]));
      Array.prototype.push.apply(parents, w.houseSprites(x, y, sz[1]));
    }
  }
  this.sprites = new Int32Array((ground.length + parents.length) * SPRITE_FIELDS);
  ground.concat(parents).forEach(function (e, i) { this.sprites.set(e, i * SPRITE_FIELDS); }, this);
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

/* Keep the screen inside the map diamond so the black void never shows. */
Viewport.prototype.clamp = function () {
  var n = this.world.size - 1 - EDGE_MARGIN;
  var a = this.canvas.width / this.scale / 2, b = this.canvas.height / this.scale / 2;
  var m = EDGE_MARGIN;
  var vMin = b + 16 * m + a / 2;
  var vMax = 16 * (2 * n) - b - a / 2;
  if (vMin > vMax) {
    this.cu = 0;
    this.cv = (this.world.size - 1) * 16;
    return;
  }
  this.cv = Math.min(Math.max(this.cv, vMin), vMax);
  var lim = Math.min(32 * ((this.cv - b) / 16 - m) - a, 32 * (2 * n - (this.cv + b) / 16) - a);
  this.cu = Math.min(Math.max(this.cu, -lim), lim);
};

/* Put the start tile midway between the window and the status bar, so the
 * town is not hidden behind it (on phones the window fills the top). */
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
  return this.aircraft.length || this.trucks.length || this.ships.length || this.texts.length ? MODE_ANIMATING : MODE_STILL;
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
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  for (var i = 0; i < t.length; i += SPRITE_FIELDS) {
    var sw = t[i + 3], sh = t[i + 4];
    var dx = o[0] + t[i + 5] * s, dy = o[1] + t[i + 6] * s;
    if (dx + sw * s < 0 || dx > w || dy + sh * s < 0 || dy > h) continue;
    ctx.drawImage(this.atlases[t[i]], t[i + 1], t[i + 2], sw, sh, dx, dy, sw * s, sh * s);
  }
  this.groundDirty = false;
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
    this.updateAircraft(dt);
    this.updateTexts(dt);
  }
  if (this.groundDirty) this.drawGround();
  this.ctx.drawImage(this.ground, 0, 0);
  this.drawTrucks();
  this.drawShips();
  this.drawAircraft();
  this.drawTexts();
  if (!this.shown) {
    /* Fade in once the first frame is on the canvas (see #terrain.ready in css/main.css). */
    this.shown = true;
    this.canvas.classList.add("ready");
  }
  this.updateMode();
};

Object.assign(Viewport.prototype, moneyMethods, aircraftMethods, truckMethods, shipMethods);
