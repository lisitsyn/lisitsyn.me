/*
 * Oil refineries, OpenTTD's temperate Oil Refinery industry, on the
 * island's shores, away from the towns: each on levelled land right by
 * the sea, with a dock of its own (ports.js) where tankers bring the oil
 * from the rigs (ships.js), and a road from the nearest town ending at a
 * truck station beside it, as the power stations have (power.js)
 * (build_industry.h _tile_table_oil_refinery, industry_land.h).
 *
 * Their tiles are marked in factoryTile (factories.js) as REFINERY_TILE
 * plus the industry tile less 18 plus REFINERY_TILES times the colour, so
 * all that keeps off factories keeps off them too, and factories.js draws
 * them from the factory atlas, to which main.js adds their sprites below
 * the oil rigs'.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIAG, GROUND_SEA, GROUND_SHORE, tileHash, tileSprite } from "./map.js";
import { DOCK_SLOPES } from "./ports.js";
import { Survey, buildSite, byCost, makeLayout, nearestTown, siteEntrance } from "./sites.js";

export const refineryMethods = {};

export const REFINERY_TILE = 20, REFINERY_TILES = 6;

/* Atlas cells [x, w, h, xoffs, yoffs] by sprite number, in the first
 * colour's row of the refineries' part of the atlas (REFINERY_ROW down,
 * below the oil rigs'; oilrigs.js); each colour has a row CELL_H further
 * down. Printed by tools/build_opengfx_refinery.py. */
const REFINERY_SPRITES = {"1420":[0,64,31,-31,0],"2080":[66,43,47,-21,-26],"2083":[111,26,71,-16,-59],"2086":[139,22,110,-9,-101],"2089":[163,53,75,-21,-49],"2092":[218,64,59,-31,-36],"2095":[284,46,26,-19,-10]};
export const REFINERY_ROW = 540;
const CELL_H = 112, COLOURS = 3, GROUND = 1420, OFFICE = 2095;
/* Industry tiles 18 to 23, finished: the building on each, and where its
 * bounding box starts in the tile, in world units: a storage tank, a tall
 * tank, the distillation column with its flare, the plant, its pipes, and
 * the office. */
const BUILDINGS = [[2080, 1, 1], [2083, 3, 3], [2086, 4, 4], [2089, 2, 0], [2092, 0, 0], [OFFICE, 3, 1]];
/* The office's tile less 18. */
export const REFINERY_OFFICE_PART = BUILDINGS.findIndex(([id]) => id === OFFICE);
/* The offices' cells in the atlas, in every colour, as [x, y, w, h]: they
 * have windows. */
export const REFINERY_OFFICES = Array.from({ length: COLOURS }, (_, i) => {
  const [x, w, h] = REFINERY_SPRITES[OFFICE];
  return [x, REFINERY_ROW + i * CELL_H, w, h];
});

/* Lights at night, in the buildings' sprites' pixels, by tile less 18:
 * the red ones that blink on top of the tall tank and the plant; the
 * white ones up the column's ladders, on the plant's frame, the pipes
 * and the tall tank. The flare's tip smokes (render/smoke.js). */
export const REFINERY_BEACONS = { 1: [[16, 9]], 3: [[23, 0]] };
export const REFINERY_LAMPS = {
  1: [[21, 27], [3, 45]],
  2: [[2, 42], [20, 54], [2, 67], [20, 79], [2, 91]],
  3: [[2, 11], [50, 15], [30, 26], [50, 50], [30, 58]],
  4: [[6, 34], [38, 28], [32, 48], [57, 47]],
};
export const REFINERY_MOUTHS = { 2: [9, 5] };
/* The flare's flame, animated (render/flares.js): its size, [w, h], in
 * sprite pixels, its top left being the column's sprite's, and the column's
 * tile less 18; and the top of the pipe it burns on, in that sprite. */
export const REFINERY_FLAME = [22, 25], REFINERY_FLARE_PART = 2, REFINERY_PIPE = [9.5, 25];

