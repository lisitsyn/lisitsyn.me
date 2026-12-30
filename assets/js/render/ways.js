/*
 * The roads and the railway as they are seen from straight above: a
 * picture of a tile of each, in the map's own directions and not in those
 * of the screen, so that it can be laid on the ground whichever way that
 * is looked at. waysTexture() has them all, for the GPU, which looks up
 * what is at each point of the land (shaders/ways.js); and withRoads() and
 * railAtlas() draw them as the map is seen into the ground's sprites, for
 * where there is no GPU. They keep to OpenGFX's widths and colours. The
 * ground beside them, where it is not paved, is left clear.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CELL_H, CELL_W, ROW_GRASS, SLOPE_FLAT, SLOPE_TO_SPRITE, SPRITE_H, SPRITE_Y } from "../world/map.js";
import { tilePoint } from "../world/drape.js";
import { CROSSING_CELLS } from "../world/rails.js";
import { ROAD_DIRS, ROAD_FLAT_OFFSET, ROAD_SLOPE_OFFSET } from "../world/towns.js";
import { cellOf } from "./cells.js";
import { trackCells } from "../world/track.js";

/* A tile's picture is WAY_TEXELS points across, each way, RGBA. */
export const WAY_TEXELS = 64;
/* World units in a tile, and in a point. */
const TILE = 16, POINT = TILE / WAY_TEXELS, MIDDLE = TILE / 2;

/* A road, in world units: from its middle to its edges; the dashes along
 * it, DASH_WIDE wide, from DASH_FROM to DASH_TO of every DASH_EVERY. A
 * bend's middle has BEND_DASHES of them. */
const ROAD_HALF = 4.4, DASH_WIDE = 0.65, DASH_EVERY = 4, DASH_FROM = 1.2, DASH_TO = 2.8, BEND_DASHES = 3;
/* How light the tarmac is at its edges, and how much more for each unit
 * further in; the pavement's kerb, and its slabs KERB_FADE units from it;
 * and how much both vary from point to point. */
const TARMAC = 50, TARMAC_WORN = 12, KERB = 146, SLABS = 102, KERB_FADE = 3, GRAIN = 34;
const DASH = 255;

/* Across the track, in world units from its middle, as OpenGFX's: the
 * rails, RAIL_WIDE wide, RAIL_AT either side; sleepers out to SLEEPER_END,
 * SLEEPER_WIDE of every SLEEPER_EVERY or so along it; and ballast, ragged,
 * to BED_END. On a level crossing the tarmac comes up to the rails, but
 * for a groove GROOVE wide inside each. */
const RAIL_AT = 1.35, RAIL_WIDE = 0.62, SLEEPER_END = 2.3, SLEEPER_EVERY = 2.2, SLEEPER_WIDE = 0.45, BED_END = 3, BED_RAGGED = 0.6, GROOVE = 0.5;
const RAIL = [146, 146, 146], SLEEPER = [88, 56, 32], GAP = [26, 16, 8];
const BALLAST = [[76, 40, 16], [56, 28, 0], [32, 24, 0], [64, 20, 8], [48, 32, 20]];
/* Points to a grain of ballast or of tarmac, each way. */
const GRAIN_POINTS = 2;
/* A picture is gone over in squares of BLOCK points, each looking only at
 * the lines that come near it. */
const BLOCK = 8, BLOCK_REACH = BLOCK * POINT * Math.SQRT1_2 + BED_END + BED_RAGGED;

/* The ways a straight road goes (ROAD_DIRS): along y, and along x. */
const DIRS_ALONG = [5, 10];

/* How far (x, y) of a tile is off the tarmac of the road in it, minus how
 * far inside; and the place along a dashed line it is nearest to, and how
 * far off that line. `bits` are the ways the road goes (ROAD_DIRS). */
