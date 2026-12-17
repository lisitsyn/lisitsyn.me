/*
 * A City Airport, OpenTTD's medium-sized 6x6 airport, on levelled land a
 * short way out of a town, with a road from the town to its terminals
 * (airport_defaults.h, station_land.h, station_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_AIRPORT, GROUND_GRASS, GROUND_SEA, GROUND_SHORE } from "./map.js";

export var airportMethods = {};

/* Atlas cells [x, y, w, h, xoffs, yoffs] by sprite number; printed by
 * tools/build_opengfx_airport.py. */
var AIRPORT_SPRITES = {"2634":[0,0,64,31,-31,0],"2635":[66,0,64,31,-31,0],"2636":[132,0,64,31,-31,0],"2637":[198,0,64,31,-31,0],"2638":[264,0,64,31,-31,0],"2639":[330,0,64,31,-31,0],"2640":[396,0,64,31,-31,0],"2641":[462,0,64,31,-31,0],"2642":[0,90,64,31,-31,0],"2643":[66,90,64,31,-31,0],"2644":[132,90,64,31,-31,0],"2645":[198,90,64,31,-31,0],"2646":[264,90,64,31,-31,0],"2647":[330,90,64,31,-31,0],"2648":[396,90,64,31,-31,0],"2649":[462,90,64,31,-31,0],"2650":[0,180,66,67,-28,-38],"2651":[66,180,50,79,-24,-60],"2652":[132,180,41,62,-20,-40],"2653":[198,180,42,51,-19,-33],"2654":[264,180,64,66,-36,-39],"2655":[330,180,64,55,-4,-38],"2656":[396,180,17,16,11,-2],"2659":[462,180,17,17,-8,-9],"2660":[0,270,27,23,-9,-16],"2661":[66,270,28,20,-12,-14],"2662":[132,270,36,24,-29,-10],"2663":[198,270,33,20,-2,-4],"2664":[264,270,33,20,-31,-4],"2601":[330,270,63,90,-30,-78],"2680":[396,270,6,27,-2,-22]};

/* table/sprites.h */
var APRON = 2634, STAND = 2635, TAXI_NS_WEST = 2636, TAXI_EW_SOUTH = 2637, TAXI_XING_SOUTH = 2638;
var TAXI_XING_WEST = 2639, TAXI_NS_CTR = 2640, TAXI_XING_EAST = 2641, TAXI_NS_EAST = 2642;
var TAXI_EW_NORTH = 2643, TAXI_EW_CTR = 2644, RUNWAY_EXIT_A = 2645, RUNWAY_EXIT_B = 2646;
var RUNWAY_EXIT_C = 2647, RUNWAY_EXIT_D = 2648, RUNWAY_END = 2649;
var TERMINAL_A = 2650, TOWER = 2651, CONCOURSE = 2652, TERMINAL_B = 2653, TERMINAL_C = 2654;
var HANGAR_FRONT = 2655, HANGAR_REAR = 2656, JETWAY_1 = 2659, JETWAY_2 = 2660, JETWAY_3 = 2661;
var PASSENGER_TUNNEL = 2662, FENCE_Y = 2663, FENCE_X = 2664, TRANSMITTER = 2601, RADAR = 2680;
/* SPR_FLAT_GRASS_TILE: drawn as the terrain atlas's flat grass. */
var GRASS = -1;

/* _station_display_datas_airport entries the City Airport uses: the ground
 * sprite, the sprites drawn on the ground (TILE_SEQ_GROUND) and those
 * standing on the tile (TILE_SEQ_LINE), each as [dx, dy, sprite]. Standing
 * sprites are listed back to front. The radar turns in OpenTTD; here it
 * stays at its first frame. */
