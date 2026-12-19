/*
 * Factories, OpenTTD's temperate Factory industry: two or three outside
 * each town, each on levelled land with a road from the town to it
 * (build_industry.h _tile_table_factory, industry_land.h,
 * industry_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_FACTORY, GROUND_GRASS, GROUND_SEA, GROUND_SHORE, tileHashPick } from "./map.js";
import { POWER_TILE, powerBuildingSprite, powerGroundSprite } from "./power.js";

export var factoryMethods = {};

/* Atlas cells [x, w, h, xoffs, yoffs] by sprite number, in the first
 * colour's row; each colour has a row CELL_H further down. Printed by
 * tools/build_opengfx_factory.py. */
var FACTORY_SPRITES = {"2146":[0,64,31,-31,0],"2147":[66,64,31,-31,0],"2148":[132,64,31,-31,0],"2149":[198,64,31,-31,0],"2150":[264,57,62,-28,-37],"2151":[330,38,62,-17,-39],"2152":[396,47,54,-24,-29]};
var CELL_H = 90, COLOURS = 4;
/* Industry tiles 39 to 42 finished: their yard and the building on it. */
var YARD = 2146, BUILDING = 2150;

/* _tile_table_factory: the two layouts, three blocks of the four tiles
 * 39 to 42 each, as [x, y, tile - 39]. */
var LAYOUTS = [
  [[0, 0, 0], [0, 1, 1], [1, 0, 2], [1, 1, 3], [0, 2, 0], [0, 3, 1], [1, 2, 2], [1, 3, 3], [2, 1, 0], [2, 2, 1], [3, 1, 2], [3, 2, 3]],
  [[0, 0, 0], [0, 1, 1], [1, 0, 2], [1, 1, 3], [2, 0, 0], [2, 1, 1], [3, 0, 2], [3, 1, 3], [1, 2, 0], [1, 3, 1], [2, 2, 2], [2, 3, 3]],
];
var SIZE = 4;

/* How many: SMALL_TOWN_FACTORIES for a town whose zone's squared radius
 * is under BIG_TOWN, else BIG_TOWN_FACTORIES. Where: land that needs the
 * least levelling, FACTORY_REACH tiles beyond the town's zone at most,
 * none of it in the zone; each tile further or nearer costs like
 * FAR_COST or NEAR_COST levels of digging. As around the airport, a ring
 * one tile wide round the site keeps clear of water, roads, houses, the
 * airport and other factories, its outer corners at most a level from the
 * site's, as levelling changes its slopes. Factories keep FACTORY_GAP
 * tiles of land between them, and each closer than SPREAD tiles to one
 * already built costs SPREAD_COST a tile, so a town's factories spread
 * round it. */
var SMALL_TOWN_FACTORIES = 2, BIG_TOWN_FACTORIES = 3, BIG_TOWN = 120;
var FACTORY_REACH = 8, NEAR_COST = 4, FAR_COST = 1, FACTORY_GAP = 2, SPREAD = 14, SPREAD_COST = 0.5;
var EDGE_MARGIN = 3;

/* Build the factories, a town at a time in turn, each on the best site
 * left whose road reaches its town; after the towns and the airport,
 * before the railways and trees, which keep off them (isClear()). Uses
 * no random numbers, so the rest of the map is as without them. */
factoryMethods.generateFactories = function () {
  var size = this.size;
  this.factoryTile = new Int16Array(size * size).fill(-1);
  this.factories = [];
  if (!this.towns || !this.towns.length) return;
  var wanted = this.towns.map(function (town) { return town.radii[0] < BIG_TOWN ? SMALL_TOWN_FACTORIES : BIG_TOWN_FACTORIES; });
  var most = Math.max.apply(null, wanted);
  for (var round = 0; round < most; round++) {
    for (var k = 0; k < this.towns.length; k++) {
      if (round < wanted[k]) this.placeFactory(this.towns[k]);
    }
  }
  this.setRoadBits();
};

/* The best site for a factory of `town` that a road from the town
 * reaches, built; or nothing. */
