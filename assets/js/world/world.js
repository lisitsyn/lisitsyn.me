/*
 * The map: terrain, water, rough land and rocks, the start tile and ground sprites; fields, trees, towns, the airport, factories, power stations, oil refineries, road stops, ports, oil rigs, the heliport, the Swiss roll and railways and their track add their methods from fields.js, trees.js, towns.js, airport.js, factories.js, power.js, refineries.js, stops.js, ports.js, oilrigs.js, heliport.js, swissroll.js, rails.js and track.js.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TERRAIN, ATLAS_TOWN, CELL_H, CELL_W, DIAG, FLOOD_FROM, GROUND_ROCKS, GROUND_ROUGH, GROUND_SEA, GROUND_SHORE, ISLAND_ORIGIN, MAP_HEIGHT_LIMIT, MAP_SIZE, MAX_HEIGHT_LEVEL, ROUGH_FLAT, ROW_GRASS, ROW_ROUGH, ROW_WATER, SLOPE_E, SLOPE_FLAT, SLOPE_N, SLOPE_S, SLOPE_STEEP, SLOPE_TO_SPRITE, SLOPE_W, SMOOTHNESS, SPRITE_H, SPRITE_Y, WORLD_SIZE, scaleBySize, tileHash, farPoint, tileSprite } from "./map.js";
import { ON_GROUND } from "./tiles.js";
import { airportMethods } from "./airport.js";
import { factoryMethods } from "./factories.js";
import { powerMethods } from "./power.js";
import { refineryMethods } from "./refineries.js";
import { stopMethods } from "./stops.js";
import { portMethods } from "./ports.js";
import { fieldMethods } from "./fields.js";
import { gardenMethods } from "./gardens.js";
import { heliportMethods } from "./heliport.js";
import { landMethods } from "./land.js";
import { faceHeight } from "./drape.js";
import { oilRigMethods } from "./oilrigs.js";
import { rockMethods } from "./rocks.js";
import { railMethods } from "./rails.js";
import { trackMethods } from "./track.js";
import { rollWorldMethods } from "../extras/swissroll.js";
import { makeRandom } from "./random.js";
import { H2I, I2H, adjustWaterLevel, coastLines, generateHeightMap, sineTransform, smoothCoasts, smoothSlopes } from "./tgp.js";
import { ROAD_FLAT_OFFSET, ROAD_SLOPE_OFFSET, townMethods } from "./towns.js";
import { treeMethods } from "./trees.js";
import { clamp } from "./clamp.js";

/* How far around a tile startTile() looks for land, and how much of it
 * must be. */
const START_RADIUS = 8, START_LAND = 0.75;

