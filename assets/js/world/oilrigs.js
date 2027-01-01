/*
 * Oil rigs, OpenTTD's temperate Oil Rig industry: a few in the open sea
 * round the island (build_industry.h _tile_table_oil_rig, industry_land.h,
 * industry_cmd.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_FACTORY, tileSprite } from "./map.js";
import { docksOf } from "./ports.js";
import { makeRandom } from "./random.js";
import { isoOf } from "./camera.js";

export const oilRigMethods = {};

/* Atlas cells [x, w, h, xoffs, yoffs] by sprite number, in the oil rigs'
 * row of the factories' atlas (RIG_ROW down, below the power stations';
 * power.js). Printed by tools/build_opengfx_oilrig.py. */
const RIG_CELLS = {"2096":[0,32,75,-31,-43],"2097":[34,32,110,-31,-94],"2098":[68,50,117,-31,-117]};
export const RIG_ROW = 420;
/* The same as [x, y, w, h, xoffs, yoffs] in that atlas. */
export const RIG_SPRITES = Object.fromEntries(Object.entries(RIG_CELLS).map(([id, [x, ...rest]]) => [id, [x, RIG_ROW, ...rest]]));

/* _tile_table_oil_rig_0: a rig is RIG_W by RIG_H tiles, tiles 24 to 28,
 * which stay sea; the last three, in the row nearer the viewer, have a
 * third of the rig each. As [x, y, sprite], 0 for none. */
export const RIG_W = 2, RIG_H = 3;
const LAYOUT = [[0, 0, 0], [0, 1, 0], [0, 2, 0], [1, 0, 2096], [1, 1, 2097], [1, 2, 2098]];

/* The rig's cells, as [x, y, w, h, left, top], the last two from its north
 * corner in screen pixels: the thirds of one picture, drawn into them from
 * a 3D model (render/works.js). */
export const RIG_THIRDS = LAYOUT.filter((p) => p[2]).map(([dx, dy, id]) => {
  const [x, y, w, h, left, top] = RIG_SPRITES[id];
  const [u, v] = isoOf(dx * 16, dy * 16);
  return [x, y, w, h, u + left, v + top];
});

/* Where a tanker lies at rig `r`, as a dock's (docksOf() in ports.js): the tile RIG_W + 1 tiles
 * from its north one, off its side nearer the viewer, as at a dock facing SW. */
export function rigDock(r) { return { x: r.x, y: r.y, d: 2, berth: [r.x + RIG_W + 1, r.y + 1], rig: true }; }

/* Lights at night, in pixels of the rig's sprites, as [sprite, x, y]:
 * the red one that blinks on top of the derrick, the green ones round the
 * helideck, and the flare's flame. */
export const RIG_BEACON = [2098, 9, 0];
export const RIG_HELIDECK = [[2096, 9, 8], [2096, 25, 8], [2096, 9, 16], [2096, 25, 16]];
export const RIG_FLARE = [[2097, 8, 3], [2097, 10, 6], [2097, 11, 9]];

/* The middle of the helideck, in world units from the rig's north corner
 * and above the sea (airport_movement.h _airport_moving_data_oilrig,
 * airport.cpp): where the helicopter lands (shuttle.js). */
export const RIG_PAD = [31.25, 7.75, 54];

/* Where a rig's legs meet the sea: the front one RIG_FOOT screen pixels
 * below its north tile's north corner, the others up along the tiles'
 * edges, a pixel up for two across, RIG_HALF pixels either way, and level
 * beyond, under the helideck and the crane; the rig's reflection fades
 * away from that line (waterfront.js). */
const RIG_FOOT = 47, RIG_HALF = 27;
/* The middles of its legs at the water, in world units from its north
 * corner, for the foam round them (sea.js). */
export const RIG_LEGS = [[10.5, 10.5], [23, 10.5], [10.5, 23], [23, 23]];

/* RIGS of them (from, to), on the open sea that reaches the map's edge,
 * RIG_OFFSHORE tiles from land (from, to), far out but where ships still
 * sail (SHIP_REACH in ships.js); the first the nearest the start tile,
 * the rest anywhere RIG_APART tiles or more from the others, across the
 * map's wrap too. They
 * keep RIG_TOWN_GAP tiles from the towns' zones, where ships lie at anchor
 * (findAnchorages() in ships.js), RIG_PORT_GAP from the ports,
 * RIG_ROLL_GAP from the Swiss roll and RIG_FINAL_GAP either side of the
 * airport's final approach, which comes in along x low over the sea. Made
 * last, by random numbers of their own (RIG_SEED), so the rest of the map
 * is as it was without them. */
const RIGS = [3, 5], RIG_OFFSHORE = [16, 24], RIG_APART = 36, RIG_TOWN_GAP = 12, RIG_PORT_GAP = 9, RIG_ROLL_GAP = 9, RIG_FINAL_GAP = 7;
export const MOST_RIGS = RIGS[1];
const RUNWAY_ROW = 5, RIG_SEED = 0x4f494c;

