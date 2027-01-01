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
import { FACTORY_LAYOUTS, factoryMethods } from "../world/factories.js";
import { RIG_THIRDS, rigDock, rigTiles } from "../world/oilrigs.js";
import { POWER_LAYOUTS, POWER_TILE } from "../world/power.js";
import { REFINERY_LAYOUTS, REFINERY_TILE, REFINERY_TILES } from "../world/refineries.js";
import { INDUSTRY_MODELS } from "./industrymodels.js";
import { mirroredFrom, mirroredPicture, movedFaces, shownAt, stillPicture } from "./still.js";
import { penOf } from "./pen.js";
import { isoOf, onModel, tileOrder } from "../world/camera.js";
import { ATLAS_FACTORY, tileSprite } from "../world/map.js";

export const worksViewMethods = {};

/* The parts on the tiles of factoryTile, in its order, and the colours of
 * the industries, in the order of the atlas's rows. */
const FACTORY_PARTS = ["mill", "millTower", "millHall", "yard"], FACTORY_COLOURS = ["red", "blue", "yellow", "cream"];
const POWER_PARTS = ["coolingTower", "powerHouse", "transformer", "switchyard"];
const REFINERY_PARTS = ["tank", "tallTank", "column", "plant", "pipes", "office"], REFINERY_COLOURS = ["dark blue", "red", "dark green"];

/* What stands on a tile marked `k` in factoryTile: [part, colour]. */
export function worksPart(k) {
  if (k >= REFINERY_TILE) return [REFINERY_PARTS[(k - REFINERY_TILE) % REFINERY_TILES], REFINERY_COLOURS[Math.floor((k - REFINERY_TILE) / REFINERY_TILES)]];
  if (k >= POWER_TILE) return [POWER_PARTS[k - POWER_TILE], null];
  return [FACTORY_PARTS[k % 4], FACTORY_COLOURS[k >> 2]];
}

const { types, names, models } = INDUSTRY_MODELS;

/* The faces of `part`, its paint (the materials "Colour" and "Rib") of
 * `colour`; (dx, dy) sprite pixels to the right and away from the viewer. */
export function worksFaces(part, colour, dx = 0, dy = 0) {
  const paint = new Map(colour ? ["Colour", "Rib"].map((name) => [names.indexOf(name), names.indexOf(`${name} ${colour}`)]) : []);
  return movedFaces(models[types.indexOf(part)], dx, dy).map((face) => [paint.get(face[0]) ?? face[0], ...face.slice(1)]);
}

/* A picture w by h of `part` in `colour`, its top left (left, top) screen
 * pixels from its tile's north corner, as { data, width, height }, RGBA. */
export function worksPicture(part, colour, w, h, left, top) {
  return stillPicture(INDUSTRY_MODELS, worksFaces(part, colour), w, h, left, top);
}

/* The same of what the still water it stands in shows of it, `squash` of
 * its height. */
export function reflectedWorksPicture(part, colour, w, h, left, top, squash) {
  return mirroredPicture(INDUSTRY_MODELS, worksFaces(part, colour), w, h, left, top, squash);
}

/* The rows of worksPicture() that the glass in that one mirrors (mirroredFrom()). */
export function worksGlassRows(part, colour, left, top, squash) {
  return mirroredFrom(INDUSTRY_MODELS, worksFaces(part, colour), (name) => name.startsWith("Glass"), left, top, squash);
}

/* Every cell of the factories' atlas with a building in it, as { cell:
 * [x, y, w, h, left, top], part, colour, k }; a factory's store too. `k` is its mark in factoryTile. Drawn once. */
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

/* The industries' atlas `atlas`, a canvas, with every building and yard
 * drawn from its model. */
export function withWorksModels(atlas) {
  const ctx = penOf(atlas);
  WORKS_CELLS.forEach((works) => {
    const [x, y, w, h] = works.cell, img = ctx.createImageData(w, h);
    img.data.set(pictureOf(works).data);
    ctx.putImageData(img, x, y);
  });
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
    const [dx, dy] = onModel(x * 16 - mx, y * 16 - my);
    return slab(dx, dy).concat(worksFaces(...worksPart(k + step * colour), dx, dy));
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
  models: lazily(1, () => worksFaces("rig", null, 2 * (RIG_MIDDLE[0] - RIG_MIDDLE[1]), 2 * (RIG_MIDDLE[0] + RIG_MIDDLE[1]))),
};

/* The works in this.world, each as { kind, type, parts }: its parts as {
 * works, e, depth }, one of WORKS_CELLS, its sprite and its tile's order. */
function worksOf(world) {
  const cells = new Map(WORKS_CELLS.filter((c) => c.k >= 0).map((c) => [c.k, c])), out = [];
  const add = (kind, sites) => (sites || []).forEach((s) => {
    const { layouts, step } = KINDS[kind], colour = s.colour || 0;
    out.push({
      kind, type: s.layout + colour * layouts.length,
      parts: layouts[s.layout].flatMap(([dx, dy, mark]) => {
        const works = cells.get(mark + step * colour), x = s.x + dx, y = s.y + dy, e = tileSprite(ATLAS_FACTORY, works?.cell || [], x, y, world.tileHeight(x, y) * 8);
        return works ? [{ works, e, depth: tileOrder(x, y) }] : [];
      }),
    });
  });
  add("factory", world.factories);
  add("power", world.powerStations);
  add("refinery", world.refineries);
  (world.rigs || []).forEach((r) => {
    const thirds = WORKS_CELLS.filter((c) => c.part === "rig"), tiles = rigTiles(r);
    out.push({ kind: "rig", type: 0, dock: rigDock(r), parts: thirds.map((works, i) => {
      const [x, y] = tiles[i], [du, dv] = isoOf((x - r.x) * 16, (y - r.y) * 16), [sx, sy, w, h, left, top] = works.cell;
      return { works, e: tileSprite(ATLAS_FACTORY, [sx, sy, w, h, left - du, top - dv], x, y, 0), depth: tileOrder(x, y) };
    }) });
  });
  return out;
}

/* The works with a building at canvas pixel (px, py), the one nearest the
 * viewer if several, as { kind, type }, and a rig's `dock` (rigDock()), or null. */
worksViewMethods.worksAt = function (px, py) {
  if (!this.worksThere) this.worksThere = worksOf(this.world);
  let best = null;
  this.worksThere.forEach(({ kind, type, dock, parts }) => {
    parts.forEach(({ works, e, depth }) => {
      if (best && best.depth >= depth) return;
      if (shownAt(this, e, pictureOf(works), px, py)) best = { kind, type, dock, depth };
    });
  });
  return best && { kind: best.kind, type: best.type, ...(best.dock && { dock: best.dock }) };
};
