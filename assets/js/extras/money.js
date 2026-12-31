/*
 * The rising CPM and GMV text over the towns, and the cat's MEOW
 * (texteff.cpp, misc_gui.cpp).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { SHOW_MONEY, isOn } from "../page/settings.js";
import { pixelRatio } from "../page/browser.js";
import { penOf } from "../render/pen.js";
import { screenOf } from "../world/camera.js";
export const moneyMethods = {};

/* Every second a pair of ShowCostOrIncomeAnimation()-style texts rise
 * from the town: an ad bought for shoppers at a home (a cost, in red), and
 * an order at a shop (income, in green). The base set's only shop house is
 * shops and offices, and it is rare in small towns, so town houses (rows
 * with shopfronts), offices, warehouses, cinemas and theatres count as
 * merchants too; houses and flats are the shoppers. */
export const MONEY_INTERVAL = 1000;                     // ms
/* Display and social ad CPMs mostly fall between $3 and $15. */
const CPM_RANGE = [3, 15];
/* Orders: log-normal around a typical online store order of about $80. */
const GMV_MEDIAN = 80, GMV_SIGMA = 0.6, GMV_RANGE = [12, 600];
const SHOP_HOUSES = /SHOPS|TOWN_HOUSES|OFFICE|WAREHOUSE|CINEMA|THEATER/, HOME_HOUSES = /HOUSES|FLATS/;
/* move_all_text_effects_interval: up 1 px every 30 ms for Ticks::DAY_TICKS. */
const TEXT_STEP_MS = 30, TEXT_STEPS = 74;
/* How far, in sprite pixels, a text rises before it goes. */
export const TEXT_RISE = TEXT_STEPS;
/* {TINY_FONT} at 2x so it stays readable; TextColour::Red and ::Green. */
export const TEXT_FONT = '12px "OpenTTD Small"', TEXT_HEIGHT = 14;
const TEXT_COST = "#fc0000", TEXT_SHADOW = "#101010";
export const TEXT_INCOME = "#90e05c";

function randomGmv() {
  /* Box-Muller */
  const z = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const v = Math.round(GMV_MEDIAN * Math.exp(GMV_SIGMA * z));
  return Math.min(Math.max(v, GMV_RANGE[0]), GMV_RANGE[1]);
}

/* Money text, and the mail truck's sign (trucks.js), is drawn from a
 * glyph sheet per colour, made once: every character the texts use, side by side, so showing text never makes new
 * canvases. Each glyph is the font drawn at 1x with its antialiasing
 * dropped, over a black shadow 1 px down and right. */
/* Digits and signs for the money, and every letter for the mail truck's
 * address and the town names. */
const TEXT_CHARS = "0123456789$+-,.!@ ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const glyphSheets = {};

