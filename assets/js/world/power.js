/*
 * Power stations, OpenTTD's temperate Power Station industry, scattered
 * over the open country, away from the towns: on levelled land, each with
 * a road from the nearest town ending at a truck station beside it for
 * its coal, as the factories have (factories.js, stops.js)
 * (build_industry.h _tile_table_power_station, industry_land.h).
 *
 * Their tiles are marked in factoryTile (factories.js) as POWER_TILE plus
 * the industry tile less 7, so all that keeps off factories (roads,
 * railways, trees, the cat) keeps off them too, and factories.js draws
 * them from the factory atlas, to which main.js adds the power station
 * sprites in a row below the factories' (withPowerSprites()).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { GROUND_GRASS, GROUND_SEA, GROUND_SHORE, tileHash } from "./map.js";

export var powerMethods = {};

export var POWER_TILE = 16;

/* Atlas cells [x, w, h, xoffs, yoffs] by sprite number, in the power
 * station row of the atlas (POWER_ROW down). Printed by
 * tools/build_opengfx_power.py. */
var POWER_SPRITES = {"3924":[0,64,31,-31,0],"2047":[66,43,56,-21,-34],"2050":[111,50,58,-31,-33],"2053":[163,34,41,-13,-14],"2054":[199,49,52,-26,-29]};
/* Below the factory atlas's CELL_H * COLOURS rows (factories.js). */
export var POWER_ROW = 360;
var GROUND = 3924;
/* Industry tiles 7 to 10, finished: the building on each, and where its
 * bounding box starts in the tile, in world units. */
export var POWER_BUILDINGS = [[2047, 1, 1], [2050, 0, 2], [2053, 1, 0], [2054, 1, 2]];

/* At night a red light blinks on top of the cooling tower and the
 * chimney: where, in their sprites' pixels, by tile less 7. */
export var POWER_BEACONS = { 0: [21, 1], 1: [24, 1] };

/* _tile_table_power_station: its three layouts, as [x, y, tile - 7]. */
var LAYOUTS = [
  [[0, 0, 0], [0, 1, 2], [1, 0, 0], [1, 1, 1], [2, 0, 0], [2, 1, 1], [3, 0, 3], [3, 1, 3]],
  [[0, 1, 0], [0, 2, 0], [1, 0, 1], [1, 1, 1], [1, 2, 0], [2, 0, 2], [2, 1, 3], [2, 2, 2]],
  [[0, 0, 0], [0, 1, 0], [1, 0, 2], [1, 1, 1], [2, 0, 3], [2, 1, 2]],
];

/* How many: one for each LAND_PER_STATION tiles of land, MIN_STATIONS to
 * MAX_STATIONS. Where: land that needs the least levelling, more than
 * TOWN_GAP tiles beyond any town's zone, STATION_GAP tiles from one
 * another and FACTORY_GAP from factories; a ring one tile wide round the
 * site keeps clear of water, roads, houses, the airport and factories,
 * its outer corners at most a level from the site's. Among sites as good,
 * a tile hash, not the map's random numbers, picks, so the rest of the
 * map is as without them: SCATTER levels of digging at most. */
var LAND_PER_STATION = 1500, MIN_STATIONS = 2, MAX_STATIONS = 8;
var TOWN_GAP = 8, STATION_GAP = 24, FACTORY_GAP = 3, SCATTER = 6, EDGE_MARGIN = 3;

function bounds(layout) {
  var w = 0, h = 0;
  LAYOUTS[layout].forEach(function (p) { w = Math.max(w, p[0] + 1); h = Math.max(h, p[1] + 1); });
  return [w, h];
}

/* After the factories, before the bus stops, railways and trees; a site
 * whose road cannot reach its town is given up. */