function roadAt(bits, x, y) {
  const out = [Infinity, 0, Infinity], arms = ROAD_DIRS.filter(([bit]) => bits & bit), at = [x, y];
  const straight = bits === DIRS_ALONG[0] || bits === DIRS_ALONG[1];
  if (arms.length === 2 && !straight) {
    /* Round the corner between the two. */
    const [cx, cy] = [1, 2].map((k) => (arms[0][k] + arms[1][k] > 0 ? TILE : 0)), dx = Math.abs(x - cx), dy = Math.abs(y - cy), r = Math.hypot(dx, dy);
    return [Math.abs(r - MIDDLE) - ROAD_HALF, Math.atan2(dy, dx) / (Math.PI / 2) * BEND_DASHES * DASH_EVERY, Math.abs(r - MIDDLE)];
  }
  arms.forEach(([bit, dx, dy]) => {
    const k = dx ? 0 : 1, along = dx + dy > 0 ? TILE - at[k] : at[k], aside = Math.abs(at[1 - k] - MIDDLE), through = bits & (bit === 1 || bit === 2 ? bit << 2 : bit >> 2);
    const past = along - MIDDLE;
    out[0] = Math.min(out[0], past > 0 ? Math.max(aside - ROAD_HALF, past) : aside - ROAD_HALF);
    /* The lines meeting a road or a junction stop short of it. */
    if (along <= (through && (straight || arms.length === 3) ? MIDDLE : DASH_EVERY) && aside < out[2]) [out[1], out[2]] = [along, aside];
  });
  /* A junction's corners are rounded. */
  if (arms.length > 2) {
    const cx = x < MIDDLE ? 0 : TILE, cy = y < MIDDLE ? 0 : TILE, dx = Math.abs(x - cx), dy = Math.abs(y - cy), most = MIDDLE - ROAD_HALF;
    const both = arms.some((a) => a[1] && (a[1] > 0) === (cx > 0)) && arms.some((a) => a[2] && (a[2] > 0) === (cy > 0));
    if (both && dx < most && dy < most) out[0] = most - Math.hypot(dx, dy);
  }
  return out;
}

/* A curve's points with how many sleepers in each is: whole ones from
 * edge to edge, so they run on into the next tile's. */
function measured(points) {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const long = along[along.length - 1], sleepers = Math.round(long / SLEEPER_EVERY);
  return { points, along: along.map((a) => a / long * sleepers) };
}

/* How far (x, y) is from curve k, and how many sleepers along it that is;
 * endlessly far beyond its ends, bar `more` world units, where the next
 * tile's curve is the one to look at. */
const END_SLACK = 0.15;
function nearest({ points, along }, x, y, more = END_SLACK) {
  let best = Infinity, at = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], dx = points[i][0] - ax, dy = points[i][1] - ay;
    const long = dx * dx + dy * dy, g = ((x - ax) * dx + (y - ay) * dy) / long, slack = more / Math.sqrt(long);
    if ((i === 1 && g < -slack) || (i === points.length - 1 && g > 1 + slack)) continue;
    const f = Math.min(Math.max(g, 0), 1), ox = x - ax - dx * f, oy = y - ay - dy * f, off = ox * ox + oy * oy;
    if (off < best) {
      best = off;
      at = along[i - 1] + (along[i] - along[i - 1]) * f;
    }
  }
  return [Math.sqrt(best), at];
}

