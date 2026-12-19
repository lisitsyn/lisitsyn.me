/*
 * The waterfront's reflections: the buildings beside the water
 * (buildWaterfronts() in towns.js, and any other house by the sea)
 * mirrored in it, as the ships are (shipReflectionSprites() in ships.js),
 * for the sea shader's reflection layer (reflectionLayer() in water.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TOWN, GROUND_SEA } from "../world/map.js";
import { MODE_NIGHT, isOn } from "../page/settings.js";
import { WINDOW_COLOURS } from "./citylights.js";
import { REFLECT_GLOW_ALPHA } from "./shaders/common.js";

/* A building's reflection: each column of its sprite mirrored about its
 * lowest pixel, where it stands, stretched REFLECT_STRETCH times and
 * fading out to REFLECT_FADE of the way over that length, as the ships'. */
var REFLECT_STRETCH = 1.4, REFLECT_FADE = 0.7;
/* At night, WINDOW_REFLECT_LIT of the windows' reflections are lit, in
 * rooms WINDOW_REFLECT_ROOM pixels square, as the buildings' (the
 * composite shader's WINDOW_LIT): glowing (REFLECT_GLOW_ALPHA). */
var WINDOW_REFLECT_LIT = 0.55, WINDOW_REFLECT_ROOM = 2;
var SHEET_W = 1024, GAP = 1;

/* The building sprites of the town atlas `atlas` (town.sprites of the
 * houses' tiles) and the quays' foundations (town.foundations), mirrored:
 * { sheet, night, cells: { sprite: [sx, sy, w, h] } }, night the sheet
 * with lit windows, each cell as tall again as its sprite and, like it,
 * from the sprite's top, so a reflection goes where its sprite does,
 * moved down. */
export function buildingReflections(atlas, town) {
  var used = {};
  town.houses.forEach(function (h) { h.tiles.forEach(function (t) { if (t[1] >= 0) used[t[1]] = true; }); });
  Object.keys(town.foundations || {}).forEach(function (slope) { used[town.foundations[slope]] = true; });
  var ids = Object.keys(used).map(Number);
  var src = document.createElement("canvas");
  src.width = atlas.width;
  src.height = atlas.height;
  var sctx = src.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(atlas, 0, 0);
  /* Shelf-pack the cells. */
  var cells = {}, x = 0, y = 0, shelf = 0;
  ids.forEach(function (i) {
    var s = town.sprites[i], w = s[2], h = reflectedHeight(s[3]);
    if (x + w > SHEET_W) { x = 0; y += shelf + GAP; shelf = 0; }
    cells[i] = [x, y, w, h];
    x += w + GAP;
    shelf = Math.max(shelf, h);
  });
  var sheet = document.createElement("canvas");
  sheet.width = SHEET_W;
  sheet.height = Math.max(1, y + shelf);
  var ctx = sheet.getContext("2d");
  var night = document.createElement("canvas");
  night.width = sheet.width;
  night.height = sheet.height;
  var nctx = night.getContext("2d"), glass = {};
  WINDOW_COLOURS.forEach(function (c) { glass[(c[0] << 16) | (c[1] << 8) | c[2]] = true; });
  ids.forEach(function (i) {
    var s = town.sprites[i], c = cells[i], w = s[2], h = s[3];
    var data = sctx.getImageData(s[0], s[1], w, h).data, img = ctx.createImageData(w, c[3]), d = img.data;
    var nimg = nctx.createImageData(w, c[3]), nd = nimg.data;
    for (var col = 0; col < w; col++) {
      var top = -1, bottom = -1;
      for (var row = 0; row < h; row++) {
        if (!data[(row * w + col) * 4 + 3]) continue;
        if (top < 0) top = row;
        bottom = row;
      }
      if (bottom < 0) continue;
      var length = Math.round((bottom - top + 1) * REFLECT_STRETCH);
      for (var k = 0; k < length && bottom + 1 + k < c[3]; k++) {
        var from = bottom - Math.floor(k / REFLECT_STRETCH), a = (from * w + col) * 4, b = ((bottom + 1 + k) * w + col) * 4;
        if (!data[a + 3]) continue;
        var fade = Math.max(0, 1 - REFLECT_FADE * k / length);
        d[b] = nd[b] = data[a];
        d[b + 1] = nd[b + 1] = data[a + 1];
        d[b + 2] = nd[b + 2] = data[a + 2];
        d[b + 3] = nd[b + 3] = data[a + 3] * fade;
        var lit = glass[(data[a] << 16) | (data[a + 1] << 8) | data[a + 2]] &&
          roomPick(i, Math.floor(col / WINDOW_REFLECT_ROOM), Math.floor(from / WINDOW_REFLECT_ROOM)) < WINDOW_REFLECT_LIT;
        if (lit) {
          nd[b] = nd[b + 1] = nd[b + 2] = Math.round(255 * fade);
          nd[b + 3] = REFLECT_GLOW_ALPHA;
        }
      }
    }
    ctx.putImageData(img, c[0], c[1]);
    nctx.putImageData(nimg, c[0], c[1]);
  });
  return { sheet: sheet, night: night, cells: cells };
}

