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
import { ATLAS_TOWN, GROUND_ROCKS, GROUND_SEA, GROUND_SHORE, MAP_LOG, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_STEEP, SLOPE_W, atlasSprite, tileHash, tileHashPick } from "./map.js";
import { Heap } from "./heap.js";
import { makeRandom } from "./random.js";
import { screenOf } from "./camera.js";
import { wrap } from "./wrap.js";
import { clamp } from "./clamp.js";

export const townMethods = {};

/* A few towns with OpenTTD's grid road layouts, joined by roads.
 * OpenTTD grows a town by a random walk along its roads (GrowTown()); this
 * lays the grid out from the centre instead, then lines its roads with
 * houses picked per town zone as BuildTownHouse() does. Roads only go on
 * flat land and on slopes they climb straight up, as foundations are not
 * drawn. */
const TOWN_COUNT = [3, 6];            // at least, below
const TOWN_MIN_DISTANCE = 28;         // IsCloseToTown()
/* The house count a town's zones are sized for (UpdateTownRadius()):
 * 48 to 111, so a town gets about 70 houses. */
const TOWN_HOUSES = [48, 0x3F];
const TOWN_SITE_ATTEMPTS = 20;        // CreateRandomTown()
const TOWN_EDGE_MARGIN = 8;
const HOUSE_GAP_CHANCE = 6;           // 1 in N roadside tiles stays empty
const TOWN_MIN_HOUSES = 15;           // a site with room for fewer is given up
const ROAD_NEW_COST = 3, ROAD_EXISTING_COST = 1, ROAD_SLOPE_COST = 2;
/* New road laid right beside a road, but for the one it comes from,
 * costs ROAD_BESIDE_COST more, so a new road takes the one there or
 * keeps a tile off it, rather than run alongside it (unbraid()). */
const ROAD_BESIDE_COST = 4;

/* road_type.h RoadBits, and per bit the neighbour it leads to. */
const ROAD_NW = 1, ROAD_SW = 2, ROAD_SE = 4, ROAD_NE = 8;
export const ROAD_X = ROAD_SW | ROAD_NE, ROAD_Y = ROAD_NW | ROAD_SE;
export const ROAD_DIRS = [[ROAD_NW, 0, -1], [ROAD_SW, 1, 0], [ROAD_SE, 0, 1], [ROAD_NE, -1, 0]];
const SLOPE_NW = SLOPE_N | SLOPE_W, SLOPE_SW = SLOPE_S | SLOPE_W;
const SLOPE_SE = SLOPE_S | SLOPE_E, SLOPE_NE = SLOPE_N | SLOPE_E;

/* GetRoadSpriteOffset() */
export const ROAD_FLAT_OFFSET = [0, 18, 17, 7, 16, 0, 10, 5, 15, 8, 1, 4, 9, 3, 6, 2];
export const ROAD_SLOPE_OFFSET = {};
ROAD_SLOPE_OFFSET[SLOPE_NE] = 11;
ROAD_SLOPE_OFFSET[SLOPE_SE] = 12;
ROAD_SLOPE_OFFSET[SLOPE_SW] = 13;
ROAD_SLOPE_OFFSET[SLOPE_NW] = 14;

/* _town_squared_town_zone_radius_data: per 4 houses, the squared radius of
 * HouseZone::TownEdge .. TownCentre. */
const TOWN_ZONE_RADII = [
  [4, 0, 0, 0, 0], [16, 0, 0, 0, 0], [25, 0, 0, 0, 0], [36, 0, 0, 0, 0], [49, 0, 4, 0, 0],
  [64, 0, 4, 0, 0], [64, 0, 9, 0, 1], [64, 0, 9, 0, 4], [64, 0, 16, 0, 4], [81, 0, 16, 0, 4],
  [81, 0, 16, 0, 4], [81, 0, 25, 0, 9], [81, 36, 25, 0, 9], [81, 36, 25, 16, 9], [81, 49, 0, 25, 9],
  [81, 64, 0, 25, 9], [81, 64, 0, 36, 9], [81, 64, 0, 36, 16], [100, 81, 0, 49, 16], [100, 81, 0, 49, 25],
  [121, 81, 0, 49, 25], [121, 81, 0, 49, 25], [121, 81, 0, 49, 36],
];

