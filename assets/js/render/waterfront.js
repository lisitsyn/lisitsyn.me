/*
 * The waterfront's reflections: the buildings beside the water
 * (buildWaterfronts() in towns.js, and any other house by the sea),
 * the docks (ports.js) and the oil rigs (oilrigs.js) mirrored in it, as the ships are (shipReflectionSprites() in ships.js),
 * for the sea shader's reflection layer (reflectionLayer() in water.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { cellOf, putCell } from "./cells.js";
import { ATLAS_FACTORY, ATLAS_STOPS, ATLAS_TOWN, GROUND_SEA } from "../world/map.js";
import { DOCK_CELLS, dockWaterline, docksOf } from "../world/ports.js";
import { RIG_SPRITES, RIG_THIRDS, rigTiles, rigWaterline } from "../world/oilrigs.js";
import { MODE_NIGHT, isOn } from "../page/settings.js";
import { markPanes } from "./citylights.js";
import { mirroredDockPicture } from "./docks.js";
import { QUAY_CELLS, mirroredQuayPicture, quayWaterline } from "./houses.js";
import { WINDOW_FIRST } from "./shaders/citylights.js";
import { REFLECT_GLASS, REFLECT_GLOW_ALPHA, REFLECT_IDS, REFLECT_TONES } from "./shaders/common.js";
import { NIGHT_SHIFT_LIT, TURNED } from "./shaders/sprites.js";
import { reflectedWorksPicture, worksGlassRows } from "./works.js";
import { copyOf, newCanvas, penOf } from "./pen.js";
import { clamp } from "../world/clamp.js";
import { worldWay } from "../world/camera.js";

/* A building's reflection: each column of its sprite mirrored about its
 * lowest pixel, where it stands, squashed to REFLECT_STRETCH of its
 * height and fading out to REFLECT_FADE of the way over that length. */
const REFLECT_STRETCH = 0.7, REFLECT_FADE = 0.7;
const SHEET_W = 1024, GAP = 1;

/* The building sprites of the town atlas `atlas` (town.sprites of the
 * houses' tiles) mirrored:
 * { sheet, night, cells: { sprite: [sx, sy, w, h] } }, night the sheet
 * with its windows marked (keepWindow()), each cell as tall again as its sprite and, like it,
 * from the sprite's top, so a reflection goes where its sprite does,
 * moved down. */
export function buildingReflections(atlas, town) {
  const used = {};
  town.houses.forEach((h) => { h.tiles.forEach((t) => { if (t[1] >= 0) used[t[1]] = town.sprites[t[1]]; }); });
  return mirrorSprites(atlas, used, (i, data, w, h, d, nd, tall) => { mirrorColumns(data, marksOf(data, w), w, h, d, nd, tall); });
}

/* Sprites of atlas `atlas`, { id: [x, y, w, h, ...] }, mirrored, as
 * buildingReflections() gives them: each by paint(id, its pixels, w, h,
 * d, nd, tall), into d, by day, and nd, at night, w by `tall`. */
export function mirrorSprites(atlas, sprites, paint) {
  const ids = Object.keys(sprites);
  /* Shelf-pack the cells. */
  let cells = {}, x = 0, y = 0, shelf = 0;
  ids.forEach((i) => {
    const s = sprites[i], w = s[2], h = reflectedHeight(s[3]);
    if (x + w > SHEET_W) { x = 0; y += shelf + GAP; shelf = 0; }
    cells[i] = [x, y, w, h];
    x += w + GAP;
    shelf = Math.max(shelf, h);
  });
  const sheet = newCanvas(SHEET_W, Math.max(1, y + shelf)), night = newCanvas(sheet.width, sheet.height);
  const ctx = penOf(sheet), image = ctx.createImageData(sheet.width, sheet.height), nimage = ctx.createImageData(sheet.width, sheet.height);
  const whole = penOf(copyOf(atlas)).getImageData(0, 0, atlas.width, atlas.height);
  ids.forEach((i) => {
    const s = sprites[i], c = cells[i], w = s[2], h = s[3];
    const d = new Uint8ClampedArray(w * c[3] * 4), nd = new Uint8ClampedArray(w * c[3] * 4);
    paint(i, cellOf(whole, s), w, h, d, nd, c[3]);
    putCell(image, d, c);
    putCell(nimage, nd, c);
  });
  ctx.putImageData(image, 0, 0);
  penOf(night).putImageData(nimage, 0, 0);
  return { sheet, night, cells };
}

