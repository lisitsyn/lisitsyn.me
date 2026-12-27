/*
 * Power stations, OpenTTD's temperate Power Station industry, scattered
 * over the open country, away from the towns: on levelled land, each with
 * a road from the nearest town ending at a truck station beside it for
 * its coal, as the factories have (factories.js, stops.js)
 * (build_industry.h _tile_table_power_station, industry_land.h).
 *
 * Their tiles are marked in factoryTile (factories.js) as POWER_TILE plus
 * the industry tile less 7, so all that keeps off factories (roads,
 * railways, trees, the cat) keeps off them too, and factories.js draws
 * them from the factory atlas, to which main.js adds the power station
 * sprites in a row below the factories' (withIndustrySprites()).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { GROUND_SEA, atlasSprite, tileHash } from "./map.js";
import { RIG_ROW } from "./oilrigs.js";
import { REFINERY_ROW } from "./refineries.js";
import { Survey, buildSite, byCost, levelling, makeLayout, nearestTown, siteEntrance } from "./sites.js";

export const powerMethods = {};

export const POWER_TILE = 16;

/* Atlas cells [x, w, h, xoffs, yoffs] by sprite number, in the power
 * station row of the atlas (POWER_ROW down). Printed by
 * tools/build_opengfx_power.py. */
const POWER_SPRITES = {"3924":[0,64,31,-31,0],"2047":[66,43,56,-21,-34],"2050":[111,50,58,-31,-33],"2053":[163,34,41,-13,-14],"2054":[199,49,52,-26,-29]};
/* Below the factory atlas's CELL_H * COLOURS rows (factories.js). */
export const POWER_ROW = 360;
const GROUND = 3924;
/* Industry tiles 7 to 10, finished: the building on each, and where its
 * bounding box starts in the tile, in world units. */
export const POWER_BUILDINGS = [[2047, 1, 1], [2050, 0, 2], [2053, 1, 0], [2054, 1, 2]];

/* At night a red light blinks on top of the cooling tower and the
 * chimney: where, in their sprites' pixels, by tile less 7. */
export const POWER_BEACONS = { 0: [21, 1], 1: [24, 1] };
/* The middles of their mouths, likewise, where steam and smoke come out
 * (render/smoke.js). */
export const POWER_MOUTHS = { 0: [21, 7], 1: [24, 2] };

/* _tile_table_power_station: its three layouts, as [x, y, tile - 7]; and
 * as makeLayout() has them, marked for factoryTile. */
export const POWER_LAYOUTS = [
  [[0, 0, 0], [0, 1, 2], [1, 0, 0], [1, 1, 1], [2, 0, 0], [2, 1, 1], [3, 0, 3], [3, 1, 3]],
  [[0, 1, 0], [0, 2, 0], [1, 0, 1], [1, 1, 1], [1, 2, 0], [2, 0, 2], [2, 1, 3], [2, 2, 2]],
  [[0, 0, 0], [0, 1, 0], [1, 0, 2], [1, 1, 1], [2, 0, 3], [2, 1, 2]],
].map((tiles) => makeLayout(tiles.map((p) => [p[0], p[1], POWER_TILE + p[2]]), false));

/* How many: one for each LAND_PER_STATION tiles of land, MIN_STATIONS to
 * MAX_STATIONS. Where: land that needs the least levelling, more than
 * TOWN_GAP tiles beyond any town's zone, STATION_GAP tiles from one
 * another and FACTORY_GAP from factories; a ring one tile wide round the
 * site keeps clear of water, roads, houses, the airport and factories,
 * its outer corners at most a level from the site's. Among sites as good,
 * a tile hash, not the map's random numbers, picks, so the rest of the
 * map is as without them: SCATTER levels of digging at most. */
const LAND_PER_STATION = 1500, MIN_STATIONS = 2, MAX_STATIONS = 8;
const TOWN_GAP = 8, STATION_GAP = 24, FACTORY_GAP = 3, SCATTER = 6, EDGE_MARGIN = 3;

/* After the factories, before the bus stops, railways and trees; a site
 * whose road cannot reach its town is given up. */
