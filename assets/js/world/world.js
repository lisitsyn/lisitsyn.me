/*
 * The map: terrain, water, rough land and rocks, the start tile and ground sprites; trees, towns, the airport, factories, road stops, the Swiss roll and railways add their methods from trees.js, towns.js, airport.js, factories.js, stops.js, swissroll.js and rails.js.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TERRAIN, ATLAS_TOWN, CELL_H, CELL_W, DIAG, FLOOD_FROM, GROUND_ROCKS, GROUND_ROUGH, GROUND_SEA, GROUND_SHORE, MAP_HEIGHT_LIMIT, MAP_SIZE, MAX_HEIGHT_LEVEL, ROUGH_FLAT, ROW_GRASS, ROW_ROCKS, ROW_ROUGH, ROW_WATER, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_STEEP, SLOPE_TO_SPRITE, SLOPE_W, SMOOTHNESS, SPRITE_H, SPRITE_Y, WORLD_SIZE, ISLAND_ORIGIN, scaleBySize, tileHash } from "./map.js";
import { airportMethods } from "./airport.js";
import { factoryMethods } from "./factories.js";
import { powerMethods } from "./power.js";
import { stopMethods } from "./stops.js";
import { railMethods } from "./rails.js";
import { rollWorldMethods } from "../extras/swissroll.js";
import { makeRandom } from "./random.js";
import { H2I, I2H, adjustWaterLevel, coastLines, generateHeightMap, sineTransform, smoothCoasts, smoothSlopes } from "./tgp.js";
import { ROAD_FLAT_OFFSET, ROAD_SLOPE_OFFSET, townMethods } from "./towns.js";
import { treeMethods } from "./trees.js";

/* town: the sprite and house tables from towndata.js. */
export function World(seed, town) {
  this.seed = seed;
  var rnd = makeRandom(seed);
  this.town = town;
  var size = MAP_SIZE, dim = size + 1;
  var hMaxNew = I2H(MAX_HEIGHT_LEVEL);

  /* GenerateTerrainPerlin() with water on every map border, so the land
   * is an island; low ground inland stays as lakes. */
  var hm = generateHeightMap(rnd);
  adjustWaterLevel(hm, hMaxNew);
  var roughness = 7 + 3 * SMOOTHNESS;
  coastLines(hm, seed);
  smoothSlopes(hm, roughness);
  smoothCoasts(hm);
  smoothSlopes(hm, roughness);
  sineTransform(hm, I2H(1), hMaxNew);

  /* The island, in the middle of the open sea (WORLD_SIZE). */
  var world = WORLD_SIZE, o = ISLAND_ORIGIN;
  this.size = world;
  this.island = { x: o, y: o, size: size };
  this.height = new Uint8Array(world * world);
  this.ground = new Uint8Array(world * world);
  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      this.height[x + o + (y + o) * world] = Math.min(Math.max(H2I(hm[x + y * dim]), 0), MAX_HEIGHT_LEVEL);
    }
  }

  this.fixSlopes(rnd);
  this.makeWater();
  this.generateClearTiles(rnd);
  this.generateTowns(rnd);
  this.generateAirport();
  this.generateFactories();
  this.generatePowerStations();
  this.tidyRoads();
  this.generateBusStops();
  this.generateSwissRoll();
  this.generateRails();
  this.generateCountryHouses();
  this.generateTrees(rnd);
}

World.prototype.isInner = function (x, y) {
  return x >= 0 && y >= 0 && x < this.size - 1 && y < this.size - 1;
};

World.prototype.tileHeight = function (x, y) {
  return this.height[x + y * this.size];
};

/* tile_map.cpp GetTileSlopeGivenHeight(); returns [slope, z]. */
World.prototype.slope = function (x, y) {
  var hn = this.tileHeight(x, y);
  var hw = this.tileHeight(x + 1, y);
  var he = this.tileHeight(x, y + 1);
  var hs = this.tileHeight(x + 1, y + 1);
  var hmin = Math.min(hn, hw, he, hs);
  var hmax = Math.max(hn, hw, he, hs);
  var r = SLOPE_FLAT;
  if (hn !== hmin) r |= SLOPE_N;
  if (hw !== hmin) r |= SLOPE_W;
  if (he !== hmin) r |= SLOPE_E;
  if (hs !== hmin) r |= SLOPE_S;
  if (hmax - hmin === 2) r |= SLOPE_STEEP;
  return [r, hmin];
};

