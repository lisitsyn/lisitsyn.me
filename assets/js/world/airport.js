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
import { AIRPORT_MODELS } from "./airportmodels.js";
import { ATLAS_AIRPORT, tileSprite } from "./map.js";
import { Survey, buildSite, byCost, levelling, makeLayout, nearestTown } from "./sites.js";
import { ON_GROUND } from "./tiles.js";

export const airportMethods = {};

/* Atlas cells [x, y, w, h, xoffs, yoffs] of the grounds by sprite number;
 * printed by tools/build_opengfx_airport.py. */
export const GROUND_SPRITES = {"2634":[0,0,64,31,-31,0],"2635":[66,0,64,31,-31,0],"2636":[132,0,64,31,-31,0],"2637":[198,0,64,31,-31,0],"2638":[264,0,64,31,-31,0],"2639":[330,0,64,31,-31,0],"2640":[396,0,64,31,-31,0],"2641":[462,0,64,31,-31,0],"2642":[0,90,64,31,-31,0],"2643":[66,90,64,31,-31,0],"2644":[132,90,64,31,-31,0],"2645":[198,90,64,31,-31,0],"2646":[264,90,64,31,-31,0],"2647":[330,90,64,31,-31,0],"2648":[396,90,64,31,-31,0],"2649":[462,90,64,31,-31,0]};

/* table/sprites.h */
const APRON = 2634, STAND = 2635, TAXI_NS_WEST = 2636, TAXI_EW_SOUTH = 2637, TAXI_XING_SOUTH = 2638;
const TAXI_XING_WEST = 2639, TAXI_NS_CTR = 2640, TAXI_XING_EAST = 2641, TAXI_NS_EAST = 2642;
const TAXI_EW_NORTH = 2643, TAXI_EW_CTR = 2644, RUNWAY_EXIT_A = 2645, RUNWAY_EXIT_B = 2646;
const RUNWAY_EXIT_C = 2647, RUNWAY_EXIT_D = 2648, RUNWAY_END = 2649;
/* SPR_FLAT_GRASS_TILE: drawn as the terrain atlas's flat grass. */
const GRASS = -1;

/* What stands on the ground is 3D models (airportmodels.js). They neither
 * turn nor move, so each is drawn once, as the map is seen, into a cell of
 * its own below ATLAS_TOP in the airport's atlas (airportAtlas() in
 * render/airport.js), and is a sprite like any other from there on.
 * PART_CELLS: the cells, as GROUND_SPRITES, by part, in shelves
 * ATLAS_WIDE across. */
export const ATLAS_WIDE = 528;
const ATLAS_TOP = 360, CELL_GAP = 2;
/* The middle of the map's tiles is a pixel right of their corners' (the
 * ground sprites' xoffs). */
export const PART_SHIFT = 1;
/* The map is seen from 30 degrees up. */
const DEPTH = 0.5, HEIGHT = Math.sqrt(3) / 2;
/* The ground, which the map has its own of, is for the window alone. */
const FIELD = "field";
export const PART_CELLS = {};
let shelf = ATLAS_TOP, along = 0, tall = 0;
AIRPORT_MODELS.types.forEach((part, type) => {
  if (part === FIELD) return;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  AIRPORT_MODELS.models[type].forEach((face) => {
    for (let i = 1; i < face.length; i += 3) {
      const u = face[i] + PART_SHIFT, v = -face[i + 1] * DEPTH - face[i + 2] * HEIGHT;
      left = Math.min(left, u);
      right = Math.max(right, u);
      top = Math.min(top, v);
      bottom = Math.max(bottom, v);
    }
  });
  left = Math.floor(left);
  top = Math.floor(top);
  const w = Math.ceil(right) - left, h = Math.ceil(bottom) - top;
  if (along + w > ATLAS_WIDE) {
    shelf += tall + CELL_GAP;
    along = tall = 0;
  }
  PART_CELLS[part] = [along, shelf, w, h, left, top];
  along += w + CELL_GAP;
  tall = Math.max(tall, h);
});
export const ATLAS_HEIGHT = shelf + tall;
/* The cells in the atlas of what has windows, as [x, y, w, h]. */
export const AIRPORT_BUILDINGS = ["terminalA", "terminalB", "terminalC", "concourse", "tower", "jetway1", "jetway2", "jetway3", "tunnel"].map((part) => PART_CELLS[part].slice(0, 4));

/* _station_display_datas_airport entries the City Airport uses: the ground
 * sprite, the parts drawn on the ground (TILE_SEQ_GROUND) and those
 * standing on the tile (TILE_SEQ_LINE), each as [dx, dy, part], back to
 * front. The buildings' and masts' places are in their models. The radar
 * turns in OpenTTD; here it stays at its first frame. */
