/*
 * The plots the towns' buildings stand on: which are paved and which are
 * gardens, each with its paths and what it has round it, after OpenGFX's.
 * The ground itself is drawn in render/grounds.js.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TERRAIN, atlasSprite } from "./map.js";
import { FENCE_CELL, FENCE_TOP, FENCE_VARIANTS, FENCE_VIEWS, GARDEN_FENCE } from "./fields.js";

export const gardenMethods = {};

/* What a garden has along its two edges away from the viewer: fences.js's
 * kinds after the fields'. */
const BRICK = GARDEN_FENCE, HEDGE = GARDEN_FENCE + 1, PICKETS = GARDEN_FENCE + 2;

/* The gardens by the number of their ground's sprite (TOWN_DATA.sprites):
 * the fence, and the paths, each [from x, to x, from y, to y] in world units
 * from the tile's north corner. A churchyard's `graves` are stones let into
 * the grass, [x, y] their middles. The plots left out are paved. */
export const GARDENS = {
  48: { fence: BRICK, paths: [[12, 16, 4.5, 6.5], [3, 4.8, 11, 16]] },
  50: { fence: BRICK, paths: [[9.5, 16, 4.4, 5.8], [6.8, 8.4, 12, 16]], graves: [[12, 2.4], [14.2, 2.4], [2.2, 3.4], [4.2, 3.4], [2.2, 13], [4.2, 14], [11.4, 12.4], [13.4, 12.4], [11.4, 14.8]] },
  54: { fence: BRICK, paths: [[8, 10.2, 11, 16]] },
  56: { fence: PICKETS, paths: [[9, 16, 1.8, 3.8], [11, 16, 9, 11.6]] },
  61: { paths: [] },
  70: { fence: HEDGE, paths: [[9, 13.5, 3.4, 5.6], [6, 9, 8, 12], [7, 8.6, 12, 16]] },
  72: { fence: HEDGE, paths: [[7, 9, 9, 13], [7, 12.6, 11.6, 13.2], [11, 12.6, 13.2, 16]] },
  74: { fence: HEDGE, paths: [[11, 16, 5.4, 7.4], [9, 12.6, 7.4, 10.6]] },
  76: { fence: HEDGE, paths: [[10.5, 16, 4.4, 6.2]] },
  78: { fence: BRICK, paths: [[7, 16, 8.4, 10.8]] },
  80: { fence: BRICK, paths: [[7, 9, 11, 16]] },
  92: { fence: HEDGE, paths: [[8.6, 10.4, 11, 16]] },
  94: { fence: HEDGE, paths: [[11, 16, 8.4, 10.2]] },
  96: { fence: PICKETS, paths: [[6.6, 10.6, 10.6, 13.6], [7.4, 9.4, 13.6, 16]] },
  98: { fence: HEDGE, paths: [[11, 16, 8.4, 10.4], [6.6, 8.4, 12, 16]] },
  100: { fence: PICKETS, paths: [[9.6, 14, 3.4, 8.6], [7, 8.6, 8.4, 16]] },
  102: { fence: HEDGE, paths: [[9, 13.5, 3.4, 5.6], [6, 9, 8, 12], [7, 8.6, 12, 16]] },
  104: { fence: HEDGE, paths: [[9, 13.5, 3.4, 5.6], [6, 9, 8, 12], [7, 8.6, 12, 16]] },
  106: { fence: PICKETS, paths: [[9.6, 14, 3.4, 8.6], [7, 8.6, 8.4, 16]] },
  108: { fence: PICKETS, paths: [[9.6, 14, 3.4, 8.6], [7, 8.6, 8.4, 16]] },
  110: { fence: HEDGE, paths: [[6.4, 11, 10, 13], [8, 9.8, 13, 16]] },
  112: { fence: HEDGE, paths: [[8.6, 16, 4.8, 7.8]] },
  114: { fence: BRICK, paths: [[5.4, 7.4, 10, 14], [7.4, 10, 12.6, 14], [8.4, 10, 14, 16]] },
  116: { fence: BRICK, paths: [[7, 11, 7.4, 11], [11, 16, 9.4, 11]] },
  121: { fence: PICKETS, paths: [[12.6, 16, 5.4, 9], [6.4, 8, 11, 16]] },
};

/* The fences along the edges of a house's garden away from the viewer,
 * GARDEN_INSET world units in from them. */
const GARDEN_INSET = 1;
gardenMethods.gardenSprites = function (x, y, z) {
  if (this.house[x + y * this.size] < 0) return [];
  const garden = GARDENS[this.houseTile(x, y)[0]];
  if (!garden?.fence) return [];
  const top = (z + (this.isQuay(x, y) ? 1 : 0)) * 8, [w, h, cx, cy] = FENCE_CELL;
  return [[8, GARDEN_INSET, 1], [GARDEN_INSET, 8, 0]].map(([dx, dy, side]) => (
    atlasSprite(ATLAS_TERRAIN, [((x + y + side) % FENCE_VARIANTS * FENCE_VIEWS + side) * w, FENCE_TOP + garden.fence * h, w, h, -cx, -cy], x * 16 + dx, y * 16 + dy, top)));
};
