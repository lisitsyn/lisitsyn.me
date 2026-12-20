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
import { ATLAS_TOWN, GROUND_ROCKS, GROUND_SEA, GROUND_SHORE, MAP_LOG, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_STEEP, SLOPE_W, tileHash, tileHashPick } from "./map.js";
import { makeRandom } from "./random.js";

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
/* New road laid right beside a road, but for the one it comes from,
 * costs ROAD_BESIDE_COST more, so a new road takes the one there or
 * keeps a tile off it, rather than run alongside it (unbraid()). */
var ROAD_BESIDE_COST = 4;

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
  /* A random tile of the island, not out at sea. */
  var mask = this.island.size - 1, o = this.island.x;
  for (var i = 0; i < count; i++) {
    for (var a = 0; a < TOWN_SITE_ATTEMPTS; a++) {
      var r = rnd.next();
      x = o + (r & mask);
      y = o + ((r >>> MAP_LOG) & mask);
      if (this.canFoundTown(x, y) && this.buildTown(rnd, x, y)) break;
    }
  }
  this.connectTowns();
  this.buildRingRoads();
  this.setRoadBits();
  this.linkDeadEnds();
  this.pruneStubs();
  this.removeUnreachableRoads();
  this.buildWaterfronts();
};

/* Waterfronts: where a town, or WATERFRONT_REACH tiles beyond its edge,
 * meets the sea, its shore is built up as a harbour front. Each shore
 * tile there that is not steep becomes a quay (this.quay): the tile kept
 * as it is, but drawn as OpenTTD draws a building on a slope, on a
 * leveled foundation, its stone walls going down to the water, and a
 * house on it, flat, a level up (quaySprites()). The flat land beside
 * the water gets a house too, where it is free. The houses are picked
 * among those the tile's town zone allows, by the tile, so the rest of
 * the map comes out as without them. */
var WATERFRONT_REACH = 1;

townMethods.buildWaterfronts = function () {
  var size = this.size, houses = this.town.houses;
  this.quay = new Uint8Array(size * size);
  this.towns.forEach(function (town) {
    var R = Math.sqrt(town.radii[0]) + WATERFRONT_REACH, r = Math.ceil(R);
    for (var y = town.y - r; y <= town.y + r; y++) {
      for (var x = town.x - r; x <= town.x + r; x++) {
        if (!this.isInner(x, y) || Math.hypot(x - town.x, y - town.y) >= R) continue;
        var t = x + y * size, g = this.ground[t], slope = this.slope(x, y)[0];
        if (this.road[t] || this.house[t] >= 0) continue;
        var quay = g === GROUND_SHORE && slope !== SLOPE_FLAT && !(slope & SLOPE_STEEP) && this.besideLand(x, y);
        var front = g !== GROUND_SHORE && g !== GROUND_SEA && g !== GROUND_ROCKS && slope === SLOPE_FLAT && this.isClear(x, y) && this.besideWater(x, y);
        if (!quay && !front) continue;
        var zone = townZone(town, x, y), allowed = [];
        houses.forEach(function (h, k) { if ((h.zones >> zone & 1) && !h.church) allowed.push(k); });
        if (!allowed.length) continue;
        this.house[t] = allowed[tileHashPick(x * 16, y * 16, allowed.length)];
        if (quay) this.quay[t] = 1;
      }
    }
  }, this);
};

/* Whether any of the eight tiles round (x, y) is land and not shore. */
townMethods.besideLand = function (x, y) {
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      var g = this.ground[x + dx + (y + dy) * this.size];
      if ((dx || dy) && g !== GROUND_SEA && g !== GROUND_SHORE) return true;
    }
  }
  return false;
};

/* Whether any of the eight tiles round (x, y) is sea or shore. */
townMethods.besideWater = function (x, y) {
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      var g = this.ground[x + dx + (y + dy) * this.size];
      if ((dx || dy) && (g === GROUND_SEA || g === GROUND_SHORE)) return true;
    }
  }
  return false;
};

