/*
 * A railway network between towns, with stations, junctions, path signals
 * and level crossings (rail_cmd.cpp, station_cmd.cpp, road_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_RAIL, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_W } from "./map.js";
import { Heap } from "./heap.js";
import { ROAD_DIRS } from "./towns.js";

export const railMethods = {};

/* A company has joined nearby towns into one railway network the way a
 * player would: a terminus station of PLATFORM_LENGTH tiles at the edge of
 * each town, and lines of track laid by A* over track pieces. As in
 * OpenTTD a tile holds a piece joining two of its edges, so a line runs
 * straight along an axis, or diagonally as a staircase of corner pieces,
 * turning by at most 45 degrees a tile (forbid_90_deg). Straight track
 * climbs inclined slopes; corner pieces need flat land, as foundations are
 * not drawn. A line crosses a road on a level crossing, and another line
 * at right angles.
 *
 * The first line joins the two nearest towns station to station. Each
 * further line runs from a new town's station to a junction on the track
 * leaving the nearest station already built, within TRUNK_LENGTH tiles of
 * it, with the switch facing that station. A train from the new town runs
 * into that station, reverses there and may leave on any of its lines, so
 * every station can reach every other. One-way path signals at the
 * station exits let trains out only along a reserved path (see trains.js). */
const MAX_LINES = 3;
const FIRST_TRIES = 3;               // pairs of towns tried for the first line
const JOIN_TRIES = 3;                // pairs tried for each further line
const TRUNK_LENGTH = 8;              // tiles from a station a junction may be
export const PLATFORM_LENGTH = 4;
const STATION_SEARCH = 13;           // tiles from the town centre
const STATION_ROAD_REACH = 2;        // a road this close, so the town uses it
const STATION_CHOICES = 5;           // sites tried per town
const STATION_TRIES = 12;            // pairs of sites tried per line
const SITE_ESCAPE = 8;               // tiles track must get away from a site
const SITE_ESCAPE_STATES = 4000;     // search states that may take
const BACK_STATES = 3000;            // states the search back from the goal may take
const EDGE_MARGIN = 2;
const COST_STRAIGHT = 1, COST_DIAGONAL = 0.75, COST_HEADING = 1, COST_SLOPE = 1;
const COST_LEVEL_CROSSING = 5, COST_RAIL_CROSSING = 4;

/* track_type.h TrackBits. */
export const TRACK_X = 1, TRACK_Y = 2, TRACK_UPPER = 4, TRACK_LOWER = 8, TRACK_LEFT = 16, TRACK_RIGHT = 32;

/* The track piece joining two tile edges, by the edges as a bit set
 * (edges NW, SW, SE, NE are bits 0-3, as in ROAD_DIRS). */
const PIECE_BY_EDGES = {};
PIECE_BY_EDGES[2 | 8] = TRACK_X;
PIECE_BY_EDGES[1 | 4] = TRACK_Y;
PIECE_BY_EDGES[8 | 1] = TRACK_UPPER;
PIECE_BY_EDGES[2 | 4] = TRACK_LOWER;
PIECE_BY_EDGES[1 | 2] = TRACK_LEFT;
PIECE_BY_EDGES[8 | 4] = TRACK_RIGHT;

const ALL_PIECES = [TRACK_X, TRACK_Y, TRACK_UPPER, TRACK_LOWER, TRACK_LEFT, TRACK_RIGHT];
const EDGES_OF_PIECE = {};
for (const edgeBits in PIECE_BY_EDGES) EDGES_OF_PIECE[PIECE_BY_EDGES[edgeBits]] = +edgeBits;

/* World position of each edge's middle within a tile, in ROAD_DIRS order. */
export const EDGE_MIDDLE = [[8, 0], [16, 8], [8, 16], [0, 8]];

/* DrawTrackBits(): the combined track and grass sprite for the track bits
 * of a flat tile, and _track_sloped_sprites for straight track on a slope. */
const SPR_RAIL_TRACK_Y = 1011;
const TRACK_SPRITE = {};
TRACK_SPRITE[TRACK_Y] = SPR_RAIL_TRACK_Y;
TRACK_SPRITE[TRACK_X] = SPR_RAIL_TRACK_Y + 1;
TRACK_SPRITE[TRACK_UPPER] = SPR_RAIL_TRACK_Y + 2;
TRACK_SPRITE[TRACK_LOWER] = SPR_RAIL_TRACK_Y + 3;
TRACK_SPRITE[TRACK_RIGHT] = SPR_RAIL_TRACK_Y + 4;
TRACK_SPRITE[TRACK_LEFT] = SPR_RAIL_TRACK_Y + 5;
TRACK_SPRITE[TRACK_X | TRACK_Y] = SPR_RAIL_TRACK_Y + 6;
TRACK_SPRITE[TRACK_UPPER | TRACK_LOWER] = 1035;
TRACK_SPRITE[TRACK_LEFT | TRACK_RIGHT] = 1036;
const TRACK_SLOPED_SPRITE = {};
TRACK_SLOPED_SPRITE[SLOPE_N | SLOPE_E] = SPR_RAIL_TRACK_Y + 20;
TRACK_SLOPED_SPRITE[SLOPE_S | SLOPE_E] = SPR_RAIL_TRACK_Y + 21;
TRACK_SLOPED_SPRITE[SLOPE_S | SLOPE_W] = SPR_RAIL_TRACK_Y + 22;
TRACK_SLOPED_SPRITE[SLOPE_N | SLOPE_W] = SPR_RAIL_TRACK_Y + 23;
/* A junction: SPR_RAIL_TRACK_BASE + GetJunctionGroundSpriteOffset(), then
 * each piece's SPR_RAIL_SINGLE_* sprite over it, in this order. */