const FENCE_NW = [0, 0, "fenceX"], FENCE_NE = [0, 0, "fenceY"], FENCE_SW = [15, 0, "fenceY"], FENCE_SE = [0, 15, "fenceX"];
const GFX = {
  APRON: { ground: APRON },
  APRON_FENCE_NW: { ground: APRON, flat: [FENCE_NW] },
  APRON_FENCE_SW: { ground: APRON, flat: [FENCE_SW] },
  APRON_FENCES: { ground: APRON, flat: [FENCE_NW, FENCE_SW] },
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
  BUILDING_1: { ground: APRON, stand: [[0, 0, "terminalC"]] },
  BUILDING_2: { ground: APRON, stand: [[0, 0, "terminalA"]] },
  BUILDING_3: { ground: APRON, stand: [[0, 0, "terminalB"]] },
  TOWER_FENCE_SW: { ground: GRASS, stand: [[0, 0, "tower"], FENCE_SW] },
  ROUND_TERMINAL: { ground: APRON, stand: [[0, 0, "concourse"]] },
  STAND_1: { ground: STAND, stand: [FENCE_NW, [0, 0, "jetway1"]] },
  STAND_PIER_NE: { ground: STAND, stand: [[0, 0, "jetway2"]] },
  PIER_NW_NE: { ground: APRON, stand: [[0, 0, "jetway3"]] },
  PIER: { ground: APRON, stand: [[0, 0, "tunnel"]] },
  EMPTY_FENCE_NE: { ground: GRASS, flat: [FENCE_NE] },
  RADAR_GRASS_FENCE_SW: { ground: GRASS, stand: [[0, 0, "radar"], FENCE_SW] },
  RADIO_TOWER_FENCE_NE: { ground: GRASS, stand: [FENCE_NE, [0, 0, "mast"]] },
};

/* airport_defaults.h _tile_table_city_0, by row of y, then x, but with apron where that has its hangar. */
const CITY = [
  ["BUILDING_1", "APRON_FENCE_NW", "STAND_1", "APRON_FENCE_NW", "APRON_FENCE_NW", "APRON_FENCES"],
  ["BUILDING_2", "PIER", "ROUND_TERMINAL", "STAND_PIER_NE", "APRON", "APRON_FENCE_SW"],
  ["BUILDING_3", "STAND", "PIER_NW_NE", "APRON_S", "APRON_HOR", "APRON_N_FENCE_SW"],
  ["RADIO_TOWER_FENCE_NE", "APRON_W", "APRON_VER_CROSSING_S", "APRON_HOR_CROSSING_E", "APRON_N", "TOWER_FENCE_SW"],
  ["EMPTY_FENCE_NE", "APRON_S", "APRON_HOR_CROSSING_W", "APRON_VER_CROSSING_N", "APRON_E", "RADAR_GRASS_FENCE_SW"],
  ["RUNWAY_END_FENCE_SE", "RUNWAY_1", "RUNWAY_2", "RUNWAY_3", "RUNWAY_4", "RUNWAY_END_FENCE_SE"],
].map((row) => row.map((name) => GFX[name]));
const SIZE = CITY.length;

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
const AIRPORT_NEAR = 10, AIRPORT_FAR = 22, NEAR_COST = 4, FAR_COST = 1, BEHIND_COST = 1;
const EDGE_MARGIN = 3;
/* The road comes in at the north-east side, by the terminals in the first
 * ENTRANCE_ROWS rows; the middle one, by terminal A, if it can. */
const ENTRANCE_ROWS = [1, 0, 2];
/* Aircraft come in to land over the APPROACH tiles past the runway's end
 * (x, y from the airport's north tile; see TOUCHDOWN in aircraft.js), at
 * a few world units: those are kept clear of houses, roads, railways,
 * trees, factories and the Swiss roll, and no corner of them is higher
 * than the airport. They are marked APPROACH_TILE in airportTile. */
const APPROACH = [[SIZE, SIZE - 1], [SIZE + 1, SIZE - 1]];
const APPROACH_TILE = -2;

/* The airport's tiles, marked in airportTile by their place in CITY. */
const LAYOUT = makeLayout(Array.from({ length: SIZE * SIZE }, (_, k) => [k % SIZE, (k / SIZE) | 0, k]), true);

/* Pick the site, level it, claim its tiles and lay a road from its
 * entrance to the nearest town; after the towns, before the railways and
 * trees, which keep off it (isClear()). Sites are tried best first, and
 * one the road cannot reach from that town is given up. Uses no random
 * numbers, so the rest of the map is as without the airport. */
airportMethods.generateAirport = function () {
  const size = this.size;
  this.airportTile = new Int8Array(size * size).fill(-1);
  this.airport = null;
  if (!this.towns || !this.towns.length) return;
  const sites = [], survey = new Survey(this);
  for (let y0 = EDGE_MARGIN + 1; y0 + SIZE + 1 + EDGE_MARGIN < size; y0++) {
    for (let x0 = EDGE_MARGIN + 1; x0 + SIZE + 1 + EDGE_MARGIN < size; x0++) {
      const site = this.airportSite(x0, y0, survey);
      if (site) sites.push(site);
    }
  }
  sites.sort(byCost);
  for (const site of sites) {
    const { town } = nearestTown(this, site.x + SIZE / 2, site.y + SIZE / 2);
    if (survey.mayReach(site, LAYOUT, town) && this.buildAirport(site, town)) {
      this.airport = site;
      this.setRoadBits();
      return;
    }
  }
};

