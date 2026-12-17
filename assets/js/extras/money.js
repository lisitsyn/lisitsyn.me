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
export var moneyMethods = {};

/* Every second a pair of ShowCostOrIncomeAnimation()-style texts rise
 * from the town: an ad bought for shoppers at a home (a cost, in red), and
 * an order at a shop (income, in green). The base set's only shop house is
 * shops and offices, and it is rare in small towns, so town houses (rows
 * with shopfronts), offices, warehouses, cinemas and theatres count as
 * merchants too; houses and flats are the shoppers. */
export var MONEY_INTERVAL = 1000;                     // ms
/* Display and social ad CPMs mostly fall between $3 and $15. */
var CPM_RANGE = [3, 15];
/* Orders: log-normal around a typical online store order of about $80. */
var GMV_MEDIAN = 80, GMV_SIGMA = 0.6, GMV_RANGE = [12, 600];
var SHOP_HOUSES = /SHOPS|TOWN_HOUSES|OFFICE|WAREHOUSE|CINEMA|THEATER/, HOME_HOUSES = /HOUSES|FLATS/;
/* move_all_text_effects_interval: up 1 px every 30 ms for Ticks::DAY_TICKS. */
var TEXT_STEP_MS = 30, TEXT_STEPS = 74;
/* How far, in sprite pixels, a text rises before it goes. */
export var TEXT_RISE = TEXT_STEPS;
/* {TINY_FONT} at 2x so it stays readable; TextColour::Red and ::Green. */
export var TEXT_FONT = '12px "OpenTTD Small"', TEXT_HEIGHT = 14;
var TEXT_COST = "#fc0000", TEXT_SHADOW = "#101010";
export var TEXT_INCOME = "#90e05c";

function randomGmv() {
  /* Box-Muller */
  var z = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  var v = Math.round(GMV_MEDIAN * Math.exp(GMV_SIGMA * z));
  return Math.min(Math.max(v, GMV_RANGE[0]), GMV_RANGE[1]);
}

/* Money text, and the mail truck's sign (trucks.js), is drawn from a
 * glyph sheet per colour, made once: every character the texts use, side by side, so showing text never makes new
 * canvases. Each glyph is the font drawn at 1x with its antialiasing
 * dropped, over a black shadow 1 px down and right. */
/* Digits and signs for the money, and every letter for the mail truck's
 * address and the town names. */
var TEXT_CHARS = "0123456789$+-,.!@ ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
var glyphSheets = {};

export function glyphSheet(colour) {
  if (glyphSheets[colour]) return glyphSheets[colour];
  var c = document.createElement("canvas"), ctx = c.getContext("2d");
  ctx.font = TEXT_FONT;
  var glyphs = {}, x = 0;
  for (var k = 0; k < TEXT_CHARS.length; k++) {
    var ch = TEXT_CHARS[k], advance = Math.round(ctx.measureText(ch).width);
    glyphs[ch] = { sx: x, advance: advance };
    x += advance + 2;
  }
  c.width = x;
  c.height = TEXT_HEIGHT + 1;
  ctx.font = TEXT_FONT;
  ctx.textBaseline = "top";
  ctx.fillStyle = "#fff";
  for (k = 0; k < TEXT_CHARS.length; k++) ctx.fillText(TEXT_CHARS[k], glyphs[TEXT_CHARS[k]].sx, 0);
  var img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  var mask = new Uint8Array(c.width * c.height), i;
  for (i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
  var fg = hexRgb(colour), sh = hexRgb(TEXT_SHADOW);
  for (i = 0; i < mask.length; i++) {
    var px = i % c.width, py = (i - px) / c.width;
    var shadow = px > 0 && py > 0 && mask[i - c.width - 1];
    var rgb = mask[i] ? fg : shadow ? sh : null;
    d[i * 4 + 3] = rgb ? 255 : 0;
    if (rgb) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; }
  }
  ctx.putImageData(img, 0, 0);
  glyphSheets[colour] = { canvas: c, glyphs: glyphs };
  return glyphSheets[colour];
}

export function textWidth(sheet, text) {
  var w = 0;
  for (var k = 0; k < text.length; k++) w += sheet.glyphs[text[k]].advance;
  return w;
}

/* `text` in white small text with its shadow, drawn once at 1x: on a
 * sign, over `fill` in a dark frame like a station sign in OpenTTD (the
 * mail truck's, trucks.js), or with no `fill` on its own (the town
 * names, townnames.js). */
var SIGN_TEXT = "#fcfcfc", SIGN_EDGE = "#101010", SIGN_PAD = 3;
export function signCanvas(text, fill) {
  var sheet = glyphSheet(SIGN_TEXT), glyphs = sheet.canvas, frame = fill ? 1 + SIGN_PAD : 0;
  var c = document.createElement("canvas"), ctx = c.getContext("2d");
  c.width = textWidth(sheet, text) + 1 + 2 * frame;
  c.height = glyphs.height + (fill ? 2 : 0);
  if (fill) {
    ctx.fillStyle = SIGN_EDGE;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = fill;
    ctx.fillRect(1, 1, c.width - 2, c.height - 2);
  }
  for (var k = 0, x = frame; k < text.length; k++) {
    var g = sheet.glyphs[text[k]];
    ctx.drawImage(glyphs, g.sx, 0, g.advance + 1, glyphs.height, x, fill ? 1 : 0, g.advance + 1, glyphs.height);
    x += g.advance;
  }
  return c;
}