/* heightmap.cpp FixSlopes() */
World.prototype.fixSlopes = function (rnd) {
  var size = this.size, h = this.height, ground = this.ground, row, col, cur;
  var self = this;
  function fix(col, row, cur) {
    var t = col + row * size;
    if (h[t] >= cur + 2) {
      h[t] = cur + 1;
      if (self.isInner(col, row) && rnd.range(MAP_HEIGHT_LIMIT) <= cur) ground[t] = GROUND_ROCKS;
    }
  }
  for (row = 0; row < size; row++) {
    for (col = 0; col < size; col++) {
      cur = 255;
      if (col !== 0) cur = h[col - 1 + row * size];
      if (row !== 0) cur = Math.min(cur, h[col + (row - 1) * size]);
      fix(col, row, cur);
    }
  }
  for (row = size - 1; row >= 0; row--) {
    for (col = size - 1; col >= 0; col--) {
      cur = 255;
      if (col !== size - 1) cur = h[col + 1 + row * size];
      if (row !== size - 1) cur = Math.min(cur, h[col + (row + 1) * size]);
      fix(col, row, cur);
    }
  }
};

/* water_cmd.cpp ConvertGroundTilesIntoWaterTiles() */
World.prototype.makeWater = function () {
  var size = this.size;
  for (var y = 0; y < size - 1; y++) {
    for (var x = 0; x < size - 1; x++) {
      var sz = this.slope(x, y), slope = sz[0];
      if (sz[1] !== 0) continue;
      var t = x + y * size;
      if (slope === SLOPE_FLAT) {
        this.ground[t] = GROUND_SEA;
      } else if (slope === SLOPE_N || slope === SLOPE_E || slope === SLOPE_S || slope === SLOPE_W) {
        this.ground[t] = GROUND_SHORE;
      } else {
        var dirs = FLOOD_FROM[slope & ~SLOPE_STEEP];
        for (var i = 0; i < dirs.length; i++) {
          var dx = x + dirs[i][0], dy = y + dirs[i][1];
          if (!this.isInner(dx, dy)) { this.ground[t] = GROUND_SHORE; break; }
          var ds = this.slope(dx, dy)[0] & ~SLOPE_STEEP;
          if (ds === SLOPE_FLAT || ds === SLOPE_N || ds === SLOPE_E || ds === SLOPE_S || ds === SLOPE_W) {
            this.ground[t] = GROUND_SHORE;
            break;
          }
        }
      }
    }
  }
};

World.prototype.isSea = function (x, y) {
  return this.isInner(x, y) && this.ground[x + y * this.size] === GROUND_SEA;
};

World.prototype.isClear = function (x, y) {
  if (!this.isInner(x, y)) return false;
  var t = x + y * this.size, g = this.ground[t];
  return g !== GROUND_SEA && g !== GROUND_SHORE && !this.isAirport(t) && !this.isApproach(t) && !this.isFactory(t) && !this.isStop(t);
};

/* clear_cmd.cpp GenerateRough() / GenerateRocks(). Rocks may hop over
 * water but, unlike OpenTTD, never put rocks into it. */
World.prototype.cluster = function (rnd, x, y, count, groundType, mayEnter) {
  if (!this.isClear(x, y)) return;
  for (;;) {
    if (this.isClear(x, y)) this.ground[x + y * this.size] = groundType;
    var nx, ny;
    do {
      if (--count === 0) return;
      var d = DIAG[rnd.range(4)];
      nx = x + d[0];
      ny = y + d[1];
    } while (!mayEnter(nx, ny));
    x = nx;
    y = ny;
  }
};

/* clear_cmd.cpp GenerateClearTile() */
World.prototype.generateClearTiles = function (rnd) {
  var self = this;
  function isClear(x, y) { return self.isClear(x, y); }
  function mayHaveRocks(x, y) { return self.isInner(x, y); }

  var i = scaleBySize((rnd.next() & 0x1FF) + 0x200);
  var gi = scaleBySize((rnd.next() & 0x7F) + 0x80);
  var r;
  /* On the island (MAP_SIZE), not out at sea. */
  var o = this.island.x, n = this.island.size;
  while (i--) {
    r = rnd.next();
    this.cluster(rnd, o + rnd.range(n), o + rnd.range(n), ((r >>> 24) & 7) + 1, GROUND_ROUGH, isClear);
  }
  while (gi--) {
    r = rnd.next();
    this.cluster(rnd, o + rnd.range(n), o + rnd.range(n), ((r >>> 24) & 15) + 5, GROUND_ROCKS, mayHaveRocks);
  }
};

/* Where the page opens: the town nearest the map centre or, without towns,
 * the tile nearest the centre with mostly land around it, so the page does
 * not open on a lake or the sea. */