var FENCE_NW = [0, 0, FENCE_X], FENCE_NE = [0, 0, FENCE_Y], FENCE_SW = [15, 0, FENCE_Y], FENCE_SE = [0, 15, FENCE_X];
var GFX = {
  APRON: { ground: APRON },
  APRON_FENCE_NW: { ground: APRON, flat: [FENCE_NW] },
  APRON_FENCE_SW: { ground: APRON, flat: [FENCE_SW] },
  STAND: { ground: STAND },
  APRON_W: { ground: TAXI_NS_WEST },
  APRON_S: { ground: TAXI_EW_SOUTH },
  APRON_VER_CROSSING_S: { ground: TAXI_XING_SOUTH },
  APRON_HOR_CROSSING_W: { ground: TAXI_XING_WEST },
  APRON_VER_CROSSING_N: { ground: TAXI_NS_CTR },
  APRON_HOR_CROSSING_E: { ground: TAXI_XING_EAST },
  APRON_E: { ground: TAXI_NS_EAST },
  APRON_N: { ground: TAXI_EW_NORTH },
  APRON_HOR: { ground: TAXI_EW_CTR },
  APRON_N_FENCE_SW: { ground: TAXI_EW_NORTH, flat: [FENCE_SW] },
  RUNWAY_1: { ground: RUNWAY_EXIT_A, flat: [FENCE_SE] },
  RUNWAY_2: { ground: RUNWAY_EXIT_B, flat: [FENCE_SE] },
  RUNWAY_3: { ground: RUNWAY_EXIT_C, flat: [FENCE_SE] },
  RUNWAY_4: { ground: RUNWAY_EXIT_D, flat: [FENCE_SE] },
  RUNWAY_END_FENCE_SE: { ground: RUNWAY_END, flat: [FENCE_SE] },
  BUILDING_1: { ground: APRON, stand: [[0, 3, TERMINAL_C]] },
  BUILDING_2: { ground: APRON, stand: [[2, 0, TERMINAL_A]] },
  BUILDING_3: { ground: APRON, stand: [[3, 3, TERMINAL_B]] },
  TOWER_FENCE_SW: { ground: GRASS, stand: [[3, 3, TOWER], FENCE_SW] },
  ROUND_TERMINAL: { ground: APRON, stand: [[0, 1, CONCOURSE]] },
  DEPOT_SE: { ground: APRON, stand: [[0, 0, HANGAR_REAR], [14, 0, HANGAR_FRONT]] },
  STAND_1: { ground: STAND, stand: [FENCE_NW, [7, 11, JETWAY_1]] },
  STAND_PIER_NE: { ground: STAND, stand: [[2, 7, JETWAY_2]] },
  PIER_NW_NE: { ground: APRON, stand: [[3, 2, JETWAY_3]] },
  PIER: { ground: APRON, stand: [[0, 8, PASSENGER_TUNNEL]] },
  EMPTY_FENCE_NE: { ground: GRASS, flat: [FENCE_NE] },
  RADAR_GRASS_FENCE_SW: { ground: GRASS, stand: [[7, 7, RADAR], FENCE_SW] },
  RADIO_TOWER_FENCE_NE: { ground: GRASS, stand: [FENCE_NE, [7, 7, TRANSMITTER]] },
};

/* airport_defaults.h _tile_table_city_0, by row of y, then x. */
var CITY = [
  ["BUILDING_1", "APRON_FENCE_NW", "STAND_1", "APRON_FENCE_NW", "APRON_FENCE_NW", "DEPOT_SE"],
  ["BUILDING_2", "PIER", "ROUND_TERMINAL", "STAND_PIER_NE", "APRON", "APRON_FENCE_SW"],
  ["BUILDING_3", "STAND", "PIER_NW_NE", "APRON_S", "APRON_HOR", "APRON_N_FENCE_SW"],
  ["RADIO_TOWER_FENCE_NE", "APRON_W", "APRON_VER_CROSSING_S", "APRON_HOR_CROSSING_E", "APRON_N", "TOWER_FENCE_SW"],
  ["EMPTY_FENCE_NE", "APRON_S", "APRON_HOR_CROSSING_W", "APRON_VER_CROSSING_N", "APRON_E", "RADAR_GRASS_FENCE_SW"],
  ["RUNWAY_END_FENCE_SE", "RUNWAY_1", "RUNWAY_2", "RUNWAY_3", "RUNWAY_4", "RUNWAY_END_FENCE_SE"],
].map(function (row) { return row.map(function (name) { return GFX[name]; }); });
var SIZE = CITY.length;

/* Where it goes: land that needs the least levelling, AIRPORT_NEAR to
 * AIRPORT_FAR tiles from the middle of the nearest town, as a player
 * would put it out of town but in reach of its passengers. A site also
 * needs a ring of land one tile wide around it with no road or house,
 * as levelling changes that ring's slopes; and the ring's outer corners
 * at most one level from the airport, so no tile ends up too steep. Each
 * tile closer than AIRPORT_NEAR or further than AIRPORT_FAR costs like
 * NEAR_COST or FAR_COST levels of digging. The terminals face north-east
 * (towards -x), where the road comes in; each tile the town lies further
 * towards +x than that side costs BEHIND_COST, so the road does not have
 * to go round the airport. */
var AIRPORT_NEAR = 10, AIRPORT_FAR = 22, NEAR_COST = 4, FAR_COST = 1, BEHIND_COST = 1;
var EDGE_MARGIN = 3;
/* The road comes in at the north-east side, by the terminals in the first
 * ENTRANCE_ROWS rows; the middle one, by terminal A, if it can. */
