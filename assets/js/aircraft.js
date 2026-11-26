/*
 * Aircraft flying over the map now and then.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIR_DELTA, MAX_HEIGHT_LEVEL } from "./map.js";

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
  this.aircraft.push({
    type: Math.floor(Math.random() * AIRCRAFT_VIEWS.length),
    dir: dir,
    x: cx - d[0] * reach, y: cy - d[1] * reach, z: z,
    left: 2 * reach,
  });
  this.updateMode();
};

aircraftMethods.updateAircraft = function (dt) {
  var step = FLIGHT_SPEED * dt;
  this.aircraft = this.aircraft.filter(function (a) {
    var d = DIR_DELTA[a.dir];
    a.x += d[0] * step;
    a.y += d[1] * step;
    a.left -= step;
    return a.left > 0;
  });
};

aircraftMethods.drawAircraft = function () {
  var ctx = this.ctx, s = this.scale, w = this.world;
  var self = this;
  function blit(img, a, x, y, z) {
    var v = AIRCRAFT_VIEWS[a.type][a.dir], o = self.originAt(a.x, a.y);
    var sx = a.dir * AIRCRAFT_CELL_W, sy = a.type * AIRCRAFT_CELL_H;
    var dx = o[0] + Math.round((y - x) * 2 + v[2]) * s;
    var dy = o[1] + Math.round(x + y - z + v[3]) * s;
    if (dx + v[0] * s < 0 || dx > self.canvas.width || dy + v[1] * s < 0 || dy > self.canvas.height) return;
    ctx.drawImage(img, sx, sy, v[0], v[1], dx, dy, v[0] * s, v[1] * s);
  }
  ctx.imageSmoothingEnabled = false;
  /* Shadow placement as in SetAircraftPosition(). */
  ctx.globalAlpha = 0.25;
  this.aircraft.forEach(function (a) {
    var gy = a.y - ((a.z - w.pixelZ(a.x, a.y)) / 8);
    blit(self.shadows, a, a.x, gy, w.pixelZ(a.x, gy));
  });
  ctx.globalAlpha = 1;
  this.aircraft.forEach(function (a) { blit(self.planes, a, a.x, a.y, a.z); });
};