factoryMethods.placeFactory = function (town) {
  var reach = Math.ceil(Math.sqrt(town.radii[0])) + FACTORY_REACH + SIZE, sites = [];
  for (var y0 = town.y - reach; y0 <= town.y + reach; y0++) {
    for (var x0 = town.x - reach; x0 <= town.x + reach; x0++) {
      if (x0 < EDGE_MARGIN + 1 || y0 < EDGE_MARGIN + 1 || x0 + SIZE + 1 + EDGE_MARGIN >= this.size || y0 + SIZE + 1 + EDGE_MARGIN >= this.size) continue;
      for (var layout = 0; layout < LAYOUTS.length; layout++) {
        var site = this.factorySite(x0, y0, layout, town);
        if (site) sites.push(site);
      }
    }
  }
  sites.sort(function (a, b) { return a.cost - b.cost || a.y - b.y || a.x - b.x || a.layout - b.layout; });
  for (var i = 0; i < sites.length; i++) {
    if (this.buildFactory(sites[i], town)) {
      this.factories.push(sites[i]);
      return;
    }
  }
};

/* The factory with its north tile at (x0, y0) in layout `layout`, for
 * `town`, as { x, y, layout, level, cost, entrance, colour }, or null.
 * The entrance is the ring tile nearest the town beside a factory tile
 * that will be flat after levelling, its outer corners level with the
 * factory, for the truck station (stops.js) where the road ends. */
factoryMethods.factorySite = function (x0, y0, layout, town) {
  var size = this.size, i, j, t, g;
  var zone = town.radii[0], near = Math.sqrt(zone), far = near + FACTORY_REACH;
  for (j = -1; j <= SIZE; j++) {
    for (i = -1; i <= SIZE; i++) {
      t = x0 + i + (y0 + j) * size;
      g = this.ground[t];
      if (g === GROUND_SEA || g === GROUND_SHORE || this.road[t] || this.house[t] >= 0 || this.isAirport(t) || this.isApproach(t) || this.factoryTile[t] >= 0) return null;
    }
  }
  var gap = 1 + FACTORY_GAP, spread = 0;
  for (var k = 0; k < this.factories.length; k++) {
    var f = this.factories[k];
    if (x0 < f.x + SIZE + gap && f.x < x0 + SIZE + gap && y0 < f.y + SIZE + gap && f.y < y0 + SIZE + gap) return null;
    spread += SPREAD_COST * Math.max(0, SPREAD - Math.hypot(f.x - x0, f.y - y0));
  }
  var cx = x0 + SIZE / 2, cy = y0 + SIZE / 2, d = Math.hypot(town.x - cx, town.y - cy);
  for (j = 0; j < SIZE; j++) {
    for (i = 0; i < SIZE; i++) {
      var dx = x0 + i - town.x, dy = y0 + j - town.y;
      if (dx * dx + dy * dy < zone) return null;
    }
  }
  var sum = 0;
  for (j = 0; j <= SIZE; j++) {
    for (i = 0; i <= SIZE; i++) sum += this.tileHeight(x0 + i, y0 + j);
  }
  var level = Math.max(1, Math.round(sum / ((SIZE + 1) * (SIZE + 1)))), dig = 0;
  for (j = -1; j <= SIZE + 1; j++) {
    for (i = -1; i <= SIZE + 1; i++) {
      var h = this.tileHeight(x0 + i, y0 + j);
      if (i >= 0 && j >= 0 && i <= SIZE && j <= SIZE) dig += Math.abs(h - level);
      else if (Math.abs(h - level) > 1) return null;
    }
  }
  var entrance = this.factoryEntrance(x0, y0, layout, level, town);
  if (!entrance) return null;
  var cost = dig + NEAR_COST * Math.max(0, near + SIZE / 2 - d) + FAR_COST * Math.max(0, d - far) + spread;
  return { x: x0, y: y0, layout: layout, level: level, cost: cost, entrance: entrance, colour: tileHashPick(x0 * 16, y0 * 16, COLOURS) };
};

/* The ring tile beside a tile of the factory, on any side, whose outer
 * corners are at `level`, nearest `town`; or null. */
