/*
 * Map settings, slope and direction tables, and small helpers shared by the other modules.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { isoOf, screenOf } from "./camera.js";
/* Map and generator settings: a 128x128 temperate island, generated as
 * OpenTTD would a map that size, with "Hilly" terrain, "Smooth"
 * smoothness and "Medium" sea level, which leaves a lake now and then;
 * set in the middle of an open sea WORLD_SIZE corners a side, half as wide
 * again as the island, its own north corner at ISLAND_ORIGIN, so some
 * four times the sea lies between it and its copies when panning (the
 * map repeats). */
export const MAP_LOG = 7;
export const MAP_SIZE = 1 << MAP_LOG;
export const WORLD_SIZE = 192;
export const ISLAND_ORIGIN = (WORLD_SIZE - MAP_SIZE) >> 1;
/* The patterns the GPU makes for the clouds, the grass, the beaches and
 * the sea repeat with the map, a whole number of cells across it: n
 * cells across the island's size, as they were made for, are mapCells(n)
 * across the map, so they are as big, give or take a cell's rounding. */
const PATTERN_SCALE = (WORLD_SIZE - 1) / (MAP_SIZE - 1);
export function mapCells(n) {
  return Math.max(1, Math.round(n * PATTERN_SCALE));
}
export const SMOOTHNESS = 1;
export const MAX_HEIGHT_LEVEL = 9;        // tgp.cpp max_height table: Hilly, 128 tiles
export const WATER_PERCENT = 270;         // tgp.cpp _water_percent: Medium
export const MAP_HEIGHT_LIMIT = 30;       // FixSlopes() rock chance denominator

/* Atlases: images indexed by these, built from OpenGFX by the tools/build_opengfx_*.py scripts. */
export const ATLAS_TERRAIN = 0, ATLAS_TREES = 1, ATLAS_TOWN = 2, ATLAS_RAIL = 3, ATLAS_AIRPORT = 4, ATLAS_ROLL = 5, ATLAS_FACTORY = 6, ATLAS_STOPS = 7;
export const CELL_W = 64, CELL_H = 48;
export const ROW_GRASS = 0, ROW_ROUGH = 1, ROW_ROCKS = 2, ROW_WATER = 3;

/* tmpl_groundtiles in OpenGFX: height and y offset per sprite, indexed by
 * SlopeToSpriteOffset(). Every sprite is 64 px wide with x offset -31. */
export const SPRITE_H = [31, 31, 23, 23, 31, 31, 23, 23, 39, 39, 31, 31, 39, 39, 31, 47, 15, 31, 31, 31, 31, 31, 31];
export const SPRITE_Y = [0, 0, 0, 0, 0, 0, 0, 0, -8, -8, -8, -8, -8, -8, -8, -16, 0, -8, -8, 0, 0, 0, 0];

/* slope_type.h */
export const SLOPE_FLAT = 0, SLOPE_W = 1, SLOPE_S = 2, SLOPE_E = 4, SLOPE_N = 8, SLOPE_STEEP = 0x10;

/* landscape.cpp _slope_to_sprite_offset */
export const SLOPE_TO_SPRITE = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0,
  0, 0, 0, 0, 0, 0, 0, 16, 0, 0, 0, 17, 0, 15, 18,
];

/* clear_land.h _landscape_clear_sprites_rough, as atlas columns. */
export const ROUGH_FLAT = [0, 19, 20, 21, 22, 0, 19, 20];

/* water_cmd.cpp _flood_from_dirs, indexed by non-steep slope, as [dx, dy]. */
const N = [-1, -1], NE = [-1, 0], E = [-1, 1], SE = [0, 1], S = [1, 1], SW = [1, 0], W = [1, -1], NW = [0, -1];
export const FLOOD_FROM = [
  [NW, SW, SE, NE], [NE, SE], [NW, NE], [NE], [NW, SW], [], [NW], [N, NW, NE],
  [SW, SE], [SE], [], [E, NE, SE], [SW], [S, SW, SE], [W, SW, NW],
];
export const DIAG = [NE, SE, SW, NW];

export const GROUND_GRASS = 0, GROUND_ROUGH = 1, GROUND_ROCKS = 2, GROUND_SEA = 3, GROUND_SHORE = 4;

/* map_func.h Map::ScaleBySize(): scale a count meant for a 256x256 map. */
export function scaleBySize(n) { return Math.ceil((n << (2 * MAP_LOG - 12)) / 16); }

/* Direction N..NW as world [dx, dy] per step (_delta_coord). */
export const DIR_DELTA = [N, NE, E, SE, S, SW, W, NW];

/* tile_map.h TileHash() */
export function tileHash(x, y) {
  let hash = x >> 4;
  hash ^= x >> 6;
  hash ^= y >> 4;
  hash -= y >> 6;
  return hash;
}

/* One of n, 0 to n - 1, picked by tileHash(x, y), which can be negative. */
export function tileHashPick(x, y, n) {
  const k = tileHash(x, y) % n;
  return k < 0 ? k + n : k;
}

/* The Direction (N..NW) closest to world movement (dx, dy). */
export function directionOf(dx, dy) {
  let best = 0, bestDot = -Infinity;
  DIR_DELTA.forEach((d, i) => {
    const dot = (d[0] * dx + d[1] * dy) / Math.sqrt(d[0] * d[0] + d[1] * d[1]);
    if (dot > bestDot) { bestDot = dot; best = i; }
  });
  return best;
}

/* The cell [x, y, w, h, xoffs, yoffs] of atlas `atlas`, for the sprite
 * lists: its bounding box at world point (wx, wy), z up. */
export function atlasSprite(atlas, cell, wx, wy, z) {
  const [u, v] = screenOf(wx, wy, z);
  return placed([atlas, cell[0], cell[1], cell[2], cell[3], u + cell[4], v + cell[5]], wx, wy, z);
}

/* Sprite e, standing at world point (wx, wy, z), which it keeps, as e.stands, for
 * drawing it from another side. */
export function placed(e, wx, wy, z) { return Object.defineProperty(e, "stands", { value: [wx, wy, z] }); }

/* The same for a picture of what stands on tile (x, y), z up, its bounding
 * box (dx, dy) from the tile's corner that is furthest from the viewer in it. */
export function tileSprite(atlas, cell, x, y, z, dx = 0, dy = 0) {
  const [u, v] = farPoint(x, y, z), [du, dv] = isoOf(dx, dy);
  return placed([atlas, cell[0], cell[1], cell[2], cell[3], u + du + cell[4], v + dv + cell[5]], x * 16 + dx, y * 16 + dy, z);
}

/* Where that corner is on the screen, as its picture has the tile, about its
 * middle, however the map is turned; in whole pixels. */
export function farPoint(x, y, z) {
  const [u, v] = screenOf(x * 16 + 8, y * 16 + 8, z);
  return [Math.round(u), Math.round(v - 16)];
}

/* The direction (N..NW) of a step by its signs, -1 to 1 each; -1 for none. */
const DIR_BY_SIGNS = new Int8Array(9).fill(-1);
DIR_DELTA.forEach((d, i) => { DIR_BY_SIGNS[d[0] * 3 + d[1] + 4] = i; });
export function directionBySigns(sx, sy) { return DIR_BY_SIGNS[sx * 3 + sy + 4]; }