/* A random number, 0 to 1, for the grain at (x, y). */
function speck(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/* How much of a point is within `half` of a line `off` from it. */
function covered(off, half) { return Math.min(Math.max((half - Math.abs(off)) / POINT + 0.5, 0), 1); }

const mixed = (a, b, f) => (f ? [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f] : a);
const grey = (v) => [v, v, v];

/* The picture of a tile, WAY_TEXELS squared RGBA: a road going `bits`
 * ways, or 0, `paved` beside it or not, and the track along `curves`, as
 * lists of points in the tile. `grain`, below GRAINS, is which of the
 * patterns its ballast has, so a straight line does not show them repeat. */
const GRAINS = 4;
export function wayPicture({ bits = 0, paved = false, curves = [], grain = 0 }) {
  const d = new Uint8ClampedArray(WAY_TEXELS * WAY_TEXELS * 4), lines = curves.map(measured), blocks = WAY_TEXELS / BLOCK;
  const near = Array.from({ length: blocks * blocks }, (_, b) => lines.filter((k) => nearest(k, (b % blocks + 0.5) * BLOCK * POINT, (Math.floor(b / blocks) + 0.5) * BLOCK * POINT, Infinity)[0] <= BLOCK_REACH));
  for (let j = 0; j < WAY_TEXELS; j++) {
    for (let i = 0; i < WAY_TEXELS; i++) {
      const by = near[Math.floor(j / BLOCK) * blocks + Math.floor(i / BLOCK)];
      if (!bits && !by.length) continue;
      const x = (i + 0.5) * POINT, y = (j + 0.5) * POINT, noise = speck(grain * WAY_TEXELS + Math.floor(i / GRAIN_POINTS), Math.floor(j / GRAIN_POINTS));
      let c = null, on = false;
      if (bits) {
        const [off, along, aside] = roadAt(bits, x, y), rough = (noise - 0.5) * GRAIN, step = ((along % DASH_EVERY) + DASH_EVERY) % DASH_EVERY;
        on = off < 0;
        const tarmac = TARMAC + TARMAC_WORN * Math.min(Math.max(-off, 0), ROAD_HALF) + rough;
        if (on) c = grey(tarmac);
        if (paved) c = mixed(grey(KERB + (SLABS - KERB) * Math.min(Math.max(off, 0) / KERB_FADE, 1) + rough), grey(tarmac), covered(off + ROAD_HALF, ROAD_HALF));
        const crossed = lines.length && Math.abs(along - MIDDLE) < DASH_EVERY;
        if (on && !crossed) c = mixed(c, grey(DASH), covered(aside, DASH_WIDE / 2) * covered(step - (DASH_FROM + DASH_TO) / 2, (DASH_TO - DASH_FROM) / 2));
      }
      let off = Infinity, rail = 0, sleeper = 0, groove = 0;
      by.forEach((k) => {
        const [aside, along] = nearest(k, x, y);
        if (aside > BED_END + BED_RAGGED) return;
        off = Math.min(off, aside);
        rail = Math.max(rail, covered(aside - RAIL_AT, RAIL_WIDE / 2));
        groove = Math.max(groove, covered(aside - RAIL_AT + (RAIL_WIDE + GROOVE) / 2, GROOVE / 2));
        if (aside < SLEEPER_END && along % 1 < SLEEPER_WIDE) sleeper = 1;
      });
      if (on) c = mixed(mixed(c, GAP, groove), RAIL, rail);
      else if (off <= BED_END + BED_RAGGED * (noise - 0.5)) c = mixed(off > SLEEPER_END ? BALLAST[Math.floor(noise * BALLAST.length)] : sleeper ? SLEEPER : GAP, RAIL, rail);
      if (!c) continue;
      const q = (j * WAY_TEXELS + i) * 4;
      [d[q], d[q + 1], d[q + 2], d[q + 3]] = [c[0], c[1], c[2], 255];
    }
  }
  return d;
}

/* What the ground of tile t of world is of, as wayPicture() takes it, or
 * null: the tiles whose ground sprite is a road's or a track's
 * (World.groundSprite()). */
export function wayOf(world, t) {
  const size = world.size, x = t % size, y = Math.floor(t / size);
  if (world.rail[t]) {
    const curves = world.trackCurvesBy(t).map((k) => k.map(([u, v]) => [u - x * TILE, v - y * TILE]));
    return { bits: world.road[t] ? world.roadBits[t] : 0, paved: !!world.paved[t], curves, grain: (x + 2 * y) % GRAINS };
  }
  if (!world.road[t]) return null;
  const [slope, z] = world.slope(x, y);
  if (world.airportGroundSprite(x, y, z) || world.factoryGroundSprite(x, y, z) || world.stopGroundSprite(x, y, z)) return null;
  return { bits: slope === SLOPE_FLAT ? kindOf(ROAD_FLAT_OFFSET[world.roadBits[t]]) : kindOf(ROAD_SLOPE_OFFSET[slope]), paved: !!world.paved[t] };
}

/* The ways the road of the `offset`-th kind goes: on a slope, straight up. */
function kindOf(offset) {
  if (offset >= 11 && offset <= 14) return DIRS_ALONG[offset % 2];
  return offset ? ROAD_FLAT_OFFSET.indexOf(offset) : DIRS_ALONG[0];
}

/* The picture of tile t of world, which is `way`: one for all alike, and
 * for the sprites and the GPU both. */
const pictures = new WeakMap();
function pictureOf(world, t, way = wayOf(world, t)) {
  if (!pictures.has(world)) pictures.set(world, new Map());
  const drawn = pictures.get(world), kind = `${way.bits} ${way.paved} ${way.grain} ${(way.curves || []).map((k) => k.map((p) => p.map((v) => v.toFixed(2)))).join("/")}`;
  if (!drawn.has(kind)) drawn.set(kind, wayPicture(way));
  return drawn.get(kind);
}

/* Every road and track of world for the GPU, as { data, width, height },
 * RGBA: its first rows, WAYS_TOP of them, have for each tile the number of
 * its picture, from 1, or 0, low byte first; and the pictures are below,
 * WAYS_ACROSS a row. Roads of a kind share one. Made once for a world:
 * both of the GPU's renderers ask for it. */
export const WAYS_ACROSS = 16, WAYS_TOP = 256;
const textures = new WeakMap();
export function waysTexture(world) {
  if (!textures.has(world)) textures.set(world, makeWays(world));
  return textures.get(world);
}
function makeWays(world) {
  const size = world.size, width = WAYS_ACROSS * WAY_TEXELS, places = new Map(), numbers = new Uint16Array(size * size);
  for (let t = 0; t < size * size; t++) {
    const way = wayOf(world, t);
    if (!way) continue;
    const picture = pictureOf(world, t, way);
    if (!places.has(picture)) places.set(picture, places.size + 1);
    numbers[t] = places.get(picture);
  }
  const height = WAYS_TOP + Math.max(Math.ceil(places.size / WAYS_ACROSS), 1) * WAY_TEXELS, data = new Uint8Array(width * height * 4);
  numbers.forEach((k, t) => { data.set([k & 255, k >> 8, 0, 255], (Math.floor(t / size) * width + t % size) * 4); });
  [...places.keys()].forEach((p, i) => {
    const left = i % WAYS_ACROSS * WAY_TEXELS, top = WAYS_TOP + Math.floor(i / WAYS_ACROSS) * WAY_TEXELS;
    for (let y = 0; y < WAY_TEXELS; y++) data.set(p.subarray(y * WAY_TEXELS * 4, (y + 1) * WAY_TEXELS * 4), ((top + y) * width + left) * 4);
  });
  return { data, width, height };
}

/* How light a road or a track is on a slope of (gx, gy), units up a unit
 * along x and y, on the flat being 1, about as OpenGFX's roads are. */
export const WAY_LIGHT = [0.38, -0.3];
/* Points of the picture looked at a pixel, each way. */
export const WAY_SAMPLES = 3;

/* Draw `picture` as the map shows it, on a tile of `slope`, over its grass
 * in d, a sprite w by h, RGBA, whose top is `top` below the tile's corner. */
const GRASS = [48, 96, 4];
export function drawWay(d, w, h, picture, slope, top) {
  const lower = top - SPRITE_Y[SLOPE_TO_SPRITE[slope]], at = (v) => Math.min(Math.max(Math.floor(v * WAY_TEXELS), 0), WAY_TEXELS - 1);
  const high = (bit) => (slope & bit ? 0.5 : 0), [west, south, east, north] = [1, 2, 4, 8].map(high);
  const light = 1 + WAY_LIGHT[0] * (west + south - north - east) / 2 + WAY_LIGHT[1] * (east + south - north - west) / 2;
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const q = (py * w + px) * 4, sum = [0, 0, 0];
      if (!d[q + 3]) continue;
      let count = 0;
      for (let j = 0; j < WAY_SAMPLES; j++) {
        for (let i = 0; i < WAY_SAMPLES; i++) {
          const [fx, fy] = tilePoint(slope, px + (i + 0.5) / WAY_SAMPLES - 0.5, py + lower + (j + 0.5) / WAY_SAMPLES), p = (at(fy) * WAY_TEXELS + at(fx)) * 4;
          if (!picture[p + 3]) continue;
          count++;
          sum.forEach((_, k) => { sum[k] += picture[p + k]; });
        }
      }
      if (count * 2 > WAY_SAMPLES * WAY_SAMPLES) d.set(sum.map((v) => Math.round(v / count * light)), q);
      else if (d[q + 1] <= d[q] || d[q + 1] <= d[q + 2]) d.set(GRASS, q);
    }
  }
}

