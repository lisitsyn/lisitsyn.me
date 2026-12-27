/*
 * The factories, power stations, oil refineries and oil rigs as 3D models
 * (industrymodels.js). They neither turn nor move, so each part is drawn
 * once, as the map is seen, into its cell of the factories' atlas, where
 * the lights, the smoke and the flames find it; and all the parts of one
 * are put together, on their ground, as one model for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { PART_SHIFT } from "../world/airport.js";
import { FACTORY_LAYOUTS, factoryMethods } from "../world/factories.js";
import { RIG_THIRDS } from "../world/oilrigs.js";
import { POWER_LAYOUTS, POWER_TILE } from "../world/power.js";
import { REFINERY_LAYOUTS, REFINERY_TILE, REFINERY_TILES } from "../world/refineries.js";
import { INDUSTRY_MODELS } from "./industrymodels.js";
import { drawModel } from "./model.js";

export const worksViewMethods = {};

const MAP_TILT = Math.PI / 6;
/* The parts on the tiles of factoryTile, in its order, and the colours of
 * the industries, in the order of the atlas's rows. */
const FACTORY_PARTS = ["mill", "millTower", "millHall", "yard"], FACTORY_COLOURS = ["red", "blue", "yellow", "cream"];
const POWER_PARTS = ["coolingTower", "powerHouse", "transformer", "switchyard"];
const REFINERY_PARTS = ["tank", "tallTank", "column", "plant", "pipes", "office"], REFINERY_COLOURS = ["dark blue", "red", "dark green"];
const YARD_TILE = 3;

/* What stands on a tile marked `k` in factoryTile: [part, colour]. */
export function worksPart(k) {
  if (k >= REFINERY_TILE) return [REFINERY_PARTS[(k - REFINERY_TILE) % REFINERY_TILES], REFINERY_COLOURS[Math.floor((k - REFINERY_TILE) / REFINERY_TILES)]];
  if (k >= POWER_TILE) return [POWER_PARTS[k - POWER_TILE], null];
  return [FACTORY_PARTS[k % 4], FACTORY_COLOURS[k >> 2]];
}

const { types, names, models } = INDUSTRY_MODELS;

/* The faces of `part`, its paint (the materials "Colour" and "Rib") of
 * `colour`; (dx, dy) sprite pixels to the right and away from the viewer. */
function paintedFaces(part, colour, dx = 0, dy = 0) {
  const paint = new Map(colour ? ["Colour", "Rib"].map((name) => [names.indexOf(name), names.indexOf(`${name} ${colour}`)]) : []);
  return models[types.indexOf(part)].map((face) => face.map((v, i) => i === 0 ? paint.get(v) ?? v : i % 3 === 1 ? v + dx : i % 3 === 2 ? v + dy : v));
}

/* A picture w by h of `part` in `colour`, its top left (left, top) screen
 * pixels from its tile's north corner, as { data, width, height }, RGBA. */
export function worksPicture(part, colour, w, h, left, top) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  drawModel(out, { ...INDUSTRY_MODELS, models: [paintedFaces(part, colour)] }, 0, 0, MAP_TILT, 1, PART_SHIFT - left, -top);
  return out;
}

/* The same of what the still water it stands in shows of it, `squash` of
 * its height: seen from below, so its undersides and not its roofs. As
 * light as it is itself, so the light is mirrored too. */
export function reflectedWorksPicture(part, colour, w, h, left, top, squash) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  const faces = paintedFaces(part, colour).map((face) => {
    const mirrored = [face[0]];
    for (let i = face.length - 3; i > 0; i -= 3) mirrored.push(face[i], face[i + 1], -squash * face[i + 2]);
    return mirrored;
  });
  const [x, y, z] = INDUSTRY_MODELS.light, c = Math.cos(MAP_TILT), s = Math.sin(MAP_TILT), away = y * s - z * c, up = -(y * c + z * s);
  drawModel(out, { ...INDUSTRY_MODELS, light: [x, away * s + up * c, up * s - away * c], models: [faces] }, 0, 0, MAP_TILT, 1, PART_SHIFT - left, -top);
  return out;
}