const SPR_RAIL_TRACK_BASE = 1018;
const TRACK_BIT_3WAY = [
  TRACK_X | TRACK_UPPER | TRACK_RIGHT,   // NE
  TRACK_X | TRACK_LOWER | TRACK_LEFT,    // SW
  TRACK_Y | TRACK_UPPER | TRACK_LEFT,    // NW
  TRACK_Y | TRACK_LOWER | TRACK_RIGHT,   // SE
];
const SINGLE_SPRITES = [[TRACK_X, 1005], [TRACK_Y, 1006], [TRACK_UPPER, 1007], [TRACK_LOWER, 1008], [TRACK_LEFT, 1010], [TRACK_RIGHT, 1009]];
/* SPR_CROSSING_OFF_X_RAIL + rail axis, + 4 with a paved roadside. */
const SPR_CROSSING_OFF_X_RAIL = 1370;
/* The four posts on those sprites with the track along X and Y: the top
 * left pixels of each one's two lamps, 2 by 2, dark as drawn, and
 * CROSSING_POST above the ground. */
const CROSSING_POST = 3;
const CROSSING_LAMPS = [
  [[[34, 1], [31, 3]], [[54, 11], [51, 13]], [[10, 13], [7, 15]], [[30, 23], [27, 25]]],
  [[[28, 1], [31, 3]], [[8, 11], [11, 13]], [[52, 13], [55, 15]], [[32, 23], [35, 25]]],
];

/* station_land.h _station_display_datas_0..3: plain platforms along X and
 * Y, and the same with the station building at the back. Per layout, the
 * sprites behind the track and in front of it as [x, y, sprite]. */
const STATION_LAYOUTS = [
  { rear: [0, 0, 1070], front: [0, 11, 1072] },
  { rear: [0, 0, 1071], front: [11, 0, 1069] },
  { rear: [0, 0, 1073], front: [0, 11, 1072] },
  { rear: [0, 0, 1074], front: [11, 0, 1069] },
];

/* Atlas cells [x, y, w, h, xoffs, yoffs] by sprite number; printed by
 * tools/build_opengfx_rail.py. */
const RAIL_SPRITES = {"1011":[0,0,64,31,-31,0],"1012":[64,0,64,31,-31,0],"1013":[128,0,64,31,-31,0],"1014":[192,0,64,31,-31,0],"1015":[256,0,64,31,-31,0],"1016":[320,0,64,31,-31,0],"1017":[384,0,64,31,-31,0],"1035":[448,0,64,31,-31,0],"1036":[0,48,64,31,-31,0],"1031":[64,48,64,39,-31,-8],"1032":[128,48,64,23,-31,0],"1033":[192,48,64,23,-31,0],"1034":[256,48,64,39,-31,-8],"1005":[320,48,40,21,-19,5],"1006":[384,48,40,21,-19,5],"1007":[448,48,40,7,-19,4],"1008":[0,96,40,7,-19,20],"1009":[64,96,12,19,11,6],"1010":[128,96,12,19,-21,6],"1018":[192,96,64,31,-31,0],"1019":[256,96,64,31,-31,0],"1020":[320,96,64,31,-31,0],"1021":[384,96,64,31,-31,0],"1022":[448,96,64,31,-31,0],"1370":[0,144,64,31,-31,0],"1371":[64,144,64,31,-31,0],"1374":[128,144,64,31,-31,0],"1375":[192,144,64,31,-31,0],"1069":[256,144,42,26,-9,-6],"1070":[320,144,42,26,-31,-6],"1071":[384,144,42,26,-9,-6],"1072":[448,144,42,26,-31,-6],"1073":[0,192,42,32,-31,-12],"1074":[64,192,42,32,-9,-12]};
/* The stations' buildings' cells in the atlas, as [x, y, w, h]. */
export const STATION_BUILDINGS = [1073, 1074].map((id) => RAIL_SPRITES[id].slice(0, 4));
/* The cells of the tiles of track, with grass beside it: all the ground
 * sprites railGroundSprite() draws. */
export const TRACK_GROUND = [1011, 1012, 1013, 1014, 1015, 1016, 1017, 1035, 1036, 1031, 1032, 1033, 1034, 1018, 1019, 1020, 1021, 1022, 1370, 1371]
  .map((id) => RAIL_SPRITES[id].slice(0, 4));
/* Electric one-way path signals by offset from SPR_SIGNALS_BASE; also
 * printed by tools/build_opengfx_rail.py. */
const SIGNAL_SPRITES = {"128":[128,192,5,22,-2,-20],"129":[192,192,5,22,-2,-20],"130":[256,192,4,22,-1,-20],"131":[320,192,4,22,-1,-20],"132":[384,192,4,22,-1,-20],"133":[448,192,4,22,-1,-20],"134":[0,240,5,22,-1,-20],"135":[64,240,5,22,-1,-20],"136":[128,240,5,22,-1,-20],"137":[192,240,5,22,-1,-20],"138":[256,240,5,22,-2,-20],"139":[320,240,5,22,-2,-20],"140":[384,240,6,22,-3,-20],"141":[448,240,6,22,-3,-20],"142":[0,288,6,22,-3,-20],"143":[64,288,6,22,-3,-20]};
/* DrawSingleSignal(): SPR_SIGNALS_BASE - 16 + SignalType::PathOneWay * 16
 * + 64, then the SignalOffsets image * 2, + 1 when green. */