var ENTRANCE_ROWS = [1, 0, 2];
/* Aircraft come in to land over the APPROACH tiles past the runway's end
 * (x, y from the airport's north tile; see TOUCHDOWN in aircraft.js), at
 * a few world units: those are kept clear of houses, roads, railways,
 * trees, factories and the Swiss roll, and no corner of them is higher
 * than the airport. They are marked APPROACH_TILE in airportTile. */
var APPROACH = [[SIZE, SIZE - 1], [SIZE + 1, SIZE - 1]];
var APPROACH_TILE = -2;

/* Pick the site, level it, claim its tiles and lay a road from its
 * entrance to the nearest town; after the towns, before the railways and
 * trees, which keep off it (isClear()). Sites are tried best first, and
 * one the road cannot reach from that town is given up. Uses no random
 * numbers, so the rest of the map is as without the airport. */
airportMethods.generateAirport = function () {
  var size = this.size;
  this.airportTile = new Int8Array(size * size).fill(-1);
  this.airport = null;
  if (!this.towns || !this.towns.length) return;
  var sites = [];
  for (var y0 = EDGE_MARGIN + 1; y0 + SIZE + 1 + EDGE_MARGIN < size; y0++) {
    for (var x0 = EDGE_MARGIN + 1; x0 + SIZE + 1 + EDGE_MARGIN < size; x0++) {
      var site = this.airportSite(x0, y0);
      if (site) sites.push(site);
    }
  }
  sites.sort(function (a, b) { return a.cost - b.cost || a.y - b.y || a.x - b.x; });
  for (var k = 0; k < sites.length; k++) {
    if (this.buildAirport(sites[k])) {
      this.airport = sites[k];
      this.setRoadBits();
      return;
    }
  }
};

/* Level the site and claim its tiles, then lay the road, which ends in a
 * bus station; without a road, put everything back and return false. */
airportMethods.buildAirport = function (site) {
  var size = this.size, x0 = site.x, y0 = site.y, i, j, t;
  var saved = [], ground = [];
  for (j = 0; j <= SIZE; j++) {
    for (i = 0; i <= SIZE; i++) {
      t = x0 + i + (y0 + j) * size;
      saved.push(this.height[t]);
      this.height[t] = site.level;
    }
  }
  for (j = 0; j < SIZE; j++) {
    for (i = 0; i < SIZE; i++) {
      t = x0 + i + (y0 + j) * size;
      ground.push(this.ground[t]);
      this.airportTile[t] = j * SIZE + i;
      this.ground[t] = GROUND_GRASS;
    }
  }
  APPROACH.forEach(function (a) { this.airportTile[x0 + a[0] + (y0 + a[1]) * size] = APPROACH_TILE; }, this);
  this.updateRoadAxes(x0, y0);
  var cx = x0 + SIZE / 2, cy = y0 + SIZE / 2, town = null, d = Infinity;
  this.towns.forEach(function (tw) {
    var e = Math.hypot(tw.x - cx, tw.y - cy);
    if (e < d) { d = e; town = tw; }
  });
  var entrance = { x: x0 - 1, y: y0 + site.entrance }, next = this.buildRoadPath(entrance, town);
  if (next) {
    t = entrance.x + entrance.y * size;
    this.road[t] = 1;
    this.paved[t] = this.inTown(entrance.x, entrance.y) ? 1 : 0;
    this.addBayStop(entrance, next, false);
    return true;
  }
  for (j = 0; j <= SIZE; j++) {
    for (i = 0; i <= SIZE; i++) this.height[x0 + i + (y0 + j) * size] = saved[j * (SIZE + 1) + i];
  }
  for (j = 0; j < SIZE; j++) {
    for (i = 0; i < SIZE; i++) {
      t = x0 + i + (y0 + j) * size;
      this.airportTile[t] = -1;
      this.ground[t] = ground[j * SIZE + i];
    }
  }
  APPROACH.forEach(function (a) { this.airportTile[x0 + a[0] + (y0 + a[1]) * size] = -1; }, this);
  this.updateRoadAxes(x0, y0);
  return false;
};

/* Levelling changes the slopes, and so the road axes, of the site and the ring around it. */
airportMethods.updateRoadAxes = function (x0, y0) {
  for (var y = y0 - 1; y <= y0 + SIZE; y++) {
    for (var x = x0 - 1; x <= x0 + SIZE; x++) this.roadAxes[x + y * this.size] = this.roadAxesOf(x, y);
  }
};

