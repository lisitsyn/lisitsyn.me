/*
 * The towns' lights at night (MODE_NIGHT in settings.js): lit windows in
 * their buildings and street lamps along their roads.
 *
 * Windows are the glass of the OpenGFX buildings, the blue-greys of
 * WINDOW_COLOURS. markWindows() gives those pixels of the buildings'
 * sprites alpha WINDOW_ALPHA in the copy of the town atlas the GPU draws
 * the ground from; the sprite and grass shaders keep it, and the
 * composite shader (shaders/land.js) lights some of them at night. The
 * canvas drawn without a GPU has no lit windows.
 *
 * Lamps stand on every other paved road tile, LAMP_HEIGHT above it at
 * LAMP_SPOT in it, drawn among the vehicles (viewport.js) so buildings
 * nearer the viewer cover them, as bright as HDR goes. They light what is
 * round them: groundTexels() puts how much at each tile corner next to
 * its height, for the composite shader.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { MODE_NIGHT, isOn } from "../page/settings.js";
import { blinkOn, lightSprite } from "../vehicles/lights.js";
import { ATLAS_FACTORY } from "../world/map.js";
import { POWER_BEACONS, POWER_TILE, powerBuildingSprite } from "../world/power.js";

/* OpenGFX palette entries 128-133: window glass. */
export var WINDOW_COLOURS = [[36, 40, 68], [48, 52, 84], [64, 64, 100], [80, 80, 116], [100, 100, 136], [132, 132, 164]];
export var WINDOW_ALPHA = 0.8;
var LAMP_HEIGHT = 7, LAMP_SPOT = [2, 2];
export var LAMP_COLOURS = [[255, 240, 190], [255, 176, 64]];

/* The windows of the cells in rows `rows` of sheet `image` (CELL_H pixels
 * high each) lit as the buildings' are at night (COMPOSITE_SHADER in
 * shaders/land.js): a canvas the size of the sheet holding only the
 * window pixels of WINDOW_LIT_SHARE of the rooms, WINDOW_ROOM_PIXELS
 * square, in warm light, shaded as the glass was; for the ships'. */
var WINDOW_LIT_SHARE = 0.9, WINDOW_ROOM_PIXELS = 2;
export function litWindows(image, rows, cellH) {
  var c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  var ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  var key = {};
  WINDOW_COLOURS.forEach(function (w) { key[(w[0] << 16) | (w[1] << 8) | w[2]] = true; });
  var img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  for (var y = 0; y < c.height; y++) {
    var lit = rows.indexOf(Math.floor(y / cellH)) >= 0;
    for (var x = 0; x < c.width; x++) {
      var p = (y * c.width + x) * 4;
      if (!lit || d[p + 3] !== 255 || !key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]]) {
        d[p + 3] = 0;
        continue;
      }
      var pick = roomPick(Math.floor(x / WINDOW_ROOM_PIXELS), Math.floor(y / WINDOW_ROOM_PIXELS));
      if (pick >= WINDOW_LIT_SHARE) {
        d[p + 3] = 0;
        continue;
      }
      var glass = (0.3 * d[p] + 0.3 * d[p + 1] + 0.4 * d[p + 2]) / 255, k = (0.75 + 0.6 * glass) * (0.85 + 0.3 * ((pick * 97) % 1));
      d[p] = Math.min(255, Math.round(255 * k));
      d[p + 1] = Math.min(255, Math.round(204 * k));
      d[p + 2] = Math.min(255, Math.round(115 * k));
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/* As the composite shader's roomPick(): a number from 0 to 1 for room (x, y). */
function roomPick(x, y) {
  var v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/* A copy of the town atlas with the window pixels of the buildings'
 * sprites (town.sprites of town.houses) at alpha WINDOW_ALPHA. */
export function markWindows(atlas, town) {
  var c = document.createElement("canvas");
  c.width = atlas.width;
  c.height = atlas.height;
  var ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(atlas, 0, 0);
  var key = {}, mark = Math.round(WINDOW_ALPHA * 255);
  WINDOW_COLOURS.forEach(function (w) { key[(w[0] << 16) | (w[1] << 8) | w[2]] = true; });
  var buildings = {};
  town.houses.forEach(function (h) { h.tiles.forEach(function (t) { if (t[1] >= 0) buildings[t[1]] = true; }); });
  Object.keys(buildings).forEach(function (i) {
    var s = town.sprites[i], img = ctx.getImageData(s[0], s[1], s[2], s[3]), d = img.data;
    for (var p = 0; p < d.length; p += 4) {
      if (d[p + 3] === 255 && key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]]) d[p + 3] = mark;
    }
    ctx.putImageData(img, s[0], s[1]);
  });
  return c;
}