const SIGNAL_PATH_ONEWAY = 128;
/* DrawSignals() with _signal_along_trackdir: for a signal on a piece for
 * trains leaving by an edge, its SignalOffsets image and its index into
 * SignalPositions, by piece and then exit edge (NW, SW, SE, NE). */
const SIGNAL_OF_PIECE = {};
SIGNAL_OF_PIECE[TRACK_X] = { 1: [1, 9], 3: [0, 8] };
SIGNAL_OF_PIECE[TRACK_Y] = { 0: [3, 11], 2: [2, 10] };
SIGNAL_OF_PIECE[TRACK_UPPER] = { 0: [4, 5], 3: [5, 4] };
SIGNAL_OF_PIECE[TRACK_LOWER] = { 1: [4, 7], 2: [5, 6] };
SIGNAL_OF_PIECE[TRACK_LEFT] = { 0: [6, 1], 1: [7, 0] };
SIGNAL_OF_PIECE[TRACK_RIGHT] = { 2: [7, 2], 3: [6, 3] };
/* SignalPositions for signals on the right, as trains drive on the right
 * (train_signal_side follows road_side, whose default is right). */
const SIGNAL_POSITIONS = [[14, 1], [12, 10], [4, 6], [1, 14], [10, 4], [0, 1], [14, 14], [5, 12], [11, 13], [4, 3], [13, 4], [3, 11]];

function railSprite(id, u, v) {
  const s = RAIL_SPRITES[id];
  return [ATLAS_RAIL, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
}

function edgeBit(d) { return 1 << d; }

/* The track of the lines, not the stations', as a walk out from the
 * stations: each piece once, as { t, from, to }, its tile and the edges
 * it is gone over from and to. Each line is walked one way all along. */
railMethods.railWalk = function () {
  const size = this.size, out = [], seen = new Set();
  const enter = (t, from) => {
    piecesFrom(this.rail[t], from).forEach(([piece, to]) => {
      const key = t * 64 + piece;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ t, from, to });
    });
  };
  let q = 0;
  this.railStations.forEach((st) => {
    enter(st.exit, (st.out + 2) % 4);
    for (; q < out.length; q++) {
      const { t, to } = out[q], next = t + ROAD_DIRS[to][1] + ROAD_DIRS[to][2] * size;
      if (this.rail[next] && this.station[next] < 0) enter(next, (to + 2) % 4);
    }
  });
  return out;
};

/* The lamps of the level crossings, as { x, y, z, t, second }: the world
 * point of its top left pixel, the crossing's tile, and whether it is the
 * second of its post's two. */
railMethods.crossingLamps = function () {
  const out = [], size = this.size;
  for (let t = 0; t < size * size; t++) {
    if (!this.rail[t] || !this.road[t]) continue;
    const tx = t % size, ty = (t - tx) / size, z = this.tileHeight(tx, ty) * 8 + CROSSING_POST;
    CROSSING_LAMPS[this.rail[t] === TRACK_Y ? 1 : 0].forEach((post) => {
      post.forEach(([px, py], i) => {
        /* RemapCoords() the other way: the sprite starts 31 pixels left of
         * the tile's north corner. */
        const across = (px - 31) / 2, down = py + CROSSING_POST;
        out.push({ x: tx * 16 + (down - across) / 2, y: ty * 16 + (down + across) / 2, z, t, second: i === 1 });
      });
    });
  }
  return out;
};

/* The turn from heading m to leaving by edge e: -1, 0 or 1 quarter. */
function turnOf(m, e) { return (e - m + 5) % 4 - 1; }

/* The pieces of `bits` that end at edge e, as [piece, other edge]. */
function piecesFrom(bits, e) {
  const out = [];
  ALL_PIECES.forEach((p) => {
    const edges = EDGES_OF_PIECE[p];
    if (bits & p && edges & edgeBit(e)) out.push([p, Math.log2(edges ^ edgeBit(e))]);
  });
  return out;
}

/* Two headings' turns in a row may not be the same way (forbid_90_deg). */
function turnsAllowed(s, turn) { return !s || !turn || turn === -s; }

railMethods.generateRails = function () {
  const n = this.size * this.size;
  this.rail = new Uint8Array(n);
  this.station = new Int8Array(n).fill(-1);
  this.railExit = new Uint8Array(n);
  this.railStations = [];
  if (!this.towns || this.towns.length < 2) return;
  this.labelRailLand();
  const states = n * 12;
  this.railSearch = { cost: new Float64Array(states), from: new Int32Array(states), seen: new Int32Array(states), done: new Int32Array(states), round: 0, back: new Int32Array(states), queue: new Int32Array(BACK_STATES) };
  this.railApart = new Map();
  const served = new Map(), pairs = this.railPairs();
  for (let i = 0; i < Math.min(FIRST_TRIES, pairs.length) && !served.size; i++) {
    const a = pairs[i][0], b = pairs[i][1], built = this.buildRailLine(a, b);
    if (built) {
      served.set(a, built[0]);
      served.set(b, built[1]);
    }
  }
  for (let lines = 1; served.size && lines < MAX_LINES; lines++) {
    let next = this.joinPairs(served), joined = false;
    for (let j = 0; j < Math.min(JOIN_TRIES, next.length) && !joined; j++) {
      const st = this.joinRailLine(served.get(next[j][0]), next[j][1]);
      if (st >= 0) {
        served.set(next[j][1], st);
        joined = true;
      }
    }
    if (!joined) break;
  }
  /* About 4 MB of search state, not needed once the lines are laid. */
  this.railSearch = this.railLand = this.railApart = null;
};

