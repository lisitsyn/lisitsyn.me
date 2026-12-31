/*
 * Road stops: a bus station where the airport's road ends, a truck station
 * where each factory's does, both bay stops; and drive-through bus stops
 * on the straight roads of each town (station_land.h, station_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_STOPS, SLOPE_FLAT, tileHash, tileSprite } from "./map.js";

export const stopMethods = {};

/* The bay stops' grounds' atlas cells [x, y, w, h, xoffs, yoffs] by sprite
 * number, as tools/build_opengfx_stops.py prints them. */
const STOP_GROUNDS = {"2692":[0,0,64,31,-31,0],"2693":[66,0,64,37,-31,-6],"2694":[132,0,64,35,-31,-4],"2695":[198,0,64,40,-31,-9],"2708":[0,140,64,36,-31,-5],"2709":[66,140,64,42,-31,-11],"2710":[132,140,64,40,-31,-9],"2711":[198,140,64,41,-31,-10]};
/* The parts' by the number of the OpenGFX sprite each model is drawn over
 * (render/stations.js), all of its picture, offset from its tile's north
 * corner; the drive-through stops' SPR_ROADSTOP_BASE + i as 3000 + i. */
export const STOP_CELLS = {"2696":[264,0,24,14,-26,0],"2697":[330,0,24,14,4,0],"2698":[396,0,24,14,4,15],"2699":[462,0,24,14,-26,15],"2700":[0,70,29,22,-27,7],"2701":[66,70,28,20,-27,-4],"2702":[132,70,29,24,0,-8],"2703":[198,70,28,24,1,6],"2704":[264,70,28,24,1,6],"2705":[330,70,29,22,-27,7],"2706":[396,70,28,20,-27,-4],"2707":[462,70,29,24,0,-8],"2712":[264,140,28,27,4,1],"2713":[330,140,27,18,-24,13],"2714":[396,140,28,18,-30,-2],"2715":[462,140,27,27,-1,-13],"2716":[0,210,38,31,-33,0],"2717":[66,210,35,32,-29,-14],"2718":[132,210,38,27,-3,-10],"2719":[198,210,35,28,-4,3],"2720":[264,210,28,18,-26,-4],"2721":[330,210,27,19,5,-3],"2722":[396,210,28,19,0,12],"2723":[462,210,27,18,-30,11],"3000":[0,280,29,22,-27,7],"3001":[66,280,29,24,0,-8],"3002":[132,280,28,20,-27,-4],"3003":[198,280,28,24,1,6]};

/* The truck stations' offices', whose windows are lit at night. */
export const DEPOT_CELLS = [2716, 2717, 2718, 2719].map((id) => STOP_CELLS[id]);

/* The kinds of stop, as stopTile holds them: a bay stop is its kind plus
 * the way into it, an index into ROAD_DIRS (towns.js: north-west,
 * south-west, south-east, north-east); a drive-through stop is its kind
 * plus 0 along x, 1 along y. */
const BUS_BAY = 0, TRUCK_BAY = 4;
export const BUS_THROUGH = 8;
/* ROAD_DIRS index to OpenTTD's DiagDirection (NE, SE, SW, NW). */
function diagDir(d) { return 3 - d; }

/* _station_display_datas_bus and _station_display_datas_truck: per
 * DiagDirection the ground and, as [dx, dy, sx, sy, sprite], the building
 * parts; _station_display_datas_0170 and 0171, the drive-through bus
 * stops' sides along x and along y. */
