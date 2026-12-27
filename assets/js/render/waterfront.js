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
import { ATLAS_FACTORY, ATLAS_STOPS, ATLAS_TOWN, GROUND_SEA } from "../world/map.js";
import { DOCK_MIRRORS, DOCK_SPRITES, PIER_DECK, docksOf } from "../world/ports.js";
import { RIG_SPRITES, RIG_THIRDS, rigTiles, rigWaterline } from "../world/oilrigs.js";
import { MOST_ROOMS_LIT, roomsLitNow } from "../page/daylight.js";
import { MODE_NIGHT, isOn } from "../page/settings.js";
import { WINDOW_COLOURS } from "./citylights.js";
import { REFLECT_GLOW_ALPHA } from "./shaders/common.js";
import { reflectedWorksPicture } from "./works.js";

/* A building's reflection: each column of its sprite mirrored about its
 * lowest pixel, where it stands, squashed to REFLECT_STRETCH of its
 * height and fading out to REFLECT_FADE of the way over that length. */
const REFLECT_STRETCH = 0.7, REFLECT_FADE = 0.7;
/* At night, WINDOW_REFLECT_LIT of the windows' reflections are lit, in
 * rooms WINDOW_REFLECT_ROOM pixels square, as the buildings' (the
 * composite shader's roomsLit()): glowing (REFLECT_GLOW_ALPHA). */
const WINDOW_REFLECT_LIT = 0.55, WINDOW_REFLECT_ROOM = 2;
const SHEET_W = 1024, GAP = 1;

/* The building sprites of the town atlas `atlas` (town.sprites of the
 * houses' tiles) and the quays' foundations (town.foundations), mirrored:
 * { sheet, night, cells: { sprite: [sx, sy, w, h] } }, night the sheet
 * with lit windows, each cell as tall again as its sprite and, like it,
 * from the sprite's top, so a reflection goes where its sprite does,
 * moved down. */
export function buildingReflections(atlas, town) {
  const used = {};
  town.houses.forEach((h) => { h.tiles.forEach((t) => { if (t[1] >= 0) used[t[1]] = town.sprites[t[1]]; }); });
  Object.keys(town.foundations || {}).forEach((slope) => { used[town.foundations[slope]] = town.sprites[town.foundations[slope]]; });
  return mirrorSprites(atlas, used);
}

/* Sprites of atlas `atlas`, { id: [x, y, w, h, ...] }, mirrored, as
 * buildingReflections() gives them: each column about its lowest pixel,
 * or as `paint` does it, given what mirrorColumns() is. */
export function mirrorSprites(atlas, sprites, paint = mirrorColumns) {
  const ids = Object.keys(sprites);
  const src = document.createElement("canvas");
  src.width = atlas.width;
  src.height = atlas.height;
  const sctx = src.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(atlas, 0, 0);
  /* Shelf-pack the cells. */
  let cells = {}, x = 0, y = 0, shelf = 0;
  ids.forEach((i) => {
    const s = sprites[i], w = s[2], h = reflectedHeight(s[3]);
    if (x + w > SHEET_W) { x = 0; y += shelf + GAP; shelf = 0; }
    cells[i] = [x, y, w, h];
    x += w + GAP;
    shelf = Math.max(shelf, h);
  });
  const sheet = document.createElement("canvas");
  sheet.width = SHEET_W;
  sheet.height = Math.max(1, y + shelf);
  const ctx = sheet.getContext("2d");
  const night = document.createElement("canvas");
  night.width = sheet.width;
  night.height = sheet.height;
  const nctx = night.getContext("2d");
  ids.forEach((i) => {
    const s = sprites[i], c = cells[i], w = s[2], h = s[3];
    const data = sctx.getImageData(s[0], s[1], w, h).data, img = ctx.createImageData(w, c[3]), d = img.data;
    const nimg = nctx.createImageData(w, c[3]), nd = nimg.data;
    paint(i, data, w, h, d, nd, c[3]);
    ctx.putImageData(img, c[0], c[1]);
    nctx.putImageData(nimg, c[0], c[1]);
  });
  return { sheet, night, cells };
}

/* The windows' colours, as keys. */
const GLASS = new Set(WINDOW_COLOURS.map((c) => (c[0] << 16) | (c[1] << 8) | c[2]));