/* Pairs of a town with a station and a town without one, nearest first. */
railMethods.joinPairs = function (served) {
  const pairs = [];
  served.forEach((st, a) => {
    this.towns.forEach((b) => {
      if (!served.has(b)) pairs.push({ a, b, d: (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y) });
    });
  });
  pairs.sort((p, q) => p.d - q.d);
  return pairs.map((p) => [p.a, p.b]);
};

/* The edges of a minimum spanning tree over the towns, shortest first:
 * the first line goes along the first that can be built. */
railMethods.railPairs = function () {
  const joined = this.towns.slice(0, 1), rest = this.towns.slice(1), pairs = [];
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
    pairs.push(best);
  }
  pairs.sort((p, q) => p.d - q.d);
  return pairs.map((p) => [p.a, p.b]);
};

railMethods.isRailInner = function (x, y) {
  return x >= EDGE_MARGIN && y >= EDGE_MARGIN && x < this.size - 1 - EDGE_MARGIN && y < this.size - 1 - EDGE_MARGIN;
};

/* A tile a station platform can go on: flat, empty land. */
railMethods.canBuildStation = function (x, y) {
  if (!this.isRailInner(x, y) || !this.isClear(x, y) || this.slope(x, y)[0] !== SLOPE_FLAT) return false;
  const t = x + y * this.size;
  return !this.road[t] && this.house[t] < 0 && !this.rail[t];
};

railMethods.nearRoad = function (x, y) {
  const r = STATION_ROAD_REACH;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (this.isInner(x + dx, y + dy) && this.road[x + dx + (y + dy) * this.size]) return true;
    }
  }
  return false;
};

/* Number the stretches of land track could cross, so a line is only
 * looked for between stations on the same one. */
railMethods.labelRailLand = function () {
  let size = this.size, label = new Int32Array(size * size).fill(-1), next = 0;
  for (let t0 = 0; t0 < label.length; t0++) {
    if (label[t0] >= 0 || !this.mayHoldTrack(t0 % size, Math.floor(t0 / size))) continue;
    const stack = [t0];
    label[t0] = next;
    while (stack.length) {
      const t = stack.pop(), x = t % size, y = (t - x) / size;
      for (let d = 0; d < 4; d++) {
        const nx = x + ROAD_DIRS[d][1], ny = y + ROAD_DIRS[d][2], nt = nx + ny * size;
        if (this.mayHoldTrack(nx, ny) && label[nt] < 0) {
          label[nt] = next;
          stack.push(nt);
        }
      }
    }
    next++;
  }
  this.railLand = label;
};

railMethods.mayHoldTrack = function (x, y) {
  return this.isRailInner(x, y) && this.isClear(x, y) && this.house[x + y * this.size] < 0;
};

/* Station sites at the edge of town, best first: near its centre, by a
 * road, with the line leaving towards `other`. A site is the platform
 * tiles from the buffer end to the end the line leaves by, and the
 * direction it leaves in (a ROAD_DIRS index). */
railMethods.stationSites = function (town, other) {
  const sites = [];
  for (let dy = -STATION_SEARCH; dy <= STATION_SEARCH; dy++) {
    for (let dx = -STATION_SEARCH; dx <= STATION_SEARCH; dx++) {
      for (let out = 0; out < 4; out++) {
        let dir = ROAD_DIRS[out], tiles = [], ok = true;
        for (let i = 0; i < PLATFORM_LENGTH && ok; i++) {
          const x = town.x + dx + dir[1] * i, y = town.y + dy + dir[2] * i;
          ok = this.canBuildStation(x, y);
          tiles.push([x, y]);
        }
        if (!ok) continue;
        const end = tiles[PLATFORM_LENGTH - 1], ex = end[0] + dir[1], ey = end[1] + dir[2];
        const et = ex + ey * this.size;
        if (this.rail[et] || this.road[et] || this.trackCost(ex, ey, (out + 2) % 4, out) < 0) continue;
        const mid = tiles[PLATFORM_LENGTH >> 1];
        if (!this.nearRoad(mid[0], mid[1])) continue;
        const ox = other.x - mid[0], oy = other.y - mid[1], len = Math.sqrt(ox * ox + oy * oy) || 1;
        const away = 1 - (dir[1] * ox + dir[2] * oy) / len;
        const score = Math.sqrt((mid[0] - town.x) * (mid[0] - town.x) + (mid[1] - town.y) * (mid[1] - town.y)) + 6 * away;
        sites.push({ tiles, out, score, land: this.railLand[ex + ey * this.size] });
      }
    }
  }
  sites.sort((a, b) => a.score - b.score);
  const good = [];
  for (let k = 0; k < sites.length && good.length < STATION_CHOICES; k++) {
    if (this.findRailPath(sites[k], null)) good.push(sites[k]);
  }
  return good;
};

/* Can a track piece joining edges `from` and `to` go on tile (x, y)?
 * Returns its cost, or -1. */