/* A copy of image to draw in: [canvas, its context]. */
function copyOf(image) {
  const c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return [c, ctx];
}

/* The grass of the terrain's atlas for a tile of `slope`, a function (slope)
 * to a copy of its pixels, CELL_W by CELL_H. */
function grassOf(terrain) {
  const [, ctx] = copyOf(terrain), row = ctx.getImageData(0, ROW_GRASS * CELL_H, terrain.width, CELL_H);
  return (slope) => cellOf(row, [SLOPE_TO_SPRITE[slope] * CELL_W, 0, CELL_W, CELL_H]);
}

/* The towns' atlas with the roads drawn in their cells, on the grass of the
 * terrain's. */
export function withRoads(image, terrain, town) {
  const [c, ctx] = copyOf(image), grass = grassOf(terrain);
  ["grass", "paved"].forEach((side) => {
    town.roads[side].forEach((id, offset) => {
      const [x, y, w, h, , top] = town.sprites[id], slope = +(Object.keys(ROAD_SLOPE_OFFSET).find((k) => ROAD_SLOPE_OFFSET[k] === offset) || SLOPE_FLAT);
      const img = ctx.createImageData(w, h);
      img.data.set(grass(slope).subarray(0, w * h * 4));
      drawWay(img.data, w, h, wayPicture({ bits: kindOf(offset), paved: side === "paved" }), slope, top);
      ctx.putImageData(img, x, y);
    });
  });
  return c;
}

