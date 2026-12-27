/*
 * Ports: a dock in each town by the sea, where the passenger ships call
 * (ships.js), as OpenTTD builds one (station_cmd.cpp CmdBuildDock(),
 * station_land.h _station_display_datas_dock).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_STOPS, DIAG, GROUND_ROCKS, GROUND_SEA, GROUND_SHORE, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_W, atlasSprite } from "./map.js";
import { makeRandom } from "./random.js";
import { ROAD_DIRS, ROAD_X, ROAD_Y } from "./towns.js";
import { NO_TREE } from "./trees.js";

export const portMethods = {};

/* Every dock of world w, the ports' and the oil refineries' own
 * (refineries.js), as { x, y, d, pier, berth }. */
export function docksOf(w) {
  return (w.ports || []).concat((w.refineries || []).map((r) => r.dock));
}

/* Atlas cells [x, y, w, h, xoffs, yoffs] by sprite number, in the stops'
 * atlas: SPR_DOCK_SLOPE_NE .. SPR_DOCK_SLOPE_NW and SPR_DOCK_FLAT_X and
 * _Y. Printed by tools/build_opengfx_stops.py. */
export const DOCK_SPRITES = {"2727":[0,350,64,32,-39,-13],"2728":[66,350,64,40,-23,-13],"2729":[132,350,64,40,-39,-13],"2730":[198,350,64,34,-23,-15],"2731":[264,350,64,55,-39,-28],"2732":[330,350,64,58,-23,-31]};

/* A dock is two tiles: its building on the shore, sloping down to the
 * sea towards DiagDirection d (DIAG: NE, SE, SW, NW), and its pier on the
 * sea tile there. Per d, the shore's slope, and the building's sprite and
 * where it stands on its tile, [dx, dy]; the pier's per axis, X for NE
 * and SW, Y for SE and NW. */
export const DOCK_SLOPES = [SLOPE_S | SLOPE_W, SLOPE_N | SLOPE_W, SLOPE_N | SLOPE_E, SLOPE_S | SLOPE_E];
const DOCK_BUILDINGS = [[2727, 0, 4], [2728, 4, 0], [2729, 0, 4], [2730, 4, 0]];
const PIERS = [[2731, 0, 4], [2732, 4, 0]];

/* At night a red light blinks at the tip of the pier's crane: where, in
 * its sprite's pixels, by sprite; and lamps light the pier, LAMP_INSET
 * world units in from each corner of its tile, its deck PIER_DECK up. */
export const CRANE_TIPS = { 2731: [11, 0], 2732: [57, 0] };
export const PIER_DECK = 8, LAMP_INSET = 2;

/* For the docks' reflections (dockReflections() in waterfront.js), by
 * sprite: the row where its front corner, at column 32, meets the sea, and
 * what stands on its deck, as [first column, last, first row, last, look,
 * foot]: only its pixels that look so (LOOKS there), and the row it stands
 * on, or null for that of each column's lowest, for what is a box. */
export const DOCK_MIRRORS = {
  2727: { corner: 39, things: [[41, 46, 9, 22, "lamp", 22]] },
  2728: { corner: 39, things: [[34, 47, 5, 16, "coloured", null], [19, 23, 10, 23, "lamp", 23]] },
  2729: { corner: 39, things: [[20, 35, 0, 9, "coloured", null], [9, 18, 14, 20, "coloured", null], [41, 45, 10, 23, "lamp", 23]] },
  2730: { corner: 41, things: [[25, 45, 0, 16, "coloured", null], [17, 22, 11, 24, "lamp", 24]] },
  2731: { corner: 54, things: [[8, 21, 0, 27, "coloured", 32], [42, 56, 24, 37, "coloured", null], [31, 41, 36, 43, "coloured", null]] },
  2732: { corner: 57, things: [[34, 60, 0, 26, "coloured", 32], [7, 19, 27, 40, "ungreen", null], [17, 31, 31, 45, "green", null]] },
};

/* Each town by the sea gets a dock on one of its quays (buildWaterfronts()
 * in towns.js) whose slope goes down to the sea: the nearest its centre
 * of those with the open sea, which ships keep to, within PORT_REACH tiles
 * of the pier, and docks at least PORT_GAP tiles apart. A ship calling
 * there lies at the berth, the tile beyond the pier's end, along the
 * shore; that tile and those either side of it must be sea. Made last,
 * so the rest of the map is as it was without them; by no random numbers. */