railMethods.trackCost = function (x, y, from, to) {
  if (!this.isRailInner(x, y) || !this.isClear(x, y)) return -1;
  const t = x + y * this.size;
  if (this.house[t] >= 0 || this.station[t] >= 0 || this.railExit[t]) return -1;
  const piece = PIECE_BY_EDGES[edgeBit(from) | edgeBit(to)], have = this.rail[t];
  const slope = this.slope(x, y)[0];
  if (piece !== TRACK_X && piece !== TRACK_Y) {
    if (slope !== SLOPE_FLAT || this.road[t]) return -1;
    if (!have) return COST_DIAGONAL;
    const both = have | piece;
    return both === (TRACK_UPPER | TRACK_LOWER) || both === (TRACK_LEFT | TRACK_RIGHT) ? COST_DIAGONAL + COST_RAIL_CROSSING : -1;
  }
  const edges = edgeBit(from) | edgeBit(to);
  if (!(this.roadAxesOf(x, y) & edges)) return -1;
  const cost = COST_STRAIGHT + (slope === SLOPE_FLAT ? 0 : COST_SLOPE);
  if (this.road[t]) {
    /* A level crossing: flat, the road straight across the track. */
    if (have || slope !== SLOPE_FLAT || this.roadBits[t] !== (15 ^ edges)) return -1;
    return cost + COST_LEVEL_CROSSING;
  }
  if (!have) return cost;
  return slope === SLOPE_FLAT && (have | piece) === (TRACK_X | TRACK_Y) ? cost + COST_RAIL_CROSSING : -1;
};

/* Can track get from state `start` (see findRailPath()) to the goal at
 * all? Answered from the goal's side: the states from which a goal
 * state follows, found backwards, each tile's piece checked as the
 * forward search checks it. The goal is often boxed in, by houses, by
 * water, or by the track having to arrive straight, so they are few, and
 * a line that cannot be built is known in some hundreds of states where
 * the forward search goes through all the thousands it can reach.
 * Returns false when it cannot, true when it can or when more than
 * BACK_STATES states can get to the goal, which says little. */
railMethods.mayReach = function (start, goalTile, goalDir, join) {
  const size = this.size, search = this.railSearch, back = search.back, queue = search.queue, round = search.round;
  let count = 0;
  function add(t, m, s) {
    const k = (t * 4 + m) * 3 + s + 1;
    if (back[k] === round) return true;
    if (count === BACK_STATES) return false;
    back[k] = round;
    queue[count++] = k;
    return true;
  }
  /* Goal states: about to lay the last piece before the goal tile, or
   * standing on a trunk spot with a piece that joins it. */
  if (join) {
    for (const [t, spot] of join.spots) {
      for (let m = 0; m < 4; m++) {
        for (let s = -1; s <= 1; s++) {
          for (let turn = -1; turn <= 1; turn++) {
            if (!turnsAllowed(s, turn) || !this.joinsAt(spot, (m + 2) % 4, (m + turn + 4) % 4, turn)) continue;
            if (!add(t, m, s)) return true;
            break;
          }
        }
      }
    }
  } else {
    const gx = goalTile % size, tx = gx - ROAD_DIRS[goalDir][1], ty = (goalTile - gx) / size - ROAD_DIRS[goalDir][2];
    for (let m = 0; m < 4; m++) {
      const turn = turnOf(m, goalDir);
      if (turn > 1 || this.trackCost(tx, ty, (m + 2) % 4, goalDir) < 0) continue;
      for (let s = -1; s <= 1; s++) {
        if (turnsAllowed(s, turn) && !add(tx + ty * size, m, s)) return true;
      }
    }
  }
  /* A state (t, m, s) is reached from the tile behind it, heading m - s,
   * through a piece from there into t, after any turn s may follow. */
  for (let q = 0; q < count; q++) {
    const k = queue[q];
    if (k === start) return true;
    const s = k % 3 - 1, m = Math.floor(k / 3) % 4, t = Math.floor(k / 12), x = t % size;
    const px = x - ROAD_DIRS[m][1], py = (t - x) / size - ROAD_DIRS[m][2], p = px + py * size, pm = (m - s + 4) % 4;
    if (p === goalTile || this.trackCost(px, py, (pm + 2) % 4, m) < 0) continue;
    for (let ps = -1; ps <= 1; ps++) {
      if (turnsAllowed(ps, s) && !add(p, pm, ps)) return true;
    }
  }
  return false;
};

/* Mark as seen every state the forward search would get to from
 * `start` when it cannot reach the goal: all it can, as it goes through
 * them all before giving up. For searchedTiles(), which keeps the tiles
 * a failed search got to; without a queue by cost, it takes a fraction
 * of the time. */
railMethods.floodRailStates = function (start, goalTile) {
  const size = this.size, search = this.railSearch, seen = search.seen, round = search.round, stack = [start];
  seen[start] = round;
  while (stack.length) {
    const k = stack.pop(), s = k % 3 - 1, m = Math.floor(k / 3) % 4, t = Math.floor(k / 12), x = t % size, y = (t - x) / size;
    for (let turn = -1; turn <= 1; turn++) {
      if (!turnsAllowed(s, turn)) continue;
      const e = (m + turn + 4) % 4;
      if (this.trackCost(x, y, (m + 2) % 4, e) < 0) continue;
      const nt = x + ROAD_DIRS[e][1] + (y + ROAD_DIRS[e][2]) * size, nk = (nt * 4 + e) * 3 + turn + 1;
      if (nt === goalTile || seen[nk] === round) continue;
      seen[nk] = round;
      stack.push(nk);
    }
  }
};

