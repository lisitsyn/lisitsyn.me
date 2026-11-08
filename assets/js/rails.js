/*
 * Railway lines between towns, with stations and level crossings
 * (rail_cmd.cpp, station_cmd.cpp, road_cmd.cpp).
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
import { ROAD_DIRS } from "./towns.js";

export var railMethods = {};

/* A company has joined the nearest towns by rail the way a player would:
 * a terminus station of PLATFORM_LENGTH tiles at the edge of each town,
 * and one line of track between them, laid by A* over track pieces. As in
 * OpenTTD a tile holds a piece joining two of its edges, so the line runs
 * straight along an axis, or diagonally as a staircase of corner pieces,
 * turning by at most 45 degrees a tile (forbid_90_deg). Straight track
 * climbs inclined slopes; corner pieces need flat land, as foundations are
 * not drawn. A line crosses a road on a level crossing, and another line
 * at right angles. */
var MAX_LINES = 3;
var PLATFORM_LENGTH = 3;
var STATION_SEARCH = 9;            // tiles from the town centre
var STATION_ROAD_REACH = 2;        // a road this close, so the town uses it
var STATION_CHOICES = 5;           // sites tried per town
var STATION_TRIES = 12;            // pairs of sites tried per line
var SITE_ESCAPE = 8;               // tiles track must get away from a site
var SITE_ESCAPE_STATES = 4000;     // search states that may take
var EDGE_MARGIN = 2;
var COST_STRAIGHT = 1, COST_DIAGONAL = 0.75, COST_HEADING = 1, COST_SLOPE = 1;
var COST_LEVEL_CROSSING = 5, COST_RAIL_CROSSING = 4;

/* track_type.h TrackBits. */
export var TRACK_X = 1, TRACK_Y = 2, TRACK_UPPER = 4, TRACK_LOWER = 8, TRACK_LEFT = 16, TRACK_RIGHT = 32;

/* The track piece joining two tile edges, by the edges as a bit set
 * (edges NW, SW, SE, NE are bits 0-3, as in ROAD_DIRS). */
var PIECE_BY_EDGES = {};
PIECE_BY_EDGES[2 | 8] = TRACK_X;
PIECE_BY_EDGES[1 | 4] = TRACK_Y;
PIECE_BY_EDGES[8 | 1] = TRACK_UPPER;
PIECE_BY_EDGES[2 | 4] = TRACK_LOWER;
PIECE_BY_EDGES[1 | 2] = TRACK_LEFT;
PIECE_BY_EDGES[8 | 4] = TRACK_RIGHT;

/* World position of each edge's middle within a tile, in ROAD_DIRS order. */
var EDGE_MIDDLE = [[8, 0], [16, 8], [8, 16], [0, 8]];

/* DrawTrackBits(): the combined track and grass sprite for the track bits
 * of a flat tile, and _track_sloped_sprites for straight track on a slope. */
var SPR_RAIL_TRACK_Y = 1011;
var TRACK_SPRITE = {};
TRACK_SPRITE[TRACK_Y] = SPR_RAIL_TRACK_Y;
TRACK_SPRITE[TRACK_X] = SPR_RAIL_TRACK_Y + 1;
TRACK_SPRITE[TRACK_UPPER] = SPR_RAIL_TRACK_Y + 2;
TRACK_SPRITE[TRACK_LOWER] = SPR_RAIL_TRACK_Y + 3;
TRACK_SPRITE[TRACK_RIGHT] = SPR_RAIL_TRACK_Y + 4;
TRACK_SPRITE[TRACK_LEFT] = SPR_RAIL_TRACK_Y + 5;
TRACK_SPRITE[TRACK_X | TRACK_Y] = SPR_RAIL_TRACK_Y + 6;
TRACK_SPRITE[TRACK_UPPER | TRACK_LOWER] = 1035;
TRACK_SPRITE[TRACK_LEFT | TRACK_RIGHT] = 1036;
var TRACK_SLOPED_SPRITE = {};
TRACK_SLOPED_SPRITE[SLOPE_N | SLOPE_E] = SPR_RAIL_TRACK_Y + 20;
TRACK_SLOPED_SPRITE[SLOPE_S | SLOPE_E] = SPR_RAIL_TRACK_Y + 21;
TRACK_SLOPED_SPRITE[SLOPE_S | SLOPE_W] = SPR_RAIL_TRACK_Y + 22;
TRACK_SLOPED_SPRITE[SLOPE_N | SLOPE_W] = SPR_RAIL_TRACK_Y + 23;
/* SPR_CROSSING_OFF_X_RAIL + rail axis, + 4 with a paved roadside. */
var SPR_CROSSING_OFF_X_RAIL = 1370;

