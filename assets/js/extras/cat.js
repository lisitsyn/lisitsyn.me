/*
 * A cat sitting somewhere in view, now and then flown elsewhere by
 * helicopter (helicopter.js); clicking it opens Butler, a cat management
 * app.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { FOOTPRINT } from "./factory.js";
import { NO_TREE } from "../world/trees.js";

export var catMethods = {};

export var CAT_URL = "https://apps.apple.com/gb/app/butler-cat-management-system/id6824330762";
/* The sprite, built by tools/build_cat_sprite.py, stands with its paws
 * CAT_FOOT pixels above its bottom edge. It is drawn CAT_SCALE times its
 * size, each of its pixels CAT_SCALE x CAT_SCALE, so it takes about 2x2
 * tiles, like the Swiss roll (swissroll.js), and sits where four free
 * tiles meet. */
var CAT_FOOT = 2, CAT_SCALE = 2;
/* Of the free tiles nearest the middle of the free screen, pick one of
 * this many, so the cat is not always in the same spot. */
var CAT_CHOICES = 12;
var CAT_FACTORY_GAP = 2;

/* Seat the cat on a free spot in view between screen rows topCss and
 * bottomCss (the window above and the status bar below). On a phone the
 * window may leave no room; then the cat comes once it is closed
 * (setCatView()). */
catMethods.attachCat = function (sprite, topCss, bottomCss) {
  this.catSprite = sprite;
  /* A black silhouette for its shadow while it flies, as the helicopter's. */
  var sil = document.createElement("canvas");
  sil.width = sprite.width;
  sil.height = sprite.height;
  var c = sil.getContext("2d");
  c.drawImage(sprite, 0, 0);
  c.globalCompositeOperation = "source-in";
  c.fillStyle = "#000";
  c.fillRect(0, 0, sil.width, sil.height);
  this.catShadow = sil;
  this.setCatView(topCss, bottomCss);
};

/* The screen rows the cat may sit between, topCss to bottomCss, as the
 * manager window opens or closes; seat the cat if it has no spot yet. */
catMethods.setCatView = function (topCss, bottomCss) {
  this.catView = [topCss, bottomCss];
  if (this.cat || !this.catSprite) return;
  var spots = this.catSpots();
  if (!spots.length) return;
  var pick = spots[Math.floor(Math.random() * spots.length)];
  this.cat = { x: pick[0], y: pick[1], z: null };
  this.requestFrame();
};

/* Is tile (x, y) flat, empty land at height h? */
function freeTile(w, x, y, h) {
  if (!w.isInner(x, y)) return false;
  var t = x + y * w.size;
  return w.isClear(x, y) && !w.road[t] && !w.rail[t] && w.house[t] < 0 && w.treeType[t] === NO_TREE && !w.slope(x, y)[0] && w.tileHeight(x, y) === h;
}

/* Blocks of 2x2 flat, empty tiles of land at one height in view, below
 * the window and above the status bar: the CAT_CHOICES nearest the
 * middle of that space, as world points [x, y] where the four tiles
 * meet, on the copy of the map in view. */
catMethods.catSpots = function () {
  var w = this.world, s = this.scale * CAT_SCALE, o = this.origin(), sprite = this.catSprite;
  var dpr = window.devicePixelRatio || 1;
  var top = this.catView[0] * dpr, bottom = Math.min(this.catView[1] * dpr, this.canvas.height);
  if (top > bottom * 0.8) top = 0;
  var midX = this.canvas.width / 2, midY = (top + bottom) / 2;
  /* Never within CAT_FACTORY_GAP tiles of the planned factory (factory.js), nor in front of it. */
  var factory = this.factory ? this.factoryRect() : null, fx = this.factory ? this.factory.x : 0, fy = this.factory ? this.factory.y : 0;
  var free = [];
  for (var y = 0; y < w.size; y++) {
    for (var x = 0; x < w.size; x++) {
      var h = w.tileHeight(x, y);
      if (!freeTile(w, x, y, h) || !freeTile(w, x + 1, y, h) || !freeTile(w, x, y + 1, h) || !freeTile(w, x + 1, y + 1, h)) continue;
      /* The copy of the corner nearest the camera. */
      var p = this.nearCamera(x * 16 + 16, y * 16 + 16), wx = p[0], wy = p[1];
      var px = o[0] + (wy - wx) * 2 * this.scale, py = o[1] + (wx + wy - w.pixelZ(wx, wy)) * this.scale;
      if (px - sprite.width * s < 0 || px + sprite.width * s > this.canvas.width) continue;
      if (py - sprite.height * s < top || py > bottom) continue;
      if (factory && x + 1 >= fx - CAT_FACTORY_GAP && x < fx + FOOTPRINT + CAT_FACTORY_GAP && y + 1 >= fy - CAT_FACTORY_GAP && y < fy + FOOTPRINT + CAT_FACTORY_GAP) continue;
      if (factory) {
        var cx = px - sprite.width / 2 * s, cy = py - (sprite.height - CAT_FOOT) * s;
        if (cx < factory[0] + factory[2] && cx + sprite.width * s > factory[0] && cy < factory[1] + factory[3] && cy + sprite.height * s > factory[1]) continue;
      }
      free.push([Math.abs(px - midX) + Math.abs(py - midY), wx, wy]);
    }
  }
  free.sort(function (a, b) { return a[0] - b[0]; });
  return free.slice(0, CAT_CHOICES).map(function (f) { return [f[1], f[2]]; });
};