/* The towns' lamps, as { x, y, z, tx, ty }: world point and tile. */
export function townLamps(world) {
  var out = [], size = world.size;
  for (var t = 0; t < size * size; t++) {
    var tx = t % size, ty = (t - tx) / size;
    if (!world.road[t] || !world.paved[t] || (tx + ty) % 2) continue;
    var x = tx * 16 + LAMP_SPOT[0], y = ty * 16 + LAMP_SPOT[1];
    out.push({ x: x, y: y, z: world.pixelZ(x, y) + LAMP_HEIGHT, tx: tx, ty: ty });
  }
  return out;
}

/* How far a lamp's light reaches, in world units, and how it falls off.
 * The airport's ground is floodlit: AIRPORT_FLOOD at each corner of its
 * tiles (AIRPORT_TILES across, from its north corner); so are the power
 * stations' (power.js), POWER_FLOOD. */
var LAMP_REACH = 18, LAMP_FALLOFF = 1.5, AIRPORT_FLOOD = 0.45, AIRPORT_TILES = 6, POWER_FLOOD = 0.35;

/* The ground texture of the shaders (uHeight): per tile corner, the
 * corners of the map's tiles but its last row and column (which are its
 * first again), its height in levels, and how much the lamps light it
 * (0 to 255): RG, n by n. */
export function groundTexels(world) {
  var n = world.size - 1, out = new Uint8Array(n * n * 2), light = new Float32Array(n * n);
  for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) out[(x + y * n) * 2] = world.tileHeight(x, y);
  var r = Math.ceil(LAMP_REACH / 16);
  townLamps(world).forEach(function (l) {
    var cx = Math.round(l.x / 16), cy = Math.round(l.y / 16);
    for (var j = -r; j <= r; j++) {
      for (var i = -r; i <= r; i++) {
        var d = Math.hypot((cx + i) * 16 - l.x, (cy + j) * 16 - l.y);
        if (d >= LAMP_REACH) continue;
        var k = (((cx + i) % n) + n) % n + ((((cy + j) % n) + n) % n) * n;
        light[k] += Math.pow(1 - d / LAMP_REACH, LAMP_FALLOFF);
      }
    }
  });
  var site = world.airport;
  if (site) {
    for (var ay = 0; ay <= AIRPORT_TILES; ay++) {
      for (var ax = 0; ax <= AIRPORT_TILES; ax++) light[(site.x + ax) % n + ((site.y + ay) % n) * n] += AIRPORT_FLOOD;
    }
  }
  for (var t = 0; t < world.size * world.size; t++) {
    if (!world.factoryTile || world.factoryTile[t] < POWER_TILE) continue;
    var px = t % world.size, py = (t - px) / world.size;
    for (var cy = 0; cy <= 1; cy++) for (var cx = 0; cx <= 1; cx++) light[(px + cx) % n + ((py + cy) % n) * n] += POWER_FLOOD;
  }
  for (var k = 0; k < n * n; k++) out[k * 2 + 1] = Math.round(Math.min(light[k], 1) * 255);
  return out;
}

/* Road vehicles' headlights: up to MAX_HEADLIGHTS on or near the screen,
 * those on it first, light the ground ahead of them (headlightUniforms() in trucks.js),
 * each as (x, y) where its lights are and its direction (dx, dy), as
 * long as its lights are strong. A beam reaches BEAM_LENGTH world units,
 * BEAM_START wide at the vehicle and BEAM_SPREAD more for each unit on,
 * soft at its sides, and fading. */
export var MAX_HEADLIGHTS = 64;
var BEAM_LENGTH = 24, BEAM_START = 3, BEAM_SPREAD = 0.45;
export var HEADLIGHT_GLSL = `const int MAX_HEADLIGHTS = ${MAX_HEADLIGHTS};
uniform vec4 uHeadlights[MAX_HEADLIGHTS];
uniform int uHeadlightCount;
float headlightsAt(vec2 g) {
  float sum = 0.0;
  for (int k = 0; k < uHeadlightCount; k++) {
    vec4 h = uHeadlights[k];
    float strength = length(h.zw);
    vec2 d = h.zw / strength, r = g - h.xy;
    float along = dot(r, d);
    if (along <= 0.0 || along >= ${BEAM_LENGTH.toFixed(1)}) continue;
    float across = abs(r.x * d.y - r.y * d.x), width = ${BEAM_START.toFixed(1)} + along * ${BEAM_SPREAD};
    sum += strength * pow(1.0 - along / ${BEAM_LENGTH.toFixed(1)}, 1.5) * (1.0 - smoothstep(width * 0.6, width, across));
  }
  return min(sum, 1.5);
}`;