/* station_land.h _station_display_datas_0..3: plain platforms along X and
 * Y, and the same with the station building at the back. Per layout, the
 * sprites behind the track and in front of it as [x, y, sprite]. */
var STATION_LAYOUTS = [
  { rear: [0, 0, 1070], front: [0, 11, 1072] },
  { rear: [0, 0, 1071], front: [11, 0, 1069] },
  { rear: [0, 0, 1073], front: [0, 11, 1072] },
  { rear: [0, 0, 1074], front: [11, 0, 1069] },
];

/* Atlas cells [x, y, w, h, xoffs, yoffs] by sprite number; printed by
 * tools/build_opengfx_rail.py. */
var RAIL_SPRITES = {"1011":[0,0,64,31,-31,0],"1012":[64,0,64,31,-31,0],"1013":[128,0,64,31,-31,0],"1014":[192,0,64,31,-31,0],"1015":[256,0,64,31,-31,0],"1016":[320,0,64,31,-31,0],"1017":[384,0,64,31,-31,0],"1035":[448,0,64,31,-31,0],"1036":[0,48,64,31,-31,0],"1031":[64,48,64,39,-31,-8],"1032":[128,48,64,23,-31,0],"1033":[192,48,64,23,-31,0],"1034":[256,48,64,39,-31,-8],"1370":[320,48,64,31,-31,0],"1371":[384,48,64,31,-31,0],"1374":[448,48,64,31,-31,0],"1375":[0,96,64,31,-31,0],"1069":[64,96,42,26,-9,-6],"1070":[128,96,42,26,-31,-6],"1071":[192,96,42,26,-9,-6],"1072":[256,96,42,26,-31,-6],"1073":[320,96,42,32,-31,-12],"1074":[384,96,42,32,-9,-12]};

function railSprite(id, u, v) {
  var s = RAIL_SPRITES[id];
  return [ATLAS_RAIL, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
}

function edgeBit(d) { return 1 << d; }

/* Min-heap of [priority, value]. */
function Heap() { this.items = []; }
Heap.prototype.push = function (prio, value) {
  var h = this.items;
  h.push([prio, value]);
  for (var i = h.length - 1; i > 0;) {
    var parent = (i - 1) >> 1;
    if (h[parent][0] <= h[i][0]) break;
    var tmp = h[i]; h[i] = h[parent]; h[parent] = tmp;
    i = parent;
  }
};
Heap.prototype.pop = function () {
  var h = this.items, top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last;
    for (var i = 0; ;) {
      var l = 2 * i + 1, r = l + 1, m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      var tmp = h[i]; h[i] = h[m]; h[m] = tmp;
      i = m;
    }
  }
  return top[1];
};

railMethods.generateRails = function () {
  var n = this.size * this.size;
  this.rail = new Uint8Array(n);
  this.station = new Int8Array(n).fill(-1);
  this.railLines = [];
  if (!this.towns || this.towns.length < 2) return;
  this.labelRailLand();
  var states = n * 12;
  this.railSearch = { cost: new Float64Array(states), from: new Int32Array(states), seen: new Int32Array(states), done: new Int32Array(states), round: 0 };
  this.railPairs().slice(0, MAX_LINES).forEach(function (p) { this.buildRailLine(p[0], p[1]); }, this);
  /* About 4 MB of search state, not needed once the lines are laid. */
  this.railSearch = this.railLand = null;
};

/* The edges of a minimum spanning tree over the towns, shortest first. */
railMethods.railPairs = function () {
  var joined = this.towns.slice(0, 1), rest = this.towns.slice(1), pairs = [];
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
    pairs.push(best);
  }
  pairs.sort(function (p, q) { return p.d - q.d; });
  return pairs.map(function (p) { return [p.a, p.b]; });
};

railMethods.isRailInner = function (x, y) {
  return x >= EDGE_MARGIN && y >= EDGE_MARGIN && x < this.size - 1 - EDGE_MARGIN && y < this.size - 1 - EDGE_MARGIN;
};

/* A tile a station platform can go on: flat, empty land. */
railMethods.canBuildStation = function (x, y) {
  if (!this.isRailInner(x, y) || !this.isClear(x, y) || this.slope(x, y)[0] !== SLOPE_FLAT) return false;
  var t = x + y * this.size;
  return !this.road[t] && this.house[t] < 0 && !this.rail[t];
};