/* Every cell of the factories' atlas with a building in it, as { cell:
 * [x, y, w, h, left, top], part, colour, k }; and with a factory's yard,
 * likewise (yardCells). `k` is its mark in factoryTile. Drawn once. */
const TILES = REFINERY_TILE + REFINERY_TILES * REFINERY_COLOURS.length;
const spriteOf = (method, k) => factoryMethods[method].call({ factoryTile: [k], size: 1 }, 0, 0, 0);
export const WORKS_CELLS = Array.from({ length: TILES }, (_, k) => k).flatMap((k) => {
  const [part, colour] = worksPart(k);
  return spriteOf("factorySprites", k).map((e) => ({ cell: e.slice(1), part, colour, k }));
}).concat(RIG_THIRDS.map((cell) => ({ cell, part: "rig", colour: null, k: -1 })));
function pictureOf(works) {
  if (!works.picture) works.picture = worksPicture(works.part, works.colour, ...works.cell.slice(2));
  return works.picture;
}

/* A yard's concrete, on each pixel of its tile's own sprite `data`. */
const CONCRETE = [[100, 100, 100], [116, 116, 116], [132, 132, 132], [148, 148, 148]];
export function pave(data) {
  for (let p = 0; p < data.length; p += 4) {
    if (!data[p + 3]) continue;
    const v = Math.sin((p / 4 + 1) * 12.9898) * 43758.5453, grain = v - Math.floor(v);
    data.set(CONCRETE[grain < 0.18 ? 0 : grain < 0.55 ? 1 : grain < 0.92 ? 2 : 3], p);
  }
}

/* The factories' atlas `atlas` (withIndustrySprites() in world/power.js), a
 * canvas, with every building and yard drawn from its model. */
export function withWorksModels(atlas) {
  const ctx = atlas.getContext("2d");
  WORKS_CELLS.forEach((works) => {
    const [x, y, w, h] = works.cell, img = ctx.createImageData(w, h);
    img.data.set(pictureOf(works).data);
    ctx.putImageData(img, x, y);
  });
  for (let k = 0; k < POWER_TILE; k++) {
    const [, x, y, w, h, left, top] = factoryMethods.factoryGroundSprite.call({ factoryTile: [k], size: 1 }, 0, 0, 0);
    const img = ctx.getImageData(x, y, w, h);
    pave(img.data);
    if (k % 4 === YARD_TILE) {
      const { data } = worksPicture(...worksPart(k), w, h, left, top);
      for (let p = 0; p < data.length; p += 4) if (data[p + 3]) img.data.set(data.subarray(p, p + 4), p);
    }
    ctx.putImageData(img, x, y);
  }
  return atlas;
}

/* The kinds of works, for the window: the layouts of each, as [x, y, mark
 * in factoryTile], and how many colours they come in, whose marks are
 * `step` apart. */
const KINDS = {
  factory: { layouts: FACTORY_LAYOUTS.map((l) => l.tiles), colours: FACTORY_COLOURS.length, step: 4 },
  power: { layouts: POWER_LAYOUTS.map((l) => l.tiles), colours: 1, step: 0 },
  refinery: { layouts: REFINERY_LAYOUTS.map((l) => l.tiles.map(([x, y, k]) => [x, y, REFINERY_TILE + k])), colours: REFINERY_COLOURS.length, step: REFINERY_TILES },
};
const THICK = 3, RIG_MIDDLE = [15.5, 15.5];

/* A tile's slab of ground, (dx, dy) sprite pixels from the origin. */
function slab(dx, dy) {
  const top = [[0, 0], [-32, -32], [0, -64], [32, -32]].map(([x, y]) => [x + dx, y + dy]), ground = names.indexOf("Concrete");
  const face = (points) => [ground, ...points.flat()];
  return [face(top.map((p) => [...p, 0]))].concat(top.map((p, i) => {
    const q = top[(i + 1) % 4];
    return face([[...p, -THICK], [...q, -THICK], [...q, 0], [...p, 0]]);
  }));
}