/* Whether tile (x, y) is a waterfront quay (buildWaterfronts()). */
townMethods.isQuay = function (x, y) {
  return !!this.quay && this.quay[x + y * this.size] === 1;
};

/* A quay's flat top, a level above its lowest corner, as ground sprites:
 * its house's ground there (houseTile()). [] for any other tile. */
townMethods.quaySprites = function (x, y, z) {
  if (!this.isQuay(x, y)) return [];
  var s = this.town.sprites[this.houseTile(x, y)[0]], u = (y - x) * 32, v = (x + y) * 16 - (z + 1) * 8;
  return [[ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5]]];
};

/* Fewer dead ends: each road that ends, nearest first, is carried on to
 * a road within LINK_REACH tiles either way that is more than
 * LINK_DETOUR tiles further away along the roads than straight, over new
 * road only, inside the box the two span, so it goes no further than it
 * has to and makes a loop; never from a road stop. In tile order, with
 * no random numbers. */
var LINK_REACH = 4, LINK_DETOUR = 2;

townMethods.linkDeadEnds = function () {
  var size = this.size, x, y;
  for (y = 1; y < size - 1; y++) {
    for (x = 1; x < size - 1; x++) {
      var t = x + y * size;
      if (!this.road[t] || this.roadExits(x, y).length > 1 || this.isStop(t)) continue;
      if (this.linkDeadEnd(x, y)) this.setRoadBits();
    }
  }
};

/* Carry the road ending at (x, y) on to another (linkDeadEnds()); returns
 * whether it was. */
townMethods.linkDeadEnd = function (x, y) {
  var size = this.size, R = LINK_REACH, far = 2 * R + LINK_DETOUR;
  /* How far each road tile near is along the roads, up to `far`. */
  var along = {}, queue = [[x, y, 0]];
  along[x + y * size] = 0;
  for (var q = 0; q < queue.length; q++) {
    var p = queue[q];
    if (p[2] >= far) continue;
    this.roadExits(p[0], p[1]).forEach(function (d) {
      var nx = p[0] + ROAD_DIRS[d][1], ny = p[1] + ROAD_DIRS[d][2], u = nx + ny * size;
      if (along[u] !== undefined) return;
      along[u] = p[2] + 1;
      queue.push([nx, ny, p[2] + 1]);
    });
  }
  var targets = [];
  for (var j = -R; j <= R; j++) {
    for (var i = -R; i <= R; i++) {
      var tx = x + i, ty = y + j, u = tx + ty * size, straight = Math.abs(i) + Math.abs(j);
      if (straight < 2 || !this.isInner(tx, ty) || !this.road[u]) continue;
      var way = along[u] === undefined ? Infinity : along[u];
      if (way - straight > LINK_DETOUR) targets.push({ x: tx, y: ty, straight: straight, way: way, t: u });
    }
  }
  targets.sort(function (a, b) { return a.straight - b.straight || b.way - a.way || a.t - b.t; });
  for (var k = 0; k < targets.length; k++) {
    var b = targets[k], x0 = Math.min(x, b.x), x1 = Math.max(x, b.x), y0 = Math.min(y, b.y), y1 = Math.max(y, b.y), road = this.road;
    var inside = function (ax, ay) {
      return ax >= x0 && ax <= x1 && ay >= y0 && ay <= y1 && (!road[ax + ay * size] || (ax === b.x && ay === b.y));
    };
    if (this.buildRoadPath({ x: x, y: y }, b, inside)) return true;
  }
  return false;
};

/* A dead end that could not be carried on, STUB_MAX tiles or less from
 * a junction, is taken up, unless a house beside it has no other road
 * beside it. */
var STUB_MAX = 2;