/* Mirror w by h pixels of RGBA `data`, whose windows `marks` has marked,
 * each column about its lowest pixel, as mirrorSprites() says. */
function mirrorColumns(data, marks, w, h, d, nd, tall) {
  for (let col = 0; col < w; col++) {
    let top = -1, bottom = -1;
    for (let row = 0; row < h; row++) {
      if (!data[(row * w + col) * 4 + 3]) continue;
      if (top < 0) top = row;
      bottom = row;
    }
    if (bottom < 0) continue;
    const length = Math.round((bottom - top + 1) * REFLECT_STRETCH);
    for (let k = 0; k < length && bottom + 1 + k < tall; k++) {
      const from = bottom - Math.floor(k / REFLECT_STRETCH), a = (from * w + col) * 4, b = ((bottom + 1 + k) * w + col) * 4;
      if (from >= h || !data[a + 3]) continue;
      const fade = Math.max(0, 1 - REFLECT_FADE * k / length);
      d[b] = nd[b] = data[a];
      d[b + 1] = nd[b + 1] = data[a + 1];
      d[b + 2] = nd[b + 2] = data[a + 2];
      d[b + 3] = nd[b + 3] = data[a + 3] * fade;
      if (marks[a + 3] < 255 && marks[a + 3] >= WINDOW_FIRST) keepWindow(nd, b, marks[a + 3], fade);
    }
  }
}

/* Keep in pixel `at` of `nd`, glass of the colour there, which window it
 * is, by its mark `alpha` (markPanes() in citylights.js), and how faded,
 * for REFLECTION_SHADER to light it as the building's own is
 * (REFLECT_GLOW_ALPHA). */
export function keepWindow(nd, at, alpha, fade) {
  const id = alpha - WINDOW_FIRST, tone = clamp(Math.round(nd[at] / 5) - REFLECT_GLASS, 0, REFLECT_TONES - 1);
  nd[at] = Math.round(51 * fade) * 5;
  nd[at + 1] = id % REFLECT_IDS * 5;
  nd[at + 2] = (Math.floor(id / REFLECT_IDS) * REFLECT_TONES + tone) * 5;
  nd[at + 3] = REFLECT_GLOW_ALPHA;
}

/* A sprite's pixels `data`, w wide, with its windows marked. */
function marksOf(data, w) {
  const marks = data.slice();
  markPanes(marks, w);
  return marks;
}

/* The oil rigs' thirds, mirrored, as buildingReflections(): of their 3D
 * model, for they stand high over the water, which shows the undersides of
 * their decks between the legs. */
export function rigReflections(atlas) {
  return modelReflections(atlas, RIG_SPRITES, (id, tall, squash) => {
    const [x, y, w] = RIG_SPRITES[id], [, , , , left, top] = RIG_THIRDS.find((c) => c[0] === x && c[1] === y);
    return { ...reflectedWorksPicture("rig", null, w, tall, left, top, squash), from: worksGlassRows("rig", null, left, top, squash) };
  }, rigWaterline);
}

/* Cells `sprites` of atlas `atlas` mirrored as buildingReflections() gives
 * them, each from its model: picture(id, tall, squash), its cell made
 * `tall`, with `from`, if its windows light up, as mirroredFrom(). They fade away from row waterline(id, column). */