/* The railway's atlas, in which everything is drawn by the page: here the
 * level crossings and, below the rest, the track of `world`, on the grass
 * of the terrain's; the stations, signals and posts have the cells between
 * (STATION_CELLS and SIGNAL_CELLS in rails.js, POST_CELLS in posts.js). */
const RAIL_WIDTH = 512, RAIL_HEIGHT = 336;
export function railAtlas(terrain, world) {
  const cells = trackCells(world), size = world.size, grass = grassOf(terrain), drawn = new Map(), c = document.createElement("canvas");
  [c.width, c.height] = cells.reduce(([wide, high], [, [x, y, w, h]]) => [Math.max(wide, x + w), Math.max(high, y + h)], [RAIL_WIDTH, RAIL_HEIGHT]);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  CROSSING_CELLS.forEach((sides, paved) => sides.forEach(([x, y, w, h], axis) => {
    const img = ctx.createImageData(w, h), line = axis ? [[MIDDLE, 0], [MIDDLE, TILE]] : [[0, MIDDLE], [TILE, MIDDLE]];
    img.data.set(grass(SLOPE_FLAT).subarray(0, w * h * 4));
    drawWay(img.data, w, h, wayPicture({ bits: DIRS_ALONG[axis ? 1 : 0], paved: !!paved, curves: [line] }), SLOPE_FLAT, 0);
    ctx.putImageData(img, x, y);
  }));
  cells.forEach(([t, [x, y]]) => {
    const slope = world.slope(t % size, Math.floor(t / size))[0], col = SLOPE_TO_SPRITE[slope], picture = pictureOf(world, t);
    if (!drawn.has(picture)) drawn.set(picture, {});
    const alike = drawn.get(picture);
    if (!alike[slope]) {
      alike[slope] = ctx.createImageData(CELL_W, CELL_H);
      alike[slope].data.set(grass(slope));
      drawWay(alike[slope].data, CELL_W, SPRITE_H[col], picture, slope, SPRITE_Y[col]);
    }
    ctx.putImageData(alike[slope], x, y);
  });
  return c;
}