/* UpdateTownRadius() */
function townZoneRadii(houses) {
  if (houses < TOWN_ZONE_RADII.length * 4) return TOWN_ZONE_RADII[houses >> 2];
  const mass = houses >> 3;
  return [mass * 15 - 40, mass * 9 - 15, 0, mass * 5 - 5, mass * 3 + 5];
}

/* GetTownRadiusGroup() */
function townZone(town, x, y) {
  let dx = x - town.x, dy = y - town.y, dist = dx * dx + dy * dy, zone = 0;
  for (let i = 0; i < town.radii.length; i++) {
    if (dist < town.radii[i]) zone = i;
  }
  return zone;
}

/* Road axes a tile takes without a foundation: both on flat land, the one
 * climbing straight up an inclined slope. */
townMethods.roadAxesOf = function (x, y) {
  const slope = this.slope(x, y)[0];
  if (slope === SLOPE_FLAT) return ROAD_X | ROAD_Y;
  if (slope === SLOPE_NE || slope === SLOPE_SW) return ROAD_X;
  if (slope === SLOPE_NW || slope === SLOPE_SE) return ROAD_Y;
  return 0;
};

townMethods.canBuildRoad = function (x, y, axis) {
  if (!this.isClear(x, y)) return false;
  const t = x + y * this.size;
  return this.house[t] < 0 && (this.roadAxes[t] & axis) !== 0;
};

townMethods.generateTowns = function (rnd) {
  let size = this.size, n = size * size, x, y;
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
  const count = TOWN_COUNT[0] + rnd.range(TOWN_COUNT[1] - TOWN_COUNT[0]);
  /* A random tile of the island, not out at sea. */
  const mask = this.island.size - 1, o = this.island.x;
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < TOWN_SITE_ATTEMPTS; a++) {
      const r = rnd.next();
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
const WATERFRONT_REACH = 1;

townMethods.buildWaterfronts = function () {
  const size = this.size, houses = this.town.houses;
  this.quay = new Uint8Array(size * size);
  this.towns.forEach((town) => {
    const R = Math.sqrt(town.radii[0]) + WATERFRONT_REACH, r = Math.ceil(R);
    for (let y = town.y - r; y <= town.y + r; y++) {
      for (let x = town.x - r; x <= town.x + r; x++) {
        if (!this.isInner(x, y) || Math.hypot(x - town.x, y - town.y) >= R) continue;
        const t = x + y * size, g = this.ground[t], slope = this.slope(x, y)[0];
        if (this.road[t] || this.house[t] >= 0) continue;
        const quay = g === GROUND_SHORE && slope !== SLOPE_FLAT && !(slope & SLOPE_STEEP) && this.besideLand(x, y);
        const front = g !== GROUND_SHORE && g !== GROUND_SEA && g !== GROUND_ROCKS && slope === SLOPE_FLAT && this.isClear(x, y) && this.besideWater(x, y);
        if (!quay && !front) continue;
        const zone = townZone(town, x, y), allowed = [];
        houses.forEach((h, k) => { if ((h.zones >> zone & 1) && !h.church) allowed.push(k); });
        if (!allowed.length) continue;
        this.house[t] = allowed[tileHashPick(x * 16, y * 16, allowed.length)];
        if (quay) this.quay[t] = 1;
      }
    }
  });
};

/* Whether any of the eight tiles round (x, y) is land and not shore. */
townMethods.besideLand = function (x, y) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const g = this.ground[x + dx + (y + dy) * this.size];
      if ((dx || dy) && g !== GROUND_SEA && g !== GROUND_SHORE) return true;
    }
  }
  return false;
};

/* Whether any of the eight tiles round (x, y) is sea or shore. */
townMethods.besideWater = function (x, y) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const g = this.ground[x + dx + (y + dy) * this.size];
      if ((dx || dy) && (g === GROUND_SEA || g === GROUND_SHORE)) return true;
    }
  }
  return false;
};

/* Whether tile (x, y) is a waterfront quay (buildWaterfronts()). */
townMethods.isQuay = function (x, y) {
  return !!this.quay && this.quay[x + y * this.size] === 1;
};

/* A quay's flat top, a level above its lowest corner, on its foundation:
 * its house's ground there (houseTile()). [] for any other tile. Last, the
 * order it is drawn in, the ground's (cropSprites() in fields.js). */
townMethods.quaySprites = function (x, y, z) {
  if (!this.isQuay(x, y)) return [];
  const s = this.town.sprites[this.houseTile(x, y)[0]], [u, v] = screenOf(x * 16, y * 16, (z + 1) * 8);
  return [[ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5], -1]];
};

