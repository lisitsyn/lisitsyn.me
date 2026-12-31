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
import { NO_TREE } from "../world/trees.js";
import { spriteIn } from "../vehicles/sprites.js";
import { pixelRatio } from "../page/browser.js";
import { castBy, shadowOf } from "../vehicles/shadows.js";
import { drawModel } from "../render/model.js";
import { CAT_MODEL } from "./catmodel.js";
import { penOf } from "../render/pen.js";
import { MAP_TILT, screenOf } from "../world/camera.js";

export const catMethods = {};

export const CAT_URL = "https://apps.apple.com/gb/app/butler-cat-management-system/id6824330762";
/* It is a 3D model (catmodel.js), drawn once, facing the viewer and a little
 * to the left, into a picture CAT_VIEW[0] by CAT_VIEW[1], the model's origin
 * at (CAT_VIEW[2], CAT_VIEW[3]) in it and its paws CAT_FOOT above its bottom
 * edge. It takes about 2x2 tiles, like the Swiss roll (swissroll.js), and
 * sits where four free tiles meet. */
export const CAT_VIEW = [74, 107, 45, 92];
const CAT_FOOT = 4, CAT_TURN = -1.92;
/* Its fur, as leafShader() has it (render/leaves.js): tufts, close by one
 * another, thinning out only at its outline. */
const TUFT = 2.4, FUR_COVER = 1.6, FUR_DEPTH = 0.42;

/* The faces of a round part of it, as Animal.blob() in models/build_animals.py. */
function blobFaces([material, x, y, z, rx, ry, rz, raised, turned, sides, rings]) {
  const [cp, sp, cy, sy] = [raised, turned].flatMap((v) => [Math.cos(v * Math.PI / 180), Math.sin(v * Math.PI / 180)]);
  const at = (i, k) => {
    const a = 2 * Math.PI * (i % sides) / sides, b = Math.PI * k / rings - Math.PI / 2;
    const u = rx * Math.cos(b) * Math.cos(a), v = ry * Math.cos(b) * Math.sin(a), w = rz * Math.sin(b), ahead = u * cp - w * sp;
    /* So that corners that meet are the same, to the digit (cornerNormals()). */
    return [x + ahead * cy - v * sy, y + ahead * sy + v * cy, z + u * sp + w * cp].map((c) => Math.round(c * 1000) / 1000);
  };
  return Array.from({ length: rings * sides }, (_, n) => {
    const i = n % sides, k = Math.floor(n / sides), [a, b, c, d] = [at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)];
    return [material, ...(k === 0 ? [a, c, d] : k === rings - 1 ? [a, b, d] : [a, b, c, d]).flat()];
  });
}

/* The cat as drawModel() takes it. */
const furs = CAT_MODEL.names.flatMap((name, k) => (name.startsWith("Fur") ? [[k, { size: TUFT, cover: FUR_COVER, mixed: [], depth: FUR_DEPTH }]] : []));
export const CAT = { ...CAT_MODEL, models: [[...CAT_MODEL.models[0], ...CAT_MODEL.blobs.flatMap(blobFaces)]], leaves: [Object.fromEntries(furs)] };

/* Its picture, RGBA, as { data, width, height }. */
export function catPicture([width, height, left, top] = CAT_VIEW) {
  const out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  drawModel(out, { ...CAT, middle: 0 }, 0, CAT_TURN, MAP_TILT, 1, left, top);
  return out;
}

/* Of the free tiles nearest the middle of the free screen, pick one of
 * this many, so the cat is not always in the same spot. */
const CAT_CHOICES = 12;

/* Rows from the top of its picture down to its head, in the middle column,
 * between the ears: where the helicopter's rope ends. */
export function hookRow({ data, width }) {
  let row = 0;
  while (!data[(row * width + (width >> 1)) * 4 + 3]) row++;
  return row + 1;
}

/* Seat the cat on a free spot in view between screen rows topCss and
 * bottomCss (the window above and the status bar below). On a phone the
 * window may leave no room; then the cat comes once it is closed
 * (setCatView()). */
catMethods.attachCat = function (topCss, bottomCss) {
  const picture = catPicture(), sprite = document.createElement("canvas");
  sprite.width = picture.width;
  sprite.height = picture.height;
  const ctx = penOf(sprite), image = ctx.createImageData(sprite.width, sprite.height);
  image.data.set(picture.data);
  ctx.putImageData(image, 0, 0);
  this.catSprite = sprite;
  this.catHook = hookRow(picture);
  /* A black silhouette for its shadow while it flies, as the helicopter's. */
  const sil = document.createElement("canvas");
  sil.width = sprite.width;
  sil.height = sprite.height;
  const c = penOf(sil);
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
  const spots = this.catSpots();
  if (!spots.length) return;
  const pick = spots[Math.floor(Math.random() * spots.length)];
  this.cat = { x: pick[0], y: pick[1], z: null };
  this.requestFrame();
};

/* Is tile (x, y) flat, empty land at height h? */
function freeTile(w, x, y, h) {
  if (!w.isInner(x, y)) return false;
  const t = x + y * w.size;
  return w.isClear(x, y) && !w.road[t] && !w.rail[t] && w.house[t] < 0 && w.treeType[t] === NO_TREE && !w.field?.[t] && !w.hasRocks(x, y) && !w.slope(x, y)[0] && w.tileHeight(x, y) === h;
}