/* A* over (tile, direction of travel into it, last turn): from the tile
 * past station a's exit to station b's exit tile, entering it towards b's
 * buffers. Returns the tiles crossed as [tile, entry edge, exit edge], or
 * null. Without b, only checks that track can get SITE_ESCAPE tiles away
 * from a, so a site boxed in is not searched from again and again.
 * Track pieces are the same either way along, so this also tells whether
 * a line could get to b. A turn is -1, 0 or 1 quarter; after turning one way the next tile
 * may only go straight or turn back, so the heading never changes by more
 * than 45 degrees a tile. With `join` (from railTrunk()) instead of b, the
 * path ends on a tile where its last piece makes a junction. */
railMethods.findRailPath = function (a, b, join) {
  const size = this.size, search = this.railSearch, round = ++search.round;
  const cost = search.cost, from = search.from, seen = search.seen, done = search.done;
  const aEnd = a.tiles[a.tiles.length - 1], bEnd = b ? b.tiles[b.tiles.length - 1] : join ? join.toward : aEnd;
  let goalTile = b ? bEnd[0] + bEnd[1] * size : -1, goalDir = b ? (b.out + 2) % 4 : -1;
  const aim = b || join;
  let sx = aEnd[0] + ROAD_DIRS[a.out][1], sy = aEnd[1] + ROAD_DIRS[a.out][2], expanded = 0;
  function key(t, m, s) { return (t * 4 + m) * 3 + s + 1; }
  let heap = new Heap(), start = key(sx + sy * size, a.out, 0), goal = -1;
  if (aim && !this.mayReach(start, goalTile, goalDir, join)) {
    this.floodRailStates(start, goalTile);
    return null;
  }
  cost[start] = 0;
  seen[start] = round;
  heap.push(0, start);
  while (heap.size) {
    const k = heap.pop(), s = k % 3 - 1, m = Math.floor(k / 3) % 4, t = Math.floor(k / 12);
    if (done[k] === round) continue;
    done[k] = round;
    if (!aim && ++expanded > SITE_ESCAPE_STATES) return null;
    const x = t % size, y = (t - x) / size, spot = join && join.spots.get(t);
    for (let turn = -1; turn <= 1; turn++) {
      if (!turnsAllowed(s, turn)) continue;
      const e = (m + turn + 4) % 4;
      if (spot && this.joinsAt(spot, (m + 2) % 4, e, turn)) {
        goal = k;
        goalDir = e;
        heap.clear();
        break;
      }
      let c = this.trackCost(x, y, (m + 2) % 4, e);
      if (c < 0) continue;
      if ((s === 0) !== (turn === 0)) c += COST_HEADING;
      const nx = x + ROAD_DIRS[e][1], ny = y + ROAD_DIRS[e][2], nt = nx + ny * size;
      if (!aim && Math.abs(nx - sx) + Math.abs(ny - sy) >= SITE_ESCAPE) return [];
      if (nt === goalTile) {
        if (e === goalDir) { goal = k; heap.clear(); break; }
        continue;
      }
      const nk = key(nt, e, turn), nc = cost[k] + c;
      if (seen[nk] === round && nc >= cost[nk]) continue;
      seen[nk] = round;
      cost[nk] = nc;
      from[nk] = k;
      heap.push(aim ? nc + (Math.abs(nx - bEnd[0]) + Math.abs(ny - bEnd[1])) * COST_DIAGONAL : nc, nk);
    }
  }
  if (goal < 0) return null;
  const path = [];
  for (let q = goal; q >= 0; q = q === start ? -1 : from[q]) path.unshift(q);
  const out = [];
  for (let i = 0; i < path.length; i++) {
    const mi = Math.floor(path[i] / 3) % 4, next = i + 1 < path.length ? Math.floor(path[i + 1] / 3) % 4 : goalDir;
    out.push([Math.floor(path[i] / 12), (mi + 2) % 4, next]);
  }
  return out;
};

/* The tile just past a station's exit, where its line starts. */
railMethods.siteExit = function (site) {
  const end = site.tiles[site.tiles.length - 1], dir = ROAD_DIRS[site.out];
  return end[0] + dir[1] + (end[1] + dir[2]) * this.size;
};

/* The tiles the last search got to. */
railMethods.searchedTiles = function () {
  const search = this.railSearch, reached = new Uint8Array(this.size * this.size);
  for (let k = 0; k < search.seen.length; k++) {
    if (search.seen[k] === search.round) reached[Math.floor(k / 12)] = 1;
  }
  return reached;
};

/* Lay a line between towns a and b, trying station sites best first.
 * When a search fails, the tiles it got to are kept: no other pair of
 * sites with only one end among them is searched. Returns the two
 * stations' indices, or null. */
railMethods.buildRailLine = function (ta, tb) {
  const sa = this.stationSites(ta, tb), sb = this.stationSites(tb, ta), pairs = [], apart = [];
  sa.forEach((p) => { sb.forEach((q) => { pairs.push([p, q]); }); });
  pairs.sort((p, q) => p[0].score + p[1].score - q[0].score - q[1].score);
  for (let i = 0; i < Math.min(STATION_TRIES, pairs.length); i++) {
    const a = pairs[i][0], b = pairs[i][1];
    if (a.land !== b.land) continue;
    const ea = this.siteExit(a), eb = this.siteExit(b);
    if (apart.some((r) => r[ea] !== r[eb])) continue;
    if (a.tiles.some((p) => b.tiles.some((q) => p[0] === q[0] && p[1] === q[1]))) continue;
    this.markStation(a, true);
    this.markStation(b, true);
    const path = this.findRailPath(a, b);
    if (path && this.layTrack(path, -1)) return [this.addStation(a, ta), this.addStation(b, tb)];
    this.markStation(a, false);
    this.markStation(b, false);
    if (!path) apart.push(this.searchedTiles());
  }
  return null;
};

