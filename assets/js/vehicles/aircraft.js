/*
 * Aircraft flying over the map now and then, above the clouds, leaving
 * contrails.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { MAX_TRAILS, TRAIL_LIFE } from "../render/clouds.js";
import { DIR_DELTA, MAX_HEIGHT_LEVEL } from "../world/map.js";
import { SHOW_AIRCRAFT, isOn } from "../page/settings.js";

export var aircraftMethods = {};

/* Temperate aircraft introduced in the 1980s (src/table/engines.h): YAe46,
 * Dinger 100, Luckett LB-11 and Darwin 400/500 / Airtaxi A31/A32 sprites.
 * Per aircraft, the OpenGFX views for Direction N..NW as [w, h, xoffs, yoffs];
 * printed by tools/build_opengfx_aircraft.py. */
var AIRCRAFT_VIEWS = [
  [[40, 18, -20, -8], [36, 15, -18, -6], [42, 22, -21, -10], [36, 29, -18, -13], [40, 32, -20, -15], [36, 29, -18, -13], [42, 22, -21, -10], [36, 15, -18, -6]],
  [[38, 25, -19, -11], [43, 23, -21, -10], [55, 21, -27, -9], [43, 30, -21, -14], [38, 35, -19, -16], [43, 30, -21, -14], [55, 21, -27, -9], [43, 23, -21, -10]],
  [[54, 29, -27, -13], [51, 27, -25, -12], [61, 28, -30, -13], [51, 38, -25, -28], [54, 42, -27, -20], [51, 38, -25, -28], [61, 28, -30, -13], [51, 27, -25, -12]],
  [[66, 26, -33, -12], [57, 29, -28, -13], [65, 34, -32, -16], [57, 40, -28, -19], [66, 40, -33, -19], [57, 40, -28, -19], [65, 34, -34, -16], [57, 29, -28, -13]],
];
var AIRCRAFT_CELL_W = 80, AIRCRAFT_CELL_H = 48;

/* aircraft.h: planes fly at least AIRCRAFT_MIN_FLYING_ALTITUDE above ground. */
var FLIGHT_ALTITUDE = 120 + MAX_HEIGHT_LEVEL * 8;
var FLIGHT_SPEED = 70;                    // world units per second
export var FIRST_FLIGHT_DELAY = [1000, 3000];    // ms
export var FLIGHT_INTERVAL = [4000, 12000];      // ms

export function randomBetween(range) { return range[0] + Math.random() * (range[1] - range[0]); }

/* Contrails, drawn with the clouds (see MAX_TRAILS in clouds.js): each
 * aircraft leaves one from TRAIL_BACK behind its middle, from engines
 * TRAIL_SPREAD apart, by aircraft type, in world units, sinking
 * TRAIL_SINK world units a second. */
var TRAIL_BACK = [7, 8, 9, 10];
var TRAIL_SPREAD = [5, 6, 7, 8];
var TRAIL_SINK = 0.4;

/* --- Flights --------------------------------------------------------- */

aircraftMethods.attachAircraft = function (sprites) {
  this.planes = sprites;
  /* Shadows: OpenTTD draws them with PALETTE_TO_TRANSPARENT, which the 32bpp
   * blitters render by darkening what is below to 3/4. Use black silhouettes
   * at 25% opacity for the same effect. */
  var sil = document.createElement("canvas");
  sil.width = sprites.width;
  sil.height = sprites.height;
  var c = sil.getContext("2d");
  c.drawImage(sprites, 0, 0);
  c.globalCompositeOperation = "source-in";
  c.fillStyle = "#000";
  c.fillRect(0, 0, sil.width, sil.height);
  this.shadows = sil;
  /* Aircraft fly above the clouds, so they go on a canvas over the
   * clouds' (see waterMethods.attachWater()), which draws their
   * contrails; their shadows stay on the ground. */
  this.sky = document.createElement("canvas");
  this.sky.id = "sky";
  this.sky.setAttribute("aria-hidden", "true");
  var clouds = document.getElementById("clouds");
  this.canvas.parentNode.insertBefore(this.sky, (clouds || this.canvas).nextSibling);
};

/* Start a flight that crosses the screen through a random point near its middle. */
aircraftMethods.launchAircraft = function () {
  var dir = Math.floor(Math.random() * 8);
  var d = DIR_DELTA[dir];
  var z = FLIGHT_ALTITUDE + Math.random() * 60;
  var halfW = this.canvas.width / this.scale / 2, halfH = this.canvas.height / this.scale / 2;
  var su = this.cu + (Math.random() - 0.5) * halfW, sv = this.cv + (Math.random() - 0.5) * halfH;
  /* Inverse of RemapCoords() at height z. */
  var cx = (sv + z - su / 2) / 2, cy = (sv + z + su / 2) / 2;
  /* Screen pixels covered per world unit along this direction. */
  var perUnit = Math.sqrt(Math.pow((d[1] - d[0]) * 2, 2) + Math.pow(d[0] + d[1], 2));
  var reach = (Math.sqrt(halfW * halfW + halfH * halfH) + 80) / perUnit;
  var type = Math.floor(Math.random() * AIRCRAFT_VIEWS.length);
  var n = Math.hypot(d[0], d[1]), back = TRAIL_BACK[type];
  /* Where the engines are as the flight starts, and when. */
  var trail = {
    type: type, dir: dir, seed: Math.random(), start: this.skyTime, end: null,
    x: cx - d[0] * reach - d[0] / n * back, y: cy - d[1] * reach - d[1] / n * back, z: z,
  };
  this.contrails.push(trail);
  this.aircraft.push({
    type: type,
    dir: dir,
    x: cx - d[0] * reach, y: cy - d[1] * reach, z: z,
    left: 2 * reach,
    trail: trail,
  });
  this.updateMode();
};