factoryMethods.factoryEntrance = function (x0, y0, layout, level, town) {
  var w = this, best = null, bestD = Infinity;
  function consider(ex, ey, ax, ay, bx, by) {
    if (w.tileHeight(ax, ay) !== level || w.tileHeight(bx, by) !== level) return;
    var d = Math.abs(ex - town.x) + Math.abs(ey - town.y);
    if (d < bestD) { bestD = d; best = { x: ex, y: ey }; }
  }
  LAYOUTS[layout].forEach(function (p) {
    var x = x0 + p[0], y = y0 + p[1];
    if (p[0] === 0) consider(x - 1, y, x - 1, y, x - 1, y + 1);
    if (p[0] === SIZE - 1) consider(x + 1, y, x + 2, y, x + 2, y + 1);
    if (p[1] === 0) consider(x, y - 1, x, y - 1, x + 1, y - 1);
    if (p[1] === SIZE - 1) consider(x, y + 1, x, y + 2, x + 1, y + 2);
  });
  return best;
};

/* Level the site and claim its tiles, then lay the road from its
 * entrance to the town, which starts at a truck station; without a road,
 * put everything back and return false. */
factoryMethods.buildFactory = function (site, town) {
  var size = this.size, x0 = site.x, y0 = site.y, i, j, t, w = this;
  var saved = [], ground = [];
  for (j = 0; j <= SIZE; j++) {
    for (i = 0; i <= SIZE; i++) {
      t = x0 + i + (y0 + j) * size;
      saved.push(this.height[t]);
      this.height[t] = site.level;
    }
  }
  var tiles = LAYOUTS[site.layout];
  tiles.forEach(function (p) {
    t = x0 + p[0] + (y0 + p[1]) * size;
    ground.push(w.ground[t]);
    w.factoryTile[t] = p[2] + 4 * site.colour;
    w.ground[t] = GROUND_GRASS;
  });
  this.updateFactoryRoadAxes(x0, y0);
  var entrance = site.entrance, next = this.buildRoadPath(entrance, town);
  if (next) {
    t = entrance.x + entrance.y * size;
    this.road[t] = 1;
    this.paved[t] = this.inTown(entrance.x, entrance.y) ? 1 : 0;
    this.addBayStop(entrance, next, true);
    return true;
  }
  for (j = 0; j <= SIZE; j++) {
    for (i = 0; i <= SIZE; i++) this.height[x0 + i + (y0 + j) * size] = saved[j * (SIZE + 1) + i];
  }
  tiles.forEach(function (p, k) {
    t = x0 + p[0] + (y0 + p[1]) * size;
    w.factoryTile[t] = -1;
    w.ground[t] = ground[k];
  });
  this.updateFactoryRoadAxes(x0, y0);
  return false;
};

/* Levelling changes the slopes, and so the road axes, of the site and the ring around it. */
factoryMethods.updateFactoryRoadAxes = function (x0, y0) {
  for (var y = y0 - 1; y <= y0 + SIZE; y++) {
    for (var x = x0 - 1; x <= x0 + SIZE; x++) this.roadAxes[x + y * this.size] = this.roadAxesOf(x, y);
  }
};

factoryMethods.isFactory = function (t) {
  return this.factoryTile !== undefined && this.factoryTile[t] >= 0;
};

function factorySprite(id, colour, wx, wy, z) {
  var s = FACTORY_SPRITES[id];
  return [ATLAS_FACTORY, s[0], colour * CELL_H, s[1], s[2], (wy - wx) * 2 + s[3], wx + wy - z * 8 + s[4]];
}

/* A factory tile's yard, or a power station's bare ground (power.js), or
 * null off them. */
factoryMethods.factoryGroundSprite = function (x, y, z) {
  var k = this.factoryTile ? this.factoryTile[x + y * this.size] : -1;
  if (k >= POWER_TILE) return powerGroundSprite(ATLAS_FACTORY, x, y, z);
  return k < 0 ? null : factorySprite(YARD + k % 4, k >> 2, x * 16, y * 16, z);
};

/* The building standing on a factory tile: tiles 39 to 41 have one; or
 * on a power station's, each has one. */
factoryMethods.factorySprites = function (x, y, z) {
  var k = this.factoryTile ? this.factoryTile[x + y * this.size] : -1;
  if (k >= POWER_TILE) return [powerBuildingSprite(ATLAS_FACTORY, k - POWER_TILE, x, y, z)];
  return k < 0 || k % 4 === 3 ? [] : [factorySprite(BUILDING + k % 4, k >> 2, x * 16, y * 16, z)];
};