/* Lay a line from a new station in town tb to a junction near station
 * `st`. Returns the new station's index, or -1. The tiles a failed search
 * got to are kept for the station, as in buildRailLine(): no site among
 * them is searched from again. */
railMethods.joinRailLine = function (st, tb) {
  const home = this.railStations[st], join = this.railTrunk(home);
  if (!join.spots.size) return -1;
  if (!this.railApart.has(st)) this.railApart.set(st, []);
  const apart = this.railApart.get(st);
  const land = this.railLand[home.exit];
  const sites = this.stationSites(tb, home.town);
  for (const site of sites) {
    const exit = this.siteExit(site);
    if (site.land !== land || apart.some((r) => r[exit])) continue;
    this.markStation(site, true);
    const path = this.findRailPath(site, null, join);
    if (path && this.layTrack(path, path[path.length - 1][0])) return this.addStation(site, tb);
    this.markStation(site, false);
    if (!path) apart.push(this.searchedTiles());
  }
  return -1;
};

/* Where a line may join the track leaving station `home`: tiles within
 * TRUNK_LENGTH of its exit holding one piece of plain track on flat land.
 * Per tile, the edge towards the station, the piece's other edge, and the
 * turn a train makes on the tile before it, going towards the station. */
railMethods.railTrunk = function (home) {
  const size = this.size, spots = new Map(), queue = [[home.exit, home.out, 0, 0]];
  for (let q = 0; q < queue.length; q++) {
    const t = queue[q][0], m = queue[q][1], depth = queue[q][2], back = queue[q][3];
    if (this.station[t] >= 0) continue;
    const x = t % size, y = (t - x) / size, inEdge = (m + 2) % 4, pieces = piecesFrom(this.rail[t], inEdge);
    if (depth > 0 && pieces.length === 1 && this.rail[t] === pieces[0][0] && !this.road[t] && !this.railExit[t] &&
        this.slope(x, y)[0] === SLOPE_FLAT) {
      spots.set(t, { toward: inEdge, other: pieces[0][1], back });
    }
    if (depth >= TRUNK_LENGTH) continue;
    pieces.forEach((p) => {
      const e = p[1], nx = x + ROAD_DIRS[e][1], ny = y + ROAD_DIRS[e][2];
      queue.push([nx + ny * size, e, depth + 1, turnOf((e + 2) % 4, inEdge)]);
    });
  }
  const hx = home.exit % size;
  return { spots, toward: [hx, (home.exit - hx) / size] };
};

/* Can a piece from edge `from` to edge e, made with the given turn, join
 * the track at a trunk spot? It must leave towards the station and not
 * make the next tile turn the same way again. */
railMethods.joinsAt = function (spot, from, e, turn) {
  return e === spot.toward && from !== spot.other && turnsAllowed(spot.back, turn);
};

/* Record the station of a town built on a site; returns its index. Its
 * exit tile gets a one-way path signal for trains leaving. */
railMethods.addStation = function (site, town) {
  const exit = this.siteExit(site);
  const piece = piecesFrom(this.rail[exit], (site.out + 2) % 4)[0];
  this.railExit[exit] = 1;
  this.railStations.push({ tiles: site.tiles, out: site.out, exit, town, signal: { tile: exit, piece: piece[0], edge: piece[1] } });
  return this.railStations.length - 1;
};

/* Platforms along the station's axis, with the building in the middle. */
railMethods.markStation = function (site, on) {
  const axisY = site.out % 2 === 0, size = this.size;
  site.tiles.forEach((p, i) => {
    const t = p[0] + p[1] * size;
    this.station[t] = on ? (axisY ? 1 : 0) + (i === PLATFORM_LENGTH >> 1 ? 2 : 0) : -1;
    this.rail[t] = on ? (axisY ? TRACK_Y : TRACK_X) : 0;
  });
};

/* Put the path's pieces on the map; false if it crosses itself badly.
 * Only tile `junction` may end up with a junction of pieces. */
railMethods.layTrack = function (path, junction) {
  const pieces = {};
  for (const [t, from, to] of path) {
    const piece = PIECE_BY_EDGES[edgeBit(from) | edgeBit(to)];
    if (pieces[t] & piece) return false;
    pieces[t] = (pieces[t] || 0) | piece;
  }
  for (const tile in pieces) {
    const both = this.rail[tile] | pieces[tile];
    if (!TRACK_SPRITE[both] && +tile !== junction) return false;
  }
  for (const tile in pieces) this.rail[tile] |= pieces[tile];
  return true;
};

/* The trips a train can make from station i without reversing on the
 * way, found as YAPF would by following the track (forbid_90_deg) until
 * it runs into another station's platform. Each is the station it goes
 * to and the pieces it runs over, as [tile, piece, entry edge, exit edge],
 * from the buffers of i to the buffers of the other station. */
