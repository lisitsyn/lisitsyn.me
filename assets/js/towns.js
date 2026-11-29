/*
 * Towns, houses and roads (town_cmd.cpp, road_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TOWN, MAP_LOG, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_W, tileHash } from "./map.js";

export var townMethods = {};

/* A few towns with OpenTTD's grid road layouts, joined by roads.
 * OpenTTD grows a town by a random walk along its roads (GrowTown()); this
 * lays the grid out from the centre instead, then lines its roads with
 * houses picked per town zone as BuildTownHouse() does. Roads only go on
 * flat land and on slopes they climb straight up, as foundations are not
 * drawn. */
var TOWN_COUNT = [3, 6];            // at least, below
var TOWN_MIN_DISTANCE = 28;         // IsCloseToTown()
/* The house count a town's zones are sized for (UpdateTownRadius()):
 * 48 to 111, so a town gets about 70 houses. */
var TOWN_HOUSES = [48, 0x3F];
var TOWN_SITE_ATTEMPTS = 20;        // CreateRandomTown()
var TOWN_EDGE_MARGIN = 8;
var HOUSE_GAP_CHANCE = 6;           // 1 in N roadside tiles stays empty
var TOWN_MIN_HOUSES = 15;           // a site with room for fewer is given up
var ROAD_NEW_COST = 3, ROAD_EXISTING_COST = 1, ROAD_SLOPE_COST = 2;

/* road_type.h RoadBits, and per bit the neighbour it leads to. */
var ROAD_NW = 1, ROAD_SW = 2, ROAD_SE = 4, ROAD_NE = 8;
var ROAD_X = ROAD_SW | ROAD_NE, ROAD_Y = ROAD_NW | ROAD_SE;
export var ROAD_DIRS = [[ROAD_NW, 0, -1], [ROAD_SW, 1, 0], [ROAD_SE, 0, 1], [ROAD_NE, -1, 0]];
var SLOPE_NW = SLOPE_N | SLOPE_W, SLOPE_SW = SLOPE_S | SLOPE_W;
var SLOPE_SE = SLOPE_S | SLOPE_E, SLOPE_NE = SLOPE_N | SLOPE_E;

/* GetRoadSpriteOffset() */
export var ROAD_FLAT_OFFSET = [0, 18, 17, 7, 16, 0, 10, 5, 15, 8, 1, 4, 9, 3, 6, 2];
export var ROAD_SLOPE_OFFSET = {};
ROAD_SLOPE_OFFSET[SLOPE_NE] = 11;
ROAD_SLOPE_OFFSET[SLOPE_SE] = 12;
ROAD_SLOPE_OFFSET[SLOPE_SW] = 13;
ROAD_SLOPE_OFFSET[SLOPE_NW] = 14;

/* _town_squared_town_zone_radius_data: per 4 houses, the squared radius of
 * HouseZone::TownEdge .. TownCentre. */
var TOWN_ZONE_RADII = [
  [4, 0, 0, 0, 0], [16, 0, 0, 0, 0], [25, 0, 0, 0, 0], [36, 0, 0, 0, 0], [49, 0, 4, 0, 0],
  [64, 0, 4, 0, 0], [64, 0, 9, 0, 1], [64, 0, 9, 0, 4], [64, 0, 16, 0, 4], [81, 0, 16, 0, 4],
  [81, 0, 16, 0, 4], [81, 0, 25, 0, 9], [81, 36, 25, 0, 9], [81, 36, 25, 16, 9], [81, 49, 0, 25, 9],
  [81, 64, 0, 25, 9], [81, 64, 0, 36, 9], [81, 64, 0, 36, 16], [100, 81, 0, 49, 16], [100, 81, 0, 49, 25],
  [121, 81, 0, 49, 25], [121, 81, 0, 49, 25], [121, 81, 0, 49, 36],
];