/* A number from 0 to 1 for room (x, y) of sprite i. */
function roomPick(i, x, y) {
  var v = Math.sin(x * 12.9898 + y * 78.233 + i * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

/* How tall a reflection cell is for a sprite h pixels tall. */
function reflectedHeight(h) {
  return h + Math.ceil(h * REFLECT_STRETCH) + 1;
}

export var waterfrontMethods = {};

/* Whether open sea is right in front of tile (x, y) of world w, where its
 * reflection falls, down the screen: on the tile at +x, +y or both. */
export function facesWater(w, x, y) {
  return [[1, 0], [0, 1], [1, 1]].some(function (d) {
    var tx = x + d[0], ty = y + d[1];
    return w.isInner(tx, ty) && w.ground[tx + ty * w.size] === GROUND_SEA;
  });
}

/* The houses right by the water, as { x, y, base }: their tiles and how
 * high above the water they stand, in world units; found once. Only a
 * house with open sea in front of it (facesWater()) is mirrored, not one
 * behind another or with the water behind it. */
waterfrontMethods.waterfrontHouses = function () {
  if (this.waterfronts) return this.waterfronts;
  var w = this.world, out = [];
  for (var y = 0; y < w.size - 1; y++) {
    for (var x = 0; x < w.size - 1; x++) {
      if (w.house[x + y * w.size] < 0 || !facesWater(w, x, y)) continue;
      var quay = w.isQuay(x, y);
      out.push({ x: x, y: y, base: (w.slope(x, y)[1] + (quay ? 1 : 0)) * 8 });
    }
  }
  return (this.waterfronts = out);
};

/* The waterfront's reflections in view of a screen w by h sprite pixels,
 * as shipReflectionSprites() gives the ships': [sheet, sx, sy, sw, sh, x,
 * y], each a building's or a quay's mirrored cell (buildingReflections())
 * where its sprite is, moved down twice the height it stands above the
 * water, so it is mirrored about the water's surface. */
waterfrontMethods.waterfrontReflectionSprites = function (w, h) {
  var world = this.world, s = this.scale;
  if (!this.buildingMirror) this.buildingMirror = buildingReflections(this.atlases[ATLAS_TOWN], world.town);
  /* At night, with the windows lit. */
  var mirror = this.buildingMirror, out = [], sheet = isOn(MODE_NIGHT) ? mirror.night : mirror.sheet;
  /* Sprite e (town atlas sprite `sprite`), standing `base` above the water, mirrored. */
  function mirrored(e, sprite, base) {
    var c = mirror.cells[sprite];
    if (!c || !e) return;
    var o = this.originAtScreen(e[5], e[6]);
    var x = Math.floor(o[0] / s + e[5]), y = Math.floor(o[1] / s + e[6] + 2 * base);
    if (x + c[2] < 0 || x > w || y + c[3] < 0 || y > h) return;
    out.push([sheet, c[0], c[1], c[2], c[3], x, y]);
  }
  this.waterfrontHouses().forEach(function (p) {
    var sz = world.slope(p.x, p.y);
    /* A quay's stone walls, from the water up, then the house on it. */
    if (world.isQuay(p.x, p.y)) mirrored.call(this, world.groundSprite(p.x, p.y, sz[0], sz[1]), world.town.foundations[sz[0]], sz[1] * 8);
    mirrored.call(this, world.houseSprites(p.x, p.y, sz[1])[0], world.houseTile(p.x, p.y)[1], p.base);
  }, this);
  return out;
};