/* Blocks of 2x2 flat, empty tiles of land at one height in view, below
 * the window and above the status bar: the CAT_CHOICES nearest the
 * middle of that space, as world points [x, y] where the four tiles
 * meet, on the copy of the map in view. */
catMethods.catSpots = function () {
  const w = this.world, s = this.scale, o = this.origin(), sprite = this.catSprite;
  const dpr = pixelRatio();
  let top = this.catView[0] * dpr, bottom = Math.min(this.catView[1] * dpr, this.canvas.height);
  if (top > bottom * 0.8) top = 0;
  const midX = this.canvas.width / 2, midY = (top + bottom) / 2;
  const free = [];
  for (let y = 0; y < w.size; y++) {
    for (let x = 0; x < w.size; x++) {
      const h = w.tileHeight(x, y);
      if (!freeTile(w, x, y, h) || !freeTile(w, x + 1, y, h) || !freeTile(w, x, y + 1, h) || !freeTile(w, x + 1, y + 1, h)) continue;
      /* The copy of the corner nearest the camera. */
      const p = this.nearCamera(x * 16 + 16, y * 16 + 16), wx = p[0], wy = p[1];
      const [u, v] = screenOf(wx, wy, w.pixelZ(wx, wy)), px = o[0] + u * s, py = o[1] + v * s;
      if (px - sprite.width * s < 0 || px + sprite.width * s > this.canvas.width) continue;
      if (py - sprite.height * s < top || py > bottom) continue;
      free.push([Math.abs(px - midX) + Math.abs(py - midY), wx, wy]);
    }
  }
  free.sort((a, b) => a[0] - b[0]);
  return free.slice(0, CAT_CHOICES).map((f) => [f[1], f[2]]);
};

/* Blocks of 2x2 flat, empty tiles of land at one height, whose middle is within `reach` world units of world
 * point (wx, wy): their middles as world points [x, y] on the same copy of
 * the map as (wx, wy), nearest first. Where a flown helicopter may set the
 * cat down (helicopter.js dropCat()). */
catMethods.freeSpotsNear = function (wx, wy, reach) {
  const w = this.world, n = w.size - 1, out = [];
  for (let ty = Math.floor((wy - reach) / 16) - 1; ty <= Math.ceil((wy + reach) / 16); ty++) {
    for (let tx = Math.floor((wx - reach) / 16) - 1; tx <= Math.ceil((wx + reach) / 16); tx++) {
      const px = tx * 16 + 16, py = ty * 16 + 16, d = Math.hypot(px - wx, py - wy);
      if (d > reach) continue;
      const x = tx - Math.floor(tx / n) * n, y = ty - Math.floor(ty / n) * n, h = w.tileHeight(x, y);
      if (!freeTile(w, x, y, h) || !freeTile(w, x + 1, y, h) || !freeTile(w, x, y + 1, h) || !freeTile(w, x + 1, y + 1, h)) continue;
      out.push([d, px, py]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.map((f) => [f[1], f[2]]);
};

/* How far the cat stands up from its paws, in world units. */
catMethods.catHeight = function () {
  return this.catSprite.height - CAT_FOOT;
};

/* The cat's screen rectangle as [x, y, w, h]. Its paws are on the
 * ground, or at height z while a helicopter carries it. */
catMethods.catRect = function () {
  const k = this.cat;
  return this.catRectAt(k.x, k.y, k.z === null ? this.world.pixelZ(k.x, k.y) : k.z);
};

/* The screen rectangle of the cat's sprite with its paws at world (x, y, z). */
catMethods.catRectAt = function (x, y, z) {
  const img = this.catSprite, s = this.scale, o = this.originAt(this.cat.x, this.cat.y), [u, v] = screenOf(x, y, z);
  const dx = o[0] + Math.round(u - img.width / 2) * s;
  const dy = o[1] + Math.round(v - img.height + CAT_FOOT) * s;
  return [dx, dy, img.width * s, img.height * s];
};

/* While the cat flies, its shadow on the ground as drawImage()'s
 * arguments, placed as the helicopter's (helicopterSpriteList()); else null. */
catMethods.catShadowSprite = function () {
  const k = this.cat, w = this.world;
  if (!k || k.z === null) return null;
  const at = shadowOf(k.x, k.y, k.z, (x, y) => w.pixelZ(x, y)), img = this.catShadow;
  return castBy(spriteIn(this, img, 0, 0, img.width, img.height, this.catRectAt(at.x, at.y, at.z)), at);
};

/* The cat's sprite as drawImage()'s arguments (see truckSprite() in
 * trucks.js), or null when it is off screen. */
catMethods.catSpriteAt = function () {
  const r = this.catRect(), img = this.catSprite;
  return spriteIn(this, img, 0, 0, img.width, img.height, r);
};

/* Is canvas pixel (px, py) on the cat? The whole rectangle counts, as
 * it is small to aim at. */
catMethods.hitsCat = function (px, py) {
  if (!this.cat) return false;
  const r = this.catRect();
  return px >= r[0] && py >= r[1] && px < r[0] + r[2] && py < r[1] + r[3];
};
