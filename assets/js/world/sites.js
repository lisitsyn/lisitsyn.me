/*
 * Finding and levelling land to build on, for the airport (airport.js),
 * the factories (factories.js) and the power stations (power.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { GROUND_GRASS, GROUND_SEA, GROUND_SHORE } from "./map.js";
import { ROAD_DIRS, ROAD_X, ROAD_Y } from "./towns.js";

/* How many tiles of a rectangle are marked, however big it is, from four
 * sums: a summed-area table, each entry the marked tiles north of and
 * before it. */
class TileCounts {
  constructor(size, marked) {
    const row = size + 1, sums = new Int32Array(row * row);
    for (let y = 0, t = 0; y < size; y++) {
      for (let x = 0, sum = 0; x < size; x++, t++) {
        if (marked(t)) sum++;
        sums[x + 1 + (y + 1) * row] = sums[x + 1 + y * row] + sum;
      }
    }
    this.row = row;
    this.sums = sums;
  }

  /* Whether any tile from (x0, y0) to (x1, y1), both included, is marked. */
  any(x0, y0, x1, y1) {
    const s = this.sums, top = y0 * this.row, bottom = (y1 + 1) * this.row;
    return s[x1 + 1 + bottom] - s[x0 + bottom] - s[x1 + 1 + top] + s[x0 + top] > 0;
  }
}

/* The regions of world w's land that roads can join up, as a number for
 * each tile, the same for tiles of one region; 0 where no road can go. */
function roadRegions(w) {
  const { size, roadAxes } = w, region = new Int32Array(size * size), stack = [];
  let count = 0;
  const reach = (x, y, axis) => {
    const t = x + y * size;
    if (region[t] || !w.canBuildRoad(x, y, axis)) return;
    region[t] = count;
    stack.push(t);
  };
  for (let y0 = 0; y0 < size; y0++) {
    for (let x0 = 0; x0 < size; x0++) {
      if (region[x0 + y0 * size]) continue;
      count++;
      reach(x0, y0, ROAD_X | ROAD_Y);
      while (stack.length) {
        const t = stack.pop(), x = t % size, y = (t - x) / size;
        for (const [, dx, dy] of ROAD_DIRS) {
          const axis = dx ? ROAD_X : ROAD_Y;
          if (roadAxes[t] & axis) reach(x + dx, y + dy, axis);
        }
      }
    }
  }
  return region;
}

/* What of world w's land is taken, as it is now; make another after
 * building. `taken` counts the tiles with water, roads, houses or the
 * airport, `works` those with factories and power stations. */
export class Survey {
  constructor(w) {
    const { ground, road, house, airportTile, factoryTile } = w;
    this.taken = new TileCounts(w.size, (t) => ground[t] === GROUND_SEA || ground[t] === GROUND_SHORE || road[t] || house[t] >= 0 || airportTile[t] !== -1);
    this.w = w;
    this.asked = false;
    this.works = factoryTile ? new TileCounts(w.size, (t) => factoryTile[t] >= 0) : null;
  }

  /* Whether a road could get from `site`, for the layout, to `town`: ask
   * before building on each site in turn. The first is taken to, as most
   * can. If its road failed, others' may well, each only after a search
   * of all the land it can get to; so from the second on, tell by the
   * regions roads can join up. Building changes the land only on the site
   * and the ring round it, so the road has to leave those for a tile of
   * the town's region. */
  mayReach(site, layout, town) {
    if (!this.asked) {
      this.asked = true;
      return true;
    }
    const { size } = this.w, region = this.regions || (this.regions = roadRegions(this.w)), home = region[town.x + town.y * size];
    if (!home) return false;
    const x0 = site.x - 2, y0 = site.y - 2, x1 = site.x + layout.width + 1, y1 = site.y + layout.height + 1;
    for (let x = x0; x <= x1; x++) if (region[x + y0 * size] === home || region[x + y1 * size] === home) return true;
    for (let y = y0; y <= y1; y++) if (region[x0 + y * size] === home || region[x1 + y * size] === home) return true;
    return false;
  }
}

/* A layout: `tiles`, as [x, y, mark], the `width` and `height` they
 * span, and `ring`, the tiles beside them an entrance can be on, as
 * { x, y, corners }, where `corners` must be level with the site. With
 * `outside`, those are only the tiles outside the span, and only their
 * outer corners count, as levelling the site sees to the others. */