/* Blocks of 2x2 flat, empty tiles of land at one height, none near the
 * planned factory, whose middle is within `reach` world units of world
 * point (wx, wy): their middles as world points [x, y] on the same copy of
 * the map as (wx, wy), nearest first. Where a flown helicopter may set the
 * cat down (helicopter.js dropCat()). */
catMethods.freeSpotsNear = function (wx, wy, reach) {
  var w = this.world, n = w.size - 1, out = [];
  var fx = this.factory ? this.factory.x : 0, fy = this.factory ? this.factory.y : 0;
  for (var ty = Math.floor((wy - reach) / 16) - 1; ty <= Math.ceil((wy + reach) / 16); ty++) {
    for (var tx = Math.floor((wx - reach) / 16) - 1; tx <= Math.ceil((wx + reach) / 16); tx++) {
      var px = tx * 16 + 16, py = ty * 16 + 16, d = Math.hypot(px - wx, py - wy);
      if (d > reach) continue;
      var x = tx - Math.floor(tx / n) * n, y = ty - Math.floor(ty / n) * n, h = w.tileHeight(x, y);
      if (!freeTile(w, x, y, h) || !freeTile(w, x + 1, y, h) || !freeTile(w, x, y + 1, h) || !freeTile(w, x + 1, y + 1, h)) continue;
      if (this.factory && x + 1 >= fx - CAT_FACTORY_GAP && x < fx + FOOTPRINT + CAT_FACTORY_GAP && y + 1 >= fy - CAT_FACTORY_GAP && y < fy + FOOTPRINT + CAT_FACTORY_GAP) continue;
      out.push([d, px, py]);
    }
  }
  out.sort(function (a, b) { return a[0] - b[0]; });
  return out.map(function (f) { return [f[1], f[2]]; });
};

/* How far the cat stands up from its paws, in world units. */
catMethods.catHeight = function () {
  return (this.catSprite.height - CAT_FOOT) * CAT_SCALE;
};

/* The cat's screen rectangle as [x, y, w, h]. Its paws are on the
 * ground, or at height z while a helicopter carries it. */
catMethods.catRect = function () {
  var k = this.cat;
  return this.catRectAt(k.x, k.y, k.z === null ? this.world.pixelZ(k.x, k.y) : k.z);
};

/* The screen rectangle of the cat's sprite with its paws at world (x, y, z). */
catMethods.catRectAt = function (x, y, z) {
  var img = this.catSprite, s = this.scale, o = this.originAt(this.cat.x, this.cat.y), c = CAT_SCALE;
  var dx = o[0] + Math.round((y - x) * 2 - img.width * c / 2) * s;
  var dy = o[1] + Math.round(x + y - z - (img.height - CAT_FOOT) * c) * s;
  return [dx, dy, img.width * c * s, img.height * c * s];
};

/* While the cat flies, its shadow on the ground as drawImage()'s
 * arguments, placed as the helicopter's (helicopterSpriteList()); else null. */
catMethods.catShadowSprite = function () {
  var k = this.cat, w = this.world;
  if (!k || k.z === null) return null;
  var gy = k.y - (k.z - w.pixelZ(k.x, k.y)) / 8, r = this.catRectAt(k.x, gy, w.pixelZ(k.x, gy)), img = this.catShadow;
  if (r[0] + r[2] < 0 || r[0] > this.canvas.width || r[1] + r[3] < 0 || r[1] > this.canvas.height) return null;
  return [img, 0, 0, img.width, img.height, r[0], r[1], r[2], r[3]];
};

/* The cat's sprite as drawImage()'s arguments (see truckSprite() in
 * trucks.js), or null when it is off screen. */
catMethods.catSpriteAt = function () {
  var r = this.catRect(), img = this.catSprite;
  if (r[0] + r[2] < 0 || r[0] > this.canvas.width || r[1] + r[3] < 0 || r[1] > this.canvas.height) return null;
  return [img, 0, 0, img.width, img.height, r[0], r[1], r[2], r[3]];
};

/* Is canvas pixel (px, py) on the cat? The whole rectangle counts, as
 * the sprite is small to aim at. */
catMethods.hitsCat = function (px, py) {
  if (!this.cat) return false;
  var r = this.catRect();
  return px >= r[0] && py >= r[1] && px < r[0] + r[2] && py < r[1] + r[3];
};
