/*
 * Navigation lights: on the aircraft's wingtips, red on the left and
 * green on the right, as real aircraft have them, and a red beacon on
 * top of the helicopter, day and night; red on the bow and stern of the
 * ships at night (MODE_NIGHT in settings.js). Where they go is found
 * from the sprites' pixels once, when their sheet is attached. They blink, each vehicle in its own time, and
 * are drawn over the night, as bright as HDR goes, as the money text is
 * (GLOW in shaders/common.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIR_DELTA } from "../world/map.js";

/* A light: a cross three sprite pixels wide, by default NAV_RED: its
 * middle's colour, then its arms'. */
var NAV_RED = [[255, 150, 150], [232, 40, 40]], LIGHT_SIZE = 3;
export var NAV_GREEN = [[170, 255, 170], [40, 200, 70]];
/* Wingtips are as far out along the wing as a pixel of the aircraft
 * goes, less WING_BIAS for each pixel that pixel is fore or aft of the
 * aircraft's middle, so the tail's fin does not count as a wingtip. */
var WING_BIAS = 0.6;
/* A ship's ends: the left- and rightmost pixels of the lowest HULL_SHARE
 * of its side view, the topmost of them where there are several; its
 * lights go SHIP_INSET of the way in from them. */
var HULL_SHARE = 0.35, SHIP_INSET = 0.08;
/* On for BLINK_ON of every BLINK_PERIOD seconds. */
var BLINK_PERIOD = 1.2, BLINK_ON = 0.45;

/* Whether lights blinking in phase `phase` (0 to 1) are on now. */
export function blinkOn(phase) {
  var t = (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;
  return (t / BLINK_PERIOD + (phase || 0)) % 1 < BLINK_ON;
}

var lightCanvases = {};
function lightImage(colours) {
  var key = colours.join();
  if (lightCanvases[key]) return lightCanvases[key];
  var c = lightCanvases[key] = document.createElement("canvas");
  c.width = c.height = LIGHT_SIZE;
  var ctx = c.getContext("2d"), img = ctx.createImageData(LIGHT_SIZE, LIGHT_SIZE);
  [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]].forEach(function (p) {
    var k = (p[1] * LIGHT_SIZE + p[0]) * 4, rgb = colours[p[0] === 1 && p[1] === 1 ? 0 : 1];
    img.data.set([rgb[0], rgb[1], rgb[2], 255], k);
  });
  ctx.putImageData(img, 0, 0);
  return c;
}

/* A light on sprite pixel p (x, y) of a sprite drawn at canvas pixel
 * (dx, dy), scale s, in `colours` (as NAV_RED, which it is by default),
 * as drawImage()'s arguments marked glow. */
export function lightSprite(p, dx, dy, s, colours) {
  var e = [lightImage(colours || NAV_RED), 0, 0, LIGHT_SIZE, LIGHT_SIZE, dx + (p[0] - 1) * s, dy + (p[1] - 1) * s, LIGHT_SIZE * s, LIGHT_SIZE * s];
  e.glow = true;
  return e;
}

/* The pixels of sheet `image`, for the functions below. */
export function sheetPixels(image) {
  var c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  var ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return { data: ctx.getImageData(0, 0, c.width, c.height).data, width: c.width };
}

/* The opaque pixels of the w by h cell at (sx, sy), as [x, y] in it. */
function opaque(pix, sx, sy, w, h) {
  var out = [];
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) if (pix.data[((sy + y) * pix.width + sx + x) * 4 + 3] > 128) out.push([x, y]);
  }
  return out;
}

/* The two wingtips of the aircraft in the cell, flying in Direction d,
 * as [x, y] in it, its left wing's first: as far as its pixels go either
 * way along the wing, on screen as RemapCoords() turns the world's
 * (-dy, dx), which, seen from above as the screen shows it, points to
 * the aircraft's left. */
export function wingtips(pix, sx, sy, w, h, d) {
  var px = opaque(pix, sx, sy, w, h);
  if (!px.length) return [];
  var dd = DIR_DELTA[d], f = unit(2 * (dd[1] - dd[0]), dd[0] + dd[1]), g = unit(2 * (dd[0] + dd[1]), dd[0] - dd[1]);
  var mid = px.reduce(function (m, p) { return m + p[0] * f[0] + p[1] * f[1]; }, 0) / px.length;
  return [1, -1].map(function (side) {
    var best = null, top = -Infinity;
    px.forEach(function (p) {
      var score = side * (p[0] * g[0] + p[1] * g[1]) - WING_BIAS * Math.abs(p[0] * f[0] + p[1] * f[1] - mid);
      if (score > top) { top = score; best = p; }
    });
    return best;
  });
}

/* The top of the sprite in the cell, where a beacon goes, as [x, y] in
 * it: the middle one of its topmost opaque pixels, or null if it has
 * none. */
export function topmost(pix, sx, sy, w, h) {
  var px = opaque(pix, sx, sy, w, h);
  if (!px.length) return null;
  var top = Math.min.apply(null, px.map(function (p) { return p[1]; }));
  var row = px.filter(function (p) { return p[1] === top; });
  return row[Math.floor((row.length - 1) / 2)];
}

/* A ship's lights from its side view, the w by h cell at (sx, sy) of a
 * ship sailing in Direction E or W, whose length is across the screen:
 * { half, deck }, half the distance between its lights in world units,
 * and how far below the sprite's middle they are in sprite pixels. */
export function shipLightPlan(pix, sx, sy, w, h) {
  var px = opaque(pix, sx, sy, w, h);
  if (!px.length) return { half: 0, deck: 0 };
  var lo = Math.min.apply(null, px.map(function (p) { return p[1]; }));
  var hi = Math.max.apply(null, px.map(function (p) { return p[1]; }));
  var hull = px.filter(function (p) { return p[1] >= hi - HULL_SHARE * (hi - lo); });
  var ends = [1, -1].map(function (side) {
    return hull.reduce(function (b, p) { return side * (p[0] - b[0]) > 0 || (p[0] === b[0] && p[1] < b[1]) ? p : b; });
  });
  /* Across the screen, a world unit is 2 sqrt 2 sprite pixels (RemapCoords()). */
  var half = (ends[0][0] - ends[1][0]) / 2 * (1 - 2 * SHIP_INSET) / (2 * Math.SQRT2);
  return { half: half, deck: (ends[0][1] + ends[1][1]) / 2 + 0.5 - h / 2 };
}

/* Where a ship's lights go, sailing in Direction d, as [x, y] sprite
 * pixels from its sprite's middle, for plan (shipLightPlan()): half a
 * length fore and aft, turned with the ship. */
export function shipLightSpots(plan, d) {
  var dd = DIR_DELTA[d], n = Math.hypot(dd[0], dd[1]);
  return [1, -1].map(function (side) {
    var ox = side * plan.half * dd[0] / n, oy = side * plan.half * dd[1] / n;
    return [Math.round(2 * (oy - ox)), Math.round(ox + oy + plan.deck)];
  });
}

function unit(x, y) {
  var n = Math.hypot(x, y) || 1;
  return [x / n, y / n];
}
