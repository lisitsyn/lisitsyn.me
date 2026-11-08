/*
 * Random OpenTTD-style terrain drawn with OpenGFX sprites.
 *
 * The generator and drawing rules are ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD): src/tgp.cpp, src/heightmap.cpp,
 * src/tile_map.cpp, src/landscape.cpp, src/clear_cmd.cpp, src/water_cmd.cpp,
 * src/tree_cmd.cpp, src/town_cmd.cpp and src/road_cmd.cpp.
 * Sprites come from OpenGFX (https://github.com/OpenTTD/OpenGFX).
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
(function () {
  "use strict";

  /* Map and generator settings: a 128x128 temperate map, small enough that
   * its island shows when panning, with "Hilly" terrain, "Smooth" smoothness
   * and "Medium" sea level, which leaves a lake now and then. */
  var MAP_LOG = 7;
  var MAP_SIZE = 1 << MAP_LOG;
  var SMOOTHNESS = 1;
  var MAX_HEIGHT_LEVEL = 9;        // tgp.cpp max_height table: Hilly, 128 tiles
  var WATER_PERCENT = 270;         // tgp.cpp _water_percent: Medium
  var MAP_HEIGHT_LIMIT = 30;       // FixSlopes() rock chance denominator

  /* Atlases built from OpenGFX by tools/build_opengfx_atlas.py,
   * tools/build_opengfx_trees.py, tools/build_opengfx_town.py,
   * tools/build_opengfx_aircraft.py and tools/build_opengfx_trucks.py. */
  var ATLAS_URL = "/assets/images/opengfx/terrain.png";
  var TREES_URL = "/assets/images/opengfx/trees.png";
  var TOWN_URL = "/assets/images/opengfx/town.png";
  var TOWN_DATA_URL = "/assets/images/opengfx/town.json";
  var ATLAS_TERRAIN = 0, ATLAS_TREES = 1, ATLAS_TOWN = 2;
  var AIRCRAFT_URL = "/assets/images/opengfx/aircraft.png";
  var TRUCKS_URL = "/assets/images/opengfx/trucks.png";
  var CELL_W = 64, CELL_H = 48;
  var ROW_GRASS = 0, ROW_ROUGH = 1, ROW_ROCKS = 2, ROW_WATER = 3;

  /* tmpl_groundtiles in OpenGFX: height and y offset per sprite, indexed by
   * SlopeToSpriteOffset(). Every sprite is 64 px wide with x offset -31. */
  var SPRITE_H = [31, 31, 23, 23, 31, 31, 23, 23, 39, 39, 31, 31, 39, 39, 31, 47, 15, 31, 31, 31, 31, 31, 31];
  var SPRITE_Y = [0, 0, 0, 0, 0, 0, 0, 0, -8, -8, -8, -8, -8, -8, -8, -16, 0, -8, -8, 0, 0, 0, 0];

  /* slope_type.h */
  var SLOPE_FLAT = 0, SLOPE_W = 1, SLOPE_S = 2, SLOPE_E = 4, SLOPE_N = 8, SLOPE_STEEP = 0x10;

  /* landscape.cpp _slope_to_sprite_offset */
  var SLOPE_TO_SPRITE = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0,
    0, 0, 0, 0, 0, 0, 0, 16, 0, 0, 0, 17, 0, 15, 18,
  ];

  /* clear_land.h _landscape_clear_sprites_rough, as atlas columns. */
  var ROUGH_FLAT = [0, 19, 20, 21, 22, 0, 19, 20];

  /* water_cmd.cpp _flood_from_dirs, indexed by non-steep slope, as [dx, dy]. */
  var N = [-1, -1], NE = [-1, 0], E = [-1, 1], SE = [0, 1], S = [1, 1], SW = [1, 0], W = [1, -1], NW = [0, -1];
  var FLOOD_FROM = [
    [NW, SW, SE, NE], [NE, SE], [NW, NE], [NE], [NW, SW], [], [NW], [N, NW, NE],
    [SW, SE], [SE], [], [E, NE, SE], [SW], [S, SW, SE], [W, SW, NW],
  ];
  var DIAG = [NE, SE, SW, NW];

  var GROUND_GRASS = 0, GROUND_ROUGH = 1, GROUND_ROCKS = 2, GROUND_SEA = 3, GROUND_SHORE = 4;

  /* map_func.h Map::ScaleBySize(): scale a count meant for a 256x256 map. */
  function scaleBySize(n) { return Math.ceil((n << (2 * MAP_LOG - 12)) / 16); }

  /* --- Random numbers -------------------------------------------------- */

  function makeRandom(seed) {
    var a = seed >>> 0;
    function next() {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0);
    }
    return {
      next: next,
      range: function (n) { return Math.floor(next() / 4294967296 * n); },
    };
  }

  /* --- TGP heightmap (tgp.cpp) ----------------------------------------- */

  var HEIGHT_DECIMAL_BITS = 4;
  var AMPLITUDE_DECIMAL_BITS = 10;
  var MAX_TGP_FREQUENCIES = 10;
  var WATER_PERCENT_FACTOR = 1024;
  var AMPLITUDES = [
    [16000, 5600, 1968, 688, 240, 16, 16],
    [24000, 12800, 6400, 2700, 1024, 128, 16],
    [32000, 19200, 12800, 8000, 3200, 256, 64],
    [48000, 24000, 19200, 16000, 8000, 512, 320],
  ];
  var EXTRAPOLATION_FACTORS = [3.3, 2.8, 2.3, 1.8];

  function I2H(i) { return i << HEIGHT_DECIMAL_BITS; }
  function H2I(i) { return i >> HEIGHT_DECIMAL_BITS; }
  function A2H(i) { return i >> (AMPLITUDE_DECIMAL_BITS - HEIGHT_DECIMAL_BITS); }

  function getAmplitude(frequency) {
    var table = AMPLITUDES[SMOOTHNESS];
    var index = frequency - MAX_TGP_FREQUENCIES + table.length;
    var amplitude = table[Math.max(0, index)];
    if (index >= 0) return amplitude;

    var heightRange = I2H(16);
    do {
      amplitude = Math.trunc(EXTRAPOLATION_FACTORS[SMOOTHNESS] * amplitude);
      heightRange <<= 1;
      index++;
    } while (index < 0);
    var scale = Math.trunc((I2H(MAX_HEIGHT_LEVEL) - heightRange) / heightRange);
    return Math.min(Math.max(scale, 0), 1) * amplitude;
  }

  function generateHeightMap(rnd) {
    var size = MAP_SIZE, dim = size + 1;
    var h = new Int16Array(dim * dim);
    function randomHeight(rMax) { return A2H(rnd.range(2 * rMax + 1) - rMax); }

    var start = Math.max(MAX_TGP_FREQUENCIES - MAP_LOG, 0);
    var first = true;
    for (var frequency = start; frequency < MAX_TGP_FREQUENCIES; frequency++) {
      var amplitude = getAmplitude(frequency);
      if (amplitude === 0) continue;

      var step = 1 << (MAX_TGP_FREQUENCIES - frequency - 1);
      var x, y;
      if (first) {
        for (y = 0; y <= size; y += step) {
          for (x = 0; x <= size; x += step) h[x + y * dim] = randomHeight(amplitude);
        }
        first = false;
        continue;
      }
      for (y = 0; y <= size; y += 2 * step) {
        for (x = 0; x <= size - 2 * step; x += 2 * step) {
          h[x + step + y * dim] = Math.trunc((h[x + y * dim] + h[x + 2 * step + y * dim]) / 2);
        }
      }
      for (y = 0; y <= size - 2 * step; y += 2 * step) {
        for (x = 0; x <= size; x += step) {
          h[x + (y + step) * dim] = Math.trunc((h[x + y * dim] + h[x + (y + 2 * step) * dim]) / 2);
        }
      }
      for (y = 0; y <= size; y += step) {
        for (x = 0; x <= size; x += step) h[x + y * dim] += randomHeight(amplitude);
      }
    }
    return h;
  }

  function adjustWaterLevel(h, hMaxNew) {
    var hMin = Infinity, hMax = -Infinity, i;
    for (i = 0; i < h.length; i++) {
      if (h[i] < hMin) hMin = h[i];
      if (h[i] > hMax) hMax = h[i];
    }
    var hist = new Int32Array(hMax - hMin + 1);
    for (i = 0; i < h.length; i++) hist[h[i] - hMin]++;

    var desired = WATER_PERCENT * MAP_SIZE * MAP_SIZE / WATER_PERCENT_FACTOR;
    var level = hMin, tiles = 0;
    for (; level < hMax; level++) {
      tiles += hist[level - hMin];
      if (tiles >= desired) break;
    }
    for (i = 0; i < h.length; i++) {
      var v = Math.trunc(hMaxNew * (h[i] - level) / (hMax - level)) + I2H(1);
      if (v < 0) v = I2H(0);
      if (v >= hMaxNew) v = hMaxNew - 1;
      h[i] = v;
    }
  }

  function smoothSlopes(h, dhMax) {
    var size = MAP_SIZE, dim = size + 1, x, y, limit;
    for (y = 0; y <= size; y++) {
      for (x = 0; x <= size; x++) {
        limit = Math.min(h[(x > 0 ? x - 1 : x) + y * dim], h[x + (y > 0 ? y - 1 : y) * dim]) + dhMax;
        if (h[x + y * dim] > limit) h[x + y * dim] = limit;
      }
    }
    for (y = size; y >= 0; y--) {
      for (x = size; x >= 0; x--) {
        limit = Math.min(h[(x < size ? x + 1 : x) + y * dim], h[x + (y < size ? y + 1 : y) * dim]) + dhMax;
        if (h[x + y * dim] > limit) h[x + y * dim] = limit;
      }
    }
  }

  /* SineTransformNormal(), used for temperate maps. */
  function sineTransform(h, hMin, hMax) {
    for (var i = 0; i < h.length; i++) {
      if (h[i] < hMin) continue;
      var f = (h[i] - hMin) / (hMax - hMin);
      f = 0.5 * (Math.sin((2 * f - 1) * Math.PI / 2) + 1);
      var v = Math.trunc(f * (hMax - hMin) + hMin);
      if (v < 0) v = I2H(0);
      if (v >= hMax) v = hMax - 1;
      h[i] = v;
    }
  }

  /* --- Coast lines (tgp.cpp) ------------------------------------------- */

  /* IntNoise(): only the low 31 bits of the result matter, so 32-bit
   * arithmetic gives the same values as OpenTTD's 64-bit longs. */
  function intNoise(x, y, prime, seed) {
    var n = (x + Math.imul(y, prime) + seed) | 0;
    n = (n << 13) ^ n;
    var v = (Math.imul(n, (Math.imul(Math.imul(n, n), 15731) + 789221) | 0) + 1376312589) & 0x7fffffff;
    return 1 - v / 1073741824;
  }

  /* InterpolatedNoise() */
  function interpolatedNoise(x, y, prime, seed) {
    var ix = Math.trunc(x), iy = Math.trunc(y);
    var fx = x - ix, fy = y - iy;
    var v1 = intNoise(ix, iy, prime, seed), v2 = intNoise(ix + 1, iy, prime, seed);
    var v3 = intNoise(ix, iy + 1, prime, seed), v4 = intNoise(ix + 1, iy + 1, prime, seed);
    var i1 = v1 + fx * (v2 - v1), i2 = v3 + fx * (v4 - v3);
    return i1 + fy * (i2 - i1);
  }

  /* PerlinCoastNoise2D() */
  function perlinCoastNoise(x, y, p, prime, seed) {
    var OCTAVES = 6;
    var total = 0, maxValue = 0, frequency = 1 / (1 << OCTAVES), amplitude = 1;
    for (var i = 0; i < OCTAVES; i++) {
      total += interpolatedNoise(x * frequency, y * frequency, prime, seed) * amplitude;
      maxValue += amplitude;
      frequency *= 2;
      amplitude *= p;
    }
    return total / maxValue;
  }

  /* HeightMapCoastLines() with water on all four borders: sink a ragged
   * strip along every edge to sea level. */
  function coastLines(h, seed) {
    var size = MAP_SIZE, dim = size + 1, x, y, d;
    var jagged = Math.min(12 + Math.trunc(size * size / 4096) + 1, 64);
    var smooth = Math.min(Math.trunc(size / 32), 32);
    function depth(x, p1, p2, p3) {
      return 2
        + smooth * (1 + perlinCoastNoise(x, x, 0.2, p1, seed))
        + jagged * Math.abs(perlinCoastNoise(x, x, 0.5, p2, seed))
        + 8 * Math.abs(perlinCoastNoise(x, x, 0.8, p3, seed));
    }
    for (y = 0; y <= size; y++) {
      d = depth(y, 67, 179, 53);
      for (x = 0; x < d; x++) h[x + y * dim] = 0;
      d = depth(y, 199, 67, 101);
      for (x = size; x > size - 1 - d; x--) h[x + y * dim] = 0;
    }
    for (x = 0; x <= size; x++) {
      d = depth(x, 179, 211, 167);
      for (y = 0; y < d; y++) h[x + y * dim] = 0;
      d = depth(x, 101, 193, 71);
      for (y = size; y > size - 1 - d; y--) h[x + y * dim] = 0;
    }
  }

  /* HeightMapSmoothCoastInDirection(): find the coast going inland from
   * the edge and let the land rise gently from it. */
  function smoothCoastInDirection(h, orgX, orgY, dirX, dirY) {
    var size = MAP_SIZE, dim = size + 1;
    var MAX_COAST_DIST_FROM_EDGE = 100, MAX_COAST_SMOOTH_DEPTH = 35;
    function valid(x, y) { return x >= 0 && x < size && y >= 0 && y < size; }
    var x = orgX, y = orgY, ed = 0, depth;
    for (; valid(x, y) && ed < MAX_COAST_DIST_FROM_EDGE; x += dirX, y += dirY, ed++) {
      if (h[x + y * dim] >= I2H(1)) break;
      if (valid(x + dirY, y + dirX) && h[x + dirY + (y + dirX) * dim] > 0) break;
      if (valid(x - dirY, y - dirX) && h[x - dirY + (y - dirX) * dim] > 0) break;
    }
    var prev = I2H(1);
    for (depth = 0; valid(x, y) && depth <= MAX_COAST_SMOOTH_DEPTH; depth++, x += dirX, y += dirY) {
      var v = Math.min(h[x + y * dim], prev + 4 + depth);
      h[x + y * dim] = v;
      prev = v;
    }
  }

  /* HeightMapSmoothCoasts() with water on all four borders. */
  function smoothCoasts(h) {
    var size = MAP_SIZE, i;
    for (i = 0; i < size; i++) {
      smoothCoastInDirection(h, i, 0, 0, 1);
      smoothCoastInDirection(h, i, size - 1, 0, -1);
    }
    for (i = 0; i < size; i++) {
      smoothCoastInDirection(h, 0, i, 1, 0);
      smoothCoastInDirection(h, size - 1, i, -1, 0);
    }
  }

  /* --- World ----------------------------------------------------------- */

  /* town: the sprite and house tables from town.json. */
  function World(seed, town) {
    var rnd = makeRandom(seed);
    this.town = town;
    var size = MAP_SIZE, dim = size + 1;
    var hMaxNew = I2H(MAX_HEIGHT_LEVEL);

    /* GenerateTerrainPerlin() with water on every map border, so the land
     * is an island; low ground inland stays as lakes. */
    var hm = generateHeightMap(rnd);
    adjustWaterLevel(hm, hMaxNew);
    var roughness = 7 + 3 * SMOOTHNESS;
    coastLines(hm, seed);
    smoothSlopes(hm, roughness);
    smoothCoasts(hm);
    smoothSlopes(hm, roughness);
    sineTransform(hm, I2H(1), hMaxNew);

    this.size = size;
    this.height = new Uint8Array(size * size);
    this.ground = new Uint8Array(size * size);
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        this.height[x + y * size] = Math.min(Math.max(H2I(hm[x + y * dim]), 0), MAX_HEIGHT_LEVEL);
      }
    }

    this.fixSlopes(rnd);
    this.makeWater();
    this.generateClearTiles(rnd);
    this.generateTowns(rnd);
    this.generateTrees(rnd);
  }

  World.prototype.isInner = function (x, y) {
    return x >= 0 && y >= 0 && x < this.size - 1 && y < this.size - 1;
  };

  World.prototype.tileHeight = function (x, y) {
    return this.height[x + y * this.size];
  };

  /* tile_map.cpp GetTileSlopeGivenHeight(); returns [slope, z]. */
  World.prototype.slope = function (x, y) {
    var hn = this.tileHeight(x, y);
    var hw = this.tileHeight(x + 1, y);
    var he = this.tileHeight(x, y + 1);
    var hs = this.tileHeight(x + 1, y + 1);
    var hmin = Math.min(hn, hw, he, hs);
    var hmax = Math.max(hn, hw, he, hs);
    var r = SLOPE_FLAT;
    if (hn !== hmin) r |= SLOPE_N;
    if (hw !== hmin) r |= SLOPE_W;
    if (he !== hmin) r |= SLOPE_E;
    if (hs !== hmin) r |= SLOPE_S;
    if (hmax - hmin === 2) r |= SLOPE_STEEP;
    return [r, hmin];
  };

  /* heightmap.cpp FixSlopes() */
  World.prototype.fixSlopes = function (rnd) {
    var size = this.size, h = this.height, ground = this.ground, row, col, cur;
    var self = this;
    function fix(col, row, cur) {
      var t = col + row * size;
      if (h[t] >= cur + 2) {
        h[t] = cur + 1;
        if (self.isInner(col, row) && rnd.range(MAP_HEIGHT_LIMIT) <= cur) ground[t] = GROUND_ROCKS;
      }
    }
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
  };

  /* water_cmd.cpp ConvertGroundTilesIntoWaterTiles() */
  World.prototype.makeWater = function () {
    var size = this.size;
    for (var y = 0; y < size - 1; y++) {
      for (var x = 0; x < size - 1; x++) {
        var sz = this.slope(x, y), slope = sz[0];
        if (sz[1] !== 0) continue;
        var t = x + y * size;
        if (slope === SLOPE_FLAT) {
          this.ground[t] = GROUND_SEA;
        } else if (slope === SLOPE_N || slope === SLOPE_E || slope === SLOPE_S || slope === SLOPE_W) {
          this.ground[t] = GROUND_SHORE;
        } else {
          var dirs = FLOOD_FROM[slope & ~SLOPE_STEEP];
          for (var i = 0; i < dirs.length; i++) {
            var dx = x + dirs[i][0], dy = y + dirs[i][1];
            if (!this.isInner(dx, dy)) { this.ground[t] = GROUND_SHORE; break; }
            var ds = this.slope(dx, dy)[0] & ~SLOPE_STEEP;
            if (ds === SLOPE_FLAT || ds === SLOPE_N || ds === SLOPE_E || ds === SLOPE_S || ds === SLOPE_W) {
              this.ground[t] = GROUND_SHORE;
              break;
            }
          }
        }
      }
    }
  };

  World.prototype.isClear = function (x, y) {
    if (!this.isInner(x, y)) return false;
    var g = this.ground[x + y * this.size];
    return g !== GROUND_SEA && g !== GROUND_SHORE;
  };

  /* clear_cmd.cpp GenerateRough() / GenerateRocks(). Rocks may hop over
   * water but, unlike OpenTTD, never put rocks into it. */
  World.prototype.cluster = function (rnd, x, y, count, groundType, mayEnter) {
    if (!this.isClear(x, y)) return;
    for (;;) {
      if (this.isClear(x, y)) this.ground[x + y * this.size] = groundType;
      var nx, ny;
      do {
        if (--count === 0) return;
        var d = DIAG[rnd.range(4)];
        nx = x + d[0];
        ny = y + d[1];
      } while (!mayEnter(nx, ny));
      x = nx;
      y = ny;
    }
  };

  /* clear_cmd.cpp GenerateClearTile() */
  World.prototype.generateClearTiles = function (rnd) {
    var self = this;
    function isClear(x, y) { return self.isClear(x, y); }
    function mayHaveRocks(x, y) { return self.isInner(x, y); }

    var i = scaleBySize((rnd.next() & 0x1FF) + 0x200);
    var gi = scaleBySize((rnd.next() & 0x7F) + 0x80);
    var r;
    while (i--) {
      r = rnd.next();
      this.cluster(rnd, rnd.range(this.size), rnd.range(this.size), ((r >>> 24) & 7) + 1, GROUND_ROUGH, isClear);
    }
    while (gi--) {
      r = rnd.next();
      this.cluster(rnd, rnd.range(this.size), rnd.range(this.size), ((r >>> 24) & 15) + 5, GROUND_ROCKS, mayHaveRocks);
    }
  };

  /* Where the page opens: the town nearest the map centre or, without towns,
   * the tile nearest the centre with mostly land around it, so the page does
   * not open on a lake or the sea. */
  var START_RADIUS = 8, START_LAND = 0.75;
  World.prototype.startTile = function () {
    var size = this.size, dim = size + 1, x, y;
    if (this.towns.length) {
      var c = (size - 1) / 2;
      var near = this.towns.reduce(function (a, b) {
        return Math.abs(a.x - c) + Math.abs(a.y - c) <= Math.abs(b.x - c) + Math.abs(b.y - c) ? a : b;
      });
      return [near.x, near.y];
    }
    /* Prefix sums of land tiles. */
    var land = new Int32Array(dim * dim);
    for (y = 0; y < size; y++) {
      for (x = 0; x < size; x++) {
        var g = this.ground[x + y * size];
        var isLand = this.isInner(x, y) && g !== GROUND_SEA && g !== GROUND_SHORE ? 1 : 0;
        land[x + 1 + (y + 1) * dim] = isLand + land[x + (y + 1) * dim] + land[x + 1 + y * dim] - land[x + y * dim];
      }
    }
    var r = START_RADIUS, need = START_LAND * (2 * r + 1) * (2 * r + 1);
    var mid = (size - 1) / 2, best = [Math.round(mid), Math.round(mid)], bestDist = Infinity;
    for (y = r; y < size - r; y++) {
      for (x = r; x < size - r; x++) {
        var count = land[x + r + 1 + (y + r + 1) * dim] - land[x - r + (y + r + 1) * dim]
          - land[x + r + 1 + (y - r) * dim] + land[x - r + (y - r) * dim];
        var dist = (x - mid) * (x - mid) + (y - mid) * (y - mid);
        if (count >= need && dist < bestDist) {
          best = [x, y];
          bestDist = dist;
        }
      }
    }
    return best;
  };

  /* --- Trees (tree_cmd.cpp) ------------------------------------------- */

  var NO_TREE = 255;
  var TREE_COUNT_TEMPERATE = 12;
  var TREE_GROWN = 3, TREE_DEAD = 6;
  var DEFAULT_TREE_STEPS = 1000;
  var GROVE_SEGMENTS = 16, GROVE_RADIUS = 16;
  var MAP_HEIGHT_LIMIT_ORIGINAL = 15;

  /* CanPlantTreesOnTile(): clear land without rocks, or coast that is not a
   * single raised corner. */
  World.prototype.canPlantTree = function (x, y) {
    if (!this.isInner(x, y)) return false;
    var t = x + y * this.size;
    if (this.treeType[t] !== NO_TREE || this.road[t] || this.house[t] >= 0) return false;
    switch (this.ground[t]) {
      case GROUND_ROCKS: case GROUND_SEA: return false;
      case GROUND_SHORE:
        var slope = this.slope(x, y)[0];
        return slope !== SLOPE_N && slope !== SLOPE_E && slope !== SLOPE_S && slope !== SLOPE_W;
      default: return true;
    }
  };

  /* PlaceTree(): type, count and growth come from the random bits. */
  World.prototype.placeTree = function (x, y, r) {
    var t = x + y * this.size;
    this.treeType[t] = ((r >>> 24) & 0xFF) * TREE_COUNT_TEMPERATE >> 8;
    this.treeCount[t] = ((r >>> 22) & 3) + 1;
    this.treeGrowth[t] = Math.min((r >>> 16) & 7, TREE_DEAD);
    /* Rerandomise the ground to grass or rough, except on the shore. */
    if (this.ground[t] !== GROUND_SHORE) this.ground[t] = (r >>> 28) & 1 ? GROUND_ROUGH : GROUND_GRASS;
  };

  /* CreateRandomStarShapedPolygon(): the outline of a tree group. */
  function randomGrove(rnd) {
    var PHASE_DIVISOR = 2147483647 / Math.PI * 2;
    var harmonics = [
      [GROVE_RADIUS / 2, rnd.next() / PHASE_DIVISOR, 1],
      [GROVE_RADIUS / 4, rnd.next() / PHASE_DIVISOR, 2],
      [GROVE_RADIUS / 8, rnd.next() / PHASE_DIVISOR, 3],
      [GROVE_RADIUS / 16, rnd.next() / PHASE_DIVISOR, 4],
    ];
    var shape = [], theta = 0, step = Math.PI * 2 / GROVE_SEGMENTS;
    for (var i = 0; i < GROVE_SEGMENTS; i++) {
      var deviation = 0;
      for (var k = 0; k < harmonics.length; k++) {
        deviation += Math.sin((theta + harmonics[k][1]) * harmonics[k][2]) * harmonics[k][0];
      }
      var radius = GROVE_RADIUS / 2 + deviation / 2;
      shape.push([Math.trunc(Math.cos(theta) * radius), Math.trunc(Math.sin(theta) * radius)]);
      theta += step;
    }
    return shape;
  }

  /* IsPointInTriangle() */
  function inTriangle(x, y, v1, v2, v3) {
    var s = (v1[0] - v3[0]) * (y - v3[1]) - (v1[1] - v3[1]) * (x - v3[0]);
    var t = (v2[0] - v1[0]) * (y - v1[1]) - (v2[1] - v1[1]) * (x - v1[0]);
    if ((s < 0) !== (t < 0) && s !== 0 && t !== 0) return false;
    var d = (v3[0] - v2[0]) * (y - v2[1]) - (v3[1] - v2[1]) * (x - v2[0]);
    return (d < 0) === (s + t <= 0);
  }

  /* IsPointInStarShapedPolygon() */
  function inGrove(x, y, shape) {
    for (var i = 0; i < shape.length; i++) {
      if (inTriangle(x, y, shape[i], shape[(i + 1) % shape.length], [0, 0])) return true;
    }
    return false;
  }

  /* PlaceTreeGroups() */
  World.prototype.placeTreeGroups = function (rnd, groups) {
    var mask = this.size - 1;
    do {
      var c = rnd.next();
      var cx = c & mask, cy = (c >>> MAP_LOG) & mask;
      var grove = randomGrove(rnd);
      for (var i = 0; i < DEFAULT_TREE_STEPS; i++) {
        var r = rnd.next();
        var dx = (r & 31) - GROVE_RADIUS, dy = ((r >>> 8) & 31) - GROVE_RADIUS;
        if (!this.canPlantTree(cx + dx, cy + dy) || !inGrove(dx, dy, grove)) continue;
        this.placeTree(cx + dx, cy + dy, r);
      }
    } while (--groups);
  };

  /* PlaceTreeAtSameHeight() */
  World.prototype.placeTreeAtSameHeight = function (rnd, x, y, height) {
    for (var i = 0; i < DEFAULT_TREE_STEPS; i++) {
      var r = rnd.next();
      var dx = (r & 31) - 16, dy = ((r >>> 8) & 31) - 16;
      if (Math.abs(dx) + Math.abs(dy) > 16) continue;
      if (!this.canPlantTree(x + dx, y + dy)) continue;
      if (Math.abs(this.slope(x + dx, y + dy)[1] - height) > 2) continue;
      this.placeTree(x + dx, y + dy, r);
      break;
    }
  };

  /* PlaceTreesRandomly() with the "Improved" tree placer. */
  World.prototype.placeTreesRandomly = function (rnd) {
    var mask = this.size - 1;
    var i = scaleBySize(DEFAULT_TREE_STEPS);
    do {
      var r = rnd.next();
      var x = r & mask, y = (r >>> MAP_LOG) & mask;
      if (!this.canPlantTree(x, y)) continue;
      this.placeTree(x, y, r);
      var ht = this.slope(x, y)[1];
      var j = Math.trunc(ht * 2 * MAP_HEIGHT_LIMIT_ORIGINAL / MAP_HEIGHT_LIMIT);
      while (j--) this.placeTreeAtSameHeight(rnd, x, y, ht);
    } while (--i);
  };

  /* GenerateTrees() for a temperate map with the "Improved" tree placer. */
  World.prototype.generateTrees = function (rnd) {
    var n = this.size * this.size;
    this.treeType = new Uint8Array(n).fill(NO_TREE);
    this.treeCount = new Uint8Array(n);
    this.treeGrowth = new Uint8Array(n);
    this.placeTreeGroups(rnd, scaleBySize((rnd.next() & 31) + 25));
    for (var i = 2; i; i--) this.placeTreesRandomly(rnd);
  };

  /* Atlas row and column for a tile, following DrawTile_Clear() and
   * DrawTile_Water(). Shore sprites sit in the same columns as the
   * matching land slopes. */
  World.prototype.sprite = function (x, y, slope) {
    var g = this.ground[x + y * this.size];
    var offset = SLOPE_TO_SPRITE[slope];
    switch (g) {
      case GROUND_SEA: return [ROW_WATER, 0];
      case GROUND_SHORE: return [ROW_WATER, offset];
      case GROUND_ROCKS: return [ROW_ROCKS, offset];
      case GROUND_ROUGH:
        if (slope !== SLOPE_FLAT) return [ROW_ROUGH, offset];
        return [ROW_ROUGH, ROUGH_FLAT[tileHash(x * 16, y * 16) & 7]];
      default: return [ROW_GRASS, offset];
    }
  };

  /* tree_land.h _tree_layout_xy */
  var TREE_LAYOUT_XY = [
    [[9, 3], [1, 8], [0, 0], [8, 9]],
    [[4, 4], [9, 1], [6, 9], [0, 9]],
    [[9, 1], [0, 9], [6, 6], [3, 0]],
    [[3, 9], [8, 2], [9, 9], [1, 5]],
  ];

  /* tree_land.h _tree_layout_sprite for the temperate tree types, as rows of
   * the tree atlas (sprite 1576 + 7 * row). */
  var TREE_LAYOUT_SPRITE = [
    [6,7,8,9], [6,9,10,11], [6,10,7,11], [6,6,8,10],
    [8,9,7,6], [8,11,8,8], [8,6,6,10], [8,11,9,7],
    [11,8,11,11], [11,7,6,6], [11,10,6,6], [11,9,7,9],
    [0,6,8,1], [0,2,11,4], [0,6,3,10], [0,9,4,6],
    [4,7,8,0], [4,5,7,2], [4,11,6,3], [4,3,10,6],
    [2,2,0,2], [2,3,2,2], [2,5,2,2], [2,2,2,2],
    [5,0,1,2], [5,3,4,2], [5,2,3,0], [5,5,2,3],
    [1,4,4,2], [1,1,2,0], [1,5,2,2], [1,2,1,2],
    [12,11,13,12], [12,17,12,7], [12,12,12,18], [12,15,10,14],
    [14,14,16,14], [14,16,13,14], [14,12,15,14], [14,13,18,17],
    [16,14,16,6], [16,16,8,9], [16,12,18,16], [16,16,16,15],
    [18,18,12,8], [18,17,18,6], [18,12,18,15], [18,15,17,18],
  ];

  /* Per tree atlas row, the OpenGFX sprite [w, h, xoffs, yoffs]; printed by
   * tools/build_opengfx_trees.py. */
  var TREE_VIEWS = [[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[35,80,-19,-73],[35,80,-19,-73],[35,80,-19,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[35,80,-19,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73],[45,80,-24,-73]];
  var TREE_CELL_W = 48, TREE_CELL_H = 80;

  function countBits(v) {
    var n = 0;
    for (; v; v &= v - 1) n++;
    return n;
  }

  /* DrawTile_Trees(): the tree sprites on a tile, back to front, as
   * sprite entries (see World.prototype.groundSprite). */
  World.prototype.treeSprites = function (x, y, slope, z) {
    var t = x + y * this.size;
    if (this.treeType[t] === NO_TREE) return [];
    var tmp = countBits((y << MAP_LOG | x) + x * 16 + y * 16);
    var s = TREE_LAYOUT_SPRITE[(tmp & 3) + (this.treeType[t] << 2)];
    var d = TREE_LAYOUT_XY[(tmp >> 2) & 3];
    var trees = this.treeCount[t], list = [], i;
    for (i = 0; i < trees; i++) {
      list.push({ row: s[i], growth: i === trees - 1 ? this.treeGrowth[t] : TREE_GROWN, x: d[i][0], y: d[i][1] });
    }
    /* GetSlopeMaxPixelZ() / 2 */
    var pz = z * 8 + (slope === SLOPE_FLAT ? 0 : slope & SLOPE_STEEP ? 16 : 8) / 2;
    var out = [];
    for (; trees > 0; trees--) {
      var mi = 0;
      for (i = 1; i < trees; i++) {
        if (list[i].x + list[i].y < list[mi].x + list[mi].y) mi = i;
      }
      var e = list[mi], v = TREE_VIEWS[e.row];
      var wx = x * 16 + e.x, wy = y * 16 + e.y;
      out.push([ATLAS_TREES, e.growth * TREE_CELL_W, e.row * TREE_CELL_H, v[0], v[1], (wy - wx) * 2 + v[2], wx + wy - pz + v[3]]);
      list[mi] = list[trees - 1];
    }
    return out;
  };

  /* tile_map.h TileHash() */
  function tileHash(x, y) {
    var hash = x >> 4;
    hash ^= x >> 6;
    hash ^= y >> 4;
    hash -= y >> 6;
    return hash;
  }

  /* --- Towns (town_cmd.cpp, road_cmd.cpp) ----------------------------- */

  /* A few small towns with OpenTTD's grid road layouts, joined by roads.
   * OpenTTD grows a town by a random walk along its roads (GrowTown()); this
   * lays the grid out from the centre instead, then lines its roads with
   * houses picked per town zone as BuildTownHouse() does. Roads only go on
   * flat land and on slopes they climb straight up, as foundations are not
   * drawn. */
  var TOWN_COUNT = [3, 6];            // at least, below
  var TOWN_MIN_DISTANCE = 20;         // IsCloseToTown()
  var TOWN_SITE_ATTEMPTS = 20;        // CreateRandomTown()
  var TOWN_EDGE_MARGIN = 8;
  var HOUSE_GAP_CHANCE = 6;           // 1 in N roadside tiles stays empty
  var ROAD_NEW_COST = 3, ROAD_EXISTING_COST = 1, ROAD_SLOPE_COST = 2;

  /* road_type.h RoadBits, and per bit the neighbour it leads to. */
  var ROAD_NW = 1, ROAD_SW = 2, ROAD_SE = 4, ROAD_NE = 8;
  var ROAD_X = ROAD_SW | ROAD_NE, ROAD_Y = ROAD_NW | ROAD_SE;
  var ROAD_DIRS = [[ROAD_NW, 0, -1], [ROAD_SW, 1, 0], [ROAD_SE, 0, 1], [ROAD_NE, -1, 0]];
  var SLOPE_NW = SLOPE_N | SLOPE_W, SLOPE_SW = SLOPE_S | SLOPE_W;
  var SLOPE_SE = SLOPE_S | SLOPE_E, SLOPE_NE = SLOPE_N | SLOPE_E;

  /* GetRoadSpriteOffset() */
  var ROAD_FLAT_OFFSET = [0, 18, 17, 7, 16, 0, 10, 5, 15, 8, 1, 4, 9, 3, 6, 2];
  var ROAD_SLOPE_OFFSET = {};
  ROAD_SLOPE_OFFSET[SLOPE_NE] = 11;
  ROAD_SLOPE_OFFSET[SLOPE_SE] = 12;
  ROAD_SLOPE_OFFSET[SLOPE_SW] = 13;
  ROAD_SLOPE_OFFSET[SLOPE_NW] = 14;

  /* _town_squared_town_zone_radius_data: per 4 houses, the squared radius of
   * HouseZone::TownEdge .. TownCentre. */
  var TOWN_ZONE_RADII = [
    [4, 0, 0, 0, 0], [16, 0, 0, 0, 0], [25, 0, 0, 0, 0], [36, 0, 0, 0, 0], [49, 0, 4, 0, 0],
    [64, 0, 4, 0, 0], [64, 0, 9, 0, 1], [64, 0, 9, 0, 4], [64, 0, 16, 0, 4], [81, 0, 16, 0, 4],
    [81, 0, 16, 0, 4], [81, 0, 25, 0, 9], [81, 36, 25, 0, 9], [81, 36, 25, 16, 9], [81, 49, 0, 25, 9],
    [81, 64, 0, 25, 9], [81, 64, 0, 36, 9], [81, 64, 0, 36, 16], [100, 81, 0, 49, 16], [100, 81, 0, 49, 25],
    [121, 81, 0, 49, 25], [121, 81, 0, 49, 25], [121, 81, 0, 49, 36],
  ];

  /* UpdateTownRadius() */
  function townZoneRadii(houses) {
    if (houses < TOWN_ZONE_RADII.length * 4) return TOWN_ZONE_RADII[houses >> 2];
    var mass = houses >> 3;
    return [mass * 15 - 40, mass * 9 - 15, 0, mass * 5 - 5, mass * 3 + 5];
  }

  /* GetTownRadiusGroup() */
  function townZone(town, x, y) {
    var dx = x - town.x, dy = y - town.y, dist = dx * dx + dy * dy, zone = 0;
    for (var i = 0; i < town.radii.length; i++) {
      if (dist < town.radii[i]) zone = i;
    }
    return zone;
  }

  /* Road axes a tile takes without a foundation: both on flat land, the one
   * climbing straight up an inclined slope. */
  World.prototype.roadAxesOf = function (x, y) {
    var slope = this.slope(x, y)[0];
    if (slope === SLOPE_FLAT) return ROAD_X | ROAD_Y;
    if (slope === SLOPE_NE || slope === SLOPE_SW) return ROAD_X;
    if (slope === SLOPE_NW || slope === SLOPE_SE) return ROAD_Y;
    return 0;
  };

  World.prototype.canBuildRoad = function (x, y, axis) {
    if (!this.isClear(x, y)) return false;
    var t = x + y * this.size;
    return this.house[t] < 0 && (this.roadAxes[t] & axis) !== 0;
  };

  World.prototype.generateTowns = function (rnd) {
    var size = this.size, n = size * size, x, y;
    this.road = new Uint8Array(n);
    this.paved = new Uint8Array(n);
    this.roadBits = new Uint8Array(n);
    this.house = new Int16Array(n).fill(-1);
    this.towns = [];
    if (!this.town) return;
    this.roadAxes = new Uint8Array(n);
    for (y = 0; y < size - 1; y++) {
      for (x = 0; x < size - 1; x++) this.roadAxes[x + y * size] = this.roadAxesOf(x, y);
    }
    var count = TOWN_COUNT[0] + rnd.range(TOWN_COUNT[1] - TOWN_COUNT[0]);
    var mask = size - 1;
    for (var i = 0; i < count; i++) {
      for (var a = 0; a < TOWN_SITE_ATTEMPTS; a++) {
        var r = rnd.next();
        x = r & mask;
        y = (r >>> MAP_LOG) & mask;
        if (this.canFoundTown(x, y)) {
          this.buildTown(rnd, x, y);
          break;
        }
      }
    }
    this.connectTowns();
    this.setRoadBits();
  };

  World.prototype.canFoundTown = function (x, y) {
    var m = TOWN_EDGE_MARGIN;
    if (x < m || y < m || x >= this.size - m || y >= this.size - m) return false;
    if (!this.isClear(x, y) || this.slope(x, y)[0] !== SLOPE_FLAT) return false;
    return this.towns.every(function (t) { return Math.abs(t.x - x) + Math.abs(t.y - y) >= TOWN_MIN_DISTANCE; });
  };

  World.prototype.inTown = function (x, y) {
    return this.towns.some(function (t) {
      var dx = x - t.x, dy = y - t.y;
      return dx * dx + dy * dy < t.radii[0];
    });
  };

  /* DoCreateTown() with a Grid2x2 or Grid3x3 layout (GetTownRoadGridElement()). */
  World.prototype.buildTown = function (rnd, cx, cy) {
    var size = this.size, houses = this.town.houses;
    var spacing = rnd.range(2) ? 3 : 4;
    var town = { x: cx, y: cy, radii: townZoneRadii((rnd.next() & 0xF) + 8), church: false };
    this.towns.push(town);
    function onGrid(d) { return ((d % spacing) + spacing) % spacing === 0; }
    function inside(x, y) { var dx = x - cx, dy = y - cy; return dx * dx + dy * dy < town.radii[0]; }

    /* Roads: follow the grid lines out from the centre. */
    var t = cx + cy * size, d, x, y;
    this.road[t] = this.paved[t] = 1;
    var queue = [[cx, cy]];
    for (var q = 0; q < queue.length; q++) {
      var p = queue[q];
      for (d = 0; d < 4; d++) {
        var dir = ROAD_DIRS[d];
        x = p[0] + dir[1];
        y = p[1] + dir[2];
        t = x + y * size;
        if (this.road[t] || !inside(x, y)) continue;
        var axis = dir[1] ? ROAD_X : ROAD_Y;
        if (!onGrid(dir[1] ? y - cy : x - cx)) continue;
        if (!(this.roadAxes[p[0] + p[1] * size] & axis) || !this.canBuildRoad(x, y, axis)) continue;
        this.road[t] = this.paved[t] = 1;
        queue.push([x, y]);
      }
    }

    /* Houses: on flat land next to the roads, picked among the house types
     * allowed in the tile's town zone, with at most one church. */
    var sites = [], r = Math.ceil(Math.sqrt(town.radii[0]));
    for (y = cy - r; y <= cy + r; y++) {
      for (x = cx - r; x <= cx + r; x++) {
        t = x + y * size;
        if (!inside(x, y) || !this.isClear(x, y) || this.road[t] || this.house[t] >= 0) continue;
        if (this.slope(x, y)[0] !== SLOPE_FLAT) continue;
        for (d = 0; d < 4; d++) {
          if (this.road[x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * size]) {
            sites.push([x, y]);
            break;
          }
        }
      }
    }
    for (var i = sites.length - 1; i > 0; i--) {
      var j = rnd.range(i + 1), tmp = sites[i];
      sites[i] = sites[j];
      sites[j] = tmp;
    }
    sites.forEach(function (site) {
      if (rnd.range(HOUSE_GAP_CHANCE) === 0) return;
      var zone = townZone(town, site[0], site[1]);
      var allowed = [];
      houses.forEach(function (h, k) {
        if ((h.zones >> zone & 1) && !(h.church && town.church)) allowed.push(k);
      });
      if (!allowed.length) return;
      var k = allowed[rnd.range(allowed.length)];
      if (houses[k].church) town.church = true;
      this.house[site[0] + site[1] * size] = k;
    }, this);
  };

  /* Join the towns along a minimum spanning tree, nearest towns first. */
  World.prototype.connectTowns = function () {
    var joined = this.towns.slice(0, 1), rest = this.towns.slice(1);
    while (rest.length) {
      var best = null;
      joined.forEach(function (a) {
        rest.forEach(function (b) {
          var d = (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
          if (!best || d < best.d) best = { a: a, b: b, d: d };
        });
      });
      rest.splice(rest.indexOf(best.b), 1);
      joined.push(best.b);
      this.buildRoadPath(best.a, best.b);
    }
  };

  /* A* from one town centre to another; reuses roads where it can. */
  World.prototype.buildRoadPath = function (a, b) {
    var size = this.size, n = size * size;
    var cost = new Float64Array(n).fill(Infinity), from = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    var start = a.x + a.y * size, goal = b.x + b.y * size;
    var heap = [];
    function push(t, prio) {
      heap.push([prio, t]);
      for (var i = heap.length - 1; i > 0;) {
        var parent = (i - 1) >> 1;
        if (heap[parent][0] <= heap[i][0]) break;
        var tmp = heap[i]; heap[i] = heap[parent]; heap[parent] = tmp;
        i = parent;
      }
    }
    function pop() {
      var top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (var i = 0; ;) {
          var l = 2 * i + 1, r = l + 1, m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          var tmp = heap[i]; heap[i] = heap[m]; heap[m] = tmp;
          i = m;
        }
      }
      return top[1];
    }
    cost[start] = 0;
    push(start, 0);
    while (heap.length) {
      var t = pop();
      if (t === goal) break;
      if (done[t]) continue;
      done[t] = 1;
      var x = t % size, y = (t - x) / size;
      for (var d = 0; d < 4; d++) {
        var dir = ROAD_DIRS[d], nx = x + dir[1], ny = y + dir[2], nt = nx + ny * size;
        var axis = dir[1] ? ROAD_X : ROAD_Y;
        if (!(this.roadAxes[t] & axis) || !this.canBuildRoad(nx, ny, axis)) continue;
        var c = cost[t] + (this.road[nt] ? ROAD_EXISTING_COST : ROAD_NEW_COST) + (this.roadAxes[nt] === (ROAD_X | ROAD_Y) ? 0 : ROAD_SLOPE_COST);
        if (c < cost[nt]) {
          cost[nt] = c;
          from[nt] = t;
          push(nt, c + (Math.abs(nx - b.x) + Math.abs(ny - b.y)) * ROAD_EXISTING_COST);
        }
      }
    }
    if (from[goal] < 0) return false;
    for (var p = goal; p !== start; p = from[p]) {
      if (this.road[p]) continue;
      this.road[p] = 1;
      this.paved[p] = this.inTown(p % size, Math.floor(p / size)) ? 1 : 0;
    }
    return true;
  };

  /* Connect each road tile to its road neighbours that can take the road. */
  World.prototype.setRoadBits = function () {
    var size = this.size;
    for (var t = 0; t < this.road.length; t++) {
      if (!this.road[t]) continue;
      var axes = this.roadAxes[t];
      if (axes !== (ROAD_X | ROAD_Y)) {
        this.roadBits[t] = axes;
        continue;
      }
      var x = t % size, y = (t - x) / size, bits = 0;
      for (var d = 0; d < 4; d++) {
        var dir = ROAD_DIRS[d], nt = x + dir[1] + (y + dir[2]) * size;
        if (this.road[nt] && (this.roadAxes[nt] & (dir[1] ? ROAD_X : ROAD_Y))) bits |= dir[0];
      }
      this.roadBits[t] = bits || ROAD_Y;
    }
  };

  /* _town_draw_tile_data entry for a house tile: TileHash2Bit() picks one of
   * four variants. [ground, building or -1, dx, dy] in town.json. */
  World.prototype.houseTile = function (x, y) {
    return this.town.houses[this.house[x + y * this.size]].tiles[tileHash(x * 16, y * 16) & 3];
  };

  /* The ground sprite of a tile as [atlas, sx, sy, w, h, left, top], left
   * and top in screen pixels from the map origin, following DrawTile_Road(),
   * DrawTile_Town(), DrawTile_Clear() and DrawTile_Water(). */
  World.prototype.groundSprite = function (x, y, slope, z) {
    var t = x + y * this.size, u = (y - x) * 32, v = (x + y) * 16 - z * 8, s;
    if (this.road[t]) {
      var offset = slope === SLOPE_FLAT ? ROAD_FLAT_OFFSET[this.roadBits[t]] : ROAD_SLOPE_OFFSET[slope];
      s = this.town.sprites[this.town.roads[this.paved[t] ? "paved" : "grass"][offset]];
      return [ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
    }
    if (this.house[t] >= 0) {
      s = this.town.sprites[this.houseTile(x, y)[0]];
      return [ATLAS_TOWN, s[0], s[1], s[2], s[3], u + s[4], v + s[5]];
    }
    var sp = this.sprite(x, y, slope), col = sp[1];
    return [ATLAS_TERRAIN, col * CELL_W, sp[0] * CELL_H, CELL_W, SPRITE_H[col], u - 31, v + SPRITE_Y[col]];
  };

  /* The building on a house tile, placed like AddSortableSpriteToDraw(). */
  World.prototype.houseSprites = function (x, y, z) {
    if (this.house[x + y * this.size] < 0) return [];
    var tile = this.houseTile(x, y);
    if (tile[1] < 0) return [];
    var s = this.town.sprites[tile[1]], wx = x * 16 + tile[2], wy = y * 16 + tile[3];
    return [[ATLAS_TOWN, s[0], s[1], s[2], s[3], (wy - wx) * 2 + s[4], wx + wy - z * 8 + s[5]]];
  };

  /* --- Aircraft -------------------------------------------------------- */

  /* Temperate aircraft introduced in the 1980s (src/table/engines.h): YAe46,
   * Dinger 100, Luckett LB-11 and Darwin 400/500 / Airtaxi A31/A32 sprites.
   * Per aircraft, the OpenGFX views for Direction N..NW as [w, h, xoffs, yoffs];
   * printed by tools/build_opengfx_aircraft.py. */
  var AIRCRAFT_VIEWS = [
    [[40, 18, -20, -8], [36, 15, -18, -6], [42, 22, -21, -10], [36, 29, -18, -13], [40, 32, -20, -15], [36, 29, -18, -13], [42, 22, -21, -10], [36, 15, -18, -6]],
    [[38, 25, -19, -11], [43, 23, -21, -10], [55, 21, -27, -9], [43, 30, -21, -14], [38, 35, -19, -16], [43, 30, -21, -14], [55, 21, -27, -9], [43, 23, -21, -10]],
    [[54, 29, -27, -13], [51, 27, -25, -12], [61, 28, -30, -13], [51, 38, -25, -28], [54, 42, -27, -20], [51, 38, -25, -28], [61, 28, -30, -13], [51, 27, -25, -12]],
    [[66, 26, -33, -12], [57, 29, -28, -13], [65, 34, -32, -16], [57, 40, -28, -19], [66, 40, -33, -19], [57, 40, -28, -19], [65, 34, -34, -16], [57, 29, -28, -13]],
  ];
  var AIRCRAFT_CELL_W = 80, AIRCRAFT_CELL_H = 48;

  /* Direction N..NW as world [dx, dy] per step (_delta_coord). */
  var DIR_DELTA = [N, NE, E, SE, S, SW, W, NW];

  /* aircraft.h: planes fly at least AIRCRAFT_MIN_FLYING_ALTITUDE above ground. */
  var FLIGHT_ALTITUDE = 120 + MAX_HEIGHT_LEVEL * 8;
  var FLIGHT_SPEED = 70;                    // world units per second
  var FIRST_FLIGHT_DELAY = [1000, 3000];    // ms
  var FLIGHT_INTERVAL = [4000, 12000];      // ms

  function randomBetween(range) { return range[0] + Math.random() * (range[1] - range[0]); }

  /* Ground height in world units under a world position, like GetSlopePixelZ(). */
  World.prototype.pixelZ = function (wx, wy) {
    var n = this.size - 1;
    var tx = Math.min(Math.max(Math.floor(wx / 16), 0), n - 1);
    var ty = Math.min(Math.max(Math.floor(wy / 16), 0), n - 1);
    var fx = Math.min(Math.max(wx / 16 - tx, 0), 1), fy = Math.min(Math.max(wy / 16 - ty, 0), 1);
    var hn = this.tileHeight(tx, ty), hw = this.tileHeight(tx + 1, ty);
    var he = this.tileHeight(tx, ty + 1), hs = this.tileHeight(tx + 1, ty + 1);
    var h = hn * (1 - fx) * (1 - fy) + hw * fx * (1 - fy) + he * (1 - fx) * fy + hs * fx * fy;
    return h * 8;
  };

  /* --- Money text (texteff.cpp, misc_gui.cpp) ------------------------- */

  /* Every second a pair of ShowCostOrIncomeAnimation()-style texts rise
   * from the town: an ad bought for shoppers at a home (a cost, in red), and
   * an order at a shop (income, in green). The base set's only shop house is
   * shops and offices, and it is rare in small towns, so town houses (rows
   * with shopfronts), offices, warehouses, cinemas and theatres count as
   * merchants too; houses and flats are the shoppers. */
  var MONEY_INTERVAL = 1000;                     // ms
  /* Display and social ad CPMs mostly fall between $3 and $15. */
  var CPM_RANGE = [3, 15];
  /* Orders: log-normal around a typical online store order of about $80. */
  var GMV_MEDIAN = 80, GMV_SIGMA = 0.6, GMV_RANGE = [12, 600];
  var SHOP_HOUSES = /SHOPS|TOWN_HOUSES|OFFICE|WAREHOUSE|CINEMA|THEATER/, HOME_HOUSES = /HOUSES|FLATS/;
  /* move_all_text_effects_interval: up 1 px every 30 ms for Ticks::DAY_TICKS. */
  var TEXT_STEP_MS = 30, TEXT_STEPS = 74;
  /* {TINY_FONT} at 2x so it stays readable; TextColour::Red and ::Green. */
  var TEXT_FONT = '12px "OpenTTD Small"', TEXT_HEIGHT = 14;
  var TEXT_COST = "#fc0000", TEXT_INCOME = "#90e05c", TEXT_SHADOW = "#101010";

  function randomGmv() {
    /* Box-Muller */
    var z = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    var v = Math.round(GMV_MEDIAN * Math.exp(GMV_SIGMA * z));
    return Math.min(Math.max(v, GMV_RANGE[0]), GMV_RANGE[1]);
  }

  /* Money text is drawn from a glyph sheet per colour, made once: every
   * character the texts use, side by side, so showing text never makes new
   * canvases. Each glyph is the font drawn at 1x with its antialiasing
   * dropped, over a black shadow 1 px down and right. */
  var TEXT_CHARS = "0123456789$+- CPMGV";
  var glyphSheets = {};

  function glyphSheet(colour) {
    if (glyphSheets[colour]) return glyphSheets[colour];
    var c = document.createElement("canvas"), ctx = c.getContext("2d");
    ctx.font = TEXT_FONT;
    var glyphs = {}, x = 0;
    for (var k = 0; k < TEXT_CHARS.length; k++) {
      var ch = TEXT_CHARS[k], advance = Math.round(ctx.measureText(ch).width);
      glyphs[ch] = { sx: x, advance: advance };
      x += advance + 2;
    }
    c.width = x;
    c.height = TEXT_HEIGHT + 1;
    ctx.font = TEXT_FONT;
    ctx.textBaseline = "top";
    ctx.fillStyle = "#fff";
    for (k = 0; k < TEXT_CHARS.length; k++) ctx.fillText(TEXT_CHARS[k], glyphs[TEXT_CHARS[k]].sx, 0);
    var img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
    var mask = new Uint8Array(c.width * c.height), i;
    for (i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
    var fg = hexRgb(colour), sh = hexRgb(TEXT_SHADOW);
    for (i = 0; i < mask.length; i++) {
      var px = i % c.width, py = (i - px) / c.width;
      var shadow = px > 0 && py > 0 && mask[i - c.width - 1];
      var rgb = mask[i] ? fg : shadow ? sh : null;
      d[i * 4 + 3] = rgb ? 255 : 0;
      if (rgb) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; }
    }
    ctx.putImageData(img, 0, 0);
    glyphSheets[colour] = { canvas: c, glyphs: glyphs };
    return glyphSheets[colour];
  }

  function textWidth(sheet, text) {
    var w = 0;
    for (var k = 0; k < text.length; k++) w += sheet.glyphs[text[k]].advance;
    return w;
  }

  function hexRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }

  /* --- Viewport -------------------------------------------------------- */

  /* Keep this many tiles between the screen edge and the map edge; hills
   * lift edge tiles by up to MAX_HEIGHT_LEVEL * 8 px. */
  var EDGE_MARGIN = 6;
  /* Sprite entries: atlas, sx, sy, w, h, left, top. */
  /* MILLISECONDS_PER_TICK */
  var TICK_MS = 27;
  var SPRITE_FIELDS = 7;

  /* atlases: images indexed by ATLAS_TERRAIN, ATLAS_TREES and ATLAS_TOWN. */
  function Viewport(canvas, world, atlases) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.world = world;
    this.atlases = atlases;
    var start = world.startTile();
    /* Camera centre in OpenTTD screen pixels at 1x zoom (RemapCoords()). */
    this.cu = (start[1] - start[0]) * 32;
    this.cv = (start[0] + start[1]) * 16 - world.tileHeight(start[0], start[1]) * 8;
    this.start = start;
    this.dirty = false;
    /* Terrain is drawn once per camera move into this canvas; frames copy it. */
    this.ground = document.createElement("canvas");
    this.groundDirty = true;
    this.aircraft = [];
    this.trucks = [];
    this.texts = [];
    this.lastFrame = 0;
    this.paused = false;
    this.cacheTiles();
    this.findMerchants();
  }

  /* The house tiles that buy ads (homes) and sell (shops). */
  Viewport.prototype.findMerchants = function () {
    var w = this.world, homes = [], shops = [];
    for (var t = 0; t < w.house.length; t++) {
      if (w.house[t] < 0) continue;
      var name = w.town.houses[w.house[t]].name;
      if (SHOP_HOUSES.test(name)) shops.push(t);
      else if (HOME_HOUSES.test(name)) homes.push(t);
    }
    this.homes = homes;
    this.shops = shops;
  };

  /* Screen pixel (from the map origin) above the middle of a tile, as
   * ShowCostOrIncomeAnimation() places its text. */
  Viewport.prototype.tileTextPoint = function (t) {
    var w = this.world, x = t % w.size, y = (t - x) / w.size;
    var wx = x * 16 + 8, wy = y * 16 + 8;
    return [(wy - wx) * 2, wx + wy - w.tileHeight(x, y) * 8];
  };

  /* Pick a tile from the list that is on screen, not behind the window and
   * without text rising from it yet, or null. */
  Viewport.prototype.visibleTile = function (tiles) {
    var s = this.scale, o = this.origin(), W = this.canvas.width, H = this.canvas.height, self = this;
    var dpr = window.devicePixelRatio || 1, holster = document.getElementById("holster");
    var cover = holster ? holster.getBoundingClientRect() : null;
    var busy = this.texts.map(function (e) { return e.tile; });
    var seen = tiles.filter(function (t) {
      var p = self.tileTextPoint(t), x = o[0] + p[0] * s, y = o[1] + p[1] * s;
      if (x < 40 * s || x > W - 40 * s || y < TEXT_STEPS * s || y > H) return false;
      /* The text rises TEXT_STEPS px; it must not end up behind the window. */
      var rise = TEXT_STEPS * s / dpr;
      if (cover && x / dpr > cover.left && x / dpr < cover.right && y / dpr > cover.top && y / dpr - rise < cover.bottom) return false;
      return busy.indexOf(t) < 0;
    });
    return seen.length ? seen[Math.floor(Math.random() * seen.length)] : null;
  };

  Viewport.prototype.addText = function (t, text, colour) {
    if (t === null) return;
    var p = this.tileTextPoint(t), sheet = glyphSheet(colour);
    this.texts.push({ tile: t, text: text, sheet: sheet, x: p[0] - (textWidth(sheet, text) >> 1), y: p[1], age: 0 });
    this.lastFrame = 0;
    this.requestFrame();
  };

  Viewport.prototype.showMoney = function () {
    var cpm = CPM_RANGE[0] + Math.floor(Math.random() * (CPM_RANGE[1] - CPM_RANGE[0] + 1));
    this.addText(this.visibleTile(this.homes), "-$" + cpm + " CPM", TEXT_COST);
    this.addText(this.visibleTile(this.shops), "+$" + randomGmv() + " GMV", TEXT_INCOME);
  };

  Viewport.prototype.updateTexts = function (dt) {
    this.texts = this.texts.filter(function (e) {
      e.age += dt * 1000;
      return e.age < TEXT_STEPS * TEXT_STEP_MS;
    });
  };

  Viewport.prototype.drawTexts = function () {
    var ctx = this.ctx, s = this.scale, o = this.origin();
    ctx.imageSmoothingEnabled = false;
    this.texts.forEach(function (e) {
      var y = o[1] + (e.y - Math.floor(e.age / TEXT_STEP_MS)) * s, x = o[0] + e.x * s;
      var c = e.sheet.canvas, h = c.height;
      for (var k = 0; k < e.text.length; k++) {
        var g = e.sheet.glyphs[e.text[k]];
        ctx.drawImage(c, g.sx, 0, g.advance + 1, h, x, y, (g.advance + 1) * s, h * s);
        x += g.advance * s;
      }
    });
  };

  /* Precompute every sprite to draw: each tile's ground sprite, then the
   * trees and buildings standing on the tiles, both back to front. */
  Viewport.prototype.cacheTiles = function () {
    var w = this.world, n = w.size - 1;
    var ground = [], parents = [];
    /* Back to front: increasing x + y. */
    for (var sum = 0; sum <= 2 * (n - 1); sum++) {
      for (var x = Math.max(0, sum - (n - 1)); x <= Math.min(sum, n - 1); x++) {
        var y = sum - x;
        var sz = w.slope(x, y);
        ground.push(w.groundSprite(x, y, sz[0], sz[1]));
        Array.prototype.push.apply(parents, w.treeSprites(x, y, sz[0], sz[1]));
        Array.prototype.push.apply(parents, w.houseSprites(x, y, sz[1]));
      }
    }
    this.sprites = new Int32Array((ground.length + parents.length) * SPRITE_FIELDS);
    ground.concat(parents).forEach(function (e, i) { this.sprites.set(e, i * SPRITE_FIELDS); }, this);
  };

  Viewport.prototype.resize = function () {
    var dpr = window.devicePixelRatio || 1;
    var cssW = window.innerWidth, cssH = window.innerHeight;
    this.canvas.width = this.ground.width = Math.round(cssW * dpr);
    this.canvas.height = this.ground.height = Math.round(cssH * dpr);
    /* Whole device pixels per sprite pixel keeps the pixel art crisp. */
    this.scale = Math.max(1, Math.round(dpr));
    this.clamp();
    this.invalidate();
  };

  /* Keep the screen inside the map diamond so the black void never shows. */
  Viewport.prototype.clamp = function () {
    var n = this.world.size - 1 - EDGE_MARGIN;
    var a = this.canvas.width / this.scale / 2, b = this.canvas.height / this.scale / 2;
    var m = EDGE_MARGIN;
    var vMin = b + 16 * m + a / 2;
    var vMax = 16 * (2 * n) - b - a / 2;
    if (vMin > vMax) {
      this.cu = 0;
      this.cv = (this.world.size - 1) * 16;
      return;
    }
    this.cv = Math.min(Math.max(this.cv, vMin), vMax);
    var lim = Math.min(32 * ((this.cv - b) / 16 - m) - a, 32 * (2 * n - (this.cv + b) / 16) - a);
    this.cu = Math.min(Math.max(this.cu, -lim), lim);
  };

  /* Put the start tile in the middle of the screen below the window, so the
   * town is not hidden behind it (on phones the window fills the top). */
  Viewport.prototype.showStartBelow = function (topCss) {
    var dpr = window.devicePixelRatio || 1, H = this.canvas.height;
    var y = (topCss * dpr + H) / 2;
    if (topCss * dpr > H * 0.8) return;
    var st = this.start;
    var v = (st[0] + st[1]) * 16 - this.world.tileHeight(st[0], st[1]) * 8;
    this.cv = v - (y - H / 2) / this.scale;
    this.clamp();
    this.invalidate();
  };

  Viewport.prototype.pan = function (dxCss, dyCss) {
    var k = (window.devicePixelRatio || 1) / this.scale;
    this.cu -= dxCss * k;
    this.cv -= dyCss * k;
    this.clamp();
    this.invalidate();
  };

  Viewport.prototype.invalidate = function () {
    this.groundDirty = true;
    this.requestFrame();
  };

  Viewport.prototype.requestFrame = function () {
    if (this.dirty) return;
    this.dirty = true;
    var self = this;
    window.requestAnimationFrame(function (now) { self.dirty = false; self.frame(now); });
  };

  Viewport.prototype.origin = function () {
    var s = this.scale;
    return [Math.round(this.canvas.width / 2 - this.cu * s), Math.round(this.canvas.height / 2 - this.cv * s)];
  };

  /* Ground sprites first, then trees and buildings on top of them, as
   * OpenTTD draws parent sprites after the ground (ViewportDrawParentSprites()). */
  Viewport.prototype.drawGround = function () {
    var ctx = this.ground.getContext("2d"), s = this.scale, t = this.sprites;
    var w = this.ground.width, h = this.ground.height;
    var o = this.origin();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    for (var i = 0; i < t.length; i += SPRITE_FIELDS) {
      var sw = t[i + 3], sh = t[i + 4];
      var dx = o[0] + t[i + 5] * s, dy = o[1] + t[i + 6] * s;
      if (dx + sw * s < 0 || dx > w || dy + sh * s < 0 || dy > h) continue;
      ctx.drawImage(this.atlases[t[i]], t[i + 1], t[i + 2], sw, sh, dx, dy, sw * s, sh * s);
    }
    this.groundDirty = false;
  };

  Viewport.prototype.frame = function (now) {
    var moving = (this.aircraft.length || this.trucks.length || this.texts.length) && !this.paused;
    /* Move things at OpenTTD's tick rate rather than every display frame,
     * which saves battery; camera moves still draw at once. */
    if (moving && !this.groundDirty && this.lastFrame && now - this.lastFrame < TICK_MS) {
      this.requestFrame();
      return;
    }
    var dt = this.lastFrame ? Math.min((now - this.lastFrame) / 1000, 0.1) : 0;
    this.lastFrame = moving ? now : 0;
    if (this.groundDirty) this.drawGround();
    this.ctx.drawImage(this.ground, 0, 0);
    /* Fade in once the first frame is on the canvas (see #terrain.ready in css/main.css). */
    this.canvas.classList.add("ready");
    if (moving) {
      this.updateTrucks(dt);
      this.updateAircraft(dt);
      this.updateTexts(dt);
    }
    this.drawTrucks();
    this.drawAircraft();
    this.drawTexts();
    if (moving) this.requestFrame();
  };

  /* Freeze trucks, aircraft and money text where they are, like OpenTTD's pause
   * button; panning still works. */
  Viewport.prototype.setPaused = function (paused) {
    this.paused = paused;
    this.lastFrame = 0;
    this.requestFrame();
  };

  /* --- Flights --------------------------------------------------------- */

  Viewport.prototype.attachAircraft = function (sprites) {
    this.planes = sprites;
    /* Shadows: OpenTTD draws them with PALETTE_TO_TRANSPARENT, which the 32bpp
     * blitters render by darkening what is below to 3/4. Use black silhouettes
     * at 25% opacity for the same effect. */
    var sil = document.createElement("canvas");
    sil.width = sprites.width;
    sil.height = sprites.height;
    var c = sil.getContext("2d");
    c.drawImage(sprites, 0, 0);
    c.globalCompositeOperation = "source-in";
    c.fillStyle = "#000";
    c.fillRect(0, 0, sil.width, sil.height);
    this.shadows = sil;
  };

  /* Start a flight that crosses the screen through a random point near its middle. */
  Viewport.prototype.launchAircraft = function () {
    var dir = Math.floor(Math.random() * 8);
    var d = DIR_DELTA[dir];
    var z = FLIGHT_ALTITUDE + Math.random() * 60;
    var halfW = this.canvas.width / this.scale / 2, halfH = this.canvas.height / this.scale / 2;
    var su = this.cu + (Math.random() - 0.5) * halfW, sv = this.cv + (Math.random() - 0.5) * halfH;
    /* Inverse of RemapCoords() at height z. */
    var cx = (sv + z - su / 2) / 2, cy = (sv + z + su / 2) / 2;
    /* Screen pixels covered per world unit along this direction. */
    var perUnit = Math.sqrt(Math.pow((d[1] - d[0]) * 2, 2) + Math.pow(d[0] + d[1], 2));
    var reach = (Math.sqrt(halfW * halfW + halfH * halfH) + 80) / perUnit;
    this.aircraft.push({
      type: Math.floor(Math.random() * AIRCRAFT_VIEWS.length),
      dir: dir,
      x: cx - d[0] * reach, y: cy - d[1] * reach, z: z,
      left: 2 * reach,
    });
    this.lastFrame = 0;
    this.requestFrame();
  };

  Viewport.prototype.updateAircraft = function (dt) {
    var step = FLIGHT_SPEED * dt;
    this.aircraft = this.aircraft.filter(function (a) {
      var d = DIR_DELTA[a.dir];
      a.x += d[0] * step;
      a.y += d[1] * step;
      a.left -= step;
      return a.left > 0;
    });
  };

  Viewport.prototype.drawAircraft = function () {
    var ctx = this.ctx, s = this.scale, o = this.origin(), w = this.world;
    var self = this;
    function blit(img, a, x, y, z) {
      var v = AIRCRAFT_VIEWS[a.type][a.dir];
      var sx = a.dir * AIRCRAFT_CELL_W, sy = a.type * AIRCRAFT_CELL_H;
      var dx = o[0] + Math.round((y - x) * 2 + v[2]) * s;
      var dy = o[1] + Math.round(x + y - z + v[3]) * s;
      if (dx + v[0] * s < 0 || dx > self.canvas.width || dy + v[1] * s < 0 || dy > self.canvas.height) return;
      ctx.drawImage(img, sx, sy, v[0], v[1], dx, dy, v[0] * s, v[1] * s);
    }
    ctx.imageSmoothingEnabled = false;
    /* Shadow placement as in SetAircraftPosition(). */
    ctx.globalAlpha = 0.25;
    this.aircraft.forEach(function (a) {
      var gy = a.y - ((a.z - w.pixelZ(a.x, a.y)) / 8);
      blit(self.shadows, a, a.x, gy, w.pixelZ(a.x, gy));
    });
    ctx.globalAlpha = 1;
    this.aircraft.forEach(function (a) { blit(self.planes, a, a.x, a.y, a.z); });
  };

  /* --- Trucks (roadveh_cmd.cpp) ---------------------------------------- */

  /* Mail and goods trucks of 1985 wander the roads: at each tile a truck
   * picks a random way on, never back unless the road ends. They keep to
   * the right of the road and cut across a tile's corner when turning, the
   * way OpenTTD's road vehicles follow _road_drive_data. Per truck, the
   * OpenGFX views for Direction N..NW as [w, h, xoffs, yoffs]; printed by
   * tools/build_opengfx_trucks.py. */
  var TRUCK_VIEWS = [[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]],[[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7],[8,18,-3,-10],[20,16,-14,-7],[28,12,-14,-6],[20,16,-6,-7]]];
  var TRUCK_CELL_W = 32, TRUCK_CELL_H = 32;
  var TRUCK_SPEED = 24;              // world units per second, about 1.5 tiles
  var TRUCK_LANE = 4;                // world units right of the road's middle
  var ROAD_TILES_PER_TRUCK = 12, MAX_TRUCKS = 24;

  /* Direction (N..NW) of a world movement, by the signs of its steps. */
  function directionOf(dx, dy) {
    var sx = Math.sign(Math.round(dx * 100)), sy = Math.sign(Math.round(dy * 100));
    for (var i = 0; i < DIR_DELTA.length; i++) {
      if (DIR_DELTA[i][0] === sx && DIR_DELTA[i][1] === sy) return i;
    }
    return -1;
  }

  /* The ways a truck can leave a road tile: road bits that lead to a road
   * tile connecting back. Indexes into ROAD_DIRS. */
  World.prototype.roadExits = function (x, y) {
    var size = this.size, t = x + y * size, out = [];
    for (var d = 0; d < 4; d++) {
      var dir = ROAD_DIRS[d], back = ROAD_DIRS[(d + 2) % 4][0];
      var nt = x + dir[1] + (y + dir[2]) * size;
      if ((this.roadBits[t] & dir[0]) && this.road[nt] && (this.roadBits[nt] & back)) out.push(d);
    }
    return out;
  };

  /* A world point on the truck's lane: from the tile middle, `along` units
   * in direction d and TRUCK_LANE units to its right. */
  function lanePoint(x, y, d, along) {
    var dir = ROAD_DIRS[d];
    return [x * 16 + 8 + dir[1] * along + dir[2] * TRUCK_LANE, y * 16 + 8 + dir[2] * along - dir[1] * TRUCK_LANE];
  }

  /* Waypoints through tile (x, y) for a truck heading `from`, leaving by `to`. */
  function truckRoute(x, y, from, to) {
    if (to === from) return [lanePoint(x, y, to, 8)];
    var a = ROAD_DIRS[from], b = ROAD_DIRS[to];
    if (to === (from + 2) % 4) return [lanePoint(x, y, from, 0), lanePoint(x, y, to, 0), lanePoint(x, y, to, 8)];
    /* Where the two lanes cross. */
    var corner = [x * 16 + 8 + (a[2] + b[2]) * TRUCK_LANE, y * 16 + 8 - (a[1] + b[1]) * TRUCK_LANE];
    return [corner, lanePoint(x, y, to, 8)];
  }

  Viewport.prototype.attachTrucks = function (sprites) {
    this.truckSprites = sprites;
    var w = this.world, tiles = [];
    for (var t = 0; t < w.road.length; t++) {
      if (w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length) tiles.push(t);
    }
    var count = Math.min(MAX_TRUCKS, Math.round(tiles.length / ROAD_TILES_PER_TRUCK));
    this.trucks = [];
    for (var i = 0; i < count; i++) {
      var tile = tiles[Math.floor(Math.random() * tiles.length)];
      var x = tile % w.size, y = (tile - x) / w.size, exits = w.roadExits(x, y);
      var d = exits[Math.floor(Math.random() * exits.length)];
      var p = lanePoint(x, y, d, 0);
      this.trucks.push({
        type: Math.floor(Math.random() * TRUCK_VIEWS.length),
        x: p[0], y: p[1], dir: directionOf(ROAD_DIRS[d][1], ROAD_DIRS[d][2]),
        tx: x, ty: y, heading: d, route: [lanePoint(x, y, d, 8)],
      });
    }
    this.lastFrame = 0;
    this.requestFrame();
  };

  Viewport.prototype.updateTrucks = function (dt) {
    var w = this.world;
    this.trucks.forEach(function (k) {
      var left = TRUCK_SPEED * dt;
      while (left > 0) {
        if (!k.route.length) {
          /* Entering the next tile: pick a way on. */
          var h = ROAD_DIRS[k.heading];
          k.tx += h[1];
          k.ty += h[2];
          var exits = w.roadExits(k.tx, k.ty).filter(function (d) { return d !== (k.heading + 2) % 4; });
          var to = exits.length ? exits[Math.floor(Math.random() * exits.length)] : (k.heading + 2) % 4;
          k.route = truckRoute(k.tx, k.ty, k.heading, to);
          k.heading = to;
        }
        var target = k.route[0], dx = target[0] - k.x, dy = target[1] - k.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 0) k.dir = directionOf(dx, dy);
        if (dist <= left) {
          k.x = target[0];
          k.y = target[1];
          left -= dist;
          k.route.shift();
        } else {
          k.x += dx / dist * left;
          k.y += dy / dist * left;
          left = 0;
        }
      }
    });
  };

  Viewport.prototype.drawTrucks = function () {
    var ctx = this.ctx, s = this.scale, o = this.origin(), w = this.world, self = this;
    var W = this.canvas.width, H = this.canvas.height;
    ctx.imageSmoothingEnabled = false;
    this.trucks.forEach(function (k) {
      var v = TRUCK_VIEWS[k.type][k.dir], z = w.pixelZ(k.x, k.y);
      var dx = o[0] + Math.round((k.y - k.x) * 2 + v[2]) * s;
      var dy = o[1] + Math.round(k.x + k.y - z + v[3]) * s;
      if (dx + v[0] * s < 0 || dx > W || dy + v[1] * s < 0 || dy > H) return;
      ctx.drawImage(self.truckSprites, k.dir * TRUCK_CELL_W, k.type * TRUCK_CELL_H, v[0], v[1], dx, dy, v[0] * s, v[1] * s);
    });
  };

  /* --- Page wiring ----------------------------------------------------- */

  function seedFromUrl() {
    var m = /[?&]seed=(\d+)/.exec(window.location.search);
    if (m) return parseInt(m[1], 10) >>> 0;
    return (Math.random() * 4294967296) >>> 0;
  }

  function attachPanning(canvas, view) {
    var last = null;
    canvas.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) return;
      last = { x: e.clientX, y: e.clientY, id: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add("dragging");
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!last || e.pointerId !== last.id) return;
      view.pan(e.clientX - last.x, e.clientY - last.y);
      last.x = e.clientX;
      last.y = e.clientY;
    });
    function end(e) {
      if (!last || e.pointerId !== last.id) return;
      last = null;
      canvas.classList.remove("dragging");
    }
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  /* iOS Safari ignores user-scalable=no in the viewport meta tag; cancel its
   * pinch gestures so the page cannot be zoomed. */
  function preventZoom() {
    ["gesturestart", "gesturechange", "gestureend"].forEach(function (type) {
      document.addEventListener(type, function (e) { e.preventDefault(); }, { passive: false });
    });
  }

  /* The toolbar's pause button: aria-pressed holds the state, so it works
   * before the terrain has loaded too. */
  function attachPauseButton(getView) {
    var button = document.getElementById("pause-button");
    if (!button) return function () { return false; };
    function paused() { return button.getAttribute("aria-pressed") === "true"; }
    button.addEventListener("click", function () {
      button.setAttribute("aria-pressed", String(!paused()));
      var view = getView();
      if (view) view.setPaused(paused());
    });
    return paused;
  }

  function start() {
    preventZoom();
    var canvas = document.getElementById("terrain");
    if (!canvas || !canvas.getContext) return;
    var view = null;
    var paused = attachPauseButton(function () { return view; });
    var atlases = [ATLAS_URL, TREES_URL, TOWN_URL].map(function () { return new Image(); });
    var town = null, pending = atlases.length + 1;
    function loaded() {
      if (--pending) return;
      view = new Viewport(canvas, new World(seedFromUrl(), town), atlases);
      view.paused = paused();
      view.resize();
      var holster = document.getElementById("holster");
      if (holster) view.showStartBelow(holster.getBoundingClientRect().bottom);
      window.addEventListener("resize", function () { view.resize(); });
      attachPanning(canvas, view);
      startFlights(view);
      startMoney(view);
      startTrucks(view);
    }
    [ATLAS_URL, TREES_URL, TOWN_URL].forEach(function (url, i) {
      atlases[i].onload = loaded;
      atlases[i].src = url;
    });
    fetch(TOWN_DATA_URL).then(function (r) { return r.json(); }).then(function (data) {
      town = data;
      loaded();
    });
  }

  /* Show a CPM and a GMV every second while the page is visible and running. */
  function startMoney(view) {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    function run() {
      window.setInterval(function () {
        if (!document.hidden && !view.paused) view.showMoney();
      }, MONEY_INTERVAL);
    }
    if (document.fonts && document.fonts.load) document.fonts.load(TEXT_FONT).then(run, run);
    else run();
  }

  function startTrucks(view) {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var sprites = new Image();
    sprites.onload = function () { view.attachTrucks(sprites); };
    sprites.src = TRUCKS_URL;
  }

  /* Send an aircraft across the screen every now and then. */
  function startFlights(view) {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var planes = new Image();
    planes.onload = function () {
      view.attachAircraft(planes);
      function next(delay) {
        window.setTimeout(function () {
          if (!document.hidden && !view.paused) view.launchAircraft();
          next(randomBetween(FLIGHT_INTERVAL));
        }, delay);
      }
      next(randomBetween(FIRST_FLIGHT_DELAY));
    };
    planes.src = AIRCRAFT_URL;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