townMethods.pruneStubs = function () {
  var size = this.size, centres = {};
  this.towns.forEach(function (town) { centres[town.x + town.y * size] = true; });
  for (var y = 1; y < size - 1; y++) {
    for (var x = 1; x < size - 1; x++) {
      var t = x + y * size;
      if (!this.road[t] || this.roadExits(x, y).length !== 1 || this.isStop(t)) continue;
      var spur = this.stubFrom(x, y);
      if (!spur || spur.some(function (u) { return centres[u]; }) || !this.housesKeepRoad(spur)) continue;
      spur.forEach(function (u) { this.road[u] = this.paved[u] = this.roadBits[u] = 0; }, this);
      this.setRoadBits();
    }
  }
  this.towns.forEach(function (town) {
    if (town.ring) town.ring.points = town.ring.points.filter(function (p) { return this.road[p.x + p.y * size]; }, this);
  }, this);
};

/* Once every road is laid, the town's, the ring roads, the roads between
 * the towns and those to the airport, the factories and the power
 * stations: a road ending where another one now passes close by may
 * only now be a short stub, or be able to link up. */
townMethods.tidyRoads = function () {
  if (!this.towns || !this.towns.length) return;
  this.linkDeadEnds();
  this.unbraid();
  this.pruneStubs();
};

/* No braids: where roads run side by side, on neighbouring tiles, every
 * two of them that touch join (setRoadBits()), a ladder of little loops;
 * as a ring road's steps up a diagonal beside a street. Of every two by
 * two square of road, one tile is taken up, the one with the fewest road
 * neighbours, if the roads it joined still join without it, within
 * UNBRAID_REACH tiles (joined()), none of them is left a dead end, and no
 * house beside it loses its only road; never a stop, nor a town's
 * centre. In tile order, by no random
 * numbers. */
var UNBRAID_REACH = 12;

townMethods.unbraid = function () {
  var size = this.size, centres = {}, removed = false;
  this.towns.forEach(function (town) { centres[town.x + town.y * size] = true; });
  for (var y = 1; y < size - 2; y++) {
    for (var x = 1; x < size - 2; x++) {
      var square = [x + y * size, x + 1 + y * size, x + (y + 1) * size, x + 1 + (y + 1) * size];
      if (!square.every(function (t) { return this.road[t]; }, this)) continue;
      var order = square.map(function (t) { return { t: t, n: this.roadNeighbours(t).length }; }, this).sort(function (a, b) { return a.n - b.n || a.t - b.t; });
      for (var i = 0; i < order.length; i++) {
        var t = order[i].t;
        if (centres[t] || this.isStop(t) || !this.housesKeepRoad([t]) || this.leavesDeadEnd(t) || !this.joined(t)) continue;
        this.road[t] = this.paved[t] = this.roadBits[t] = 0;
        removed = true;
        break;
      }
    }
  }
  if (removed) this.setRoadBits();
};

/* The road tiles a road on tile t would join, as setRoadBits() joins
 * them: either way along an axis both tiles' slopes let a road take, and
 * a stop only on its open side. */
townMethods.roadNeighbours = function (t) {
  var size = this.size, x = t % size, y = (t - x) / size, out = [];
  for (var d = 0; d < 4; d++) {
    var dir = ROAD_DIRS[d], u = x + dir[1] + (y + dir[2]) * size, axis = dir[1] ? ROAD_X : ROAD_Y;
    if (this.road[u] && (this.roadAxes[t] & axis) && (this.roadAxes[u] & axis) && this.stopOpen(t, d) && this.stopOpen(u, (d + 2) % 4)) out.push(u);
  }
  return out;
};

/* Whether taking up road tile t leaves a road beside it a dead end. */
townMethods.leavesDeadEnd = function (t) {
  return this.roadNeighbours(t).some(function (u) { return this.roadNeighbours(u).length === 2; }, this);
};

/* Whether a road tile but `from` is beside tile (x, y). */
townMethods.besideOtherRoad = function (x, y, from) {
  var size = this.size;
  return ROAD_DIRS.some(function (d) {
    var u = x + d[1] + (y + d[2]) * size;
    return u !== from && this.road[u];
  }, this);
};