/* The towns' glow on the clouds over them at night (the cloud shader in
 * clouds.js): from the lamps' light and HOUSE_GLOW for each building's
 * lit windows at each tile corner (not the lone ones out in the
 * country and the mansions' parks, generateCountryHouses() in towns.js),
 * spread GLOW_SPREAD tiles each way by
 * two box blurs, and scaled so GLOW_FULL of it is the brightest. As
 * { data, n }: n by n, R8, per tile corner as groundTexels(). */
var HOUSE_GLOW = 0.5, GLOW_SPREAD = 3, GLOW_FULL = 2.5;
export function cityGlow(world) {
  var n = world.size - 1, texels = groundTexels(world), field = new Float32Array(n * n);
  for (var k = 0; k < n * n; k++) field[k] = texels[k * 2 + 1] / 255;
  var houses = world.town ? world.town.houses : [];
  for (var t = 0; t < world.size * world.size; t++) {
    var x = t % world.size, y = (t - x) / world.size, h = houses[world.house[t]];
    if (h && h.zones && !(world.lawn && world.lawn[t]) && x < n && y < n) field[x + y * n] += HOUSE_GLOW;
  }
  for (var pass = 0; pass < 2; pass++) {
    field = boxBlur(field, n, 1, 0);
    field = boxBlur(field, n, 0, 1);
  }
  var data = new Uint8Array(n * n);
  for (k = 0; k < n * n; k++) data[k] = Math.round(Math.min(field[k] / GLOW_FULL * (2 * GLOW_SPREAD + 1), 1) * 255);
  return { data: data, n: n };
}

/* field averaged over GLOW_SPREAD either way along (dx, dy), wrapping. */
function boxBlur(field, n, dx, dy) {
  var out = new Float32Array(n * n), r = GLOW_SPREAD;
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      var sum = 0;
      for (var i = -r; i <= r; i++) sum += field[((x + i * dx) % n + n) % n + (((y + i * dy) % n + n) % n) * n];
      out[x + y * n] = sum / (2 * r + 1);
    }
  }
  return out;
}

/* The runway's lights, from the airport's north corner in world units
 * (see TOUCHDOWN in aircraft.js: aircraft land towards -x, along y 87),
 * day and night, each white-hot in the middle, so drawn as bright as the
 * screen goes (MAX_LIGHT in land.js), its colour round it: RUNWAY_EDGE
 * lights every RUNWAY_STEP along both edges, RUNWAY_THRESHOLD across the
 * end they land over, RUNWAY_END across the far one; and over the two
 * cleared tiles before it (APPROACH in airport.js), APPROACH_LIGHT every
 * APPROACH_STEP along the centreline from APPROACH_FROM to APPROACH_TO,
 * a crossbar of them APPROACH_BAR out, and strobes along the centreline
 * halfway between them, so a flash is seen, flashing one after another
 * towards the runway, APPROACH_FLASH seconds each, then a pause of
 * APPROACH_REST flashes. As [x, y, colours, strobe]. */