/* town: the sprite and house tables from towndata.js. */
export class World {
  constructor(seed, town) {
    this.seed = seed;
    const rnd = makeRandom(seed);
    this.town = town;
    const size = MAP_SIZE, dim = size + 1;
    const hMaxNew = I2H(MAX_HEIGHT_LEVEL);

    /* GenerateTerrainPerlin() with water on every map border, so the land
     * is an island; low ground inland stays as lakes. */
    const hm = generateHeightMap(rnd);
    adjustWaterLevel(hm, hMaxNew);
    const roughness = 7 + 3 * SMOOTHNESS;
    coastLines(hm, seed);
    smoothSlopes(hm, roughness);
    smoothCoasts(hm);
    smoothSlopes(hm, roughness);
    sineTransform(hm, I2H(1), hMaxNew);

    /* The island, in the middle of the open sea (WORLD_SIZE). */
    const world = WORLD_SIZE, o = ISLAND_ORIGIN;
    this.size = world;
    this.island = { x: o, y: o, size };
    this.height = new Uint8Array(world * world);
    this.ground = new Uint8Array(world * world);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        this.height[x + o + (y + o) * world] = clamp(H2I(hm[x + y * dim]), 0, MAX_HEIGHT_LEVEL);
      }
    }

    this.fixSlopes(rnd);
    this.makeWater();
    this.generateClearTiles(rnd);
    this.generateTowns(rnd);
    this.generateAirport();
    this.generateFactories();
    this.generatePowerStations();
    this.generateRefineries();
    this.tidyRoads();
    this.generateBusStops();
    this.generateSwissRoll();
    this.generateRails();
    this.bendTrack();
    this.generateCountryHouses();
    this.generateTrees(rnd);
    this.generatePorts();
    this.generateOilRigs();
    this.generateHeliport();
    this.generateFields();
    this.generateLand();
  }

  isInner(x, y) {
    return x >= 0 && y >= 0 && x < this.size - 1 && y < this.size - 1;
  }

  tileHeight(x, y) {
    return this.height[x + y * this.size];
  }

  /* tile_map.cpp GetTileSlopeGivenHeight(); returns [slope, z]. */
  slope(x, y) {
    const hn = this.tileHeight(x, y);
    const hw = this.tileHeight(x + 1, y);
    const he = this.tileHeight(x, y + 1);
    const hs = this.tileHeight(x + 1, y + 1);
    const hmin = Math.min(hn, hw, he, hs);
    const hmax = Math.max(hn, hw, he, hs);
    let r = SLOPE_FLAT;
    if (hn !== hmin) r |= SLOPE_N;
    if (hw !== hmin) r |= SLOPE_W;
    if (he !== hmin) r |= SLOPE_E;
    if (hs !== hmin) r |= SLOPE_S;
    if (hmax - hmin === 2) r |= SLOPE_STEEP;
    return [r, hmin];
  }

  /* heightmap.cpp FixSlopes() */
  fixSlopes(rnd) {
    let size = this.size, h = this.height, ground = this.ground, row, col, cur;
    const fix = (col, row, cur) => {
      const t = col + row * size;
      if (h[t] >= cur + 2) {
        h[t] = cur + 1;
        if (this.isInner(col, row) && rnd.range(MAP_HEIGHT_LIMIT) <= cur) ground[t] = GROUND_ROCKS;
      }
    };
    for (row = 0; row < size; row++) {
      for (col = 0; col < size; col++) {
        cur = 255;
        if (col !== 0) cur = h[col - 1 + row * size];
        if (row !== 0) cur = Math.min(cur, h[col + (row - 1) * size]);
        fix(col, row, cur);
      }
    }
    for (row = size - 1; row >= 0; row--) {
      for (col = size - 1; col >= 0; col--) {
        cur = 255;
        if (col !== size - 1) cur = h[col + 1 + row * size];
        if (row !== size - 1) cur = Math.min(cur, h[col + (row + 1) * size]);
        fix(col, row, cur);
      }
    }
  }

  /* water_cmd.cpp ConvertGroundTilesIntoWaterTiles() */
  makeWater() {
    const size = this.size;
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const sz = this.slope(x, y), slope = sz[0];
        if (sz[1] !== 0) continue;
        const t = x + y * size;
        if (slope === SLOPE_FLAT) {
          this.ground[t] = GROUND_SEA;
        } else if (slope === SLOPE_N || slope === SLOPE_E || slope === SLOPE_S || slope === SLOPE_W) {
          this.ground[t] = GROUND_SHORE;
        } else {
          const dirs = FLOOD_FROM[slope & ~SLOPE_STEEP];
          for (const dir of dirs) {
            const dx = x + dir[0], dy = y + dir[1];
            if (!this.isInner(dx, dy)) { this.ground[t] = GROUND_SHORE; break; }
            const ds = this.slope(dx, dy)[0] & ~SLOPE_STEEP;
            if (ds === SLOPE_FLAT || ds === SLOPE_N || ds === SLOPE_E || ds === SLOPE_S || ds === SLOPE_W) {
              this.ground[t] = GROUND_SHORE;
              break;
            }
          }
        }
      }
    }
  }

  isSea(x, y) {
    return this.isInner(x, y) && this.ground[x + y * this.size] === GROUND_SEA;
  }

  isClear(x, y) {
    if (!this.isInner(x, y)) return false;
    const t = x + y * this.size, g = this.ground[t];
    return g !== GROUND_SEA && g !== GROUND_SHORE && !this.isAirport(t) && !this.isHeliport(t) && !this.isApproach(t) && !this.isFactory(t) && !this.isStop(t);
  }

  /* clear_cmd.cpp GenerateRough() / GenerateRocks(). Rocks may hop over
   * water but, unlike OpenTTD, never put rocks into it. */
  cluster(rnd, x, y, count, groundType, mayEnter) {
    if (!this.isClear(x, y)) return;
    for (;;) {
      if (this.isClear(x, y)) this.ground[x + y * this.size] = groundType;
      let nx, ny;
      do {
        if (--count === 0) return;
        const d = DIAG[rnd.range(4)];
        nx = x + d[0];
        ny = y + d[1];
      } while (!mayEnter(nx, ny));
      x = nx;
      y = ny;
    }
  }

  /* clear_cmd.cpp GenerateClearTile() */
  generateClearTiles(rnd) {
    const isClear = (x, y) => this.isClear(x, y), mayHaveRocks = (x, y) => this.isInner(x, y);

    let i = scaleBySize((rnd.next() & 0x1FF) + 0x200);
    let gi = scaleBySize((rnd.next() & 0x7F) + 0x80);
    let r;
    /* On the island (MAP_SIZE), not out at sea. */
    const o = this.island.x, n = this.island.size;
    while (i--) {
      r = rnd.next();
      this.cluster(rnd, o + rnd.range(n), o + rnd.range(n), ((r >>> 24) & 7) + 1, GROUND_ROUGH, isClear);
    }
    while (gi--) {
      r = rnd.next();
      this.cluster(rnd, o + rnd.range(n), o + rnd.range(n), ((r >>> 24) & 15) + 5, GROUND_ROCKS, mayHaveRocks);
    }
  }

  /* Where the page opens: the town nearest the map centre or, without towns,
   * the tile nearest the centre with mostly land around it, so the page does
   * not open on a lake or the sea. */
  startTile() {
    let size = this.size, dim = size + 1, x, y;
    if (this.towns.length) {
      const c = (size - 1) / 2;
      const near = this.towns.reduce((a, b) => Math.abs(a.x - c) + Math.abs(a.y - c) <= Math.abs(b.x - c) + Math.abs(b.y - c) ? a : b);
      return [near.x, near.y];
    }
    /* Prefix sums of land tiles. */
    const land = new Int32Array(dim * dim);
    for (y = 0; y < size; y++) {
      for (x = 0; x < size; x++) {
        const g = this.ground[x + y * size];
        const isLand = this.isInner(x, y) && g !== GROUND_SEA && g !== GROUND_SHORE ? 1 : 0;
        land[x + 1 + (y + 1) * dim] = isLand + land[x + (y + 1) * dim] + land[x + 1 + y * dim] - land[x + y * dim];
      }
    }
    const r = START_RADIUS, need = START_LAND * (2 * r + 1) * (2 * r + 1);
    let mid = (size - 1) / 2, best = [Math.round(mid), Math.round(mid)], bestDist = Infinity;
    for (y = r; y < size - r; y++) {
      for (x = r; x < size - r; x++) {
        const count = land[x + r + 1 + (y + r + 1) * dim] - land[x - r + (y + r + 1) * dim]
          - land[x + r + 1 + (y - r) * dim] + land[x - r + (y - r) * dim];
        const dist = (x - mid) * (x - mid) + (y - mid) * (y - mid);
        if (count >= need && dist < bestDist) {
          best = [x, y];
          bestDist = dist;
        }
      }
    }
    return best;
  }

  /* Atlas row and column for a tile, following DrawTile_Clear() and
   * DrawTile_Water(). Shore sprites sit in the same columns as the
   * matching land slopes. */
  sprite(x, y, slope) {
    const g = this.ground[x + y * this.size];
    const offset = SLOPE_TO_SPRITE[slope];
    switch (g) {
      case GROUND_SEA: return [ROW_WATER, 0];
      case GROUND_SHORE: return [ROW_WATER, offset];
      /* Rocks stand on rough ground (rocks.js). */
      case GROUND_ROCKS: case GROUND_ROUGH:
        if (slope !== SLOPE_FLAT) return [ROW_ROUGH, offset];
        return [ROW_ROUGH, ROUGH_FLAT[tileHash(x * 16, y * 16) & 7]];
      default: return [ROW_GRASS, offset];
    }
  }

  /* The ground sprite of a tile as [atlas, sx, sy, w, h, left, top], left
   * and top in screen pixels from the map origin, following DrawTile_Road(),
   * DrawTile_Town(), DrawTile_Clear() and DrawTile_Water(), for rail
   * railGroundSprite(), for the airport airportGroundSprite(), for
   * factories factoryGroundSprite() and for bay stops stopGroundSprite(). */
  groundSprite(x, y, slope, z) {
    let t = x + y * this.size, [u, v] = farPoint(x, y, z * 8), s;
    const rail = this.railGroundSprite(x, y, slope, u, v);
    if (rail) return rail;
    const airport = this.airportGroundSprite(x, y, z);
    if (airport) return airport;
    const factory = this.factoryGroundSprite(x, y, z);
    if (factory) return factory;
    const stop = this.stopGroundSprite(x, y, z);
    if (stop) return stop;
    if (this.road[t]) {
      const offset = slope === SLOPE_FLAT ? ROAD_FLAT_OFFSET[this.roadBits[t]] : ROAD_SLOPE_OFFSET[slope];
      s = this.town.sprites[this.town.roads[this.paved[t] ? "paved" : "grass"][offset]];
      return [ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
    }
    if (this.house[t] >= 0) {
      /* A quay's foundation (DrawFoundation()), its house's ground over it (quaySprites()). */
      if (this.isQuay(x, y)) {
        const e = tileSprite(ATLAS_TOWN, this.town.sprites[this.town.foundations[slope]], x, y, z * 8);
        e.push(ON_GROUND);
        return Object.defineProperty(e, "lies", { value: true });
      }
      s = this.town.sprites[this.houseTile(x, y)[0]];
      return [ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
    }
    const field = this.fieldGroundSprite(x, y, slope, u, v);
    if (field) return field;
    const sp = this.sprite(x, y, slope), col = sp[1];
    return [ATLAS_TERRAIN, col * CELL_W, sp[0] * CELL_H, CELL_W, SPRITE_H[col], u - 31, v + SPRITE_Y[col]];
  }

  /* Ground height in world units under a world position, like GetSlopePixelZ(),
   * on open ground that of the smooth land over it (land.js).
   * The map wraps around (see Viewport.prototype.period()), so positions
   * off it are on one of its copies. */
  pixelZ(wx, wy) {
    const n = this.size - 1;
    const gx = wx / 16 - Math.floor(wx / 16 / n) * n, gy = wy / 16 - Math.floor(wy / 16 / n) * n;
    const tx = Math.min(Math.floor(gx), n - 1), ty = Math.min(Math.floor(gy), n - 1);
    const fx = gx - tx, fy = gy - ty;
    const hn = this.tileHeight(tx, ty), hw = this.tileHeight(tx + 1, ty);
    const he = this.tileHeight(tx, ty + 1), hs = this.tileHeight(tx + 1, ty + 1);
    if (this.land && this.isOpen(tx, ty)) return faceHeight(hn, hw, he, hs, fx, fy) * 8 + this.landLift(tx, ty, fx, fy);
    const h = hn * (1 - fx) * (1 - fy) + hw * fx * (1 - fy) + he * (1 - fx) * fy + hs * fx * fy;
    return h * 8;
  }
}

Object.assign(World.prototype, fieldMethods, gardenMethods, treeMethods, townMethods, airportMethods, factoryMethods, powerMethods, refineryMethods, stopMethods, railMethods, trackMethods, rollWorldMethods, portMethods, oilRigMethods, heliportMethods, rockMethods, landMethods);