powerMethods.generatePowerStations = function () {
  this.powerStations = [];
  if (!this.factoryTile) return;
  let size = this.size, land = 0, t;
  for (t = 0; t < size * size; t++) if (this.ground[t] !== GROUND_SEA) land++;
  const wanted = Math.max(MIN_STATIONS, Math.min(MAX_STATIONS, Math.round(land / LAND_PER_STATION)));
  const sites = [];
  let survey = new Survey(this);
  for (let y0 = EDGE_MARGIN + 1; y0 + 5 + EDGE_MARGIN < size; y0++) {
    for (let x0 = EDGE_MARGIN + 1; x0 + 5 + EDGE_MARGIN < size; x0++) {
      for (let layout = 0; layout < POWER_LAYOUTS.length; layout++) {
        const site = this.powerSite(x0, y0, layout, survey);
        if (site) sites.push(site);
      }
    }
  }
  sites.sort(byCost);
  for (let i = 0; i < sites.length && this.powerStations.length < wanted; i++) {
    let s = sites[i];
    if (this.powerStations.some((p) => Math.hypot(p.x - s.x, p.y - s.y) < STATION_GAP)) continue;
    s = this.powerSite(s.x, s.y, s.layout, survey);
    if (!s || !survey.mayReach(s, POWER_LAYOUTS[s.layout], s.town) || !this.buildPowerStation(s)) continue;
    this.powerStations.push(s);
    survey = new Survey(this);
  }
  this.setRoadBits();
};

/* The power station with its north tile at (x0, y0) in `layout`, as
 * { x, y, layout, level, cost, town, entrance }, or null: its town the
 * nearest, its entrance a ring tile beside one of its tiles, flat once
 * levelled, nearest the town. survey: the land as it is now (sites.js). */
powerMethods.powerSite = function (x0, y0, layout, survey) {
  const { width, height } = POWER_LAYOUTS[layout], gap = 1 + FACTORY_GAP;
  if (survey.taken.any(x0 - 1, y0 - 1, x0 + width, y0 + height)) return null;
  if (survey.works.any(x0 - gap, y0 - gap, x0 + width + FACTORY_GAP, y0 + height + FACTORY_GAP)) return null;
  const cx = x0 + width / 2, cy = y0 + height / 2;
  if (this.towns.some((town) => Math.hypot(town.x - cx, town.y - cy) < Math.sqrt(town.radii[0]) + TOWN_GAP)) return null;
  const levelled = levelling(this, x0, y0, width, height), { town } = nearestTown(this, cx, cy);
  if (!levelled || !town) return null;
  const { level, dig } = levelled, entrance = siteEntrance(this, x0, y0, POWER_LAYOUTS[layout], level, town);
  if (!entrance) return null;
  const cost = dig + SCATTER * (tileHash(x0 * 16, y0 * 16) % 1024) / 1024;
  return { x: x0, y: y0, layout, level, cost, town, entrance };
};

/* Build the station and its road to its town, which starts at a truck
 * station; or, without a road, nothing, and return false. */
powerMethods.buildPowerStation = function (site) {
  return buildSite(this, site, POWER_LAYOUTS[site.layout], this.factoryTile, site.entrance, site.town, true);
};

/* Sprite `id` of the power station row, for the sprite lists (see
 * factorySprite() in factories.js), its bounding box at world point
 * (wx, wy) at height level z. */
export function powerSprite(atlas, id, wx, wy, z) {
  const [sx, ...rest] = POWER_SPRITES[id];
  return atlasSprite(atlas, [sx, POWER_ROW, ...rest], wx, wy, z * 8);
}

/* A power station tile's bare ground. */
export function powerGroundSprite(atlas, x, y, z) {
  return powerSprite(atlas, GROUND, x * 16, y * 16, z);
}

/* The building on power station tile `tile` (0 to 3, tiles 7 to 10). */
export function powerBuildingSprite(atlas, tile, x, y, z) {
  const b = POWER_BUILDINGS[tile];
  return powerSprite(atlas, b[0], x * 16 + b[1], y * 16 + b[2], z);
}

/* The factory atlas `factories` with the power station sprites `power`
 * in a row POWER_ROW down, the oil rigs' `rigs` in one RIG_ROW down
 * (oilrigs.js) and the oil refineries' `refineries` from REFINERY_ROW
 * down (refineries.js), for main.js. */
export function withIndustrySprites(factories, power, rigs, refineries) {
  const c = document.createElement("canvas");
  c.width = Math.max(factories.width, power.width, rigs.width, refineries.width);
  c.height = REFINERY_ROW + refineries.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(factories, 0, 0);
  ctx.drawImage(power, 0, POWER_ROW);
  ctx.drawImage(rigs, 0, RIG_ROW);
  ctx.drawImage(refineries, 0, REFINERY_ROW);
  return c;
}