/* Level the site and claim its tiles, then lay the road, which ends in a
 * bus station; without a road, put everything back and return false. */
airportMethods.buildAirport = function (site, town) {
  const markApproach = (mark) => {
    for (const [dx, dy] of APPROACH) this.airportTile[site.x + dx + (site.y + dy) * this.size] = mark;
  };
  markApproach(APPROACH_TILE);
  if (buildSite(this, site, LAYOUT, this.airportTile, { x: site.x - 1, y: site.y + site.entrance }, town, false)) return true;
  markApproach(-1);
  return false;
};

/* The site with its north tile at (x0, y0) as { x, y, level, cost,
 * entrance }, or null. The entrance is the row whose ring tile on the
 * north-east side will be flat after levelling, its outer corners level
 * with the airport, for the bus station (stops.js) where the road ends.
 * survey: the land as it is now (sites.js). */
airportMethods.airportSite = function (x0, y0, survey) {
  if (survey.taken.any(x0 - 1, y0 - 1, x0 + SIZE, y0 + SIZE)) return null;
  const approach = [];
  for (const [dx, dy] of APPROACH) {
    const t = x0 + dx + (y0 + dy) * this.size;
    if (this.road[t] || this.house[t] >= 0) return null;
    for (let j = 0; j <= 1; j++) {
      for (let i = 0; i <= 1; i++) approach.push(this.tileHeight(x0 + dx + i, y0 + dy + j));
    }
  }
  const levelled = levelling(this, x0, y0, SIZE, SIZE);
  if (!levelled || Math.max(...approach) > levelled.level) return null;
  const { level, dig } = levelled;
  const entrance = ENTRANCE_ROWS.find((j) => this.tileHeight(x0 - 1, y0 + j) === level && this.tileHeight(x0 - 1, y0 + j + 1) === level);
  if (entrance === undefined) return null;
  const { town, d } = nearestTown(this, x0 + SIZE / 2, y0 + SIZE / 2);
  const cost = dig + NEAR_COST * Math.max(0, AIRPORT_NEAR - d) + FAR_COST * Math.max(0, d - AIRPORT_FAR)
    + BEHIND_COST * Math.max(0, town.x - (x0 - 1));
  return { x: x0, y: y0, level, cost, entrance };
};

airportMethods.isAirport = function (t) {
  return this.airportTile !== undefined && this.airportTile[t] >= 0;
};

/* Whether tile t is one of the APPROACH tiles kept clear for landing. */
airportMethods.isApproach = function (t) {
  return this.airportTile !== undefined && this.airportTile[t] === APPROACH_TILE;
};

function partSprite(p, x, y, z) { return tileSprite(ATLAS_AIRPORT, PART_CELLS[p[2]], x, y, z * 8, p[0], p[1]); }

function tileGfx(w, x, y) {
  const k = w.airportTile ? w.airportTile[x + y * w.size] : -1;
  return k < 0 ? null : CITY[(k / SIZE) | 0][k % SIZE];
}

/* The number of an airport tile's ground (GROUND_SPRITES), or null for grass
 * (and off the airport). */
airportMethods.airportGround = function (x, y) {
  const gfx = tileGfx(this, x, y);
  return gfx && gfx.ground !== GRASS ? gfx.ground : null;
};

/* An airport tile's ground sprite, or null for grass (and off the airport). */
airportMethods.airportGroundSprite = function (x, y, z) {
  const gfx = tileGfx(this, x, y);
  return gfx && gfx.ground !== GRASS ? tileSprite(ATLAS_AIRPORT, GROUND_SPRITES[gfx.ground], x, y, z * 8) : null;
};

/* The fences drawn on an airport tile's ground. */
airportMethods.airportFlatSprites = function (x, y, z) {
  const gfx = tileGfx(this, x, y);
  if (!gfx || !gfx.flat) return [];
  return gfx.flat.map((p) => {
    const e = partSprite(p, x, y, z);
    e.push(ON_GROUND);
    return e;
  });
};

/* The buildings, fences and masts (3D models' pictures) standing on an airport tile. */
airportMethods.airportSprites = function (x, y, z) {
  const gfx = tileGfx(this, x, y);
  if (!gfx || !gfx.stand) return [];
  return gfx.stand.map((p) => partSprite(p, x, y, z));
};

/* Where every part of the airport is: [part, x, y], in world units from its
 * north corner. */
export function airportPlan() {
  return CITY.flatMap((row, y) => row.flatMap((gfx, x) => (gfx.flat || []).concat(gfx.stand || []).map((p) => [p[2], x * 16 + p[0], y * 16 + p[1]])));
}
