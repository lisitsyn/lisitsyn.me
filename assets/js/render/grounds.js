/*
 * The ground that is neither a road nor a railway, as seen from above: the
 * airport's, the industries' yards, the stations' bays, the plots the towns'
 * buildings stand on, and the farm fields' soil. ways.js puts the pictures
 * on the land. What stands on it is 3D models.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CELL_H, CELL_W, SLOPE_STEEP, SLOPE_TO_SPRITE, SPRITE_H, SPRITE_Y } from "../world/map.js";
import { GROUND_SPRITES } from "../world/airport.js";
import { factoryMethods } from "../world/factories.js";
import { BARE, CROPS, FIELD_TOP, ROWS, markHeights, raiseCrop } from "../world/fields.js";
import { GARDENS } from "../world/gardens.js";
import { POWER_TILE } from "../world/power.js";
import { REFINERY_TILE } from "../world/refineries.js";
import { BUS_THROUGH, stopMethods } from "../world/stops.js";
import { TOWN_DATA } from "../world/towndata.js";
import { ROAD_DIRS } from "../world/towns.js";
import { YARDS } from "../vehicles/parking.js";
import { DASH, GRAIN, GRAINS, KERB, KERB_FADE, POINT, SLABS, TARMAC, TARMAC_WORN, TILE, WAY_TEXELS, covered, grainAt, grey, mixed, speck } from "./texels.js";

const MIDDLE = TILE / 2;

/* A picture, colour(x, y, noise, i, j) being the colour at world point (x, y)
 * of the tile, point (i, j) of the picture, or null where it is open grass. */
function painted(grain, colour) {
  const d = new Uint8ClampedArray(WAY_TEXELS * WAY_TEXELS * 4);
  for (let j = 0; j < WAY_TEXELS; j++) {
    for (let i = 0; i < WAY_TEXELS; i++) {
      const c = colour((i + 0.5) * POINT, (j + 0.5) * POINT, grainAt(grain, i, j), i, j);
      if (c) d.set([c[0], c[1], c[2], 255], (j * WAY_TEXELS + i) * 4);
    }
  }
  return d;
}

/* Slabs `wide` world units across, `tone` light, each a little lighter or
 * darker than the next, with dark joints JOINT wide; `rough`, how much they
 * vary from point to point. */
const JOINT = 0.28, JOINT_DARK = 0.8, SLAB_VARIES = 7;
function slabs(tone, wide, rough, grain, x, y, noise) {
  const own = speck(Math.floor(x / wide) + grain * 31, Math.floor(y / wide) + 57), joint = Math.min(x % wide, wide - x % wide, y % wide, wide - y % wide);
  return grey((tone + (own - 0.5) * SLAB_VARIES + (noise - 0.5) * rough) * (joint < JOINT / 2 ? JOINT_DARK : 1));
}

/* The airport's apron; and the lines on it, of world units from its tile's
 * edges, BREAK wide of them left out in the middle; the runway's dashes, two
 * a tile, and its threshold's bars; and its lamps (runwayLights() in citylights.js). */
const APRON = 87, APRON_SLABS = 8, RUNWAY = 74, APRON_ROUGH = 24;
const STAND_LINE = 1.2, LINE = 0.28, BREAK = 0.7, LINE_COLOUR = [232, 232, 232];
const RUNWAY_DASH = [0.8, 6], BARS = [3.2, 6.4, 9.6, 12.8], BAR_ENDS = [3, 12], BAR_HALF = 0.85;
const LAMPS = [[4, 1.5], [12, 1.5], [4, 12.5], [12, 12.5]], LAMP_REACH = 0.42, LAMP_COLOUR = [236, 214, 120];
/* Where a taxiway's concrete ends, by the number of the ground
 * (GROUND_SPRITES in airport.js): lines aslant from one tile into the next. */
