/*
 * Town names, shown over each town as OpenTTD does (ViewportAddTownStrings()
 * in viewport.cpp): white text with a black shadow and no sign behind it,
 * in the small font of the money text (signCanvas() in money.js), over
 * everything on the map. The names are real market towns and villages
 * in England, dealt to the towns by the map's seed, so a map's link always shows
 * the same names. The cat courier (courier.js) sends the cat to them.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { signCanvas } from "./money.js";
import { makeRandom } from "../world/random.js";
import { MODE_NIGHT, isOn } from "../page/settings.js";

export var townNameMethods = {};

export var TOWN_NAMES = [
  "Chipping Norton", "Saffron Walden", "Market Harborough", "Stow-on-the-Wold", "Moreton-in-Marsh", "Bourton-on-the-Water",
  "Long Melford", "Much Hadham", "Kirkby Lonsdale", "Bury St Edmunds", "Ottery St Mary", "Budleigh Salterton",
  "Chipping Sodbury", "Newton Abbot", "Kings Lynn", "Lower Slaughter", "Upton upon Severn", "Ashby Parva",
  "Little Wittering", "Wotton-under-Edge", "Steeple Bumpstead", "Castle Combe", "Great Missenden", "Barnard Castle",
];
/* Screen pixels at 1x from the town's middle tile's top up to the label's
 * bottom, 24 as Town::UpdateVirtCoord() puts it. */
var LABEL_LIFT = 24;

/* Names for `count` towns, different while the pool lasts, dealt by `seed`. */
export function nameTowns(count, seed) {
  var rnd = makeRandom(seed ^ 0x7A11), pool = TOWN_NAMES.slice(), out = [];
  for (var i = 0; i < count; i++) {
    if (!pool.length) pool = TOWN_NAMES.slice();
    out.push(pool.splice(rnd.range(pool.length), 1)[0]);
  }
  return out;
}

/* Name the towns and draw their labels, once the small font has loaded. */
townNameMethods.attachTownNames = function () {
  var w = this.world;
  this.townNames = nameTowns(w.towns.length, w.seed);
  this.townLabels = this.townNames.map(function (name) { return signCanvas(name, null); });
  this.requestFrame();
};

/* The labels in view, as entries like vehicleSprites()', over everything
 * (over: true); at night as bright as the money text (glow: true), left
 * out of the night (MODE_NIGHT in settings.js). */
townNameMethods.townLabelSprites = function () {
  if (!this.townLabels) return [];
  var w = this.world, s = this.scale, W = this.canvas.width, H = this.canvas.height, out = [], night = isOn(MODE_NIGHT);
  w.towns.forEach(function (t, i) {
    var c = this.townLabels[i], u = (t.y - t.x) * 32, v = (t.x + t.y) * 16 - w.tileHeight(t.x, t.y) * 8;
    var o = this.originAtScreen(u, v), dw = c.width * s, dh = c.height * s;
    var x = Math.round(o[0] + u * s - dw / 2), y = Math.round(o[1] + (v - LABEL_LIFT) * s - dh);
    if (x + dw < 0 || x > W || y + dh < 0 || y > H) return;
    out.push({ e: [c, 0, 0, c.width, c.height, x, y, dw, dh], over: true, glow: night });
  }, this);
  return out;
};