railMethods.nearRoad = function (x, y) {
  var r = STATION_ROAD_REACH;
  for (var dy = -r; dy <= r; dy++) {
    for (var dx = -r; dx <= r; dx++) {
      if (this.isInner(x + dx, y + dy) && this.road[x + dx + (y + dy) * this.size]) return true;
    }
  }
  return false;
};

/* Number the stretches of land track could cross, so a line is only
 * looked for between stations on the same one. */
railMethods.labelRailLand = function () {
  var size = this.size, label = new Int32Array(size * size).fill(-1), next = 0;
  for (var t0 = 0; t0 < label.length; t0++) {
    if (label[t0] >= 0 || !this.mayHoldTrack(t0 % size, Math.floor(t0 / size))) continue;
    var stack = [t0];
    label[t0] = next;
    while (stack.length) {
      var t = stack.pop(), x = t % size, y = (t - x) / size;
      for (var d = 0; d < 4; d++) {
        var nx = x + ROAD_DIRS[d][1], ny = y + ROAD_DIRS[d][2], nt = nx + ny * size;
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
  var sites = [];
  for (var dy = -STATION_SEARCH; dy <= STATION_SEARCH; dy++) {
    for (var dx = -STATION_SEARCH; dx <= STATION_SEARCH; dx++) {
      for (var out = 0; out < 4; out++) {
        var dir = ROAD_DIRS[out], tiles = [], ok = true;
        for (var i = 0; i < PLATFORM_LENGTH && ok; i++) {
          var x = town.x + dx + dir[1] * i, y = town.y + dy + dir[2] * i;
          ok = this.canBuildStation(x, y);
          tiles.push([x, y]);
        }
        if (!ok) continue;
        var end = tiles[PLATFORM_LENGTH - 1], ex = end[0] + dir[1], ey = end[1] + dir[2];
        if (this.trackCost(ex, ey, (out + 2) % 4, out) < 0) continue;
        var mid = tiles[PLATFORM_LENGTH >> 1];
        if (!this.nearRoad(mid[0], mid[1])) continue;
        var ox = other.x - mid[0], oy = other.y - mid[1], len = Math.sqrt(ox * ox + oy * oy) || 1;
        var away = 1 - (dir[1] * ox + dir[2] * oy) / len;
        var score = Math.sqrt((mid[0] - town.x) * (mid[0] - town.x) + (mid[1] - town.y) * (mid[1] - town.y)) + 6 * away;
        sites.push({ tiles: tiles, out: out, score: score, land: this.railLand[ex + ey * this.size] });
      }
    }
  }
  sites.sort(function (a, b) { return a.score - b.score; });
  var good = [];
  for (var k = 0; k < sites.length && good.length < STATION_CHOICES; k++) {
    if (this.findRailPath(sites[k], null)) good.push(sites[k]);
  }
  return good;
};

/* Can a track piece joining edges `from` and `to` go on tile (x, y)?
 * Returns its cost, or -1. */
railMethods.trackCost = function (x, y, from, to) {
  if (!this.isRailInner(x, y) || !this.isClear(x, y)) return -1;
  var t = x + y * this.size;
  if (this.house[t] >= 0 || this.station[t] >= 0) return -1;
  var piece = PIECE_BY_EDGES[edgeBit(from) | edgeBit(to)], have = this.rail[t];
  var slope = this.slope(x, y)[0];
  if (piece !== TRACK_X && piece !== TRACK_Y) {
    if (slope !== SLOPE_FLAT || this.road[t]) return -1;
    if (!have) return COST_DIAGONAL;
    var both = have | piece;
    return both === (TRACK_UPPER | TRACK_LOWER) || both === (TRACK_LEFT | TRACK_RIGHT) ? COST_DIAGONAL + COST_RAIL_CROSSING : -1;
  }
  var edges = edgeBit(from) | edgeBit(to);
  if (!(this.roadAxesOf(x, y) & edges)) return -1;
  var cost = COST_STRAIGHT + (slope === SLOPE_FLAT ? 0 : COST_SLOPE);
  if (this.road[t]) {
    /* A level crossing: flat, the road straight across the track. */
    if (have || slope !== SLOPE_FLAT || this.roadBits[t] !== (15 ^ edges)) return -1;
    return cost + COST_LEVEL_CROSSING;
  }
  if (!have) return cost;
  return slope === SLOPE_FLAT && (have | piece) === (TRACK_X | TRACK_Y) ? cost + COST_RAIL_CROSSING : -1;
};

/* A* over (tile, direction of travel into it, last turn): from the tile
 * past station a's exit to station b's exit tile, entering it towards b's
 * buffers. Returns the tiles crossed as [tile, entry edge, exit edge], or
 * null. Without b, only checks that track can get SITE_ESCAPE tiles away
 * from a, so a site boxed in is not searched from again and again.
 * Track pieces are the same either way along, so this also tells whether
 * a line could get to b. A turn is -1, 0 or 1 quarter; after turning one way the next tile
 * may only go straight or turn back, so the heading never changes by more
 * than 45 degrees a tile. */
railMethods.findRailPath = function (a, b) {
  var size = this.size, search = this.railSearch, round = ++search.round;
  var cost = search.cost, from = search.from, seen = search.seen, done = search.done;
  var aEnd = a.tiles[a.tiles.length - 1], bEnd = b ? b.tiles[b.tiles.length - 1] : aEnd;
  var goalTile = b ? bEnd[0] + bEnd[1] * size : -1, goalDir = b ? (b.out + 2) % 4 : -1;
  var sx = aEnd[0] + ROAD_DIRS[a.out][1], sy = aEnd[1] + ROAD_DIRS[a.out][2], expanded = 0;
  function key(t, m, s) { return (t * 4 + m) * 3 + s + 1; }
  var heap = new Heap(), start = key(sx + sy * size, a.out, 0), goal = -1;
  cost[start] = 0;
  seen[start] = round;
  heap.push(0, start);
  while (heap.items.length) {
    var k = heap.pop(), s = k % 3 - 1, m = Math.floor(k / 3) % 4, t = Math.floor(k / 12);
    if (done[k] === round) continue;
    done[k] = round;
    if (!b && ++expanded > SITE_ESCAPE_STATES) return null;
    var x = t % size, y = (t - x) / size;
    for (var turn = -1; turn <= 1; turn++) {
      if (s && turn && turn !== -s) continue;
      var e = (m + turn + 4) % 4, c = this.trackCost(x, y, (m + 2) % 4, e);
      if (c < 0) continue;
      if ((s === 0) !== (turn === 0)) c += COST_HEADING;
      var nx = x + ROAD_DIRS[e][1], ny = y + ROAD_DIRS[e][2], nt = nx + ny * size;
      if (!b && Math.abs(nx - sx) + Math.abs(ny - sy) >= SITE_ESCAPE) return [];
      if (nt === goalTile) {
        if (e === goalDir) { goal = k; heap.items.length = 0; break; }
        continue;
      }
      var nk = key(nt, e, turn), nc = cost[k] + c;
      if (seen[nk] === round && nc >= cost[nk]) continue;
      seen[nk] = round;
      cost[nk] = nc;
      from[nk] = k;
      heap.push(b ? nc + (Math.abs(nx - bEnd[0]) + Math.abs(ny - bEnd[1])) * COST_DIAGONAL : nc, nk);
    }
  }
  if (goal < 0) return null;
  var path = [];
  for (var q = goal; q >= 0; q = q === start ? -1 : from[q]) path.unshift(q);
  var out = [];
  for (var i = 0; i < path.length; i++) {
    var mi = Math.floor(path[i] / 3) % 4, next = i + 1 < path.length ? Math.floor(path[i + 1] / 3) % 4 : goalDir;
    out.push([Math.floor(path[i] / 12), (mi + 2) % 4, next]);
  }
  return out;
};

/* The tile just past a station's exit, where its line starts. */
railMethods.siteExit = function (site) {
  var end = site.tiles[site.tiles.length - 1], dir = ROAD_DIRS[site.out];
  return end[0] + dir[1] + (end[1] + dir[2]) * this.size;
};

/* The tiles the last search got to. */
railMethods.searchedTiles = function () {
  var search = this.railSearch, reached = new Uint8Array(this.size * this.size);
  for (var k = 0; k < search.seen.length; k++) {
    if (search.seen[k] === search.round) reached[Math.floor(k / 12)] = 1;
  }
  return reached;
};

/* Lay a line between towns a and b, trying station sites best first.
 * When a search fails, the tiles it got to are kept: no other pair of
 * sites with only one end among them is searched. */
railMethods.buildRailLine = function (ta, tb) {
  var sa = this.stationSites(ta, tb), sb = this.stationSites(tb, ta), pairs = [], apart = [];
  sa.forEach(function (p) { sb.forEach(function (q) { pairs.push([p, q]); }); });
  pairs.sort(function (p, q) { return p[0].score + p[1].score - q[0].score - q[1].score; });
  for (var i = 0; i < Math.min(STATION_TRIES, pairs.length); i++) {
    var a = pairs[i][0], b = pairs[i][1];
    if (a.land !== b.land) continue;
    var ea = this.siteExit(a), eb = this.siteExit(b);
    if (apart.some(function (r) { return r[ea] !== r[eb]; })) continue;
    if (a.tiles.some(function (p) { return b.tiles.some(function (q) { return p[0] === q[0] && p[1] === q[1]; }); })) continue;
    this.markStation(a, true);
    this.markStation(b, true);
    var path = this.findRailPath(a, b);
    if (path && this.layTrack(path)) {
      this.railLines.push(this.lineRoute(a, path, b));
      return true;
    }
    this.markStation(a, false);
    this.markStation(b, false);
    if (!path) apart.push(this.searchedTiles());
  }
  return false;
};

/* Platforms along the station's axis, with the building in the middle. */
railMethods.markStation = function (site, on) {
  var axisY = site.out % 2 === 0, size = this.size;
  site.tiles.forEach(function (p, i) {
    var t = p[0] + p[1] * size;
    this.station[t] = on ? (axisY ? 1 : 0) + (i === PLATFORM_LENGTH >> 1 ? 2 : 0) : -1;
    this.rail[t] = on ? (axisY ? TRACK_Y : TRACK_X) : 0;
  }, this);
};

/* Put the path's pieces on the map; false if it crosses itself badly. */
railMethods.layTrack = function (path) {
  var pieces = {};
  for (var i = 0; i < path.length; i++) {
    var t = path[i][0], piece = PIECE_BY_EDGES[edgeBit(path[i][1]) | edgeBit(path[i][2])];
    if (pieces[t] & piece) return false;
    pieces[t] = (pieces[t] || 0) | piece;
  }
  for (var tile in pieces) {
    var both = this.rail[tile] | pieces[tile];
    if (!TRACK_SPRITE[both]) return false;
  }
  for (tile in pieces) this.rail[tile] |= pieces[tile];
  return true;
};

/* The route a train runs, as world points: from the buffers of station
 * a, through every tile's entry and exit edge, to the buffers of b. */
railMethods.lineRoute = function (a, path, b) {
  var size = this.size, tiles = [];
  a.tiles.forEach(function (p) { tiles.push([p[0] + p[1] * size, (a.out + 2) % 4, a.out]); });
  tiles = tiles.concat(path);
  for (var i = b.tiles.length - 1; i >= 0; i--) {
    var p = b.tiles[i];
    tiles.push([p[0] + p[1] * size, b.out, (b.out + 2) % 4]);
  }
  var points = [];
  tiles.forEach(function (e, j) {
    var x = e[0] % size, y = (e[0] - x) / size;
    if (j === 0) points.push([x * 16 + EDGE_MIDDLE[e[1]][0], y * 16 + EDGE_MIDDLE[e[1]][1]]);
    points.push([x * 16 + EDGE_MIDDLE[e[2]][0], y * 16 + EDGE_MIDDLE[e[2]][1]]);
  });
  return points;
};

/* The ground sprite of a rail tile (see World.groundSprite), or null. */
railMethods.railGroundSprite = function (x, y, slope, u, v) {
  var t = x + y * this.size, bits = this.rail[t];
  if (!bits) return null;
  if (this.road[t]) return railSprite(SPR_CROSSING_OFF_X_RAIL + (bits === TRACK_Y ? 1 : 0) + (this.paved[t] ? 4 : 0), u, v);
  return railSprite(slope === SLOPE_FLAT ? TRACK_SPRITE[bits] : TRACK_SLOPED_SPRITE[slope], u, v);
};

function stationSprite(x, y, z, part) {
  var wx = x * 16 + part[0], wy = y * 16 + part[1];
  return railSprite(part[2], (wy - wx) * 2, wx + wy - z * 8);
}

/* The platform and building behind the track of a station tile. */
railMethods.stationRearSprites = function (x, y, z) {
  var gfx = this.station[x + y * this.size];
  return gfx < 0 ? [] : [stationSprite(x, y, z, STATION_LAYOUTS[gfx].rear)];
};

/* The platforms in front of the track of the station tiles just behind
 * tile (x, y). They are drawn with this tile, as they sit at the edge
 * towards it, so a train standing at a platform passes behind it. */
railMethods.stationFrontSprites = function (x, y) {
  var out = [];
  [[x - 1, y, 1], [x, y - 1, 0]].forEach(function (n) {
    if (!this.isInner(n[0], n[1])) return;
    var gfx = this.station[n[0] + n[1] * this.size];
    if (gfx >= 0 && gfx % 2 === n[2]) out.push(stationSprite(n[0], n[1], this.tileHeight(n[0], n[1]), STATION_LAYOUTS[gfx].front));
  }, this);
  return out;
};