function modelReflections(atlas, sprites, picture, waterline) {
  return mirrorSprites(atlas, sprites, (id, data, w, h, d, nd, tall) => {
    const drawn = picture(id, tall, REFLECT_STRETCH), marks = drawn.from && marksOf(data, w), glass = marks && marksOf(drawn.data, w);
    d.set(drawn.data);
    for (let col = 0; col < w; col++) {
      const sea = waterline(id, col);
      for (let row = 0; row < tall; row++) {
        const at = (row * w + col) * 4;
        if (!d[at + 3]) continue;
        const fade = 1 - REFLECT_FADE * Math.min(1, Math.max(0, row - sea) / (h * REFLECT_STRETCH));
        d[at + 3] = 255 * fade;
        for (let k = 0; k < 4; k++) nd[at + k] = d[at + k];
        if (!glass || glass[at + 3] === 255) continue;
        /* What it mirrors, or the pixel by it, as the two are rounded apart. */
        const from = drawn.from(col, row), mark = [0, 1, -1].map((k) => from < 0 ? 0 : marks[((from + k) * w + col) * 4 + 3]).find((v) => v >= WINDOW_FIRST && v < 255);
        if (mark) keepWindow(nd, at, mark, fade);
      }
    }
  });
}

/* The docks' parts, mirrored, as buildingReflections(): of their 3D models. */
export function dockReflections(atlas) {
  return modelReflections(atlas, DOCK_CELLS, mirroredDockPicture, dockWaterline);
}

/* The quays, mirrored, as buildingReflections(): of their 3D models. */
export function quayReflections(atlas) {
  return modelReflections(atlas, QUAY_CELLS, mirroredQuayPicture, quayWaterline);
}

/* On a turned map, the reflections of all that stands by the water, by atlas,
 * as buildingReflections(), by the "x y" of their unturned cells: each its
 * picture there (turned.js), its columns mirrored. */
function turnedReflections(view) {
  const cells = {}, w = view.world;
  const add = (e) => {
    const seen = view.scenery.seen(e);
    if (seen?.picture) (cells[e[0]] = cells[e[0]] || {})[`${e[1]} ${e[2]}`] = seen.e.slice(1, 5);
  };
  view.waterfrontHouses().forEach(({ x, y }) => {
    const [slope, z] = w.slope(x, y);
    if (w.isQuay(x, y)) add(w.groundSprite(x, y, slope, z));
    w.houseSprites(x, y, z).forEach(add);
  });
  view.waterfrontDocks().forEach(([x, y]) => { w.dockSprites(x, y, w.slope(x, y)[1]).forEach(add); });
  (w.rigs || []).forEach((r) => { rigTiles(r).forEach(([x, y]) => { w.rigSprites(x, y).forEach(add); }); });
  return Object.fromEntries(Object.entries(cells).map(([i, sprites]) => (
    [i, mirrorSprites(view.scenery.atlas(Number(i), view.atlases[i], true), sprites, (id, data, wide, h, d, nd, tall) => { mirrorColumns(data, marksOf(data, wide), wide, h, d, nd, tall); })])));
}

/* How tall a reflection cell is for a sprite h pixels tall. */
function reflectedHeight(h) {
  return h + Math.ceil(h * REFLECT_STRETCH) + 1;
}

export const waterfrontMethods = {};

/* Whether open sea is right in front of tile (x, y) of world w, where its
 * reflection falls, down the screen: on one of the three tiles nearer the viewer. */
export function facesWater(w, x, y) {
  return [[1, 0], [0, 1], [1, 1]].some((d) => {
    const [dx, dy] = worldWay(...d).map(Math.round), tx = x + dx, ty = y + dy;
    return w.isInner(tx, ty) && w.ground[tx + ty * w.size] === GROUND_SEA;
  });
}

/* The houses right by the water, as { x, y, base }: their tiles and how
 * high above the water they stand, in world units; found once. Only a
 * house with open sea in front of it (facesWater()) is mirrored, not one
 * behind another or with the water behind it. */