/* Whether the road tiles road tile t joins still join one another
 * without it, by roads within UNBRAID_REACH tiles of it. */
townMethods.joined = function (t) {
  var size = this.size, ends = this.roadNeighbours(t);
  if (ends.length < 2) return false;
  var x0 = t % size, y0 = (t - x0) / size, seen = {}, queue = [ends[0]], left = ends.length - 1;
  seen[t] = seen[ends[0]] = true;
  for (var q = 0; q < queue.length && left; q++) {
    this.roadNeighbours(queue[q]).forEach(function (u) {
      if (seen[u]) return;
      var ux = u % size, uy = (u - ux) / size;
      if (Math.abs(ux - x0) > UNBRAID_REACH || Math.abs(uy - y0) > UNBRAID_REACH) return;
      seen[u] = true;
      if (ends.indexOf(u) >= 0) left--;
      queue.push(u);
    });
  }
  return left === 0;
};

/* The tiles from dead end (x, y) up to the junction it leads to, if that
 * is STUB_MAX tiles or less, or null. */
townMethods.stubFrom = function (x, y) {
  var size = this.size, spur = [], prev = -1;
  for (;;) {
    var t = x + y * size, exits = this.roadExits(x, y);
    if (exits.length >= 3) return spur;
    if (spur.length >= STUB_MAX || (spur.length && exits.length !== 2)) return null;
    spur.push(t);
    var next = null;
    exits.forEach(function (d) {
      var u = x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * size;
      if (u !== prev) next = u;
    });
    if (next === null) return null;
    prev = t;
    x = next % size;
    y = (next - x) / size;
  }
};

/* Whether every house beside the road tiles `tiles` has a road beside it
 * that is not one of them. */
townMethods.housesKeepRoad = function (tiles) {
  var size = this.size, gone = {};
  tiles.forEach(function (t) { gone[t] = true; });
  return tiles.every(function (t) {
    return ROAD_DIRS.every(function (d) {
      var h = t + d[1] + d[2] * size;
      if (this.house[h] < 0) return true;
      return ROAD_DIRS.some(function (e) {
        var r = h + e[1] + e[2] * size;
        return this.road[r] && !gone[r];
      }, this);
    }, this);
  }, this);
};

/* Take up every road no vehicle could drive to from a town's centre (a
 * ring road's arc no street reached, say), following roadExits(), and
 * the ring roads' points on them. */
townMethods.removeUnreachableRoads = function () {
  var size = this.size, seen = new Uint8Array(size * size), queue = [];
  this.towns.forEach(function (town) {
    var t = town.x + town.y * size;
    if (this.road[t] && !seen[t]) { seen[t] = 1; queue.push(t); }
  }, this);
  while (queue.length) {
    var t = queue.pop(), x = t % size, y = (t - x) / size;
    this.roadExits(x, y).forEach(function (d) {
      var u = x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * size;
      if (!seen[u]) { seen[u] = 1; queue.push(u); }
    });
  }
  var removed = 0;
  for (var i = 0; i < size * size; i++) {
    if (!this.road[i] || seen[i]) continue;
    this.road[i] = this.paved[i] = this.roadBits[i] = 0;
    removed++;
  }
  this.towns.forEach(function (town) {
    if (!town.ring) return;
    town.ring.points = town.ring.points.filter(function (p) { return this.road[p.x + p.y * size]; }, this);
    if (!town.ring.points.length) delete town.ring;
  }, this);
  if (removed) this.setRoadBits();
};

/* Ring roads, as the M25 goes round London: round each town, RING_GAP
 * tiles out of its edge, a road through RING_SPACING tiles apart points
 * on that circle, each the buildable tile nearest it within RING_SNAP,
 * kept within RING_BAND of the circle, a point it cannot reach skipped
 * for up to RING_SKIP further on; where the sea or the hills break it
 * for longer, an arc. A spoke from the end of each of the town's main streets
 * (the grid lines through its centre) joins it, and the roads between the
 * towns cross it. No random numbers, so the rest of the map is as without. */