powerMethods.generatePowerStations = function () {
  this.powerStations = [];
  if (!this.factoryTile) return;
  var size = this.size, land = 0, t;
  for (t = 0; t < size * size; t++) if (this.ground[t] !== GROUND_SEA) land++;
  var wanted = Math.max(MIN_STATIONS, Math.min(MAX_STATIONS, Math.round(land / LAND_PER_STATION)));
  var sites = [];
  for (var y0 = EDGE_MARGIN + 1; y0 + 5 + EDGE_MARGIN < size; y0++) {
    for (var x0 = EDGE_MARGIN + 1; x0 + 5 + EDGE_MARGIN < size; x0++) {
      for (var layout = 0; layout < LAYOUTS.length; layout++) {
        var site = this.powerSite(x0, y0, layout);
        if (site) sites.push(site);
      }
    }
  }
  sites.sort(function (a, b) { return a.cost - b.cost || a.y - b.y || a.x - b.x || a.layout - b.layout; });
  for (var i = 0; i < sites.length && this.powerStations.length < wanted; i++) {
    var s = sites[i];
    if (this.powerStations.some(function (p) { return Math.hypot(p.x - s.x, p.y - s.y) < STATION_GAP; })) continue;
    s = this.powerSite(s.x, s.y, s.layout);
    if (!s || !this.buildPowerStation(s)) continue;
    this.powerStations.push(s);
  }
  this.setRoadBits();
};

/* The power station with its north tile at (x0, y0) in `layout`, as
 * { x, y, layout, level, cost, town, entrance }, or null: its town the
 * nearest, its entrance a ring tile beside one of its tiles, flat once
 * levelled, nearest the town (factoryEntrance() in factories.js). */
powerMethods.powerSite = function (x0, y0, layout) {
  var size = this.size, b = bounds(layout), W = b[0], H = b[1], i, j, t, g;
  for (j = -1 - FACTORY_GAP; j <= H + FACTORY_GAP; j++) {
    for (i = -1 - FACTORY_GAP; i <= W + FACTORY_GAP; i++) {
      t = x0 + i + (y0 + j) * size;
      if (this.factoryTile[t] >= 0) return null;
      if (i < -1 || j < -1 || i > W || j > H) continue;
      g = this.ground[t];
      if (g === GROUND_SEA || g === GROUND_SHORE || this.road[t] || this.house[t] >= 0 || this.isAirport(t) || this.isApproach(t)) return null;
    }
  }
  var cx = x0 + W / 2, cy = y0 + H / 2;
  for (var k = 0; k < this.towns.length; k++) {
    var town = this.towns[k];
    if (Math.hypot(town.x - cx, town.y - cy) < Math.sqrt(town.radii[0]) + TOWN_GAP) return null;
  }
  var sum = 0;
  for (j = 0; j <= H; j++) for (i = 0; i <= W; i++) sum += this.tileHeight(x0 + i, y0 + j);
  var level = Math.max(1, Math.round(sum / ((W + 1) * (H + 1)))), dig = 0;
  for (j = -1; j <= H + 1; j++) {
    for (i = -1; i <= W + 1; i++) {
      var h = this.tileHeight(x0 + i, y0 + j);
      if (i >= 0 && j >= 0 && i <= W && j <= H) dig += Math.abs(h - level);
      else if (Math.abs(h - level) > 1) return null;
    }
  }
  var nearest = null, d = Infinity;
  this.towns.forEach(function (town) {
    var e = Math.hypot(town.x - cx, town.y - cy);
    if (e < d) { d = e; nearest = town; }
  });
  var entrance = nearest && this.powerEntrance(x0, y0, layout, level, nearest);
  if (!entrance) return null;
  var cost = dig + SCATTER * (tileHash(x0 * 16, y0 * 16) % 1024) / 1024;
  return { x: x0, y: y0, layout: layout, level: level, cost: cost, town: nearest, entrance: entrance };
};

/* The ring tile beside a tile of the station whose outer corners are at
 * `level`, nearest `town`; or null. */