/* UpdateTownRadius() */
function townZoneRadii(houses) {
  if (houses < TOWN_ZONE_RADII.length * 4) return TOWN_ZONE_RADII[houses >> 2];
  var mass = houses >> 3;
  return [mass * 15 - 40, mass * 9 - 15, 0, mass * 5 - 5, mass * 3 + 5];
}

/* GetTownRadiusGroup() */
function townZone(town, x, y) {
  var dx = x - town.x, dy = y - town.y, dist = dx * dx + dy * dy, zone = 0;
  for (var i = 0; i < town.radii.length; i++) {
    if (dist < town.radii[i]) zone = i;
  }
  return zone;
}

/* Road axes a tile takes without a foundation: both on flat land, the one
 * climbing straight up an inclined slope. */
townMethods.roadAxesOf = function (x, y) {
  var slope = this.slope(x, y)[0];
  if (slope === SLOPE_FLAT) return ROAD_X | ROAD_Y;
  if (slope === SLOPE_NE || slope === SLOPE_SW) return ROAD_X;
  if (slope === SLOPE_NW || slope === SLOPE_SE) return ROAD_Y;
  return 0;
};

townMethods.canBuildRoad = function (x, y, axis) {
  if (!this.isClear(x, y)) return false;
  var t = x + y * this.size;
  return this.house[t] < 0 && (this.roadAxes[t] & axis) !== 0;
};

townMethods.generateTowns = function (rnd) {
  var size = this.size, n = size * size, x, y;
  this.road = new Uint8Array(n);
  this.paved = new Uint8Array(n);
  this.roadBits = new Uint8Array(n);
  this.house = new Int16Array(n).fill(-1);
  this.towns = [];
  if (!this.town) return;
  this.roadAxes = new Uint8Array(n);
  for (y = 0; y < size - 1; y++) {
    for (x = 0; x < size - 1; x++) this.roadAxes[x + y * size] = this.roadAxesOf(x, y);
  }
  var count = TOWN_COUNT[0] + rnd.range(TOWN_COUNT[1] - TOWN_COUNT[0]);
  var mask = size - 1;
  for (var i = 0; i < count; i++) {
    for (var a = 0; a < TOWN_SITE_ATTEMPTS; a++) {
      var r = rnd.next();
      x = r & mask;
      y = (r >>> MAP_LOG) & mask;
      if (this.canFoundTown(x, y) && this.buildTown(rnd, x, y)) break;
    }
  }
  this.connectTowns();
  this.setRoadBits();
};

townMethods.canFoundTown = function (x, y) {
  var m = TOWN_EDGE_MARGIN;
  if (x < m || y < m || x >= this.size - m || y >= this.size - m) return false;
  if (!this.isClear(x, y) || this.slope(x, y)[0] !== SLOPE_FLAT) return false;
  return this.towns.every(function (t) { return Math.abs(t.x - x) + Math.abs(t.y - y) >= TOWN_MIN_DISTANCE; });
};

townMethods.inTown = function (x, y) {
  return this.towns.some(function (t) {
    var dx = x - t.x, dy = y - t.y;
    return dx * dx + dy * dy < t.radii[0];
  });
};

/* DoCreateTown() with a Grid2x2 or Grid3x3 layout (GetTownRoadGridElement()).
 * A town that gets fewer than TOWN_MIN_HOUSES houses is taken down again;
 * returns whether the town stays. */