const PORT_REACH = 12, PORT_GAP = 8;

/* The ports, [{ town, x, y, d, pier: [x, y], berth: [x, y] }], tile
 * coordinates; town -1 for a harbour (buildHarbours()). */
portMethods.generatePorts = function () {
  const size = this.size, ports = [];
  this.ports = ports;
  this.dockTile = new Int8Array(size * size).fill(-1);
  if (!this.towns || !this.quay) return;
  (this.refineries || []).forEach((r) => { this.standDock(r.dock); });
  this.towns.forEach((town, i) => {
    const r = Math.ceil(Math.sqrt(town.radii[0])) + 2;
    let best = null;
    for (let y = town.y - r; y <= town.y + r; y++) {
      for (let x = town.x - r; x <= town.x + r; x++) {
        if (!this.isInner(x, y) || !this.isQuay(x, y)) continue;
        const d = DOCK_SLOPES.indexOf(this.slope(x, y)[0]);
        if (d < 0) continue;
        const far = Math.hypot(x - town.x, y - town.y);
        if (best && far >= best.far) continue;
        const site = this.dockSite(x, y, d);
        if (site && docksOf(this).every((p) => Math.hypot(p.x - x, p.y - y) >= PORT_GAP)) best = { far, town: i, x, y, d, ...site };
      }
    }
    if (!best) return;
    delete best.far;
    this.placeDock(best);
  });
  this.buildHarbours();
};

/* Port p, with its dock. */
portMethods.placeDock = function (p) {
  this.ports.push(p);
  this.standDock(p);
};

/* Dock p, where a quay's house may have stood. */
portMethods.standDock = function (p) {
  const size = this.size, t = p.x + p.y * size;
  this.house[t] = -1;
  this.quay[t] = 0;
  this.dockTile[t] = p.d;
  this.dockTile[p.pier[0] + p.pier[1] * size] = 4 + (p.d & 1);
  [t, p.pier[0] + p.pier[1] * size].forEach((u) => this.clearTrees(u));
};

/* No trees on tile t. */
portMethods.clearTrees = function (t) {
  if (!this.treeType) return;
  this.treeType[t] = NO_TREE;
  this.treeCount[t] = 0;
  this.treeGrowth[t] = 0;
};

/* Every map has ferries: where the towns' docks leave no water with two
 * ports on it, harbours are built out of the towns, on the water that
 * has a port, else the largest, till it has two. A harbour is a dock on
 * a shore tile no one has built on, sloping down to the sea as the
 * towns' quays do, and HARBOUR_APART tiles or more from the other ports
 * on its water where it can be; a road from the tile behind it, a level
 * up, to the nearest road, HARBOUR_ROAD tiles at most; and a few
 * cottages (HARBOUR_HOUSES) by that road, HARBOUR_NEAR tiles or less
 * from the dock. The sites with the shortest roads come first, then the
 * furthest from the other ports. The cottages are picked by random
 * numbers of their own (HARBOUR_SEED), so the rest of the map is as it
 * was. */
const HARBOUR_APART = 24, HARBOUR_ROAD = 30, HARBOUR_HOUSES = [3, 5], HARBOUR_NEAR = 4, HARBOUR_SEED = 0x504f5254;

portMethods.buildHarbours = function () {
  if (!this.town || !this.road || !this.towns.length) return;
  const size = this.size, water = this.seaWaters(), sizes = new Map();
  water.forEach((k) => { if (k) sizes.set(k, (sizes.get(k) || 0) + 1); });
  const portsOn = (k) => this.ports.filter((p) => water[p.berth[0] + p.berth[1] * size] === k);
  if ([...sizes.keys()].some((k) => portsOn(k).length >= 2)) return;
  /* The waters with a port, largest first, then the largest of all. */
  const largest = [...sizes.keys()].sort((a, b) => sizes.get(b) - sizes.get(a));
  const order = largest.filter((k) => portsOn(k).length).concat(largest.slice(0, 1));
  const reach = this.roadReach();
  for (const k of order) {
    const built = [];
    while (portsOn(k).length < 2) {
      const p = this.harbourOn(k, water, reach);
      if (!p) break;
      built.push(p);
    }
    if (portsOn(k).length >= 2) return;
    built.forEach((p) => this.undoHarbour(p));
  }
};