const CORNER = 8, ENDS = 4;
const APRON_ENDS = {
  2636: (x, y) => x - y - CORNER, 2642: (x, y) => y - x - CORNER, 2637: (x, y) => x + y - TILE - ENDS, 2643: (x, y) => ENDS - x - y,
  ...Object.fromEntries([2638, 2640].map((n) => [n, (x, y) => CORNER - Math.abs(x - y)])),
  ...Object.fromEntries([2639, 2641, 2644].map((n) => [n, (x, y) => Math.min(x + y - ENDS, TILE + ENDS - x - y)])),
};
const STAND = 2635, RUNWAY_FIRST = 2645, RUNWAY_END = 2649;
function airportPicture(number, grain) {
  const runway = number >= RUNWAY_FIRST, edge = APRON_ENDS[number];
  return painted(grain, (x, y, noise) => {
    if (edge && edge(x, y) + (noise - 0.5) * 0.4 < 0) return null;
    const c = runway ? grey(RUNWAY + (noise - 0.5) * APRON_ROUGH) : slabs(APRON, APRON_SLABS, APRON_ROUGH, grain, x, y, noise);
    if (number === STAND) {
      const in_ = [x, TILE - x, y, TILE - y], near = Math.min(...in_), along = near === x || near === TILE - x ? y : x;
      return mixed(c, LINE_COLOUR, covered(near - STAND_LINE, LINE) * (Math.abs(along - MIDDLE) > BREAK ? 1 : 0));
    }
    if (!runway) return c;
    if (LAMPS.some(([u, v]) => Math.hypot(x - u, y - v) < LAMP_REACH)) return LAMP_COLOUR;
    const bar = number === RUNWAY_END ? Math.max(...BARS.map((v) => covered(y - v, BAR_HALF))) * covered(x - (BAR_ENDS[0] + BAR_ENDS[1]) / 2, (BAR_ENDS[1] - BAR_ENDS[0]) / 2)
      : covered(y - MIDDLE, LINE * 1.4) * covered(x % MIDDLE - (RUNWAY_DASH[0] + RUNWAY_DASH[1]) / 2, (RUNWAY_DASH[1] - RUNWAY_DASH[0]) / 2);
    return mixed(c, LINE_COLOUR, bar);
  });
}

/* The industries' concrete; the coal dust and cinders of a power station;
 * and a paved plot in a town. */
const CONCRETE = 118, CONCRETE_SLABS = 8, CONCRETE_ROUGH = 30, CINDERS = [[76, 50, 26], [58, 38, 20], [88, 60, 34], [66, 44, 24]];
const PAVED = 106, PAVED_SLABS = 2, PAVED_ROUGH = 16;

/* A station's bays, open to the side ROAD_DIRS[d], as the vehicles use
 * them (YARDS in parking.js): the platform on the left, the pavement at the
 * end, BACK deep, and a kerb on the right, SIDE across; and a line either
 * side of each bay, BAY_HALF from its middle, LINE_LONG long. */
const BACK = 13, SIDE = 15.2, KERB_WIDE = 0.35, BAY_HALF = 2, LINE_LONG = 7.4, OIL = 14;
function stopPicture(d) {
  /* The way in is from that side. */
  const from = (d + 2) % 4, [, ax, ay] = ROAD_DIRS[from], { platform, bays } = YARDS[from], lines = [bays[0] - BAY_HALF, (bays[0] + bays[1]) / 2, bays[1] + BAY_HALF].filter((deep) => deep < BACK - 0.5);
  return painted(d, (x, y, noise) => {
    const deep = MIDDLE + ax * (x - MIDDLE) + ay * (y - MIDDLE), across = MIDDLE + ay * (x - MIDDLE) - ax * (y - MIDDLE), rough = (noise - 0.5) * GRAIN;
    const off = Math.max(platform - across, deep - BACK, across - SIDE);
    if (off >= 0) return grey((off < KERB_WIDE ? KERB : SLABS + (KERB - SLABS) * 0.4 * Math.max(1 - off / KERB_FADE, 0)) + rough * 0.7);
    const spilt = bays.some((bay) => Math.hypot(deep - bay, across - platform - 3.5) < 1.1 + noise * 0.7) ? OIL : 0;
    const c = grey(TARMAC + TARMAC_WORN * Math.min(-off, 3) * 0.7 - spilt + rough), start = platform + 0.6;
    return mixed(c, grey(DASH), 0.9 * covered(across - start - LINE_LONG / 2, LINE_LONG / 2) * Math.max(...lines.map((v) => covered(deep - v, LINE))));
  });
}