powerMethods.powerEntrance = function (x0, y0, layout, level, town) {
  var w = this, best = null, bestD = Infinity, tiles = LAYOUTS[layout];
  var taken = {};
  tiles.forEach(function (p) { taken[p[0] + "," + p[1]] = true; });
  function consider(i, j) {
    if (taken[i + "," + j]) return;
    var ex = x0 + i, ey = y0 + j;
    for (var cy = 0; cy <= 1; cy++) for (var cx = 0; cx <= 1; cx++) if (w.tileHeight(ex + cx, ey + cy) !== level) return;
    var d = Math.abs(ex - town.x) + Math.abs(ey - town.y);
    if (d < bestD) { bestD = d; best = { x: ex, y: ey }; }
  }
  tiles.forEach(function (p) {
    consider(p[0] - 1, p[1]);
    consider(p[0] + 1, p[1]);
    consider(p[0], p[1] - 1);
    consider(p[0], p[1] + 1);
  });
  return best;
};

/* Level the site and claim its tiles, then lay the road from its
 * entrance to its town, which starts at a truck station; without a road,
 * put everything back and return false. */
powerMethods.buildPowerStation = function (site) {
  var size = this.size, b = bounds(site.layout), i, j, t, w = this, saved = [], ground = [];
  for (j = 0; j <= b[1]; j++) {
    for (i = 0; i <= b[0]; i++) {
      t = site.x + i + (site.y + j) * size;
      saved.push(this.height[t]);
      this.height[t] = site.level;
    }
  }
  LAYOUTS[site.layout].forEach(function (p) {
    t = site.x + p[0] + (site.y + p[1]) * size;
    ground.push(w.ground[t]);
    w.factoryTile[t] = POWER_TILE + p[2];
    w.ground[t] = GROUND_GRASS;
  });
  this.updatePowerRoadAxes(site.x, site.y, b);
  var entrance = site.entrance, next = this.buildRoadPath(entrance, site.town);
  if (next) {
    t = entrance.x + entrance.y * size;
    this.road[t] = 1;
    this.paved[t] = this.inTown(entrance.x, entrance.y) ? 1 : 0;
    this.addBayStop(entrance, next, true);
    return true;
  }
  for (j = 0; j <= b[1]; j++) {
    for (i = 0; i <= b[0]; i++) this.height[site.x + i + (site.y + j) * size] = saved[j * (b[0] + 1) + i];
  }
  LAYOUTS[site.layout].forEach(function (p, k) {
    t = site.x + p[0] + (site.y + p[1]) * size;
    w.factoryTile[t] = -1;
    w.ground[t] = ground[k];
  });
  this.updatePowerRoadAxes(site.x, site.y, b);
  return false;
};

/* Levelling changes the slopes, and so the road axes, of the site and the ring around it. */
powerMethods.updatePowerRoadAxes = function (x0, y0, b) {
  for (var y = y0 - 1; y <= y0 + b[1]; y++) {
    for (var x = x0 - 1; x <= x0 + b[0]; x++) this.roadAxes[x + y * this.size] = this.roadAxesOf(x, y);
  }
};

/* Sprite `id` of the power station row, for the sprite lists (see
 * factorySprite() in factories.js), its bounding box at world point
 * (wx, wy) at height level z. */
export function powerSprite(atlas, id, wx, wy, z) {
  var s = POWER_SPRITES[id];
  return [atlas, s[0], POWER_ROW, s[1], s[2], (wy - wx) * 2 + s[3], wx + wy - z * 8 + s[4]];
}

/* A power station tile's bare ground. */
export function powerGroundSprite(atlas, x, y, z) {
  return powerSprite(atlas, GROUND, x * 16, y * 16, z);
}

/* The building on power station tile `tile` (0 to 3, tiles 7 to 10). */
export function powerBuildingSprite(atlas, tile, x, y, z) {
  var b = POWER_BUILDINGS[tile];
  return powerSprite(atlas, b[0], x * 16 + b[1], y * 16 + b[2], z);
}

/* The factory atlas `factories` with the power station sprites `power`
 * in a row POWER_ROW down, for main.js. */
export function withPowerSprites(factories, power) {
  var c = document.createElement("canvas");
  c.width = Math.max(factories.width, power.width);
  c.height = POWER_ROW + power.height;
  var ctx = c.getContext("2d");
  ctx.drawImage(factories, 0, 0);
  ctx.drawImage(power, 0, POWER_ROW);
  return c;
}