/* Which water each sea tile is on, the same number where ships can sail
 * from one to the other round the Swiss roll, from 1; 0 for land. */
portMethods.seaWaters = function () {
  const size = this.size, out = new Int32Array(size * size), queue = [];
  const sea = (u, v) => this.isInner(u, v) && this.ground[u + v * size] === GROUND_SEA && !this.isRoll(u, v);
  let count = 0;
  for (let t = 0; t < size * size; t++) {
    const x0 = t % size, y0 = (t - x0) / size;
    if (out[t] || !sea(x0, y0)) continue;
    out[t] = ++count;
    queue.length = 0;
    queue.push(t);
    for (let q = 0; q < queue.length; q++) {
      const x = queue[q] % size, y = (queue[q] - x) / size;
      DIAG.forEach(([i, j]) => {
        const u = x + i + (y + j) * size;
        if (out[u] || !sea(x + i, y + j)) return;
        out[u] = count;
        queue.push(u);
      });
    }
  }
  return out;
};

/* Whether a harbour's road may go over tile t: nothing built there,
 * trees aside. */
portMethods.roadMayCross = function (t) {
  const x = t % this.size, y = (t - x) / this.size;
  return this.isClear(x, y) && this.house[t] < 0 && !this.rail[t] && this.station[t] < 0 && !this.lawn[t] && this.dockTile[t] < 0 && !this.isRoll(x, y);
};

/* How many tiles of new road each tile is from a road, as a road can be
 * built (buildRoadPath()), up to HARBOUR_ROAD; -1 further. */