/* Fewer dead ends: each road that ends, nearest first, is carried on to
 * a road within LINK_REACH tiles either way that is more than
 * LINK_DETOUR tiles further away along the roads than straight, over new
 * road only, inside the box the two span, so it goes no further than it
 * has to and makes a loop; never from a road stop. In tile order, with
 * no random numbers. */
const LINK_REACH = 4, LINK_DETOUR = 2;
/* Once every road is laid (tidyRoads()), what still ends is carried on
 * further, up to FAR_REACH tiles each way, but only to a road FAR_DETOUR
 * tiles or more longer by the roads there are, so as to join two roads
 * that end short of each other, not to make little loops. */
const FAR_REACH = 10, FAR_DETOUR = 16;

townMethods.linkDeadEnds = function (reach = LINK_REACH, detour = LINK_DETOUR) {
  let size = this.size, x, y;
  for (y = 1; y < size - 1; y++) {
    for (x = 1; x < size - 1; x++) {
      const t = x + y * size;
      if (!this.road[t] || this.roadExits(x, y).length > 1 || this.isStop(t)) continue;
      if (this.linkDeadEnd(x, y, reach, detour)) this.setRoadBits();
    }
  }
};

/* Carry the road ending at (x, y) on to another (linkDeadEnds()); returns
 * whether it was. */
townMethods.linkDeadEnd = function (x, y, reach, detour) {
  const size = this.size, R = reach, far = 2 * R + detour;
  /* How far each road tile near is along the roads, up to `far`. */
  const along = {}, queue = [[x, y, 0]];
  along[x + y * size] = 0;
  for (let q = 0; q < queue.length; q++) {
    const p = queue[q];
    if (p[2] >= far) continue;
    this.roadExits(p[0], p[1]).forEach((d) => {
      const nx = p[0] + ROAD_DIRS[d][1], ny = p[1] + ROAD_DIRS[d][2], u = nx + ny * size;
      if (along[u] !== undefined) return;
      along[u] = p[2] + 1;
      queue.push([nx, ny, p[2] + 1]);
    });
  }
  const targets = [];
  for (let j = -R; j <= R; j++) {
    for (let i = -R; i <= R; i++) {
      const tx = x + i, ty = y + j, u = tx + ty * size, straight = Math.abs(i) + Math.abs(j);
      if (straight < 2 || !this.isInner(tx, ty) || !this.road[u]) continue;
      const way = along[u] === undefined ? Infinity : along[u];
      if (way - straight > detour) targets.push({ x: tx, y: ty, straight, way, t: u });
    }
  }
  targets.sort((a, b) => a.straight - b.straight || b.way - a.way || a.t - b.t);
  for (const b of targets) {
    const x0 = Math.min(x, b.x), x1 = Math.max(x, b.x), y0 = Math.min(y, b.y), y1 = Math.max(y, b.y), road = this.road;
    const inside = function (ax, ay) {
      return ax >= x0 && ax <= x1 && ay >= y0 && ay <= y1 && (!road[ax + ay * size] || (ax === b.x && ay === b.y));
    };
    if (this.buildRoadPath({ x, y }, b, inside)) return true;
  }
  return false;
};

/* A dead end that could not be carried on, STUB_MAX tiles or less from
 * a junction, is taken up, unless a house beside it has no other road
 * beside it. */
const STUB_MAX = 2;

townMethods.pruneStubs = function () {
  const size = this.size, centres = {};
  this.towns.forEach((town) => { centres[town.x + town.y * size] = true; });
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const t = x + y * size;
      if (!this.road[t] || this.roadExits(x, y).length !== 1 || this.isStop(t)) continue;
      const spur = this.stubFrom(x, y);
      if (!spur || spur.some((u) => centres[u]) || !this.housesKeepRoad(spur)) continue;
      spur.forEach((u) => { this.road[u] = this.paved[u] = this.roadBits[u] = 0; });
      this.setRoadBits();
    }
  }
  this.keepRingOnRoads();
};

/* Once every road is laid, the town's, the ring roads, the roads between
 * the towns and those to the airport, the factories and the power
 * stations: a road ending where another one now passes close by may
 * only now be a short stub, or be able to link up. */