/* _tile_table_oil_refinery: its two layouts, as [x, y, tile - 18]. */
export const REFINERY_LAYOUTS = [
  [[0, 0, 2], [0, 1, 3], [0, 2, 4], [0, 3, 3], [1, 0, 2], [1, 1, 1], [1, 2, 4], [1, 3, 2], [2, 0, 5], [2, 1, 0], [2, 2, 0], [2, 3, 0], [3, 1, 5], [3, 2, 0], [3, 3, 0]],
  [[0, 0, 0], [0, 1, 0], [0, 2, 3], [0, 3, 4], [0, 4, 2], [1, 0, 0], [1, 1, 0], [1, 2, 1], [1, 3, 2], [1, 4, 5], [2, 0, 0], [2, 1, 0], [2, 2, 1], [2, 3, 4], [2, 4, 5]],
].map((tiles) => makeLayout(tiles, false));

/* REFINERIES of them on a map with room, on the shore of the open sea
 * that reaches the map's edge, a level above it: where that needs the
 * least digging, the nearer the start tile the better by NEAR_START a
 * tile, with the dock on the sides nearer the viewer rather than behind
 * the buildings (BEHIND), and among sites as good by a tile hash
 * (SCATTER levels of digging at most), as the power stations are. They
 * keep TOWN_GAP tiles from the towns' zones, REFINERY_GAP from one
 * another and WORKS_GAP from factories and power stations. */
const REFINERIES = 3, NEAR_START = 0.08, BEHIND = 12, SCATTER = 4, TOWN_GAP = 4, REFINERY_GAP = 32, WORKS_GAP = 3, LEVEL = 1;

/* this.refineries: [{ x, y, layout, colour, town, entrance, dock }], the
 * dock as this.ports has the towns' (ports.js), which stands it. After
 * the power stations, before the bus stops, railways and trees; a site
 * whose road cannot reach its town is given up. By no random numbers. */
refineryMethods.generateRefineries = function () {
  this.refineries = [];
  if (!this.factoryTile || !this.towns.length) return;
  const sites = this.refinerySites();
  sites.sort(byCost);
  let survey = new Survey(this);
  for (const s of sites) {
    if (this.refineries.length >= REFINERIES) break;
    if (this.refineries.some((r) => Math.hypot(r.x - s.x, r.y - s.y) < REFINERY_GAP)) continue;
    /* A road built since may be in the way. */
    const entrance = this.refineryDig(s.x, s.y, REFINERY_LAYOUTS[s.layout], survey) >= 0 && siteEntrance(this, s.x, s.y, REFINERY_LAYOUTS[s.layout], LEVEL, s.town);
    if (!entrance || !survey.mayReach(s, REFINERY_LAYOUTS[s.layout], s.town)) continue;
    const colour = this.refineries.length % COLOURS, layout = REFINERY_LAYOUTS[s.layout];
    const tiles = layout.tiles.map((p) => [p[0], p[1], REFINERY_TILE + p[2] + REFINERY_TILES * colour]);
    if (!buildSite(this, s, { ...layout, tiles }, this.factoryTile, entrance, s.town, true)) continue;
    this.refineries.push({ x: s.x, y: s.y, layout: s.layout, colour, town: s.town, entrance, dock: s.dock });
    survey = new Survey(this);
  }
  this.setRoadBits();
};

/* Everywhere a refinery may stand, as { x, y, layout, level, cost, town,
 * dock }: for each shore tile a dock can stand on, each way a layout can
 * lie with one of its tiles behind the dock. */