townMethods.buildTown = function (rnd, cx, cy) {
  var size = this.size, houses = this.town.houses;
  var spacing = rnd.range(2) ? 3 : 4;
  var town = { x: cx, y: cy, radii: townZoneRadii((rnd.next() & TOWN_HOUSES[1]) + TOWN_HOUSES[0]), church: false };
  this.towns.push(town);
  function onGrid(d) { return ((d % spacing) + spacing) % spacing === 0; }
  function inside(x, y) { var dx = x - cx, dy = y - cy; return dx * dx + dy * dy < town.radii[0]; }

  /* Roads: follow the grid lines out from the centre. */
  var t = cx + cy * size, d, x, y;
  this.road[t] = this.paved[t] = 1;
  var roads = [t], built = [];
  var queue = [[cx, cy]];
  for (var q = 0; q < queue.length; q++) {
    var p = queue[q];
    for (d = 0; d < 4; d++) {
      var dir = ROAD_DIRS[d];
      x = p[0] + dir[1];
      y = p[1] + dir[2];
      t = x + y * size;
      if (this.road[t] || !inside(x, y)) continue;
      var axis = dir[1] ? ROAD_X : ROAD_Y;
      if (!onGrid(dir[1] ? y - cy : x - cx)) continue;
      if (!(this.roadAxes[p[0] + p[1] * size] & axis) || !this.canBuildRoad(x, y, axis)) continue;
      this.road[t] = this.paved[t] = 1;
      roads.push(t);
      queue.push([x, y]);
    }
  }

  /* Houses: on flat land next to the roads, picked among the house types
   * allowed in the tile's town zone, with at most one church. */
  var sites = [], r = Math.ceil(Math.sqrt(town.radii[0]));
  for (y = cy - r; y <= cy + r; y++) {
    for (x = cx - r; x <= cx + r; x++) {
      t = x + y * size;
      if (!inside(x, y) || !this.isClear(x, y) || this.road[t] || this.house[t] >= 0) continue;
      if (this.slope(x, y)[0] !== SLOPE_FLAT) continue;
      for (d = 0; d < 4; d++) {
        if (this.road[x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * size]) {
          sites.push([x, y]);
          break;
        }
      }
    }
  }
  for (var i = sites.length - 1; i > 0; i--) {
    var j = rnd.range(i + 1), tmp = sites[i];
    sites[i] = sites[j];
    sites[j] = tmp;
  }
  sites.forEach(function (site) {
    if (rnd.range(HOUSE_GAP_CHANCE) === 0) return;
    var zone = townZone(town, site[0], site[1]);
    var allowed = [];
    houses.forEach(function (h, k) {
      if ((h.zones >> zone & 1) && !(h.church && town.church)) allowed.push(k);
    });
    if (!allowed.length) return;
    var k = allowed[rnd.range(allowed.length)];
    if (houses[k].church) town.church = true;
    this.house[site[0] + site[1] * size] = k;
    built.push(site[0] + site[1] * size);
  }, this);
  if (built.length >= TOWN_MIN_HOUSES) return true;
  roads.forEach(function (t) { this.road[t] = this.paved[t] = 0; }, this);
  built.forEach(function (t) { this.house[t] = -1; }, this);
  this.towns.pop();
  return false;
};