townMethods.tidyRoads = function () {
  if (!this.towns || !this.towns.length) return;
  this.linkDeadEnds();
  this.linkDeadEnds(FAR_REACH, FAR_DETOUR);
  this.unbraid();
  this.pruneStubs();
  this.trimDeadEnds();
};

/* No road ends out in the fields: one that could not be carried on is
 * taken up, tile by tile from its end, back to a junction, a stop, a
 * town's centre or a tile a house has its only road on. */
townMethods.trimDeadEnds = function () {
  const size = this.size, centres = new Set(this.towns.map((town) => town.x + town.y * size));
  for (let start = 0; start < size * size; start++) {
    let t = start;
    while (this.road[t] && !centres.has(t) && !this.isStop(t) && this.housesKeepRoad([t])) {
      const x = t % size, y = (t - x) / size, exits = this.roadExits(x, y);
      if (exits.length > 1) break;
      this.road[t] = this.paved[t] = this.roadBits[t] = 0;
      ROAD_DIRS.forEach(([, i, j]) => {
        const u = t + i + j * size;
        if (this.road[u]) this.roadBits[u] = this.roadBitsAt(u);
      });
      if (!exits.length) break;
      t += ROAD_DIRS[exits[0]][1] + ROAD_DIRS[exits[0]][2] * size;
    }
  }
  this.keepRingOnRoads();
};