/* Mirror sprite i, w by h pixels of RGBA `data`, into d, by day, and nd,
 * at night, w by `tall`, as mirrorSprites() says. */
function mirrorColumns(i, data, w, h, d, nd, tall) {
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
      lightWindow(nd, b, i, col, from, fade);
    }
  }
}

/* Light pixel `at` of `nd` if it is glass, in one of the lit rooms: on
 * column `col` and row `row` of sprite i, faded to `fade`. */
function lightWindow(nd, at, i, col, row, fade) {
  if (!GLASS.has((nd[at] << 16) | (nd[at + 1] << 8) | nd[at + 2])) return;
  if (roomPick(i, Math.floor(col / WINDOW_REFLECT_ROOM), Math.floor(row / WINDOW_REFLECT_ROOM)) >= WINDOW_REFLECT_LIT) return;
  nd[at] = nd[at + 1] = nd[at + 2] = Math.round(255 * fade);
  nd[at + 3] = REFLECT_GLOW_ALPHA;
}

/* The oil rigs' thirds, mirrored, as buildingReflections(): of their 3D
 * model, for they stand high over the water, which shows the undersides of
 * their decks between the legs. Fading away from their waterline. */
export function rigReflections(atlas) {
  return mirrorSprites(atlas, RIG_SPRITES, (id, data, w, h, d, nd, tall) => {
    const [, , , , left, top] = RIG_THIRDS.find(([x, y]) => x === RIG_SPRITES[id][0] && y === RIG_SPRITES[id][1]);
    d.set(reflectedWorksPicture("rig", null, w, tall, left, top, REFLECT_STRETCH).data);
    for (let col = 0; col < w; col++) {
      const sea = rigWaterline(id, col);
      for (let row = 0; row < tall; row++) {
        const at = (row * w + col) * 4;
        if (!d[at + 3]) continue;
        const fade = 1 - REFLECT_FADE * Math.min(1, Math.max(0, row - sea) / (h * REFLECT_STRETCH));
        d[at + 3] = 255 * fade;
        for (let k = 0; k < 4; k++) nd[at + k] = d[at + k];
        lightWindow(nd, at, id, col, Math.floor(row / REFLECT_STRETCH), fade);
      }
    }
  });
}

/* What stands on the docks, told from their grey decks by its colour, and
 * the lamps' bluish posts. */
const LOOKS = {
  green: (r, g, b) => g > r + 8 && g > b + 8,
  ungreen: (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) > 24 && !LOOKS.green(r, g, b),
  coloured: (r, g, b) => LOOKS.green(r, g, b) || LOOKS.ungreen(r, g, b),
  lamp: (r, g, b) => b > r + 12 || LOOKS.ungreen(r, g, b),
};

/* The docks' sprites of atlas `atlas`, mirrored, as buildingReflections():
 * their walls about the waterline, and what stands on their decks each
 * about the sea right under its foot, so it stands as upright as it does
 * there, as much of it as shows past the wall. Mirrored as the buildings
 * are, column by column about the front edge, it would lean along that.
 * The deck itself faces up, so the water does not show it. */
export function dockReflections(atlas) {
  return mirrorSprites(atlas, DOCK_SPRITES, (id, data, w, h, d, nd, tall) => {
    const { corner, things } = DOCK_MIRRORS[id];
    const seaAt = (col) => corner - Math.floor(Math.abs(col - w / 2) / 2);
    /* Pixel (col, row), mirrored about row `sea`, but no higher than `least`. */
    const put = (col, row, sea, least) => {
      const to = sea + 1 + Math.floor((sea - row) * REFLECT_STRETCH), a = (row * w + col) * 4, b = (to * w + col) * 4;
      if (to < least || to >= tall) return;
      const fade = Math.max(0, 1 - REFLECT_FADE * (to - seaAt(col)) / (h * REFLECT_STRETCH));
      for (const out of [d, nd]) {
        for (let k = 0; k < 3; k++) out[b + k] = data[a + k];
        out[b + 3] = data[a + 3] * fade;
      }
    };
    things.forEach(([x0, x1, y0, y1, look, foot]) => {
      for (let col = x0; col <= x1; col++) {
        const rows = [];
        for (let row = y0; row <= y1; row++) {
          const a = (row * w + col) * 4;
          if (data[a + 3] && LOOKS[look](data[a], data[a + 1], data[a + 2])) rows.push(row);
        }
        const sea = (foot ?? rows[rows.length - 1]) + PIER_DECK;
        rows.forEach((row) => { put(col, row, sea, seaAt(col) + 1); });
      }
    });
    for (let col = 0; col < w; col++) {
      const sea = seaAt(col);
      for (let row = Math.max(0, sea - PIER_DECK + 2); row <= sea && row < h; row++) {
        if (data[(row * w + col) * 4 + 3]) put(col, row, sea, sea + 1);
      }
    }
  });
}

