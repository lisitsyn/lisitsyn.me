/*
 * Rocky land: boulders and stones standing on rough ground, a few to a tile
 * of GROUND_ROCKS. Where they stand is always the same for a tile.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TERRAIN, CELL_H, CELL_W, GROUND_ROCKS, ROW_ROCKS, atlasSprite } from "./map.js";
import { makeRandom } from "./random.js";
import { nearness } from "./camera.js";

export const rockMethods = {};

/* The kinds, in the order of ROCK_MODELS (render/rockmodels.js), the first
 * BIG of them big; how far round it each needs clear of others, in world
 * units; and how many ways each is turned. Their pictures are in the
 * terrain atlas's row ROW_ROCKS (render/rocks.js), all the turns of a kind
 * together, in cells of ROCK_CELL, [w, h, left, top] from the point it stands at. */
const ROOM = [4.6, 4, 5.4, 4.6, 2.4, 3.4], BIG = 4;
export const ROCK_KINDS = ROOM.length, ROCK_TURNS = 3;
export const ROCK_CELL = [CELL_W, CELL_H, -32, -32];
/* A big one on BIG_CHANCE in 100 of the tiles, then small ones up to MOST in
 * all, where there is room in TRIES, EDGE world units from the tile's edges. */
const BIG_CHANCE = 65, MOST = 4, TRIES = 9, EDGE = 2.5;

/* Has tile (x, y) rocks on it? Not where something was built or ploughed. */
rockMethods.hasRocks = function (x, y) {
  const t = x + y * this.size;
  return this.ground[t] === GROUND_ROCKS && this.isInner(x, y) && this.isClear(x, y) && !this.road[t] && !this.rail[t] && this.house[t] < 0 && !this.field[t];
};

/* The rocks of tile (x, y), back to front, as { x, y, kind, turn }, world points. */
rockMethods.rocksOn = function (x, y) {
  const out = [];
  if (!this.hasRocks(x, y)) return out;
  const rnd = makeRandom((x * 7919 + y * 104729 + 1) >>> 0), place = () => EDGE + rnd.range(1024) / 1024 * (16 - 2 * EDGE);
  if (rnd.range(100) < BIG_CHANCE) out.push({ x: place(), y: place(), kind: rnd.range(BIG), turn: rnd.range(ROCK_TURNS) });
  for (let i = 0; i < TRIES && out.length < MOST; i++) {
    const rock = { x: place(), y: place(), kind: BIG + rnd.range(ROCK_KINDS - BIG), turn: rnd.range(ROCK_TURNS) };
    if (out.every((o) => Math.hypot(o.x - rock.x, o.y - rock.y) >= ROOM[o.kind] + ROOM[rock.kind])) out.push(rock);
  }
  return out.map((rock) => ({ ...rock, x: x * 16 + rock.x, y: y * 16 + rock.y })).sort((a, b) => nearness(a.x, a.y) - nearness(b.x, b.y));
};

/* Their sprites (atlasSprite() in map.js), whole pixels from the map origin. */
rockMethods.rockSprites = function (x, y) {
  return this.rocksOn(x, y).map((rock) => {
    const [w, h, left, top] = ROCK_CELL, e = atlasSprite(ATLAS_TERRAIN, [(rock.kind * ROCK_TURNS + rock.turn) * w, ROW_ROCKS * CELL_H, w, h, left, top], rock.x, rock.y, this.pixelZ(rock.x, rock.y));
    [e[5], e[6]] = [Math.round(e[5]), Math.round(e[6])];
    return e;
  });
};