/* Join the towns along a minimum spanning tree, nearest towns first. */
townMethods.connectTowns = function () {
  var joined = this.towns.slice(0, 1), rest = this.towns.slice(1);
  while (rest.length) {
    var best = null;
    joined.forEach(function (a) {
      rest.forEach(function (b) {
        var d = (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
        if (!best || d < best.d) best = { a: a, b: b, d: d };
      });
    });
    rest.splice(rest.indexOf(best.b), 1);
    joined.push(best.b);
    this.buildRoadPath(best.a, best.b);
  }
};

/* A* from one town centre to another; reuses roads where it can. Returns
 * the tile after a on the way, as { x, y }, or false without a way. */
townMethods.buildRoadPath = function (a, b) {
  var size = this.size, n = size * size;
  var cost = new Float64Array(n).fill(Infinity), from = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  var start = a.x + a.y * size, goal = b.x + b.y * size;
  var heap = [];
  function push(t, prio) {
    heap.push([prio, t]);
    for (var i = heap.length - 1; i > 0;) {
      var parent = (i - 1) >> 1;
      if (heap[parent][0] <= heap[i][0]) break;
      var tmp = heap[i]; heap[i] = heap[parent]; heap[parent] = tmp;
      i = parent;
    }
  }
  function pop() {
    var top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (var i = 0; ;) {
        var l = 2 * i + 1, r = l + 1, m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        var tmp = heap[i]; heap[i] = heap[m]; heap[m] = tmp;
        i = m;
      }
    }
    return top[1];
  }
  cost[start] = 0;
  push(start, 0);
  while (heap.length) {
    var t = pop();
    if (t === goal) break;
    if (done[t]) continue;
    done[t] = 1;
    var x = t % size, y = (t - x) / size;
    for (var d = 0; d < 4; d++) {
      var dir = ROAD_DIRS[d], nx = x + dir[1], ny = y + dir[2], nt = nx + ny * size;
      var axis = dir[1] ? ROAD_X : ROAD_Y;
      if (!(this.roadAxes[t] & axis) || !this.canBuildRoad(nx, ny, axis)) continue;
      var c = cost[t] + (this.road[nt] ? ROAD_EXISTING_COST : ROAD_NEW_COST) + (this.roadAxes[nt] === (ROAD_X | ROAD_Y) ? 0 : ROAD_SLOPE_COST);
      if (c < cost[nt]) {
        cost[nt] = c;
        from[nt] = t;
        push(nt, c + (Math.abs(nx - b.x) + Math.abs(ny - b.y)) * ROAD_EXISTING_COST);
      }
    }
  }
  if (from[goal] < 0) return false;
  var next = goal;
  for (var p = goal; p !== start; p = from[p]) {
    next = p;
    if (this.road[p]) continue;
    this.road[p] = 1;
    this.paved[p] = this.inTown(p % size, Math.floor(p / size)) ? 1 : 0;
  }
  return { x: next % size, y: Math.floor(next / size) };
};

/* Connect each road tile to its road neighbours that can take the road;
 * a road stop only on its open sides (stopOpen() in stops.js). */
townMethods.setRoadBits = function () {
  var size = this.size;
  for (var t = 0; t < this.road.length; t++) {
    if (!this.road[t]) continue;
    var axes = this.roadAxes[t];
    if (axes !== (ROAD_X | ROAD_Y)) {
      this.roadBits[t] = axes;
      continue;
    }
    var x = t % size, y = (t - x) / size, bits = 0;
    for (var d = 0; d < 4; d++) {
      var dir = ROAD_DIRS[d], nt = x + dir[1] + (y + dir[2]) * size;
      if (this.road[nt] && (this.roadAxes[nt] & (dir[1] ? ROAD_X : ROAD_Y)) && this.stopOpen(t, d) && this.stopOpen(nt, (d + 2) % 4)) bits |= dir[0];
    }
    this.roadBits[t] = bits || ROAD_Y;
  }
};

/* _town_draw_tile_data entry for a house tile: TileHash2Bit() picks one of
 * four variants. [ground, building or -1, dx, dy] in towndata.js. */
townMethods.houseTile = function (x, y) {
  return this.town.houses[this.house[x + y * this.size]].tiles[tileHash(x * 16, y * 16) & 3];
};

/* The building on a house tile, placed like AddSortableSpriteToDraw(). */
townMethods.houseSprites = function (x, y, z) {
  if (this.house[x + y * this.size] < 0) return [];
  var tile = this.houseTile(x, y);
  if (tile[1] < 0) return [];
  var s = this.town.sprites[tile[1]], wx = x * 16 + tile[2], wy = y * 16 + tile[3];
  return [[ATLAS_TOWN, s[0], s[1], s[2], s[3], (wy - wx) * 2 + s[4], wx + wy - z * 8 + s[5]]];
};

/* The ways a truck can leave a road tile: road bits that lead to a road
 * tile connecting back. Indexes into ROAD_DIRS. */
townMethods.roadExits = function (x, y) {
  var size = this.size, t = x + y * size, out = [];
  for (var d = 0; d < 4; d++) {
    var dir = ROAD_DIRS[d], back = ROAD_DIRS[(d + 2) % 4][0];
    var nt = x + dir[1] + (y + dir[2]) * size;
    if ((this.roadBits[t] & dir[0]) && this.road[nt] && (this.roadBits[nt] & back)) out.push(d);
  }
  return out;
};