portMethods.roadReach = function () {
  const size = this.size, out = new Int16Array(size * size).fill(-1), queue = [];
  for (let t = 0; t < size * size; t++) {
    if (this.road[t] && !this.rail[t]) {
      out[t] = 0;
      queue.push(t);
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const t = queue[q], x = t % size, y = (t - x) / size;
    if (out[t] >= HARBOUR_ROAD) continue;
    ROAD_DIRS.forEach(([, i, j]) => {
      const u = t + i + j * size, axis = i ? ROAD_X : ROAD_Y;
      if (out[u] >= 0 || !(this.roadAxes[t] & axis) || !this.canBuildRoad(x + i, y + j, axis) || !this.roadMayCross(u)) return;
      out[u] = out[t] + 1;
      queue.push(u);
    });
  }
  return out;
};

/* A harbour on water k, built; null where there is no room for one. */
portMethods.harbourOn = function (k, water, reach) {
  const size = this.size, others = this.ports.filter((p) => water[p.berth[0] + p.berth[1] * size] === k);
  const sites = [];
  for (let y = 1; y < size - 2; y++) {
    for (let x = 1; x < size - 2; x++) {
      const t = x + y * size;
      if (this.ground[t] !== GROUND_SHORE || this.house[t] >= 0 || this.road[t] || this.rail[t] || this.dockTile[t] >= 0 || this.isRoll(x, y)) continue;
      if (this.isAirport(t) || this.isApproach(t) || this.isFactory(t) || this.isStop(t)) continue;
      const [slope, z] = this.slope(x, y), d = DOCK_SLOPES.indexOf(slope);
      if (d < 0) continue;
      const [dx, dy] = DIAG[d], bx = x - dx, by = y - dy, b = bx + by * size, axis = d & 1 ? ROAD_Y : ROAD_X;
      /* Behind it, flat land a level up, or a road, the way to the dock. */
      if (reach[b] < 0 || !(this.roadAxes[b] & axis)) continue;
      if (!this.road[b] && (this.slope(bx, by)[0] !== SLOPE_FLAT || this.slope(bx, by)[1] !== z + 1)) continue;
      if (water[x + 2 * dx + (y + 2 * dy) * size] !== k) continue;
      const near = Math.min(Infinity, ...docksOf(this).map((p) => Math.hypot(p.x - x, p.y - y)));
      if (near < PORT_GAP) continue;
      const apart = Math.min(Infinity, ...others.map((p) => Math.hypot(p.x - x, p.y - y)));
      sites.push({ x, y, d, b, road: reach[b], far: apart >= HARBOUR_APART, apart });
    }
  }
  sites.sort((a, b) => (b.far - a.far) || (a.road - b.road) || (b.apart - a.apart) || (a.x + a.y * size) - (b.x + b.y * size));
  const docks = sites.map((s) => this.dockSite(s.x, s.y, s.d));
  /* With room for HARBOUR_HOUSES[0] cottages where there is a site with it. */
  for (const fewest of [HARBOUR_HOUSES[0], 0]) {
    for (let i = 0; i < sites.length; i++) {
      if (!docks[i]) continue;
      const s = sites[i], p = { town: -1, x: s.x, y: s.y, d: s.d, ...docks[i] };
      if (!this.harbourRoad(p, s.b)) continue;
      if (p.houses.length >= fewest) return p;
      this.undoHarbour(p);
    }
  }
  return null;
};

/* Harbour p's road from tile b, behind its dock, to the nearest road,
 * its cottages, and its dock; false, with nothing built, where the road
 * cannot be. */
portMethods.harbourRoad = function (p, b) {
  const size = this.size, bx = b % size, by = (b - bx) / size, before = new Set();
  let goal = null;
  if (this.road[b]) goal = { x: bx, y: by };
  else {
    /* The nearest road tile, by straight line, that a road can reach. */
    let best = Infinity;
    for (let t = 0; t < size * size; t++) {
      if (!this.road[t] || this.rail[t]) continue;
      const x = t % size, y = (t - x) / size, far = Math.abs(x - bx) + Math.abs(y - by);
      if (far < best && far <= HARBOUR_ROAD) {
        best = far;
        goal = { x, y };
      }
    }
  }
  if (!goal) return false;
  for (let t = 0; t < size * size; t++) if (this.road[t]) before.add(t);
  if (!this.road[b]) {
    this.road[b] = 1;
    if (!this.buildRoadPath({ x: bx, y: by }, goal, (x, y) => this.roadMayCross(x + y * size) || this.road[x + y * size] === 1)) {
      this.road[b] = 0;
      return false;
    }
  }
  const laid = [];
  for (let t = 0; t < size * size; t++) if (this.road[t] && !before.has(t)) laid.push(t);
  if (laid.length > HARBOUR_ROAD) {
    laid.forEach((t) => { this.road[t] = this.paved[t] = 0; });
    return false;
  }
  this.paved[b] = this.inTown(bx, by) ? 1 : 0;
  /* Its road bits, and its neighbours', the road ending at the dock. */
  const touched = new Set(laid);
  laid.forEach((t) => ROAD_DIRS.forEach(([, i, j]) => { if (this.road[t + i + j * size]) touched.add(t + i + j * size); }));
  touched.forEach((t) => { this.roadBits[t] = this.roadBitsAt(t); });
  if (this.roadAxes[b] === (ROAD_X | ROAD_Y)) this.roadBits[b] |= ROAD_DIRS[3 - p.d][0];
  laid.forEach((t) => this.clearTrees(t));
  p.road = laid;
  this.placeDock(p);
  p.houses = this.harbourHouses(p, b);
  return true;
};

/* A few cottages beside the roads near harbour p's dock, not on tile b,
 * the road's end behind it. */
portMethods.harbourHouses = function (p, b) {
  const size = this.size, cottages = [], out = [];
  this.town.houses.forEach((h, k) => { if (h.country) cottages.push(k); });
  if (!cottages.length) return out;
  const rnd = makeRandom(this.seed ^ HARBOUR_SEED ^ (p.x + p.y * size)), sites = [];
  for (let y = p.y - HARBOUR_NEAR; y <= p.y + HARBOUR_NEAR; y++) {
    for (let x = p.x - HARBOUR_NEAR; x <= p.x + HARBOUR_NEAR; x++) {
      const t = x + y * size;
      if (!this.isInner(x, y) || !this.lawnSite(x, y) || this.slope(x, y)[0] !== SLOPE_FLAT || this.ground[t] === GROUND_ROCKS || this.dockTile[t] >= 0) continue;
      if (ROAD_DIRS.some(([, i, j]) => this.road[t + i + j * size])) sites.push(t);
    }
  }
  const want = HARBOUR_HOUSES[0] + rnd.range(HARBOUR_HOUSES[1] - HARBOUR_HOUSES[0] + 1);
  while (sites.length && out.length < want) {
    const t = sites.splice(rnd.range(sites.length), 1)[0];
    this.house[t] = cottages[rnd.range(cottages.length)];
    this.clearTrees(t);
    out.push(t);
  }
  return out;
};

/* Takes harbour p down again, for a water that could not get two: its
 * dock, cottages and road. (Trees cleared stay cleared.) */
portMethods.undoHarbour = function (p) {
  const size = this.size;
  this.ports.splice(this.ports.indexOf(p), 1);
  this.dockTile[p.x + p.y * size] = -1;
  this.dockTile[p.pier[0] + p.pier[1] * size] = -1;
  p.houses.forEach((t) => { this.house[t] = -1; });
  p.road.forEach((t) => { this.road[t] = 0; });
  const touched = new Set();
  p.road.forEach((t) => ROAD_DIRS.forEach(([, i, j]) => { if (this.road[t + i + j * size]) touched.add(t + i + j * size); }));
  touched.forEach((t) => { this.roadBits[t] = this.roadBitsAt(t); });
  p.road.forEach((t) => { this.roadBits[t] = 0; });
};

/* The pier and berth of a dock on shore tile (x, y) facing d, or null
 * where there is no room for one. */
portMethods.dockSite = function (x, y, d) {
  const [dx, dy] = DIAG[d], [ax, ay] = DIAG[(d + 1) % 4];
  const sea = (u, v) => this.isInner(u, v) && this.ground[u + v * this.size] === GROUND_SEA && !this.isRoll(u, v);
  const pier = [x + dx, y + dy], berth = [x + 2 * dx, y + 2 * dy];
  if (!sea(...pier) || !sea(...berth) || !sea(berth[0] + ax, berth[1] + ay) || !sea(berth[0] - ax, berth[1] - ay)) return null;
  return this.openSeaWithin(berth[0], berth[1], PORT_REACH) ? { pier, berth } : null;
};

/* Whether the open sea, a tile with sea all round it, is within `reach`
 * tiles of sea tile (x, y), going by sea. */
portMethods.openSeaWithin = function (x, y, reach) {
  const size = this.size, seen = new Set([x + y * size]), queue = [[x, y, 0]];
  const sea = (u, v) => this.isInner(u, v) && this.ground[u + v * size] === GROUND_SEA && !this.isRoll(u, v);
  for (let q = 0; q < queue.length; q++) {
    const [u, v, steps] = queue[q];
    let open = true;
    for (let j = -1; j <= 1 && open; j++) {
      for (let i = -1; i <= 1 && open; i++) open = sea(u + i, v + j);
    }
    if (open) return true;
    if (steps === reach) continue;
    DIAG.forEach(([i, j]) => {
      const t = u + i + (v + j) * size;
      if (seen.has(t) || !sea(u + i, v + j)) return;
      seen.add(t);
      queue.push([u + i, v + j, steps + 1]);
    });
  }
  return false;
};

/* Whether tile t is a dock's pier, which ships keep off. */
portMethods.isPier = function (t) {
  return this.dockTile !== undefined && this.dockTile[t] >= 4;
};

/* The dock's building or pier on tile (x, y): [sprite, dx, dy] where it
 * stands on its tile; null for any other tile. */
function dockPiece(w, x, y) {
  const k = w.dockTile ? w.dockTile[x + y * w.size] : -1;
  return k < 0 ? null : k >= 4 ? PIERS[k - 4] : DOCK_BUILDINGS[k];
}

/* The dock's building or pier on tile (x, y), as parent sprites. */
portMethods.dockSprites = function (x, y, z) {
  const piece = dockPiece(this, x, y);
  if (!piece) return [];
  const [id, dx, dy] = piece;
  return [atlasSprite(ATLAS_STOPS, DOCK_SPRITES[id], x * 16 + dx, y * 16 + dy, z * 8)];
};

/* The sprite of the dock's building or pier on tile (x, y), a key of
 * DOCK_SPRITES; -1 for any other tile. */
portMethods.dockSpriteId = function (x, y) {
  const piece = dockPiece(this, x, y);
  return piece ? piece[0] : -1;
};