waterfrontMethods.waterfrontHouses = function () {
  if (this.waterfronts) return this.waterfronts;
  const w = this.world, out = [];
  for (let y = 0; y < w.size - 1; y++) {
    for (let x = 0; x < w.size - 1; x++) {
      if (w.house[x + y * w.size] < 0 || !facesWater(w, x, y)) continue;
      const quay = w.isQuay(x, y);
      out.push({ x, y, base: (w.slope(x, y)[1] + (quay ? 1 : 0)) * 8 });
    }
  }
  return (this.waterfronts = out);
};

/* The docks' tiles with open sea in front of them (facesWater()), as
 * [x, y]: their buildings and piers; found once. */
waterfrontMethods.waterfrontDocks = function () {
  if (this.dockFronts) return this.dockFronts;
  const w = this.world, out = [];
  docksOf(w).forEach((p) => {
    [[p.x, p.y], p.pier].forEach(([x, y]) => { if (facesWater(w, x, y)) out.push([x, y]); });
  });
  return (this.dockFronts = out);
};

/* The waterfront's reflections in view of a screen w by h sprite pixels,
 * as shipReflectionSprites() gives the ships', with what lights their
 * windows as the buildings' (reflectionInstances() in water.js): each a building's or a quay's mirrored cell (buildingReflections())
 * where its sprite is, moved down twice the height it stands above the
 * water, so it is mirrored about the water's surface. */
waterfrontMethods.waterfrontReflectionSprites = function (w, h) {
  const world = this.world, s = this.scale;
  if (!this.buildingMirror) this.buildingMirror = buildingReflections(this.atlases[ATLAS_TOWN], world.town);
  if (!this.quayMirror) this.quayMirror = quayReflections(this.atlases[ATLAS_TOWN]);
  if (!this.dockMirror) this.dockMirror = dockReflections(this.atlases[ATLAS_STOPS]);
  if (!this.rigMirror) this.rigMirror = rigReflections(this.atlases[ATLAS_FACTORY]);
  if (this.scenery && !this.turnedMirrors) this.turnedMirrors = turnedReflections(this);
  const night = isOn(MODE_NIGHT), out = [];
  /* Sprite e (sprite `sprite` of `mirror`), standing `base` above the water, mirrored. */
  function mirrored(e, sprite, base, mirror = this.buildingMirror) {
    if (this.scenery && e) {
      mirror = this.turnedMirrors[e[0]];
      sprite = `${e[1]} ${e[2]}`;
      e = this.scenery.seen(e)?.e;
    }
    const c = mirror.cells[sprite], sheet = night ? mirror.night : mirror.sheet;
    if (!c || !e) return;
    const o = this.originAtScreen(e[5], e[6]);
    const x = Math.floor(o[0] / s + e[5]), y = Math.floor(o[1] / s + e[6] + 2 * base);
    if (x + c[2] < 0 || x > w || y + c[3] < 0 || y > h) return;
    out.push([sheet, c[0], c[1], c[2], c[3], x, y, mirror === this.rigMirror || e[0] % TURNED === ATLAS_FACTORY ? NIGHT_SHIFT_LIT : 0, e[5], e[6]]);
  }
  this.waterfrontHouses().forEach((p) => {
    const sz = world.slope(p.x, p.y);
    /* A quay's stone walls, from the water up, then the house on it. */
    if (world.isQuay(p.x, p.y)) mirrored.call(this, world.groundSprite(p.x, p.y, sz[0], sz[1]), world.town.foundations[sz[0]], sz[1] * 8, this.quayMirror);
    mirrored.call(this, world.houseSprites(p.x, p.y, sz[1])[0], world.houseTile(p.x, p.y)[1], p.base);
  });
  /* The docks' buildings and piers, from the water up. */
  this.waterfrontDocks().forEach(([x, y]) => {
    const z = world.slope(x, y)[1];
    mirrored.call(this, world.dockSprites(x, y, z)[0], world.dockPart(x, y), z * 8, this.dockMirror);
  });
  (world.rigs || []).forEach((r) => {
    rigTiles(r).forEach(([x, y]) => { mirrored.call(this, world.rigSprites(x, y)[0], world.rigSpriteId(x, y), 0, this.rigMirror); });
  });
  return out;
};