/* Drop the ring roads' points whose road has been taken up. */
townMethods.keepRingOnRoads = function () {
  this.towns.forEach((town) => {
    if (!town.ring) return;
    town.ring.points = town.ring.points.filter((p) => this.road[p.x + p.y * this.size]);
    if (!town.ring.points.length) delete town.ring;
  });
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
const UNBRAID_REACH = 12;

townMethods.unbraid = function () {
  let size = this.size, centres = {}, removed = false;
  this.towns.forEach((town) => { centres[town.x + town.y * size] = true; });
  for (let y = 1; y < size - 2; y++) {
    for (let x = 1; x < size - 2; x++) {
      const square = [x + y * size, x + 1 + y * size, x + (y + 1) * size, x + 1 + (y + 1) * size];
      if (!square.every((t) => this.road[t])) continue;
      const order = square.map((t) => ({ t, n: this.roadNeighbours(t).length })).sort((a, b) => a.n - b.n || a.t - b.t);
      for (const { t } of order) {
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
  const size = this.size, x = t % size, y = (t - x) / size, out = [];
  for (let d = 0; d < 4; d++) {
    const dir = ROAD_DIRS[d], u = x + dir[1] + (y + dir[2]) * size, axis = dir[1] ? ROAD_X : ROAD_Y;
    if (this.road[u] && (this.roadAxes[t] & axis) && (this.roadAxes[u] & axis) && this.stopOpen(t, d) && this.stopOpen(u, (d + 2) % 4)) out.push(u);
  }
  return out;
};

/* Whether taking up road tile t leaves a road beside it a dead end. */
townMethods.leavesDeadEnd = function (t) {
  return this.roadNeighbours(t).some((u) => this.roadNeighbours(u).length === 2);
};

/* Whether a road tile but `from` is beside tile (x, y). */
townMethods.besideOtherRoad = function (x, y, from) {
  const size = this.size;
  return ROAD_DIRS.some((d) => {
    const u = x + d[1] + (y + d[2]) * size;
    return u !== from && this.road[u];
  });
};

/* Whether the road tiles road tile t joins still join one another
 * without it, by roads within UNBRAID_REACH tiles of it. */
townMethods.joined = function (t) {
  const size = this.size, ends = this.roadNeighbours(t);
  if (ends.length < 2) return false;
  let x0 = t % size, y0 = (t - x0) / size, seen = {}, queue = [ends[0]], left = ends.length - 1;
  seen[t] = seen[ends[0]] = true;
  for (let q = 0; q < queue.length && left; q++) {
    this.roadNeighbours(queue[q]).forEach((u) => {
      if (seen[u]) return;
      const ux = u % size, uy = (u - ux) / size;
      if (Math.abs(ux - x0) > UNBRAID_REACH || Math.abs(uy - y0) > UNBRAID_REACH) return;
      seen[u] = true;
      if (ends.includes(u)) left--;
      queue.push(u);
    });
  }
  return left === 0;
};

/* The tiles from dead end (x, y) up to the junction it leads to, if that
 * is STUB_MAX tiles or less, or null. */
townMethods.stubFrom = function (x, y) {
  let size = this.size, spur = [], prev = -1;
  for (;;) {
    const t = x + y * size, exits = this.roadExits(x, y);
    if (exits.length >= 3) return spur;
    if (spur.length >= STUB_MAX || (spur.length && exits.length !== 2)) return null;
    spur.push(t);
    let next = null;
    exits.forEach((d) => {
      const u = x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * size;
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
  const size = this.size, gone = {};
  tiles.forEach((t) => { gone[t] = true; });
  return tiles.every((t) => ROAD_DIRS.every((d) => {
    const h = t + d[1] + d[2] * size;
    if (this.house[h] < 0) return true;
    return ROAD_DIRS.some((e) => {
      const r = h + e[1] + e[2] * size;
      return this.road[r] && !gone[r];
    });
  }));
};

/* Take up every road no vehicle could drive to from a town's centre (a
 * ring road's arc no street reached, say), following roadExits(), and
 * the ring roads' points on them. */
townMethods.removeUnreachableRoads = function () {
  const size = this.size, seen = new Uint8Array(size * size), queue = [];
  this.towns.forEach((town) => {
    const t = town.x + town.y * size;
    if (this.road[t] && !seen[t]) { seen[t] = 1; queue.push(t); }
  });
  while (queue.length) {
    const t = queue.pop(), x = t % size, y = (t - x) / size;
    this.roadExits(x, y).forEach((d) => {
      const u = x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * size;
      if (!seen[u]) { seen[u] = 1; queue.push(u); }
    });
  }
  let removed = 0;
  for (let i = 0; i < size * size; i++) {
    if (!this.road[i] || seen[i]) continue;
    this.road[i] = this.paved[i] = this.roadBits[i] = 0;
    removed++;
  }
  this.keepRingOnRoads();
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
const RING_GAP = 3, RING_SPACING = 4, RING_SNAP = 3, RING_BAND = [-2, 4], RING_SKIP = 2;

townMethods.buildRingRoads = function () {
  this.towns.forEach((town) => { this.buildRingRoad(town); });
};

townMethods.buildRingRoad = function (town) {
  const size = this.size, R = Math.sqrt(town.radii[0]) + RING_GAP;
  function dist(x, y) { return Math.hypot(x - town.x, y - town.y); }
  function inBand(x, y) { const d = dist(x, y) - R; return d >= RING_BAND[0] && d <= RING_BAND[1]; }
  const count = Math.max(8, Math.round(2 * Math.PI * R / RING_SPACING)), points = [];
  for (let k = 0; k < count; k++) {
    const a = 2 * Math.PI * k / count;
    points.push(this.ringPoint(town.x + R * Math.cos(a), town.y + R * Math.sin(a), inBand));
  }
  /* Each point on to the next it can reach, skipping up to RING_SKIP
   * that it cannot. */
  const ring = [];
  points.forEach((p, k) => {
    if (!p) return;
    for (let j = 1; j <= RING_SKIP + 1 && j < count; j++) {
      const q = points[(k + j) % count];
      if (q && this.buildRoadPath(p, q, inBand)) {
        this.road[p.x + p.y * size] = 1;
        ring.push(p);
        return;
      }
    }
  });
  if (!ring.length) return;
  town.ring = { radius: R, points: ring };
  /* The spokes: out along each main street to the ring road. */
  [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach((d) => {
    let x = town.x, y = town.y;
    while (this.road[x + d[0] + (y + d[1]) * size] && dist(x + d[0], y + d[1]) < R) {
      x += d[0];
      y += d[1];
    }
    const to = ring.reduce((best, p) => {
      const gap = Math.hypot(p.x - (town.x + d[0] * R), p.y - (town.y + d[1] * R));
      return !best || gap < best.gap ? { p, gap } : best;
    }, null);
    if (to.gap > RING_SPACING) return;
    this.buildRoadPath({ x, y }, to.p, (tx, ty) => dist(tx, ty) <= R + RING_BAND[1]);
  });
};

/* The tile nearest point (px, py) where a road can go or already goes,
 * within RING_SNAP and on tiles `ok` allows, as { x, y }, or null. */
townMethods.ringPoint = function (px, py, ok) {
  let best = null, size = this.size;
  for (let y = Math.floor(py) - RING_SNAP; y <= Math.ceil(py) + RING_SNAP; y++) {
    for (let x = Math.floor(px) - RING_SNAP; x <= Math.ceil(px) + RING_SNAP; x++) {
      if (!this.isInner(x, y) || !ok(x, y)) continue;
      const t = x + y * size;
      if (!this.road[t] && !this.canBuildRoad(x, y, this.roadAxes[t] || 0)) continue;
      if (!this.road[t] && !this.roadAxes[t]) continue;
      const gap = Math.hypot(x - px, y - py);
      if (!best || gap < best.gap) best = { x, y, gap };
    }
  }
  return best && { x: best.x, y: best.y };
};

townMethods.canFoundTown = function (x, y) {
  const m = TOWN_EDGE_MARGIN;
  if (x < m || y < m || x >= this.size - m || y >= this.size - m) return false;
  if (!this.isClear(x, y) || this.slope(x, y)[0] !== SLOPE_FLAT) return false;
  return this.towns.every((t) => Math.abs(t.x - x) + Math.abs(t.y - y) >= TOWN_MIN_DISTANCE);
};

townMethods.inTown = function (x, y) {
  return this.towns.some((t) => {
    const dx = x - t.x, dy = y - t.y;
    return dx * dx + dy * dy < t.radii[0];
  });
};

/* DoCreateTown() with a Grid2x2 or Grid3x3 layout (GetTownRoadGridElement()).
 * A town that gets fewer than TOWN_MIN_HOUSES houses is taken down again;
 * returns whether the town stays. */
townMethods.buildTown = function (rnd, cx, cy) {
  const size = this.size, houses = this.town.houses;
  const spacing = rnd.range(2) ? 3 : 4;
  const town = { x: cx, y: cy, radii: townZoneRadii((rnd.next() & TOWN_HOUSES[1]) + TOWN_HOUSES[0]), church: false };
  this.towns.push(town);
  function onGrid(d) { return wrap(d, spacing) === 0; }
  function inside(x, y) { const dx = x - cx, dy = y - cy; return dx * dx + dy * dy < town.radii[0]; }

  /* Roads: follow the grid lines out from the centre. */
  let t = cx + cy * size, d, x, y;
  this.road[t] = this.paved[t] = 1;
  const roads = [t], built = [];
  const queue = [[cx, cy]];
  for (let q = 0; q < queue.length; q++) {
    const p = queue[q];
    for (d = 0; d < 4; d++) {
      const dir = ROAD_DIRS[d];
      x = p[0] + dir[1];
      y = p[1] + dir[2];
      t = x + y * size;
      if (this.road[t] || !inside(x, y)) continue;
      const axis = dir[1] ? ROAD_X : ROAD_Y;
      if (!onGrid(dir[1] ? y - cy : x - cx)) continue;
      if (!(this.roadAxes[p[0] + p[1] * size] & axis) || !this.canBuildRoad(x, y, axis)) continue;
      this.road[t] = this.paved[t] = 1;
      roads.push(t);
      queue.push([x, y]);
    }
  }

  /* Houses: on flat land next to the roads, picked among the house types
   * allowed in the tile's town zone, with at most one church. */
  const sites = [], r = Math.ceil(Math.sqrt(town.radii[0]));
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
  for (let i = sites.length - 1; i > 0; i--) {
    const j = rnd.range(i + 1), tmp = sites[i];
    sites[i] = sites[j];
    sites[j] = tmp;
  }
  sites.forEach((site) => {
    if (rnd.range(HOUSE_GAP_CHANCE) === 0) return;
    const zone = townZone(town, site[0], site[1]);
    const allowed = [];
    houses.forEach((h, k) => {
      if ((h.zones >> zone & 1) && !(h.church && town.church)) allowed.push(k);
    });
    if (!allowed.length) return;
    const k = allowed[rnd.range(allowed.length)];
    if (houses[k].church) town.church = true;
    this.house[site[0] + site[1] * size] = k;
    built.push(site[0] + site[1] * size);
  });
  if (built.length >= TOWN_MIN_HOUSES) return true;
  roads.forEach((t) => { this.road[t] = this.paved[t] = 0; });
  built.forEach((t) => { this.house[t] = -1; });
  this.towns.pop();
  return false;
};

/* Join the towns along a minimum spanning tree, nearest towns first. */
townMethods.connectTowns = function () {
  const joined = this.towns.slice(0, 1), rest = this.towns.slice(1);
  while (rest.length) {
    let best = null;
    joined.forEach((a) => {
      rest.forEach((b) => {
        const d = (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
        if (!best || d < best.d) best = { a, b, d };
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
  const size = this.size, n = size * size;
  /* Its arrays kept from one search to the next, each entry good only if
   * `stamp` there is this search's: clearing them all for every search
   * of a large map cost more than the searches. */
  let held = this.roadSearch;
  if (!held || held.n !== n) held = this.roadSearch = { n, costs: new Float64Array(n), froms: new Int32Array(n), stamps: new Uint32Array(n), done: new Uint32Array(n), id: 0 };
  const id = ++held.id, stamps = held.stamps, costs = held.costs, froms = held.froms, finished = held.done;
  function costOf(t) { return stamps[t] === id ? costs[t] : Infinity; }
  function fromOf(t) { return stamps[t] === id ? froms[t] : -1; }
  function setCost(t, c, f) { stamps[t] = id; costs[t] = c; froms[t] = f; }
  const start = a.x + a.y * size, goal = b.x + b.y * size;
  const heap = new Heap();
  setCost(start, 0, -1);
  heap.push(0, start);
  while (heap.size) {
    const t = heap.pop();
    if (t === goal) break;
    if (finished[t] === id) continue;
    finished[t] = id;
    const x = t % size, y = (t - x) / size;
    for (let d = 0; d < 4; d++) {
      const dir = ROAD_DIRS[d], nx = x + dir[1], ny = y + dir[2], nt = nx + ny * size;
      const axis = dir[1] ? ROAD_X : ROAD_Y;
      if (!(this.roadAxes[t] & axis) || !this.canBuildRoad(nx, ny, axis)) continue;
      if (allowed && !allowed(nx, ny)) continue;
      const c = costOf(t) + (this.road[nt] ? ROAD_EXISTING_COST : ROAD_NEW_COST + (this.besideOtherRoad(nx, ny, t) ? ROAD_BESIDE_COST : 0)) + (this.roadAxes[nt] === (ROAD_X | ROAD_Y) ? 0 : ROAD_SLOPE_COST);
      if (c < costOf(nt)) {
        setCost(nt, c, t);
        heap.push(c + (Math.abs(nx - b.x) + Math.abs(ny - b.y)) * ROAD_EXISTING_COST, nt);
      }
    }
  }
  if (fromOf(goal) < 0) return false;
  let next = goal;
  for (let p = goal; p !== start; p = fromOf(p)) {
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
  for (let t = 0; t < this.road.length; t++) {
    if (this.road[t]) this.roadBits[t] = this.roadBitsAt(t);
  }
};

/* Road tile t's road bits, as setRoadBits() connects it. */
townMethods.roadBitsAt = function (t) {
  const size = this.size, axes = this.roadAxes[t];
  if (axes !== (ROAD_X | ROAD_Y)) return axes;
  let x = t % size, y = (t - x) / size, bits = 0;
  for (let d = 0; d < 4; d++) {
    const dir = ROAD_DIRS[d], nt = x + dir[1] + (y + dir[2]) * size;
    if (this.road[nt] && (this.roadAxes[nt] & (dir[1] ? ROAD_X : ROAD_Y)) && this.stopOpen(t, d) && this.stopOpen(nt, (d + 2) % 4)) bits |= dir[0];
  }
  return bits || ROAD_Y;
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
const COUNTRY_TILES = 300, COUNTRY_SPACING = 4, ROADSIDE_SHARE = 0.65, COUNTRY_TOWN_GAP = 3;
const MANSION_TILES = 3000, MANSION_COUNT = [1, 4], MANSION_TOWN_GAP = 8, MANSION_SPACING = 16;
const COUNTRY_SEED = 0x484f5553;

townMethods.generateCountryHouses = function () {
  let size = this.size, n = size * size, x, y, t, i;
  this.lawn = new Uint8Array(n);
  if (!this.town || !this.towns.length) return;
  const rnd = makeRandom(this.seed ^ COUNTRY_SEED), houses = this.town.houses;
  const cottages = [], mansions = [], parks = [];
  houses.forEach((h, k) => {
    if (h.country) cottages.push(k);
    if (h.mansion) mansions.push(k);
    if (h.name === "PARK_1") parks.push(k);
  });
  let land = 0, roadside = [], fields = [];
  for (y = 0; y < size - 1; y++) {
    for (x = 0; x < size - 1; x++) {
      if (this.isClear(x, y)) land++;
      if (!this.countrySite(x, y, COUNTRY_TOWN_GAP)) continue;
      (this.besideRoad(x, y) ? roadside : fields).push([x, y]);
    }
  }
  [roadside, fields].forEach((list) => {
    for (i = list.length - 1; i > 0; i--) {
      const j = rnd.range(i + 1), tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
  });
  const placed = [];
  function apart(x, y, gap) {
    return placed.every((p) => Math.max(Math.abs(p[0] - x), Math.abs(p[1] - y)) >= Math.max(gap, p[2]));
  }
  let want = clamp(Math.round(land / MANSION_TILES), MANSION_COUNT[0], MANSION_COUNT[1]);
  fields.concat(roadside).forEach((p) => {
    if (!want || !mansions.length || !this.countrySite(p[0], p[1], MANSION_TOWN_GAP) || !apart(p[0], p[1], MANSION_SPACING)) return;
    const around = [];
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        if ((i || j) && this.lawnSite(p[0] + i, p[1] + j)) around.push(p[0] + i + (p[1] + j) * size);
        else if (i || j) return;
      }
    }
    this.house[p[0] + p[1] * size] = mansions[rnd.range(mansions.length)];
    around.forEach((u) => { this.lawn[u] = 1; });
    const first = rnd.range(parks.length);
    [[p[0] - 1, p[1]], [p[0], p[1] - 1]].forEach((q, i) => {
      /* Flat, as houses have no foundations. */
      if (parks.length && this.slope(q[0], q[1])[0] === SLOPE_FLAT) this.house[q[0] + q[1] * size] = parks[(first + i) % parks.length];
    });
    placed.push([p[0], p[1], MANSION_SPACING]);
    want--;
  });
  want = Math.round(land / COUNTRY_TILES);
  const byRoad = Math.round(want * ROADSIDE_SHARE);
  [[roadside, byRoad], [fields, want - byRoad]].forEach((pick) => {
    let left = pick[1];
    pick[0].forEach((p) => {
      if (left <= 0 || !this.countrySite(p[0], p[1], COUNTRY_TOWN_GAP) || !apart(p[0], p[1], COUNTRY_SPACING)) return;
      this.house[p[0] + p[1] * size] = cottages[rnd.range(cottages.length)];
      placed.push([p[0], p[1], COUNTRY_SPACING]);
      left--;
    });
  });
};

/* Whether a country house may stand on tile (x, y): flat clear land with
 * nothing on it, `gap` tiles or more out of every town. */
townMethods.countrySite = function (x, y, gap) {
  const t = x + y * this.size;
  if (!this.lawnSite(x, y) || this.lawn[t] || this.slope(x, y)[0] !== SLOPE_FLAT) return false;
  return this.towns.every((town) => {
    const r = Math.sqrt(town.radii[0]) + gap, dx = x - town.x, dy = y - town.y;
    return dx * dx + dy * dy >= r * r;
  });
};

/* Whether tile (x, y) is free land for a house or its lawn. */
townMethods.lawnSite = function (x, y) {
  const t = x + y * this.size;
  return this.isClear(x, y) && this.ground[t] !== GROUND_ROCKS && !this.road[t] && this.house[t] < 0 &&
    !this.rail?.[t] && !(this.station && this.station[t] >= 0) && !this.lawn[t];
};

townMethods.besideRoad = function (x, y) {
  for (let d = 0; d < 4; d++) {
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
  const tile = this.houseTile(x, y);
  if (tile[1] < 0) return [];
  const s = this.town.sprites[tile[1]], wx = x * 16 + tile[2], wy = y * 16 + tile[3];
  return [atlasSprite(ATLAS_TOWN, s, wx, wy, z * 8)];
};

/* The ways a truck can leave a road tile: road bits that lead to a road
 * tile connecting back. Indexes into ROAD_DIRS. */
townMethods.roadExits = function (x, y) {
  const size = this.size, t = x + y * size, out = [];
  for (let d = 0; d < 4; d++) {
    const dir = ROAD_DIRS[d], back = ROAD_DIRS[(d + 2) % 4][0];
    const nt = x + dir[1] + (y + dir[2]) * size;
    if ((this.roadBits[t] & dir[0]) && this.road[nt] && (this.roadBits[nt] & back)) out.push(d);
  }
  return out;
};