aircraftMethods.updateAircraft = function (dt) {
  var step = FLIGHT_SPEED * dt, now = this.skyTime += dt;
  this.aircraft = this.aircraft.filter(function (a) {
    var d = DIR_DELTA[a.dir];
    a.x += d[0] * step;
    a.y += d[1] * step;
    a.left -= step;
    if (a.left > 0) return true;
    a.trail.end = now;
    return false;
  });
  /* A contrail goes once the last of it has faded. */
  this.contrails = this.contrails.filter(function (c) { return c.end === null || now - c.end < TRAIL_LIFE; });
};

/* The newest MAX_TRAILS contrails for the shaders, as { data, count }
 * (see MAX_TRAILS in clouds.js), at the copy of the map nearest the
 * camera; none while aircraft are hidden. */
aircraftMethods.contrailUniforms = function () {
  var now = this.skyTime, list = isOn(SHOW_AIRCRAFT) ? this.contrails.slice(-MAX_TRAILS) : [];
  var data = this.trailData || (this.trailData = new Float32Array(MAX_TRAILS * 12));
  list.forEach(function (c, i) {
    var d = DIR_DELTA[c.dir], n = Math.hypot(d[0], d[1]), t = now - c.start;
    /* Where the engines would be now; and how a part of the trail a
     * second older lies from there: back along the flight, and sunk. */
    var ex = c.x + d[0] * FLIGHT_SPEED * t, ey = c.y + d[1] * FLIGHT_SPEED * t;
    var vx = -d[0] * FLIGHT_SPEED, vy = -d[1] * FLIGHT_SPEED;
    var young = c.end === null ? 0 : now - c.end, old = Math.min(t, TRAIL_LIFE);
    var mid = (young + old) / 2, near = this.nearCamera(ex + vx * mid, ey + vy * mid);
    ex += near[0] - (ex + vx * mid);
    ey += near[1] - (ey + vy * mid);
    data.set([ex, ey, c.z, young, vx, vy, -TRAIL_SINK, old, -d[1] / n, d[0] / n, TRAIL_SPREAD[c.type] / 2, c.seed], i * 12);
  }, this);
  return { data: data, count: list.length };
};

/* Aircraft a's sprite from `img` (the planes or their shadows) at world
 * (x, y, z), as drawImage()'s arguments; null off screen. Placed to the
 * sprite pixel, or with `fine` to the canvas pixel: the planes are drawn
 * on a canvas of their own at its full resolution, and they fly fast
 * enough that whole sprite pixels make them judder on a sharp screen;
 * their shadows go on the ground's layer, a sprite pixel a pixel. */
aircraftMethods.aircraftSprite = function (img, a, x, y, z, fine) {
  var v = AIRCRAFT_VIEWS[a.type][a.dir], o = this.originAt(a.x, a.y), s = this.scale;
  var dx = o[0] + (fine ? Math.round(((y - x) * 2 + v[2]) * s) : Math.round((y - x) * 2 + v[2]) * s);
  var dy = o[1] + (fine ? Math.round((x + y - z + v[3]) * s) : Math.round(x + y - z + v[3]) * s);
  if (dx + v[0] * s < 0 || dx > this.canvas.width || dy + v[1] * s < 0 || dy > this.canvas.height) return null;
  return [img, a.dir * AIRCRAFT_CELL_W, a.type * AIRCRAFT_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s];
};

/* The aircraft's shadows on the ground, as entries like vehicleSprites()'
 * in viewport.js (shadow: true, see drawSprites()). Shadow placement as
 * in SetAircraftPosition(). */
aircraftMethods.aircraftShadowSprites = function () {
  if (!isOn(SHOW_AIRCRAFT)) return [];
  var w = this.world, out = [];
  this.aircraft.forEach(function (a) {
    var gy = a.y - ((a.z - w.pixelZ(a.x, a.y)) / 8);
    var e = this.aircraftSprite(this.shadows, a, a.x, gy, w.pixelZ(a.x, gy));
    if (e) out.push({ e: e, shadow: true });
  }, this);
  return out;
};

/* The aircraft in view, as drawImage()'s arguments. Hidden aircraft fly
 * on unseen, so they come back mid-flight. */
aircraftMethods.aircraftSprites = function () {
  if (!this.planes || !isOn(SHOW_AIRCRAFT)) return [];
  return this.aircraft.map(function (a) { return this.aircraftSprite(this.planes, a, a.x, a.y, a.z, true); }, this).filter(Boolean);
};

/* Draw the aircraft on their canvas over the clouds'; where WebGPU draws
 * them instead, brighter than white (watergpu.js), leave it empty. Only
 * where they were drawn last time is cleared, not the whole canvas. */
aircraftMethods.drawAircraft = function () {
  var sky = this.sky;
  if (!sky) return;
  if (sky.width !== this.canvas.width || sky.height !== this.canvas.height) {
    sky.width = this.canvas.width;
    sky.height = this.canvas.height;
    this.skyDrawn = [];
  }
  var ctx = sky.getContext("2d");
  (this.skyDrawn || []).forEach(function (r) { ctx.clearRect(r[0] - 1, r[1] - 1, r[2] + 2, r[3] + 2); });
  var drawn = this.skyDrawn = [];
  if (this.gpuWater && this.gpuWater.active) return;
  ctx.imageSmoothingEnabled = false;
  this.aircraftSprites().forEach(function (e) {
    ctx.drawImage.apply(ctx, e);
    drawn.push(e.slice(5));
  });
};