/* The site with its north tile at (x0, y0) as { x, y, level, cost,
 * entrance }, or null. The entrance is the row whose ring tile on the
 * north-east side will be flat after levelling, its outer corners level
 * with the airport, for the bus station (stops.js) where the road ends. */
airportMethods.airportSite = function (x0, y0) {
  var size = this.size, i, j, t;
  for (j = -1; j <= SIZE; j++) {
    for (i = -1; i <= SIZE; i++) {
      t = x0 + i + (y0 + j) * size;
      var g = this.ground[t];
      if (g === GROUND_SEA || g === GROUND_SHORE || this.road[t] || this.house[t] >= 0) return null;
    }
  }
  var sum = 0, approach = [];
  for (var k = 0; k < APPROACH.length; k++) {
    t = x0 + APPROACH[k][0] + (y0 + APPROACH[k][1]) * size;
    if (this.road[t] || this.house[t] >= 0) return null;
    for (j = 0; j <= 1; j++) {
      for (i = 0; i <= 1; i++) approach.push(this.tileHeight(x0 + APPROACH[k][0] + i, y0 + APPROACH[k][1] + j));
    }
  }
  for (j = 0; j <= SIZE; j++) {
    for (i = 0; i <= SIZE; i++) sum += this.tileHeight(x0 + i, y0 + j);
  }
  var level = Math.max(1, Math.round(sum / ((SIZE + 1) * (SIZE + 1)))), dig = 0;
  if (Math.max.apply(null, approach) > level) return null;
  for (j = -1; j <= SIZE + 1; j++) {
    for (i = -1; i <= SIZE + 1; i++) {
      var h = this.tileHeight(x0 + i, y0 + j);
      if (i >= 0 && j >= 0 && i <= SIZE && j <= SIZE) dig += Math.abs(h - level);
      else if (Math.abs(h - level) > 1) return null;
    }
  }
  var entrance = -1;
  for (i = 0; i < ENTRANCE_ROWS.length && entrance < 0; i++) {
    j = ENTRANCE_ROWS[i];
    if (this.tileHeight(x0 - 1, y0 + j) === level && this.tileHeight(x0 - 1, y0 + j + 1) === level) entrance = j;
  }
  if (entrance < 0) return null;
  var cx = x0 + SIZE / 2, cy = y0 + SIZE / 2, d = Infinity;
  var tx = 0;
  this.towns.forEach(function (town) {
    var e = Math.hypot(town.x - cx, town.y - cy);
    if (e < d) { d = e; tx = town.x; }
  });
  var cost = dig + NEAR_COST * Math.max(0, AIRPORT_NEAR - d) + FAR_COST * Math.max(0, d - AIRPORT_FAR)
    + BEHIND_COST * Math.max(0, tx - (x0 - 1));
  return { x: x0, y: y0, level: level, cost: cost, entrance: entrance };
};

airportMethods.isAirport = function (t) {
  return this.airportTile !== undefined && this.airportTile[t] >= 0;
};

/* Whether tile t is one of the APPROACH tiles kept clear for landing. */
airportMethods.isApproach = function (t) {
  return this.airportTile !== undefined && this.airportTile[t] === APPROACH_TILE;
};

function airportSprite(id, wx, wy, z) {
  var s = AIRPORT_SPRITES[id];
  return [ATLAS_AIRPORT, s[0], s[1], s[2], s[3], (wy - wx) * 2 + s[4], wx + wy - z * 8 + s[5]];
}

function tileGfx(w, x, y) {
  var k = w.airportTile ? w.airportTile[x + y * w.size] : -1;
  return k < 0 ? null : CITY[(k / SIZE) | 0][k % SIZE];
}

/* An airport tile's ground sprite, or null for grass (and off the airport). */
airportMethods.airportGroundSprite = function (x, y, z) {
  var gfx = tileGfx(this, x, y);
  return gfx && gfx.ground !== GRASS ? airportSprite(gfx.ground, x * 16, y * 16, z) : null;
};

/* The fences drawn on an airport tile's ground. */
airportMethods.airportFlatSprites = function (x, y, z) {
  var gfx = tileGfx(this, x, y);
  if (!gfx || !gfx.flat) return [];
  return gfx.flat.map(function (p) { return airportSprite(p[2], x * 16 + p[0], y * 16 + p[1], z); });
};

/* The buildings, fences and masts standing on an airport tile. */
airportMethods.airportSprites = function (x, y, z) {
  var gfx = tileGfx(this, x, y);
  if (!gfx || !gfx.stand) return [];
  return gfx.stand.map(function (p) { return airportSprite(p[2], x * 16 + p[0], y * 16 + p[1], z); });
};