/* A number from 0 to 1 for room (x, y) of sprite i. */
function roomPick(i, x, y) {
  const v = Math.sin(x * 12.9898 + y * 78.233 + Number(i) * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

/* How tall a reflection cell is for a sprite h pixels tall. */
function reflectedHeight(h) {
  return h + Math.ceil(h * REFLECT_STRETCH) + 1;
}

export const waterfrontMethods = {};

/* Whether open sea is right in front of tile (x, y) of world w, where its
 * reflection falls, down the screen: on the tile at +x, +y or both. */
export function facesWater(w, x, y) {
  return [[1, 0], [0, 1], [1, 1]].some((d) => {
    const tx = x + d[0], ty = y + d[1];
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
 * as shipReflectionSprites() gives the ships': [sheet, sx, sy, sw, sh, x,
 * y, glow], each a building's or a quay's mirrored cell (buildingReflections())
 * where its sprite is, moved down twice the height it stands above the
 * water, so it is mirrored about the water's surface. */
waterfrontMethods.waterfrontReflectionSprites = function (w, h) {
  const world = this.world, s = this.scale;
  if (!this.buildingMirror) this.buildingMirror = buildingReflections(this.atlases[ATLAS_TOWN], world.town);
  if (!this.dockMirror) this.dockMirror = dockReflections(this.atlases[ATLAS_STOPS]);
  if (!this.rigMirror) this.rigMirror = rigReflections(this.atlases[ATLAS_FACTORY]);
  /* At night, with the windows lit, the houses' dimmer as their rooms go
   * dark; the docks' and the rigs' are not. */
  const night = isOn(MODE_NIGHT), houses = roomsLitNow() / MOST_ROOMS_LIT, out = [];
  /* Sprite e (sprite `sprite` of `mirror`), standing `base` above the water, mirrored. */
  function mirrored(e, sprite, base, mirror = this.buildingMirror) {
    const c = mirror.cells[sprite], sheet = night ? mirror.night : mirror.sheet;
    if (!c || !e) return;
    const o = this.originAtScreen(e[5], e[6]);
    const x = Math.floor(o[0] / s + e[5]), y = Math.floor(o[1] / s + e[6] + 2 * base);
    if (x + c[2] < 0 || x > w || y + c[3] < 0 || y > h) return;
    out.push([sheet, c[0], c[1], c[2], c[3], x, y, mirror === this.buildingMirror ? houses : 1]);
  }
  this.waterfrontHouses().forEach((p) => {
    const sz = world.slope(p.x, p.y);
    /* A quay's stone walls, from the water up, then the house on it. */
    if (world.isQuay(p.x, p.y)) mirrored.call(this, world.groundSprite(p.x, p.y, sz[0], sz[1]), world.town.foundations[sz[0]], sz[1] * 8);
    mirrored.call(this, world.houseSprites(p.x, p.y, sz[1])[0], world.houseTile(p.x, p.y)[1], p.base);
  });
  /* The docks' buildings and piers, from the water up. */
  this.waterfrontDocks().forEach(([x, y]) => {
    const z = world.slope(x, y)[1];
    mirrored.call(this, world.dockSprites(x, y, z)[0], world.dockSpriteId(x, y), z * 8, this.dockMirror);
  });
  (world.rigs || []).forEach((r) => {
    rigTiles(r).forEach(([x, y]) => { mirrored.call(this, world.rigSprites(x, y)[0], world.rigSpriteId(x, y), 0, this.rigMirror); });
  });
  return out;
};