refineryMethods.refinerySites = function () {
  const size = this.size, water = this.seaWaters(), open = water[0], survey = new Survey(this), start = this.startTile(), out = [];
  for (let y = 1; y < size - 2; y++) {
    for (let x = 1; x < size - 2; x++) {
      const t = x + y * size;
      if (this.ground[t] !== GROUND_SHORE || this.house[t] >= 0) continue;
      const d = DOCK_SLOPES.indexOf(this.slope(x, y)[0]);
      if (d < 0) continue;
      const at = this.dockSite(x, y, d);
      if (!at || water[at.berth[0] + at.berth[1] * size] !== open) continue;
      if ([[x, y], at.pier, at.berth].some(([u, v]) => this.isApproach(u + v * size))) continue;
      const [dx, dy] = DIAG[d];
      REFINERY_LAYOUTS.forEach((layout, k) => {
        const { width, height } = layout;
        layout.tiles.forEach(([i, j]) => {
          if (i + dx >= 0 && j + dy >= 0 && i + dx < width && j + dy < height) return;
          const x0 = x - dx - i, y0 = y - dy - j, cx = x0 + width / 2, cy = y0 + height / 2;
          const dig = this.refineryDig(x0, y0, layout, survey);
          if (dig < 0) return;
          if (this.towns.some((town) => Math.hypot(town.x - cx, town.y - cy) < Math.sqrt(town.radii[0]) + TOWN_GAP)) return;
          const cost = dig + (d === 0 || d === 3 ? BEHIND : 0) + NEAR_START * Math.hypot(cx - start[0], cy - start[1])
            + SCATTER * (tileHash(x0 * 16, y0 * 16) % 1024) / 1024;
          out.push({ x: x0, y: y0, layout: k, level: LEVEL, cost, town: nearestTown(this, cx, cy).town, dock: { x, y, d, ...at } });
        });
      });
    }
  }
  return out;
};

/* How many levels of digging it takes to level the layout's land at
 * (x0, y0) to LEVEL, or -1 where it cannot stand: all of it dry land with
 * nothing on it, and so is the ring round it, or shore or sea, which
 * levelling must leave as it is; and no corner of the ring's more than a
 * level from it. */
refineryMethods.refineryDig = function (x0, y0, { width, height }, survey) {
  const size = this.size, x1 = x0 + width, y1 = y0 + height, gap = 1 + WORKS_GAP;
  if (x0 < gap || y0 < gap || x1 + gap >= size || y1 + gap >= size) return -1;
  if (survey.works.any(x0 - gap, y0 - gap, x1 + WORKS_GAP, y1 + WORKS_GAP)) return -1;
  let dig = 0;
  for (let y = y0 - 1; y <= y1 + 1; y++) {
    for (let x = x0 - 1; x <= x1 + 1; x++) {
      const h = this.tileHeight(x, y), off = Math.abs(h - LEVEL);
      if (x < x0 || y < y0 || x > x1 || y > y1) {
        if (off > 1) return -1;
      } else if (h === 0) return -1;
      else dig += off;
    }
  }
  for (let y = y0 - 1; y <= y1; y++) {
    for (let x = x0 - 1; x <= x1; x++) {
      const t = x + y * size, wet = this.ground[t] === GROUND_SEA || this.ground[t] === GROUND_SHORE;
      if (this.road[t] || this.house[t] >= 0 || this.isApproach(t) || this.isAirport(t)) return -1;
      if (!wet) continue;
      if (x >= x0 && y >= y0 && x < x1 && y < y1) return -1;
      /* Its corners on the site, there already. */
      for (const [u, v] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]]) {
        if (u >= x0 && v >= y0 && u <= x1 && v <= y1 && this.tileHeight(u, v) !== LEVEL) return -1;
      }
    }
  }
  return dig;
};

/* Sprite `id` of the refineries' rows in colour `colour`, for the sprite
 * lists (see factorySprite() in factories.js). */
function refinerySprite(atlas, id, colour, x, y, z, dx, dy) {
  const [sx, ...rest] = REFINERY_SPRITES[id];
  return tileSprite(atlas, [sx, REFINERY_ROW + colour * CELL_H, ...rest], x, y, z * 8, dx, dy);
}

/* A refinery tile's concrete. */
export function refineryGroundSprite(atlas, x, y, z) {
  return refinerySprite(atlas, GROUND, 0, x, y, z);
}

/* The building on refinery tile (x, y), factoryTile `k`. */
export function refineryBuildingSprite(atlas, k, x, y, z) {
  const b = BUILDINGS[refineryPart(k)];
  return refinerySprite(atlas, b[0], Math.floor((k - REFINERY_TILE) / REFINERY_TILES), x, y, z, b[1], b[2]);
}

/* Which of the refinery's tiles 18 to 23 factoryTile `k` is, 0 to 5; -1
 * for one of another industry's. */
export function refineryPart(k) {
  return k >= REFINERY_TILE ? (k - REFINERY_TILE) % REFINERY_TILES : -1;
}