railMethods.railTrips = function (i) {
  const size = this.size, home = this.railStations[i], trips = [];
  const start = [home.exit, home.out, 0, null], queue = [start], seen = new Set();
  const platform = function (st, inbound) {
    return st.tiles.map((p) => {
      const t = p[0] + p[1] * size;
      return inbound ? [t, this.rail[t], st.out, (st.out + 2) % 4] : [t, this.rail[t], (st.out + 2) % 4, st.out];
    });
  }.bind(this);
  for (let q = 0; q < queue.length; q++) {
    const node = queue[q], t = node[0], m = node[1], s = node[2], x = t % size, y = (t - x) / size;
    piecesFrom(this.rail[t], (m + 2) % 4).forEach((p) => {
      const e = p[1], turn = turnOf(m, e), nx = x + ROAD_DIRS[e][1], ny = y + ROAD_DIRS[e][2], nt = nx + ny * size;
      if (!turnsAllowed(s, turn)) return;
      const step = [nt, e, turn, node, p[0]];
      if (this.station[nt] < 0) {
        const key = (nt * 4 + e) * 3 + turn + 1;
        if (!seen.has(key)) {
          seen.add(key);
          queue.push(step);
        }
        return;
      }
      this.railStations.forEach((st, j) => {
        const end = st.tiles[st.tiles.length - 1];
        if (end[0] + end[1] * size !== nt || (st.out + 2) % 4 !== e) return;
        const pieces = [];
        for (let n = step; n[3]; n = n[3]) {
          const prev = n[3];
          pieces.unshift([prev[0], n[4], (prev[1] + 2) % 4, n[1]]);
        }
        trips.push({ to: j, pieces: platform(home, false).concat(pieces, platform(st, true).reverse()) });
      });
    });
  }
  return trips;
};

/* A trip's route as world points: the middle of the first entry edge,
 * then the middle of every exit edge. */
railMethods.tripPoints = function (pieces) {
  const size = this.size, points = [];
  pieces.forEach((e, j) => {
    const x = e[0] % size, y = (e[0] - x) / size;
    if (j === 0) points.push([x * 16 + EDGE_MIDDLE[e[2]][0], y * 16 + EDGE_MIDDLE[e[2]][1]]);
    points.push([x * 16 + EDGE_MIDDLE[e[3]][0], y * 16 + EDGE_MIDDLE[e[3]][1]]);
  });
  return points;
};

/* A signal's sprite as [atlas, sx, sy, w, h, left, top], like ground
 * sprites, at its place in DrawSingleSignal(). */
railMethods.signalSprite = function (signal, green) {
  const look = SIGNAL_OF_PIECE[signal.piece][signal.edge], pos = SIGNAL_POSITIONS[look[1]];
  const tx = signal.tile % this.size, ty = (signal.tile - tx) / this.size;
  const wx = tx * 16 + pos[0], wy = ty * 16 + pos[1], z = this.pixelZ(wx, wy);
  const s = SIGNAL_SPRITES[SIGNAL_PATH_ONEWAY + look[0] * 2 + (green ? 1 : 0)];
  return [ATLAS_RAIL, s[0], s[1], s[2], s[3], (wy - wx) * 2 + s[4], wx + wy - z + s[5]];
};

/* The ground sprite of a rail tile (see World.groundSprite), or null. */
railMethods.railGroundSprite = function (x, y, slope, u, v) {
  const t = x + y * this.size, bits = this.rail[t];
  if (!bits) return null;
  if (this.road[t]) return railSprite(SPR_CROSSING_OFF_X_RAIL + (bits === TRACK_Y ? 1 : 0) + (this.paved[t] ? 4 : 0), u, v);
  if (slope !== SLOPE_FLAT) return railSprite(TRACK_SLOPED_SPRITE[slope], u, v);
  if (TRACK_SPRITE[bits]) return railSprite(TRACK_SPRITE[bits], u, v);
  let offset = 0;
  while (offset < 4 && bits & TRACK_BIT_3WAY[offset]) offset++;
  return railSprite(SPR_RAIL_TRACK_BASE + offset, u, v);
};

/* The track pieces drawn over a junction's ground sprite. */
railMethods.railJunctionSprites = function (x, y, u, v) {
  const bits = this.rail[x + y * this.size];
  if (!bits || TRACK_SPRITE[bits] || this.road[x + y * this.size]) return [];
  return SINGLE_SPRITES.filter((p) => bits & p[0]).map((p) => railSprite(p[1], u, v));
};

function stationSprite(x, y, z, part) {
  const wx = x * 16 + part[0], wy = y * 16 + part[1];
  return railSprite(part[2], (wy - wx) * 2, wx + wy - z * 8);
}

/* The platform and building behind the track of a station tile. */
railMethods.stationRearSprites = function (x, y, z) {
  const gfx = this.station[x + y * this.size];
  return gfx < 0 ? [] : [stationSprite(x, y, z, STATION_LAYOUTS[gfx].rear)];
};

/* The platforms in front of the track of the station tiles just behind
 * tile (x, y). They are drawn with this tile, as they sit at the edge
 * towards it, so a train standing at a platform passes behind it. */
railMethods.stationFrontSprites = function (x, y) {
  const out = [];
  [[x - 1, y, 1], [x, y - 1, 0]].forEach((n) => {
    if (!this.isInner(n[0], n[1])) return;
    const gfx = this.station[n[0] + n[1] * this.size];
    if (gfx >= 0 && gfx % 2 === n[2]) out.push(stationSprite(n[0], n[1], this.tileHeight(n[0], n[1]), STATION_LAYOUTS[gfx].front));
  });
  return out;
};
