/*
 * The heliport, OpenTTD's one-tile airport: a tower with a helipad on its
 * roof, in the middle of the biggest town. The helicopter to the oil rigs
 * flies from it (vehicles/shuttle.js).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_AIRPORT, SLOPE_FLAT, atlasSprite } from "./map.js";
import { screenOf } from "./camera.js";

export const heliportMethods = {};

/* Its atlas cell, [x, y, w, h, xoffs, yoffs], in the airport's atlas;
 * printed by tools/build_opengfx_airport.py. */
export const HELIPORT_SPRITE = [462,270,64,87,-31,-56];
/* The middle of its helipad, in world units from the tile's north corner
 * and above the ground (airport_movement.h _airport_moving_data_heliport,
 * airport.cpp). */
export const HELIPORT_PAD = [6, 8.5, 60];
/* The green lights round the helipad at night, in the sprite's pixels. */
export const HELIPORT_LIGHTS = [[26, 2], [46, 2], [26, 16], [46, 16]];

/* It takes the place of a house, on flat land in the biggest town that
 * has a site, the nearest its centre from which nothing nearer the
 * viewer, up to PAD_COVER tiles in front, covers the helipad and a
 * helicopter on it: PAD_ROOM, the screen pixels round the helipad's
 * middle to keep clear, as [left, top, right, bottom]. Made last, by no
 * random numbers, so the rest of the map is as it was without it. */
const PAD_COVER = 6, PAD_ROOM = [-22, -24, 22, 10];

/* this.heliport: its tile, { x, y }, or null in a map with no room. */
heliportMethods.generateHeliport = function () {
  this.heliport = null;
  if (!this.town || !this.towns) return;
  const towns = [...this.towns].sort((a, b) => b.radii[0] - a.radii[0]);
  for (const town of towns) {
    const r = Math.ceil(Math.sqrt(town.radii[0]));
    let best = null;
    for (let y = town.y - r; y <= town.y + r; y++) {
      for (let x = town.x - r; x <= town.x + r; x++) {
        const far = Math.hypot(x - town.x, y - town.y);
        if (far * far >= town.radii[0] || (best && far >= best.far) || !this.heliportSite(x, y)) continue;
        best = { x, y, far };
      }
    }
    if (!best) continue;
    this.heliport = { x: best.x, y: best.y };
    this.house[best.x + best.y * this.size] = -1;
    return;
  }
};

/* Whether the heliport can stand on tile (x, y). */
heliportMethods.heliportSite = function (x, y) {
  if (!this.isClear(x, y)) return false;
  const house = this.town.houses[this.house[x + y * this.size]], [slope, z] = this.slope(x, y);
  if (!house || house.church || house.country || house.mansion || slope !== SLOPE_FLAT || this.besideWater(x, y)) return false;
  const [u, v] = screenOf(x * 16 + HELIPORT_PAD[0], y * 16 + HELIPORT_PAD[1], z * 8 + HELIPORT_PAD[2]);
  for (let j = 0; j <= PAD_COVER; j++) {
    for (let i = 0; i <= PAD_COVER; i++) {
      if ((!i && !j) || !this.isInner(x + i, y + j)) continue;
      const covers = this.houseSprites(x + i, y + j, this.slope(x + i, y + j)[1]).some((e) =>
        e[5] < u + PAD_ROOM[2] && e[5] + e[3] > u + PAD_ROOM[0] && e[6] < v + PAD_ROOM[3] && e[6] + e[4] > v + PAD_ROOM[1]);
      if (covers) return false;
    }
  }
  return true;
};

heliportMethods.isHeliport = function (t) {
  return !!this.heliport && t === this.heliport.x + this.heliport.y * this.size;
};

/* The tower on tile (x, y), its ground at height level z, as parent sprites. */
heliportMethods.heliportSprites = function (x, y, z) {
  return this.isHeliport(x + y * this.size) ? [atlasSprite(ATLAS_AIRPORT, HELIPORT_SPRITE, x * 16, y * 16, z * 8)] : [];
};