var RING_GAP = 3, RING_SPACING = 4, RING_SNAP = 3, RING_BAND = [-2, 4], RING_SKIP = 2;

townMethods.buildRingRoads = function () {
  this.towns.forEach(function (town) { this.buildRingRoad(town); }, this);
};

townMethods.buildRingRoad = function (town) {
  var size = this.size, R = Math.sqrt(town.radii[0]) + RING_GAP;
  function dist(x, y) { return Math.hypot(x - town.x, y - town.y); }
  function inBand(x, y) { var d = dist(x, y) - R; return d >= RING_BAND[0] && d <= RING_BAND[1]; }
  var self = this, count = Math.max(8, Math.round(2 * Math.PI * R / RING_SPACING)), points = [];
  for (var k = 0; k < count; k++) {
    var a = 2 * Math.PI * k / count;
    points.push(this.ringPoint(town.x + R * Math.cos(a), town.y + R * Math.sin(a), inBand));
  }
  /* Each point on to the next it can reach, skipping up to RING_SKIP
   * that it cannot. */
  var ring = [];
  points.forEach(function (p, k) {
    if (!p) return;
    for (var j = 1; j <= RING_SKIP + 1 && j < count; j++) {
      var q = points[(k + j) % count];
      if (q && self.buildRoadPath(p, q, inBand)) {
        self.road[p.x + p.y * size] = 1;
        ring.push(p);
        return;
      }
    }
  });
  if (!ring.length) return;
  town.ring = { radius: R, points: ring };
  /* The spokes: out along each main street to the ring road. */
  [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
    var x = town.x, y = town.y;
    while (this.road[x + d[0] + (y + d[1]) * size] && dist(x + d[0], y + d[1]) < R) {
      x += d[0];
      y += d[1];
    }
    var to = ring.reduce(function (best, p) {
      var gap = Math.hypot(p.x - (town.x + d[0] * R), p.y - (town.y + d[1] * R));
      return !best || gap < best.gap ? { p: p, gap: gap } : best;
    }, null);
    if (to.gap > RING_SPACING) return;
    this.buildRoadPath({ x: x, y: y }, to.p, function (tx, ty) { return dist(tx, ty) <= R + RING_BAND[1]; });
  }, this);
};

/* The tile nearest point (px, py) where a road can go or already goes,
 * within RING_SNAP and on tiles `ok` allows, as { x, y }, or null. */