/* All the parts of a works together, its middle at the origin. */
function wholeWorks({ layouts, step }, type) {
  const tiles = layouts[type % layouts.length], colour = Math.floor(type / layouts.length);
  const mx = (Math.min(...tiles.map((t) => t[0])) + Math.max(...tiles.map((t) => t[0])) + 1) * 8;
  const my = (Math.min(...tiles.map((t) => t[1])) + Math.max(...tiles.map((t) => t[1])) + 1) * 8;
  return tiles.flatMap(([x, y, k]) => {
    const wx = x * 16 - mx, wy = y * 16 - my, dx = 2 * (wy - wx), dy = -2 * (wx + wy);
    return slab(dx, dy).concat(paintedFaces(...worksPart(k + step * colour), dx, dy));
  });
}

/* A list whose items are made as they are first asked for. */
function lazily(length, make) {
  const list = [];
  for (let i = 0; i < length; i++) {
    let made = null;
    Object.defineProperty(list, i, { enumerable: true, get: () => made || (made = make(i)) });
  }
  return list;
}

/* By kind, as drawModel() takes them: a model for each layout in each
 * colour, the layouts of the first colour first (worksAt()). */
export const WORKS = Object.fromEntries(Object.entries(KINDS).map(([kind, of]) => [
  kind, { ...INDUSTRY_MODELS, middle: 14, models: lazily(of.layouts.length * of.colours, (type) => wholeWorks(of, type)) },
]));
WORKS.rig = {
  ...INDUSTRY_MODELS, middle: 34,
  models: lazily(1, () => paintedFaces("rig", null, 2 * (RIG_MIDDLE[0] - RIG_MIDDLE[1]), 2 * (RIG_MIDDLE[0] + RIG_MIDDLE[1]))),
};

/* The works in this.world, each as { kind, type, parts }: its parts as {
 * works, u, v, depth }, one of WORKS_CELLS, its picture's top left in screen
 * pixels from the map origin at 1x, and its tile's x + y. */
function worksOf(world) {
  const cells = new Map(WORKS_CELLS.filter((c) => c.k >= 0).map((c) => [c.k, c])), out = [];
  const add = (kind, sites) => (sites || []).forEach((s) => {
    const { layouts, step } = KINDS[kind], colour = s.colour || 0;
    out.push({
      kind, type: s.layout + colour * layouts.length,
      parts: layouts[s.layout].flatMap(([dx, dy, mark]) => {
        const works = cells.get(mark + step * colour), x = s.x + dx, y = s.y + dy;
        return works ? [{ works, u: (y - x) * 32 + works.cell[4], v: (x + y) * 16 - world.tileHeight(x, y) * 8 + works.cell[5], depth: x + y }] : [];
      }),
    });
  });
  add("factory", world.factories);
  add("power", world.powerStations);
  add("refinery", world.refineries);
  (world.rigs || []).forEach((r) => {
    const thirds = WORKS_CELLS.filter((c) => c.part === "rig");
    out.push({ kind: "rig", type: 0, parts: thirds.map((works, i) => ({ works, u: (r.y - r.x) * 32 + works.cell[4], v: (r.x + r.y) * 16 + works.cell[5], depth: r.x + r.y + 1 + i })) });
  });
  return out;
}

/* The works with a building at canvas pixel (px, py), the one nearest the
 * viewer if several, as { kind, type }, or null. */
worksViewMethods.worksAt = function (px, py) {
  if (!this.worksThere) this.worksThere = worksOf(this.world);
  let best = null;
  this.worksThere.forEach(({ kind, type, parts }) => {
    parts.forEach(({ works, u, v, depth }) => {
      const o = this.originAtScreen(u, v), [, , w, h] = works.cell;
      const i = Math.floor((px - o[0]) / this.scale - u), j = Math.floor((py - o[1]) / this.scale - v);
      if (i < 0 || j < 0 || i >= w || j >= h || (best && best.depth >= depth)) return;
      if (pictureOf(works).data[(j * w + i) * 4 + 3]) best = { kind, type, depth };
    });
  });
  return best && { kind: best.kind, type: best.type };
};