export function glyphSheet(colour) {
  if (glyphSheets[colour]) return glyphSheets[colour];
  const c = document.createElement("canvas"), ctx = penOf(c);
  ctx.font = TEXT_FONT;
  let glyphs = {}, x = 0;
  for (let k = 0; k < TEXT_CHARS.length; k++) {
    const ch = TEXT_CHARS[k], advance = Math.round(ctx.measureText(ch).width);
    glyphs[ch] = { sx: x, advance };
    x += advance + 2;
  }
  c.width = x;
  c.height = TEXT_HEIGHT + 1;
  ctx.font = TEXT_FONT;
  ctx.textBaseline = "top";
  ctx.fillStyle = "#fff";
  for (let k = 0; k < TEXT_CHARS.length; k++) ctx.fillText(TEXT_CHARS[k], glyphs[TEXT_CHARS[k]].sx, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  let mask = new Uint8Array(c.width * c.height), i;
  for (i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
  const fg = hexRgb(colour), sh = hexRgb(TEXT_SHADOW);
  for (i = 0; i < mask.length; i++) {
    const px = i % c.width, py = (i - px) / c.width;
    const shadow = px > 0 && py > 0 && mask[i - c.width - 1];
    const rgb = mask[i] ? fg : shadow ? sh : null;
    d[i * 4 + 3] = rgb ? 255 : 0;
    if (rgb) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; }
  }
  ctx.putImageData(img, 0, 0);
  glyphSheets[colour] = { canvas: c, glyphs };
  return glyphSheets[colour];
}

export function textWidth(sheet, text) {
  let w = 0;
  for (let k = 0; k < text.length; k++) w += sheet.glyphs[text[k]].advance;
  return w;
}

/* `text` in white small text with its shadow, drawn once at 1x: on a
 * sign, over `fill` in a dark frame like a station sign in OpenTTD (the
 * mail truck's, trucks.js), or with no `fill` on its own (the town
 * names, townnames.js). */
export const SIGN_TEXT = "#fcfcfc";
const SIGN_EDGE = "#101010", SIGN_PAD = 3;
export function signCanvas(text, fill) {
  const sheet = glyphSheet(SIGN_TEXT), glyphs = sheet.canvas, frame = fill ? 1 + SIGN_PAD : 0;
  const c = document.createElement("canvas"), ctx = penOf(c);
  c.width = textWidth(sheet, text) + 1 + 2 * frame;
  c.height = glyphs.height + (fill ? 2 : 0);
  if (fill) {
    ctx.fillStyle = SIGN_EDGE;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = fill;
    ctx.fillRect(1, 1, c.width - 2, c.height - 2);
  }
  for (let k = 0, x = frame; k < text.length; k++) {
    const g = sheet.glyphs[text[k]];
    ctx.drawImage(glyphs, g.sx, 0, g.advance + 1, glyphs.height, x, fill ? 1 : 0, g.advance + 1, glyphs.height);
    x += g.advance;
  }
  return c;
}

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/* The house tiles that buy ads (homes) and sell (shops). */
moneyMethods.findMerchants = function () {
  const w = this.world, homes = [], shops = [];
  for (let t = 0; t < w.house.length; t++) {
    if (w.house[t] < 0) continue;
    const name = w.town.houses[w.house[t]].name;
    if (SHOP_HOUSES.test(name)) shops.push(t);
    else if (HOME_HOUSES.test(name)) homes.push(t);
  }
  this.homes = homes;
  this.shops = shops;
};

/* Screen pixel (from the map origin) above the middle of a tile, as
 * ShowCostOrIncomeAnimation() places its text. */
moneyMethods.tileTextPoint = function (t) {
  const w = this.world, x = t % w.size, y = (t - x) / w.size;
  return screenOf(x * 16 + 8, y * 16 + 8, w.tileHeight(x, y) * 8);
};

/* Whether text rising from screen pixel p (from the map origin) is seen
 * all the way: on screen, and neither behind the manager window or the
 * factory's explainer nor the status bar. */
moneyMethods.textPointShows = function (p) {
  const s = this.scale, W = this.canvas.width, H = this.canvas.height;
  const dpr = pixelRatio();
  const covers = ["holster", "factory"].map((id) => document.getElementById(id))
    .filter((el) => el && !el.hidden)
    .map((el) => el.getBoundingClientRect());
  const statusbar = document.getElementById("statusbar");
  const floor = statusbar ? statusbar.getBoundingClientRect().top : Infinity;
  const o = this.originAtScreen(p[0], p[1]), x = o[0] + p[0] * s, y = o[1] + p[1] * s;
  if (x < 40 * s || x > W - 40 * s || y < TEXT_STEPS * s || y > H || y / dpr > floor - TEXT_HEIGHT) return false;
  /* The text rises TEXT_STEPS px; it must not end up behind either. */
  const rise = TEXT_STEPS * s / dpr;
  return !covers.some((c) => x / dpr > c.left && x / dpr < c.right && y / dpr > c.top && y / dpr - rise < c.bottom);
};

/* Pick a tile from the list whose text shows (textPointShows()) and
 * without text rising from it yet, or null. */
moneyMethods.visibleTile = function (tiles) {
  const busy = this.texts.map((e) => e.tile);
  const seen = tiles.filter((t) => !busy.includes(t) && this.textPointShows(this.tileTextPoint(t)));
  return seen.length ? seen[Math.floor(Math.random() * seen.length)] : null;
};

moneyMethods.addText = function (t, text, colour) {
  if (t === null) return;
  this.addTextAt(this.tileTextPoint(t), text, colour, t);
};

/* Text rising from screen pixel p (from the map origin); tile is the
 * tile it belongs to, or -1. */
moneyMethods.addTextAt = function (p, text, colour, tile) {
  const sheet = glyphSheet(colour);
  this.texts.push({ tile, text, sheet, x: p[0] - (textWidth(sheet, text) >> 1), y: p[1], age: 0 });
  this.updateMode();
};

/* The cat, just set down by the helicopter (helicopter.js), says so above
 * its head, in the green of income. */
moneyMethods.showMeow = function () {
  const k = this.cat, [u, v] = screenOf(k.x, k.y, this.world.pixelZ(k.x, k.y));
  this.addTextAt([u, v - this.catHeight()], "MEOW", TEXT_INCOME, -1);
};

moneyMethods.showMoney = function () {
  if (!isOn(SHOW_MONEY)) return;
  const cpm = CPM_RANGE[0] + Math.floor(Math.random() * (CPM_RANGE[1] - CPM_RANGE[0] + 1));
  this.addText(this.visibleTile(this.homes), `-$${cpm} CPM`, TEXT_COST);
  this.addText(this.visibleTile(this.shops), `+$${randomGmv()} GMV`, TEXT_INCOME);
};

moneyMethods.updateTexts = function (dt) {
  this.texts = this.texts.filter((e) => {
    e.age += dt * 1000;
    return e.age < TEXT_STEPS * TEXT_STEP_MS;
  });
};

/* The texts' glyphs as drawImage()'s arguments, rising as they age. */
moneyMethods.textGlyphs = function () {
  const s = this.scale, out = [];
  this.texts.forEach((e) => {
    const o = this.originAtScreen(e.x, e.y);
    let y = o[1] + (e.y - Math.floor(e.age / TEXT_STEP_MS)) * s, x = o[0] + e.x * s;
    const c = e.sheet.canvas, h = c.height;
    for (let k = 0; k < e.text.length; k++) {
      const g = e.sheet.glyphs[e.text[k]];
      out.push([c, g.sx, 0, g.advance + 1, h, x, y, (g.advance + 1) * s, h * s]);
      x += g.advance * s;
    }
  });
  return out;
};

/* The texts for the GPU, drawn with the vehicles (see vehicleSprites() in
 * viewport.js) but over everything, and as bright as HDR goes. */
moneyMethods.textSprites = function () {
  return this.textGlyphs().map((e) => ({ e, glow: true }));
};

/* Draw the texts on the page's canvas, where the GPU does not. */
moneyMethods.drawTexts = function () {
  const ctx = this.ctx;
  ctx.imageSmoothingEnabled = false;
  this.textGlyphs().forEach((e) => { ctx.drawImage(...e); });
};