const BAYS = {};
BAYS[BUS_BAY] = [
  { ground: 2692, parts: [[2, 0, 11, 1, 2696], [13, 0, 3, 16, 2700], [0, 13, 13, 3, 2704]] },
  { ground: 2693, parts: [[0, 3, 1, 11, 2697], [0, 0, 16, 3, 2701], [13, 3, 3, 13, 2705]] },
  { ground: 2694, parts: [[3, 15, 11, 1, 2698], [0, 0, 3, 16, 2702], [3, 0, 13, 3, 2706]] },
  { ground: 2695, parts: [[15, 2, 1, 11, 2699], [0, 13, 16, 3, 2703], [0, 0, 3, 13, 2707]] },
];
BAYS[TRUCK_BAY] = [
  { ground: 2708, parts: [[0, 15, 13, 1, 2712], [13, 0, 3, 16, 2716], [2, 0, 11, 1, 2720]] },
  { ground: 2709, parts: [[15, 3, 1, 13, 2713], [0, 0, 16, 3, 2717], [0, 3, 1, 11, 2721]] },
  { ground: 2710, parts: [[3, 0, 13, 1, 2714], [0, 0, 3, 16, 2718], [3, 15, 11, 1, 2722]] },
  { ground: 2711, parts: [[0, 0, 1, 13, 2715], [0, 13, 16, 3, 2719], [15, 2, 1, 11, 2723]] },
];
let THROUGH = [
  [[0, 0, 16, 3, 3002], [0, 13, 16, 3, 3003]],
  [[13, 0, 3, 16, 3000], [0, 0, 3, 16, 3001]],
];
/* Parts are drawn back to front, by the middle of their bounding box. */
function backToFront(parts) {
  return parts.slice().sort((a, b) => (a[0] + a[2] / 2 + a[1] + a[3] / 2) - (b[0] + b[2] / 2 + b[1] + b[3] / 2));
}
[BUS_BAY, TRUCK_BAY].forEach((kind) => { BAYS[kind].forEach((bay) => { bay.parts = backToFront(bay.parts); }); });
THROUGH = THROUGH.map(backToFront);

/* Each town gets BUS_STOPS[0] drive-through bus stops, or BUS_STOPS[1]
 * if its zone's squared radius is BIG_TOWN or more, on flat straight
 * paved roads in the town, at least STOP_SPACING tiles apart along the
 * roads' grid. */
const BUS_STOPS = [3, 5], BIG_TOWN = 120, STOP_SPACING = 5;

/* ROAD_DIRS (towns.js) as [dx, dy]. */
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

stopMethods.stops = function () {
  if (!this.stopTile) this.stopTile = new Int8Array(this.size * this.size).fill(-1);
  return this.stopTile;
};

stopMethods.isStop = function (t) {
  return this.stopTile !== undefined && this.stopTile[t] >= 0;
};

/* Make the road tile at `end`, where a road from `next` (both { x, y })
 * ends, a bus station (truck false) or a truck station (truck true),
 * open towards `next`. */
stopMethods.addBayStop = function (end, next, truck) {
  for (let d = 0; d < 4; d++) {
    if (end.x + DIRS[d][0] === next.x && end.y + DIRS[d][1] === next.y) {
      this.stops()[end.x + end.y * this.size] = (truck ? TRUCK_BAY : BUS_BAY) + d;
      return;
    }
  }
};

/* Whether a road can go from stop tile t out to the side ROAD_DIRS[d];
 * any road tile that is not a stop can go every way. */
stopMethods.stopOpen = function (t, d) {
  if (!this.isStop(t)) return true;
  const k = this.stopTile[t];
  if (k >= BUS_THROUGH) return (k - BUS_THROUGH) === (d & 1 ? 0 : 1);
  return k % 4 === d;
};

/* The drive-through bus stops of every town; after the roads are all
 * laid and their bits set. Uses no random numbers. */