oilRigMethods.generateOilRigs = function () {
  const size = this.size;
  this.rigTile = new Int8Array(size * size).fill(-1);
  this.rigs = [];
  const sites = this.rigSites(), start = this.startTile(), rnd = makeRandom(this.seed ^ RIG_SEED);
  const far = (s) => Math.hypot(s.x - start[0], s.y - start[1]);
  const want = RIGS[0] + rnd.range(RIGS[1] - RIGS[0] + 1);
  let left = sites;
  while (left.length && this.rigs.length < want) {
    const site = this.rigs.length ? left[rnd.range(left.length)] : left.reduce((a, b) => (far(b) < far(a) ? b : a));
    this.rigs.push(site);
    LAYOUT.forEach(([dx, dy], k) => { this.rigTile[site.x + dx + (site.y + dy) * size] = k; });
    left = left.filter((s) => Math.hypot(wrapped(s.x - site.x, size - 1), wrapped(s.y - site.y, size - 1)) >= RIG_APART);
  }
};

/* The distance d along an axis, the shorter way round a map of n tiles. */
function wrapped(d, n) { return d - Math.round(d / n) * n; }

/* Everywhere a rig may stand (see RIGS), as its north tile, { x, y }. */
oilRigMethods.rigSites = function () {
  const size = this.size, land = this.landDistance(), water = this.seaWaters(), open = water[0], docks = docksOf(this), out = [];
  const apart = (x, y, p) => Math.hypot(p.x - x, p.y - y);
  for (let y = 1; y + RIG_H < size - 1; y++) {
    for (let x = 1; x + RIG_W < size - 1; x++) {
      if (!LAYOUT.every(([dx, dy]) => {
        const t = x + dx + (y + dy) * size;
        return water[t] === open && land[t] >= RIG_OFFSHORE[0] && land[t] <= RIG_OFFSHORE[1];
      })) continue;
      if ((this.towns || []).some((town) => apart(x, y, town) < Math.sqrt(town.radii[0]) + RIG_TOWN_GAP)) continue;
      if (docks.some((p) => apart(x, y, p) < RIG_PORT_GAP) || (this.roll && apart(x, y, this.roll) < RIG_ROLL_GAP)) continue;
      if (this.airport && x > this.airport.x && Math.abs(y + 1 - this.airport.y - RUNWAY_ROW) < RIG_FINAL_GAP) continue;
      out.push({ x, y });
    }
  }
  return out;
};

/* How many tiles, diagonal steps as good as straight ones, each tile is
 * from the nearest that is not sea, as far as RIG_OFFSHORE matters. */
oilRigMethods.landDistance = function () {
  const size = this.size, out = new Uint8Array(size * size).fill(255), queue = [];
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      if (this.isSea(x, y)) continue;
      out[x + y * size] = 0;
      queue.push(x + y * size);
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const t = queue[q], x = t % size, y = (t - x) / size;
    if (out[t] > RIG_OFFSHORE[1]) continue;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const u = t + i + j * size;
        if (!this.isInner(x + i, y + j) || out[u] !== 255) continue;
        out[u] = out[t] + 1;
        queue.push(u);
      }
    }
  }
  return out;
};

/* Whether an oil rig stands on tile t, which ships keep off. */
oilRigMethods.isRig = function (t) {
  return this.rigTile !== undefined && this.rigTile[t] >= 0;
};

/* The third of an oil rig on tile (x, y), a key of RIG_SPRITES; 0 for none. */
oilRigMethods.rigSpriteId = function (x, y) {
  const t = x + y * this.size;
  return this.isRig(t) ? LAYOUT[this.rigTile[t]][2] : 0;
};

/* The same as parent sprites. */
oilRigMethods.rigSprites = function (x, y) {
  const id = this.rigSpriteId(x, y);
  return id ? [tileSprite(ATLAS_FACTORY, RIG_SPRITES[id], x, y, 0)] : [];
};

/* The rigs of world w for the sea shader's uRigs: MOST_RIGS times the
 * world point of a rig's north corner, 1 and 0, or all 0 for none. */
export function rigUniform(w) {
  const out = new Float32Array(4 * MOST_RIGS);
  (w.rigs || []).forEach((r, i) => { out.set([r.x * 16, r.y * 16, 1, 0], 4 * i); });
  return out;
}

/* The tiles of rig r that have its sprites, as [x, y]. */
export function rigTiles(r) {
  return LAYOUT.filter((p) => p[2]).map(([dx, dy]) => [r.x + dx, r.y + dy]);
}

/* The row of sprite `id`, a key of RIG_SPRITES, where the sea is at its
 * column `col` (see RIG_FOOT). */
export function rigWaterline(id, col) {
  const [dx, dy] = LAYOUT.find((p) => p[2] === Number(id)), s = RIG_SPRITES[id], [u, v] = isoOf(dx * 16, dy * 16);
  const across = u + s[4] + col, top = v + s[5];
  return RIG_FOOT - Math.ceil(Math.min(Math.abs(across), RIG_HALF) / 2) - top;
}
