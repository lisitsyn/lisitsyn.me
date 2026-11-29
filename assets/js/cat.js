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
import { NO_TREE } from "./trees.js";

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
 * bottomCss (the window above and the status bar below). */
catMethods.attachCat = function (sprite, topCss, bottomCss) {
  this.catSprite = sprite;
  this.catView = [topCss, bottomCss];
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

/* How far the cat stands up from its paws, in world units. */
catMethods.catHeight = function () {
  return (this.catSprite.height - CAT_FOOT) * CAT_SCALE;
};

/* The cat's screen rectangle as [x, y, w, h]. Its paws are on the
 * ground, or at height z while a helicopter carries it. */
catMethods.catRect = function () {
  var k = this.cat, img = this.catSprite, s = this.scale, o = this.originAt(k.x, k.y), c = CAT_SCALE;
  var z = k.z === null ? this.world.pixelZ(k.x, k.y) : k.z;
  var dx = o[0] + Math.round((k.y - k.x) * 2 - img.width * c / 2) * s;
  var dy = o[1] + Math.round(k.x + k.y - z - (img.height - CAT_FOOT) * c) * s;
  return [dx, dy, img.width * c * s, img.height * c * s];
};

/* The cat's sprite as drawImage()'s arguments (see truckSprite() in
 * trucks.js), or null when it is off screen. */
catMethods.catSpriteAt = function () {
  var r = this.catRect(), img = this.catSprite;
  if (r[0] + r[2] < 0 || r[0] > this.canvas.width || r[1] + r[3] < 0 || r[1] > this.canvas.height) return null;
  return [img, 0, 0, img.width, img.height, r[0], r[1], r[2], r[3]];
};

/* Draw the cat on the page's canvas, as the helicopter carries it, over
 * everything; returns its screen rectangle, or null off screen. */
catMethods.drawCat = function () {
  var e = this.catSpriteAt();
  if (!e) return null;
  this.ctx.drawImage.apply(this.ctx, e);
  return e.slice(5);
};

/* Is canvas pixel (px, py) on the cat? The whole rectangle counts, as
 * the sprite is small to aim at. */
catMethods.hitsCat = function (px, py) {
  if (!this.cat) return false;
  var r = this.catRect();
  return px >= r[0] && py >= r[1] && px < r[0] + r[2] && py < r[1] + r[3];
};