/* A garden: a lawn mown in stripes, flowers in beds along its edges and here
 * and there, FLOWER_POINTS of the picture across, its paths, and a churchyard's gravestones, let into the grass. */
const LAWN = [56, 100, 30], STRIPE = 2, STRIPE_VARIES = 0.05, LAWN_ROUGH = 0.34, BED = [2, 3.6], FRONT = 1.6, BED_COLOUR = [44, 70, 24];
const FLOWERS = [[236, 206, 60], [214, 60, 52], [240, 236, 230], [196, 92, 176], [92, 112, 216]], FLOWER_POINTS = 3, FLOWER_OFTEN = 0.34, FLOWER_SELDOM = 0.05;
const PATH = 112, GRAVE = [0.75, 1.1], GRAVE_COLOUR = 150;
function gardenPicture(id) {
  const { fence, paths, graves = [] } = GARDENS[id];
  return painted(id % GRAINS, (x, y, noise, i, j) => {
    if (paths.some(([x0, x1, y0, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1)) return slabs(PATH, 1, 26, id, x, y, noise);
    if (graves.some(([u, v]) => Math.abs(x - u) < GRAVE[0] && Math.abs(y - v) < GRAVE[1])) return grey(GRAVE_COLOUR + (noise - 0.5) * 30);
    const back = Math.min(x, y), front = TILE - Math.max(x, y), light = 1 + (noise - 0.5) * LAWN_ROUGH;
    const bed = (back > BED[0] - 0.6 && back < BED[1] + noise - 0.5 && front > FRONT) || (front > 0.5 && front < FRONT + noise - 0.5);
    const own = speck(id * 97 + Math.floor(i / FLOWER_POINTS), 400 + Math.floor(j / FLOWER_POINTS)), often = bed ? FLOWER_OFTEN : FLOWER_SELDOM;
    if (fence && own < often) return FLOWERS[Math.floor(own / often * FLOWERS.length)];
    if (fence && bed) return BED_COLOUR.map((v) => v * light);
    const mown = Math.floor(x / STRIPE) % 2 ? 1 + STRIPE_VARIES : 1 - STRIPE_VARIES;
    return LAWN.map((v) => v * light * mown);
  });
}

/* A field at `stage` of CROPS, brought to its colour on average: in ROWS
 * rows a tile, which run on from tile to tile, light along their tops
 * (markHeights() in fields.js stands them up); SEEDLINGS along them, or what
 * is left of the STRAW. */
const SEEDLING = [[70, 112, 34], [88, 128, 44]], STRAW = [[176, 152, 98], [198, 174, 116]], SOIL = CROPS[BARE].colour, SEEDED = 1, CUT = 7;
function fieldPicture(stage, grain) {
  const { colour, tall } = CROPS[stage], sum = [0, 0, 0];
  const d = painted(grain, (x, y, noise, i, j) => {
    const row = 0.5 + 0.5 * Math.cos(2 * Math.PI * ROWS * y / TILE), own = speck(grain * 131 + i, 900 + j);
    const light = tall ? 0.88 + 0.16 * row + (noise - 0.5) * 0.5 + (own - 0.5) * 0.3 : 0.72 + 0.4 * row + (noise - 0.5) * 0.42;
    let c = stage === SEEDED || stage >= CUT ? SOIL : colour;
    if (stage === SEEDED && row > 0.72 && noise > 0.35) c = SEEDLING[own < 0.5 ? 0 : 1];
    if (stage >= CUT && (row > 0.55 ? own < 0.75 : own < 0.2)) c = STRAW[own < 0.4 ? 0 : 1];
    const out = c.map((v) => v * light);
    out.forEach((v, k) => { sum[k] += v; });
    return out;
  });
  const gain = colour.map((v, k) => v * WAY_TEXELS * WAY_TEXELS / sum[k]);
  return d.map((v, p) => (p % 4 === 3 ? v : v * gain[p % 4]));
}

/* The picture of ground `kind`, drawn once. `grain`, below GRAINS, is which
 * of its patterns it has. */
const KINDS = {
  airport: airportPicture, stop: stopPicture, garden: gardenPicture, field: fieldPicture,
  paved: (_, grain) => painted(grain, (x, y, noise) => slabs(PAVED, PAVED_SLABS, PAVED_ROUGH, grain, x, y, noise)),
  concrete: (_, grain) => painted(grain, (x, y, noise) => slabs(CONCRETE, CONCRETE_SLABS, CONCRETE_ROUGH, grain, x, y, noise)),
  cinders: (_, grain) => painted(grain, (x, y, noise) => CINDERS[Math.floor(noise * CINDERS.length)]),
};
const pictures = new Map();
export function groundPicture([kind, which, grain]) {
  const key = `${kind} ${which} ${grain}`;
  if (!pictures.has(key)) pictures.set(key, KINDS[kind](which, grain));
  return pictures.get(key);
}

const plotOf = (id) => (GARDENS[id] ? ["garden", id, 0] : ["paved", 0, 0]);
const works = (k, grain) => (k >= POWER_TILE && k < REFINERY_TILE ? ["cinders", 0, grain] : ["concrete", 0, grain]);

/* What tile t of world, whose ground is no road's or track's, is, for
 * groundPicture(), or null: open land, or a quay, whose top is a level up,
 * so a sprite (quaySprites()). In the order of World.groundSprite(). */
export function groundOf(world, t) {
  const x = t % world.size, y = Math.floor(t / world.size), grain = (x + 2 * y) % GRAINS, number = world.airportGround(x, y);
  if (number !== null) return ["airport", number, grain];
  if (world.factoryTile?.[t] >= 0) return works(world.factoryTile[t], grain);
  if (world.stopTile?.[t] >= 0 && world.stopTile[t] < BUS_THROUGH) return ["stop", world.stopTile[t] % 4, 0];
  if (world.house[t] >= 0) return world.isQuay(x, y) ? null : plotOf(world.houseTile(x, y)[0]);
  const crop = world.cropAt(t);
  return crop && ["field", crop.tall ? BARE : crop.stage, grain];
}

/* The cells of these grounds in the atlases, for the sprites, each as
 * [cell, its picture]; the cells as [x, y, w, h, left, top]. */
const only = { size: 1 }, cellIn = (sprite) => sprite.slice(1);
export const AIRPORT_GROUNDS = Object.entries(GROUND_SPRITES).map(([number, cell]) => [cell, ["airport", +number, 0]]);
export const WORKS_GROUNDS = [0, POWER_TILE, REFINERY_TILE].map((k) => [cellIn(factoryMethods.factoryGroundSprite.call({ ...only, factoryTile: [k] }, 0, 0, 0)), works(k, 0)]);
export const STOP_GROUNDS = Array.from({ length: BUS_THROUGH }, (_, k) => [cellIn(stopMethods.stopGroundSprite.call({ ...only, stopTile: [k] }, 0, 0, 0)), ["stop", k % 4, 0]]);
export const PLOTS = [...new Set(TOWN_DATA.houses.flatMap((house) => house.tiles.map((tile) => tile[0])))].map((id) => [TOWN_DATA.sprites[id], plotOf(id)]);

/* The fields' cells in the terrain's atlas `ctx`, those that `world` has:
 * soil, and the crops that stand on it (cropSprites()). `draw` is
 * drawWay() in ways.js, and grass(slope) the grass's cell. */
export function drawFields(ctx, world, grass, draw) {
  const seen = new Set();
  world.field.forEach((f, t) => {
    if (!f) return;
    const { stage, tall } = world.cropAt(t), slope = world.slope(t % world.size, Math.floor(t / world.size))[0];
    seen.add(stage * SLOPE_STEEP + slope);
    if (tall) seen.add(BARE * SLOPE_STEEP + slope);
  });
  seen.forEach((key) => {
    const slope = key % SLOPE_STEEP, stage = (key - slope) / SLOPE_STEEP, { tall } = CROPS[stage], col = SLOPE_TO_SPRITE[slope], img = ctx.createImageData(CELL_W, CELL_H);
    img.data.set(grass(slope));
    draw(img.data, CELL_W, SPRITE_H[col], groundPicture(["field", stage, 0]), slope, SPRITE_Y[col], false);
    if (tall) {
      markHeights(img.data, tall, slope);
      img.data.set(raiseCrop(img.data, tall));
    }
    ctx.putImageData(img, col * CELL_W, FIELD_TOP + stage * CELL_H);
  });
}