townMethods.ringPoint = function (px, py, ok) {
  var best = null, size = this.size;
  for (var y = Math.floor(py) - RING_SNAP; y <= Math.ceil(py) + RING_SNAP; y++) {
    for (var x = Math.floor(px) - RING_SNAP; x <= Math.ceil(px) + RING_SNAP; x++) {
      if (!this.isInner(x, y) || !ok(x, y)) continue;
      var t = x + y * size;
      if (!this.road[t] && !this.canBuildRoad(x, y, this.roadAxes[t] || 0)) continue;
      if (!this.road[t] && !this.roadAxes[t]) continue;
      var gap = Math.hypot(x - px, y - py);
      if (!best || gap < best.gap) best = { x: x, y: y, gap: gap };
    }
  }
  return best && { x: best.x, y: best.y };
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

/* A* from one town centre to another; reuses roads where it can, and,
 * given `allowed`, goes only on tiles (x, y) it allows. Returns the tile
 * after a on the way, as { x, y }, or false without a way. */
townMethods.buildRoadPath = function (a, b, allowed) {
  var size = this.size, n = size * size;
  /* Its arrays kept from one search to the next, each entry good only if
   * `stamp` there is this search's: clearing them all for every search
   * of a large map cost more than the searches. */
  var held = this.roadSearch;
  if (!held || held.n !== n) held = this.roadSearch = { n: n, costs: new Float64Array(n), froms: new Int32Array(n), stamps: new Uint32Array(n), done: new Uint32Array(n), id: 0 };
  var id = ++held.id, stamps = held.stamps, costs = held.costs, froms = held.froms, finished = held.done;
  function costOf(t) { return stamps[t] === id ? costs[t] : Infinity; }
  function fromOf(t) { return stamps[t] === id ? froms[t] : -1; }
  function setCost(t, c, f) { stamps[t] = id; costs[t] = c; froms[t] = f; }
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
  setCost(start, 0, -1);
  push(start, 0);
  while (heap.length) {
    var t = pop();
    if (t === goal) break;
    if (finished[t] === id) continue;
    finished[t] = id;
    var x = t % size, y = (t - x) / size;
    for (var d = 0; d < 4; d++) {
      var dir = ROAD_DIRS[d], nx = x + dir[1], ny = y + dir[2], nt = nx + ny * size;
      var axis = dir[1] ? ROAD_X : ROAD_Y;
      if (!(this.roadAxes[t] & axis) || !this.canBuildRoad(nx, ny, axis)) continue;
      if (allowed && !allowed(nx, ny)) continue;
      var c = costOf(t) + (this.road[nt] ? ROAD_EXISTING_COST : ROAD_NEW_COST + (this.besideOtherRoad(nx, ny, t) ? ROAD_BESIDE_COST : 0)) + (this.roadAxes[nt] === (ROAD_X | ROAD_Y) ? 0 : ROAD_SLOPE_COST);
      if (c < costOf(nt)) {
        setCost(nt, c, t);
        push(nt, c + (Math.abs(nx - b.x) + Math.abs(ny - b.y)) * ROAD_EXISTING_COST);
      }
    }
  }
  if (fromOf(goal) < 0) return false;
  var next = goal;
  for (var p = goal; p !== start; p = fromOf(p)) {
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

/* Houses standing alone in the country, out of the towns: one for every
 * COUNTRY_TILES tiles of land, COUNTRY_SPACING tiles or more apart, most
 * (ROADSIDE_SHARE) along the roads between the towns and the rest out in
 * the fields; and a mansion for every MANSION_TILES tiles of land, within
 * MANSION_COUNT, further out (MANSION_TOWN_GAP), on an estate: the
 * tiles around it a lawn, where no trees grow (canPlantTree() in
 * trees.js), and the two behind it, where flat, the towns' parks. They are
 * the town atlas's houses marked country or mansion (towndata.js), which
 * towns do not build. Picked with random numbers of their own, so the
 * rest of the map is the same with them as without. */
var COUNTRY_TILES = 300, COUNTRY_SPACING = 4, ROADSIDE_SHARE = 0.65, COUNTRY_TOWN_GAP = 3;
var MANSION_TILES = 3000, MANSION_COUNT = [1, 4], MANSION_TOWN_GAP = 8, MANSION_SPACING = 16;
var COUNTRY_SEED = 0x484f5553;

townMethods.generateCountryHouses = function () {
  var size = this.size, n = size * size, x, y, t, i;
  this.lawn = new Uint8Array(n);
  if (!this.town || !this.towns.length) return;
  var rnd = makeRandom(this.seed ^ COUNTRY_SEED), houses = this.town.houses;
  var cottages = [], mansions = [], parks = [];
  houses.forEach(function (h, k) {
    if (h.country) cottages.push(k);
    if (h.mansion) mansions.push(k);
    if (h.name === "PARK_1") parks.push(k);
  });
  var land = 0, roadside = [], fields = [];
  for (y = 0; y < size - 1; y++) {
    for (x = 0; x < size - 1; x++) {
      if (this.isClear(x, y)) land++;
      if (!this.countrySite(x, y, COUNTRY_TOWN_GAP)) continue;
      (this.besideRoad(x, y) ? roadside : fields).push([x, y]);
    }
  }
  [roadside, fields].forEach(function (list) {
    for (i = list.length - 1; i > 0; i--) {
      var j = rnd.range(i + 1), tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
  });
  var placed = [];
  function apart(x, y, gap) {
    return placed.every(function (p) { return Math.max(Math.abs(p[0] - x), Math.abs(p[1] - y)) >= Math.max(gap, p[2]); });
  }
  var want = Math.min(Math.max(Math.round(land / MANSION_TILES), MANSION_COUNT[0]), MANSION_COUNT[1]);
  fields.concat(roadside).forEach(function (p) {
    if (!want || !mansions.length || !this.countrySite(p[0], p[1], MANSION_TOWN_GAP) || !apart(p[0], p[1], MANSION_SPACING)) return;
    var around = [];
    for (var j = -1; j <= 1; j++) {
      for (var i = -1; i <= 1; i++) {
        if ((i || j) && this.lawnSite(p[0] + i, p[1] + j)) around.push(p[0] + i + (p[1] + j) * size);
        else if (i || j) return;
      }
    }
    this.house[p[0] + p[1] * size] = mansions[rnd.range(mansions.length)];
    around.forEach(function (u) { this.lawn[u] = 1; }, this);
    var first = rnd.range(parks.length);
    [[p[0] - 1, p[1]], [p[0], p[1] - 1]].forEach(function (q, i) {
      /* Flat, as houses have no foundations. */
      if (parks.length && this.slope(q[0], q[1])[0] === SLOPE_FLAT) this.house[q[0] + q[1] * size] = parks[(first + i) % parks.length];
    }, this);
    placed.push([p[0], p[1], MANSION_SPACING]);
    want--;
  }, this);
  want = Math.round(land / COUNTRY_TILES);
  var byRoad = Math.round(want * ROADSIDE_SHARE);
  [[roadside, byRoad], [fields, want - byRoad]].forEach(function (pick) {
    var left = pick[1];
    pick[0].forEach(function (p) {
      if (left <= 0 || !this.countrySite(p[0], p[1], COUNTRY_TOWN_GAP) || !apart(p[0], p[1], COUNTRY_SPACING)) return;
      this.house[p[0] + p[1] * size] = cottages[rnd.range(cottages.length)];
      placed.push([p[0], p[1], COUNTRY_SPACING]);
      left--;
    }, this);
  }, this);
};

/* Whether a country house may stand on tile (x, y): flat clear land with
 * nothing on it, `gap` tiles or more out of every town. */
townMethods.countrySite = function (x, y, gap) {
  var t = x + y * this.size;
  if (!this.lawnSite(x, y) || this.lawn[t] || this.slope(x, y)[0] !== SLOPE_FLAT) return false;
  return this.towns.every(function (town) {
    var r = Math.sqrt(town.radii[0]) + gap, dx = x - town.x, dy = y - town.y;
    return dx * dx + dy * dy >= r * r;
  });
};

/* Whether tile (x, y) is free land for a house or its lawn. */
townMethods.lawnSite = function (x, y) {
  var t = x + y * this.size;
  return this.isClear(x, y) && this.ground[t] !== GROUND_ROCKS && !this.road[t] && this.house[t] < 0 &&
    !(this.rail && this.rail[t]) && !(this.station && this.station[t] >= 0) && !this.lawn[t];
};

townMethods.besideRoad = function (x, y) {
  for (var d = 0; d < 4; d++) {
    if (this.road[x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * this.size]) return true;
  }
  return false;
};

/* _town_draw_tile_data entry for a house tile: TileHash2Bit() picks one of
 * four variants. [ground, building or -1, dx, dy] in towndata.js. */
townMethods.houseTile = function (x, y) {
  return this.town.houses[this.house[x + y * this.size]].tiles[tileHash(x * 16, y * 16) & 3];
};

/* The building on a house tile, placed like AddSortableSpriteToDraw(). */
townMethods.houseSprites = function (x, y, z) {
  if (this.house[x + y * this.size] < 0) return [];
  /* On a quay, on its foundation, a level up. */
  if (this.isQuay(x, y)) z += 1;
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