var WHITE_HOT = [255, 255, 255];
var RUNWAY_EDGE = [WHITE_HOT, [214, 190, 120]], RUNWAY_THRESHOLD = [WHITE_HOT, [40, 200, 70]];
var RUNWAY_END = [WHITE_HOT, [220, 40, 40]], APPROACH_LIGHT = [WHITE_HOT, [190, 210, 255]];
var RUNWAY_SIDES = [81.5, 92.5], RUNWAY_STEP = 8, RUNWAY_X = [1, 95], RUNWAY_MIDDLE = 87;
var APPROACH_FROM = 99, APPROACH_TO = 127, APPROACH_STEP = 4, APPROACH_BAR = 111, APPROACH_BAR_HALF = 5;
var APPROACH_COUNT = (APPROACH_TO - APPROACH_FROM) / APPROACH_STEP, APPROACH_FLASH = 0.06, APPROACH_REST = 6;
export function runwayLights(seconds) {
  var out = [], x, y;
  for (x = 4; x < 94; x += RUNWAY_STEP) RUNWAY_SIDES.forEach(function (y) { out.push([x, y, RUNWAY_EDGE]); });
  for (y = RUNWAY_SIDES[0]; y <= RUNWAY_SIDES[1] + 0.01; y += (RUNWAY_SIDES[1] - RUNWAY_SIDES[0]) / 4) {
    out.push([RUNWAY_X[1], y, RUNWAY_THRESHOLD], [RUNWAY_X[0], y, RUNWAY_END]);
  }
  for (x = APPROACH_FROM; x <= APPROACH_TO; x += APPROACH_STEP) out.push([x, RUNWAY_MIDDLE, APPROACH_LIGHT]);
  for (y = -APPROACH_BAR_HALF; y <= APPROACH_BAR_HALF; y += 2.5) if (y) out.push([APPROACH_BAR, RUNWAY_MIDDLE + y, APPROACH_LIGHT]);
  var step = Math.floor(seconds / APPROACH_FLASH) % (APPROACH_COUNT + APPROACH_REST);
  if (step < APPROACH_COUNT) out.push([APPROACH_TO - (step + 0.5) * APPROACH_STEP, RUNWAY_MIDDLE, APPROACH_LIGHT, true]);
  return out;
}

export var cityLightMethods = {};

/* The runway's lights, and at night the lamps and the power stations'
 * beacons, on screen as entries like vehicleSprites()' in viewport.js,
 * lit (drawn as bright as HDR goes, among the vehicles by depth); the
 * runway's, set in the ground, flush: under every vehicle, so aircraft
 * on the runway cover them. */
cityLightMethods.lampSprites = function () {
  var night = isOn(MODE_NIGHT);
  if (night && !this.lamps) this.lamps = townLamps(this.world);
  var out = [], s = this.scale, W = this.canvas.width, H = this.canvas.height, o0 = this.origin();
  /* At world point (x, y, z) at the copy of the map nearest the camera. */
  function light(x, y, z, colours, flush) {
    var px = o0[0] + Math.round((y - x) * 2) * s, py = o0[1] + Math.round(x + y - z) * s;
    if (px < -4 * s || py < -4 * s || px > W + 4 * s || py > H + 4 * s) return;
    out.push({ e: lightSprite([0, 0], px, py, s, colours), lit: true, flush: !!flush, tx: Math.floor(x / 16), ty: Math.floor(y / 16), depth: x + y });
  }
  var corner = this.airportCorner && this.airportCorner();
  if (corner) {
    runwayLights(this.skyTime || 0).forEach(function (r) { light(corner[0] + r[0], corner[1] + r[1], corner[2] + 1, r[2], true); });
  }
  if (!night) return out;
  this.lamps.forEach(function (l) {
    var p = this.nearCamera(l.x, l.y);
    light(p[0], p[1], l.z, LAMP_COLOURS);
  }, this);
  /* The power stations' beacons, in screen pixels from the map origin at
   * 1x, high on their chimneys: over every vehicle. */
  if (!this.beacons) this.beacons = powerBeacons(this.world);
  this.beacons.forEach(function (b) {
    if (!blinkOn(b.phase)) return;
    var o = this.originAtScreen(b.u, b.v), px = o[0] + b.u * s, py = o[1] + b.v * s;
    if (px < -4 * s || py < -4 * s || px > W + 4 * s || py > H + 4 * s) return;
    out.push({ e: lightSprite([0, 0], px, py, s), lit: true, tx: b.tx, ty: b.ty, depth: Infinity });
  }, this);
  return out;
};

/* Where the power stations' beacons are (POWER_BEACONS in power.js), as
 * { u, v, tx, ty, phase }: screen pixels from the map origin at 1x, the
 * tile, and when each blinks. */
function powerBeacons(world) {
  var out = [], size = world.size;
  for (var t = 0; world.factoryTile && t < size * size; t++) {
    var k = world.factoryTile[t] - POWER_TILE, spot = POWER_BEACONS[k];
    if (k < 0 || !spot) continue;
    var x = t % size, y = (t - x) / size, e = powerBuildingSprite(ATLAS_FACTORY, k, x, y, world.tileHeight(x, y));
    out.push({ u: e[5] + spot[0], v: e[6] + spot[1], tx: x, ty: y, phase: ((x * 7 + y * 13) % 10) / 10 });
  }
  return out;
}