var START_RADIUS = 8, START_LAND = 0.75;
World.prototype.startTile = function () {
  var size = this.size, dim = size + 1, x, y;
  if (this.towns.length) {
    var c = (size - 1) / 2;
    var near = this.towns.reduce(function (a, b) {
      return Math.abs(a.x - c) + Math.abs(a.y - c) <= Math.abs(b.x - c) + Math.abs(b.y - c) ? a : b;
    });
    return [near.x, near.y];
  }
  /* Prefix sums of land tiles. */
  var land = new Int32Array(dim * dim);
  for (y = 0; y < size; y++) {
    for (x = 0; x < size; x++) {
      var g = this.ground[x + y * size];
      var isLand = this.isInner(x, y) && g !== GROUND_SEA && g !== GROUND_SHORE ? 1 : 0;
      land[x + 1 + (y + 1) * dim] = isLand + land[x + (y + 1) * dim] + land[x + 1 + y * dim] - land[x + y * dim];
    }
  }
  var r = START_RADIUS, need = START_LAND * (2 * r + 1) * (2 * r + 1);
  var mid = (size - 1) / 2, best = [Math.round(mid), Math.round(mid)], bestDist = Infinity;
  for (y = r; y < size - r; y++) {
    for (x = r; x < size - r; x++) {
      var count = land[x + r + 1 + (y + r + 1) * dim] - land[x - r + (y + r + 1) * dim]
        - land[x + r + 1 + (y - r) * dim] + land[x - r + (y - r) * dim];
      var dist = (x - mid) * (x - mid) + (y - mid) * (y - mid);
      if (count >= need && dist < bestDist) {
        best = [x, y];
        bestDist = dist;
      }
    }
  }
  return best;
};

/* Atlas row and column for a tile, following DrawTile_Clear() and
 * DrawTile_Water(). Shore sprites sit in the same columns as the
 * matching land slopes. */
World.prototype.sprite = function (x, y, slope) {
  var g = this.ground[x + y * this.size];
  var offset = SLOPE_TO_SPRITE[slope];
  switch (g) {
    case GROUND_SEA: return [ROW_WATER, 0];
    case GROUND_SHORE: return [ROW_WATER, offset];
    case GROUND_ROCKS: return [ROW_ROCKS, offset];
    case GROUND_ROUGH:
      if (slope !== SLOPE_FLAT) return [ROW_ROUGH, offset];
      return [ROW_ROUGH, ROUGH_FLAT[tileHash(x * 16, y * 16) & 7]];
    default: return [ROW_GRASS, offset];
  }
};

/* The ground sprite of a tile as [atlas, sx, sy, w, h, left, top], left
 * and top in screen pixels from the map origin, following DrawTile_Road(),
 * DrawTile_Town(), DrawTile_Clear() and DrawTile_Water(), for rail
 * railGroundSprite(), for the airport airportGroundSprite(), for
 * factories factoryGroundSprite() and for bay stops stopGroundSprite(). */
World.prototype.groundSprite = function (x, y, slope, z) {
  var t = x + y * this.size, u = (y - x) * 32, v = (x + y) * 16 - z * 8, s;
  var rail = this.railGroundSprite(x, y, slope, u, v);
  if (rail) return rail;
  var airport = this.airportGroundSprite(x, y, z);
  if (airport) return airport;
  var factory = this.factoryGroundSprite(x, y, z);
  if (factory) return factory;
  var stop = this.stopGroundSprite(x, y, z);
  if (stop) return stop;
  if (this.road[t]) {
    var offset = slope === SLOPE_FLAT ? ROAD_FLAT_OFFSET[this.roadBits[t]] : ROAD_SLOPE_OFFSET[slope];
    s = this.town.sprites[this.town.roads[this.paved[t] ? "paved" : "grass"][offset]];
    return [ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
  }
  if (this.house[t] >= 0) {
    /* A quay's foundation (DrawFoundation()), its house's ground over it (quaySprites()). */
    if (this.isQuay(x, y)) s = this.town.sprites[this.town.foundations[slope]];
    else s = this.town.sprites[this.houseTile(x, y)[0]];
    return [ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
  }
  var sp = this.sprite(x, y, slope), col = sp[1];
  return [ATLAS_TERRAIN, col * CELL_W, sp[0] * CELL_H, CELL_W, SPRITE_H[col], u - 31, v + SPRITE_Y[col]];
};

/* Ground height in world units under a world position, like GetSlopePixelZ().
 * The map wraps around (see Viewport.prototype.period()), so positions
 * off it are on one of its copies. */
World.prototype.pixelZ = function (wx, wy) {
  var n = this.size - 1;
  var gx = wx / 16 - Math.floor(wx / 16 / n) * n, gy = wy / 16 - Math.floor(wy / 16 / n) * n;
  var tx = Math.min(Math.floor(gx), n - 1), ty = Math.min(Math.floor(gy), n - 1);
  var fx = gx - tx, fy = gy - ty;
  var hn = this.tileHeight(tx, ty), hw = this.tileHeight(tx + 1, ty);
  var he = this.tileHeight(tx, ty + 1), hs = this.tileHeight(tx + 1, ty + 1);
  var h = hn * (1 - fx) * (1 - fy) + hw * fx * (1 - fy) + he * (1 - fx) * fy + hs * fx * fy;
  return h * 8;
};

Object.assign(World.prototype, treeMethods, townMethods, airportMethods, factoryMethods, powerMethods, stopMethods, railMethods, rollWorldMethods);