function hexRgb(hex) {
  var n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/* The house tiles that buy ads (homes) and sell (shops). */
moneyMethods.findMerchants = function () {
  var w = this.world, homes = [], shops = [];
  for (var t = 0; t < w.house.length; t++) {
    if (w.house[t] < 0) continue;
    var name = w.town.houses[w.house[t]].name;
    if (SHOP_HOUSES.test(name)) shops.push(t);
    else if (HOME_HOUSES.test(name)) homes.push(t);
  }
  this.homes = homes;
  this.shops = shops;
};

/* Screen pixel (from the map origin) above the middle of a tile, as
 * ShowCostOrIncomeAnimation() places its text. */
moneyMethods.tileTextPoint = function (t) {
  var w = this.world, x = t % w.size, y = (t - x) / w.size;
  var wx = x * 16 + 8, wy = y * 16 + 8;
  return [(wy - wx) * 2, wx + wy - w.tileHeight(x, y) * 8];
};

/* Pick a tile from the list that is on screen, not behind the manager
 * window or the factory's explainer, and without text rising from it
 * yet, or null. */
moneyMethods.visibleTile = function (tiles) {
  var s = this.scale, W = this.canvas.width, H = this.canvas.height, self = this;
  var dpr = window.devicePixelRatio || 1;
  var covers = ["holster", "factory"].map(function (id) { return document.getElementById(id); })
    .filter(function (el) { return el && !el.hidden; })
    .map(function (el) { return el.getBoundingClientRect(); });
  var statusbar = document.getElementById("statusbar");
  var floor = statusbar ? statusbar.getBoundingClientRect().top : Infinity;
  var busy = this.texts.map(function (e) { return e.tile; });
  var seen = tiles.filter(function (t) {
    var p = self.tileTextPoint(t), o = self.originAtScreen(p[0], p[1]), x = o[0] + p[0] * s, y = o[1] + p[1] * s;
    if (x < 40 * s || x > W - 40 * s || y < TEXT_STEPS * s || y > H || y / dpr > floor - TEXT_HEIGHT) return false;
    /* The text rises TEXT_STEPS px; it must not end up behind either. */
    var rise = TEXT_STEPS * s / dpr;
    if (covers.some(function (c) { return x / dpr > c.left && x / dpr < c.right && y / dpr > c.top && y / dpr - rise < c.bottom; })) return false;
    return busy.indexOf(t) < 0;
  });
  return seen.length ? seen[Math.floor(Math.random() * seen.length)] : null;
};

moneyMethods.addText = function (t, text, colour) {
  if (t === null) return;
  this.addTextAt(this.tileTextPoint(t), text, colour, t);
};

/* Text rising from screen pixel p (from the map origin); tile is the
 * tile it belongs to, or -1. */
moneyMethods.addTextAt = function (p, text, colour, tile) {
  var sheet = glyphSheet(colour);
  this.texts.push({ tile: tile, text: text, sheet: sheet, x: p[0] - (textWidth(sheet, text) >> 1), y: p[1], age: 0 });
  this.updateMode();
};

/* The cat, just set down by the helicopter (helicopter.js), says so above
 * its head, in the green of income. */
moneyMethods.showMeow = function () {
  var k = this.cat, z = this.world.pixelZ(k.x, k.y);
  this.addTextAt([(k.y - k.x) * 2, k.x + k.y - z - this.catHeight()], "MEOW", TEXT_INCOME, -1);
};

moneyMethods.showMoney = function () {
  var cpm = CPM_RANGE[0] + Math.floor(Math.random() * (CPM_RANGE[1] - CPM_RANGE[0] + 1));
  this.addText(this.visibleTile(this.homes), "-$" + cpm + " CPM", TEXT_COST);
  this.addText(this.visibleTile(this.shops), "+$" + randomGmv() + " GMV", TEXT_INCOME);
};

moneyMethods.updateTexts = function (dt) {
  this.texts = this.texts.filter(function (e) {
    e.age += dt * 1000;
    return e.age < TEXT_STEPS * TEXT_STEP_MS;
  });
};

/* The texts' glyphs as drawImage()'s arguments, rising as they age. */
moneyMethods.textGlyphs = function () {
  var s = this.scale, self = this, out = [];
  this.texts.forEach(function (e) {
    var o = self.originAtScreen(e.x, e.y);
    var y = o[1] + (e.y - Math.floor(e.age / TEXT_STEP_MS)) * s, x = o[0] + e.x * s;
    var c = e.sheet.canvas, h = c.height;
    for (var k = 0; k < e.text.length; k++) {
      var g = e.sheet.glyphs[e.text[k]];
      out.push([c, g.sx, 0, g.advance + 1, h, x, y, (g.advance + 1) * s, h * s]);
      x += g.advance * s;
    }
  });
  return out;
};

/* The texts for the GPU, drawn with the vehicles (see vehicleSprites() in
 * viewport.js) but over everything, and as bright as HDR goes. */
moneyMethods.textSprites = function () {
  return this.textGlyphs().map(function (e) { return { e: e, glow: true }; });
};

/* Draw the texts on the page's canvas, where the GPU does not. */
moneyMethods.drawTexts = function () {
  var ctx = this.ctx;
  ctx.imageSmoothingEnabled = false;
  this.textGlyphs().forEach(function (e) { ctx.drawImage.apply(ctx, e); });
};