export function makeLayout(tiles, outside) {
  const width = Math.max(...tiles.map((p) => p[0])) + 1, height = Math.max(...tiles.map((p) => p[1])) + 1, ring = [];
  for (const [i, j] of tiles) {
    for (const [x, y] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
      if (outside ? x >= 0 && y >= 0 && x < width && y < height : tiles.some((p) => p[0] === x && p[1] === y)) continue;
      const corners = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
      ring.push({ x, y, corners: outside ? corners.filter((c) => c[0] < 0 || c[1] < 0 || c[0] > width || c[1] > height) : corners });
    }
  }
  return { tiles, width, height, ring };
}

/* The level the site width by height tiles at (x0, y0) is best levelled
 * to and how many levels of digging that takes, as { level, dig }; or
 * null if a corner of the ring round it is more than a level from it. */
export function levelling(w, x0, y0, width, height) {
  let sum = 0, dig = 0;
  for (let y = y0; y <= y0 + height; y++) {
    for (let x = x0; x <= x0 + width; x++) sum += w.tileHeight(x, y);
  }
  const level = Math.max(1, Math.round(sum / ((width + 1) * (height + 1))));
  for (let y = y0 - 1; y <= y0 + height + 1; y++) {
    for (let x = x0 - 1; x <= x0 + width + 1; x++) {
      const off = Math.abs(w.tileHeight(x, y) - level);
      if (x >= x0 && y >= y0 && x <= x0 + width && y <= y0 + height) dig += off;
      else if (off > 1) return null;
    }
  }
  return { level, dig };
}

/* The town nearest (x, y), and how far it is, as { town, d }. */
export function nearestTown(w, x, y) {
  let town = null, d = Infinity;
  for (const other of w.towns) {
    const e = Math.hypot(other.x - x, other.y - y);
    if (e < d) { d = e; town = other; }
  }
  return { town, d };
}

/* The tile of the layout's ring nearest `town` whose corners are at
 * `level`, for the layout at (x0, y0), as { x, y }; or null. */
export function siteEntrance(w, x0, y0, layout, level, town) {
  let best = null, bestD = Infinity;
  for (const { x, y, corners } of layout.ring) {
    const d = Math.abs(x0 + x - town.x) + Math.abs(y0 + y - town.y);
    if (d < bestD && corners.every((c) => w.tileHeight(x0 + c[0], y0 + c[1]) === level)) {
      bestD = d;
      best = { x: x0 + x, y: y0 + y };
    }
  }
  return best;
}

/* The order to try sites in: the cheapest first. */
export function byCost(a, b) { return a.cost - b.cost || a.y - b.y || a.x - b.x || a.layout - b.layout; }

/* Levelling changes the slopes, and so the road axes, of the site and the ring around it. */
function updateRoadAxes(w, x0, y0, layout) {
  for (let y = y0 - 1; y <= y0 + layout.height; y++) {
    for (let x = x0 - 1; x <= x0 + layout.width; x++) w.roadAxes[x + y * w.size] = w.roadAxesOf(x, y);
  }
}

/* Level `site` ({ x, y, level }) for the layout and put its tiles' marks
 * in `marks`, a tile map of world w's, -1 where there is none; then lay a
 * road from `entrance` to `town`, starting at a truck station or, unless
 * `truck`, a bus station. Without a road, put everything back and return
 * false. */
export function buildSite(w, site, layout, marks, entrance, town, truck) {
  const { size, height, ground } = w, corners = [];
  for (let y = site.y; y <= site.y + layout.height; y++) {
    for (let x = site.x; x <= site.x + layout.width; x++) corners.push(x + y * size);
  }
  const tiles = layout.tiles.map((p) => site.x + p[0] + (site.y + p[1]) * size);
  const heights = corners.map((t) => height[t]), grounds = tiles.map((t) => ground[t]);
  corners.forEach((t) => { height[t] = site.level; });
  tiles.forEach((t, k) => {
    marks[t] = layout.tiles[k][2];
    ground[t] = GROUND_GRASS;
  });
  updateRoadAxes(w, site.x, site.y, layout);
  const next = w.buildRoadPath(entrance, town);
  if (next) {
    const t = entrance.x + entrance.y * size;
    w.road[t] = 1;
    w.paved[t] = w.inTown(entrance.x, entrance.y) ? 1 : 0;
    w.addBayStop(entrance, next, truck);
    return true;
  }
  corners.forEach((t, k) => { height[t] = heights[k]; });
  tiles.forEach((t, k) => {
    marks[t] = -1;
    ground[t] = grounds[k];
  });
  updateRoadAxes(w, site.x, site.y, layout);
  return false;
}