stopMethods.generateBusStops = function () {
  const size = this.size, stops = this.stops(), w = this;
  if (!this.towns) return;
  const placed = [];
  this.towns.forEach((town) => {
    const want = town.radii[0] < BIG_TOWN ? BUS_STOPS[0] : BUS_STOPS[1], sites = [];
    const r = Math.ceil(Math.sqrt(town.radii[0]));
    for (let y = town.y - r; y <= town.y + r; y++) {
      for (let x = town.x - r; x <= town.x + r; x++) {
        if (!w.isInner(x, y)) continue;
        const t = x + y * size, dx = x - town.x, dy = y - town.y;
        if (dx * dx + dy * dy >= town.radii[0] || !w.road[t] || !w.paved[t] || stops[t] >= 0) continue;
        if (w.slope(x, y)[0] !== SLOPE_FLAT) continue;
        const exits = w.roadExits(x, y);
        if (exits.length !== 2 || exits[0] + 2 !== exits[1]) continue;
        sites.push({ x, y, axis: exits[0] === 1 ? 0 : 1, key: tileHash(x * 16, y * 16) });
      }
    }
    sites.sort((a, b) => a.key - b.key || a.y - b.y || a.x - b.x);
    let got = 0;
    for (let i = 0; i < sites.length && got < want; i++) {
      const s = sites[i];
      if (placed.some((p) => Math.abs(p.x - s.x) + Math.abs(p.y - s.y) < STOP_SPACING)) continue;
      stops[s.x + s.y * size] = BUS_THROUGH + s.axis;
      placed.push(s);
      got++;
    }
  });
};

const stopSprite = (cell, x, y, z) => tileSprite(ATLAS_STOPS, cell, x, y, z * 8);

/* A bay stop's ground, or null: a drive-through stop is on the road. */
stopMethods.stopGroundSprite = function (x, y, z) {
  const k = this.stopTile ? this.stopTile[x + y * this.size] : -1;
  if (k < 0 || k >= BUS_THROUGH) return null;
  return stopSprite(STOP_GROUNDS[BAYS[k - k % 4][diagDir(k % 4)].ground], x, y, z);
};

/* The parts of the stop on tile k: [dx, dy, sx, sy, sprite] each. */
function stopParts(k) {
  return k >= BUS_THROUGH ? THROUGH[k - BUS_THROUGH] : BAYS[k - k % 4][diagDir(k % 4)].parts;
}

/* Which side a part is drawn with: 0 its own tile; 1 the tile at +x, 2
 * the tile at +y, when it stands at that edge. */
function partSide(p) {
  return p[1] + p[3] === 16 ? 2 : p[0] + p[2] === 16 ? 1 : 0;
}

/* The shelters, walls and roofs on a stop tile, but those at the edge
 * nearer the viewer, which go with the tile in front, as a station's
 * front platforms do (stationFrontSprites() in rails.js): a vehicle in
 * the stop is drawn with its tile, and the tiles in front drawn again
 * over it (drawOccluders() in viewport.js), so it passes behind them. */
stopMethods.stopSprites = function (x, y, z) {
  if (!this.stopTile) return [];
  const out = [], w = this;
  function add(sx, sy, side, sz) {
    const k = w.stopTile[sx + sy * w.size];
    if (k < 0) return;
    stopParts(k).forEach((p) => {
      if (partSide(p) === side) out.push(stopSprite(STOP_CELLS[p[4]], sx, sy, sz));
    });
  }
  if (this.isInner(x, y - 1)) add(x, y - 1, 2, this.slope(x, y - 1)[1]);
  if (this.isInner(x - 1, y)) add(x - 1, y, 1, this.slope(x - 1, y)[1]);
  add(x, y, 0, z);
  return out;
};

/* The parts of the truck station on tile t, as { id, edge }, edge the way,
 * [1, 0] or [0, 1], to the tile in front that it is drawn with, or null; none if there is no such station. */
stopMethods.truckStationParts = function (t) {
  const k = this.stopTile ? this.stopTile[t] : -1;
  if (k < TRUCK_BAY || k >= BUS_THROUGH) return [];
  return stopParts(k).map((p) => ({ id: p[4], edge: [null, [1, 0], [0, 1]][partSide(p)] }));
};

/* All the parts of the stop on tile (x, y), as { id, e }: its sprite's number and the sprite. */
stopMethods.stopPartsAt = function (x, y) {
  const z = this.slope(x, y)[1];
  return stopParts(this.stopTile[x + y * this.size]).map(([, , , , id]) => ({ id, e: stopSprite(STOP_CELLS[id], x, y, z) }));
};
