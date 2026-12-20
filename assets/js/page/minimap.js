/*
 * The small map window, as OpenTTD's (smallmap_gui.cpp) shows its
 * contour map: the whole map turned on its corner, each tile a group of
 * four pixels in its height's colours (MINIMAP_COLOURS from
 * minimapdata.js), or what stands on it; the vehicles in white, the town
 * names, and the corners of what the screen shows. A click or a drag on
 * it moves the view there. The toolbar's map button opens it.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { GROUND_SEA, GROUND_SHORE } from "../world/map.js";
import { MINIMAP_COLOURS } from "./minimapdata.js";

/* Canvas pixels to a map pixel, so the town names are sharp. */
var PIXEL = 2;
/* How often the vehicles and the view's corners are drawn again, in ms. */
var REFRESH_MS = 250;
/* DrawMapIndicators(): each corner's arms, in map pixels. */
var CORNER = 4;
/* DrawTowns(): a town's name this many map pixels below its centre. */
var TOWN_PADDING = 2;
var TOWN_FONT = "12px \"OpenTTD Small\", \"Helvetica Neue\", Helvetica, sans-serif";

/* The small map of a map n tiles a side: its size in map pixels and
 * where tile (x, y) goes. As SmallmapRemapCoords(), each row of tiles
 * across the map, x + y the same, is a row of pixels, and each tile in it
 * four pixels wide, from its centre left - 2 to left + 2. */
export function minimapSize(n) {
  return [4 * n, 2 * n - 1];
}
export function tileCentre(x, y, n) {
  return [2 * (y - x) + 2 * n, x + y];
}

/* The camera's (cu, cv) in OpenTTD screen pixels at 1x (RemapCoords(),
 * as in viewport.js) that puts map pixel (px, py) in the middle of the
 * view, and the other way round: a tile's middle is 16 screen pixels
 * below its north corner, which is at v = 16 (x + y). The small map
 * shows tiles from (o, o) on (minimapArea()), so tile (o, o) is where
 * tile (0, 0) would be: v by 32 o more. */
export function cameraAt(px, py, n, o) {
  return [(px - 2 * n) * 16, (py + 1) * 16 + 32 * (o || 0)];
}
export function pixelAt(u, v, n, o) {
  return [u / 16 + 2 * n, (v - 32 * (o || 0)) / 16 - 1];
}

/* What the small map shows of `world`: its island and AREA_MARGIN tiles
 * of sea round it, not all the open sea (WORLD_SIZE in map.js), as
 * { o, n }: tiles from (o, o), n a side. */
var AREA_MARGIN = 8;
export function minimapArea(world) {
  if (!world.island) return { o: 0, n: world.size - 1 };
  return { o: world.island.x - AREA_MARGIN, n: world.island.size - 1 + 2 * AREA_MARGIN };
}

/* The four colours tile (x, y) of `world` is drawn in, left to right, as
 * _smallmap_contours_andor has them: water, industries and stations all
 * over; rail, roads and houses in the middle two, the tile's height's
 * colours either side. */
export function tileColours(world, x, y, colours) {
  var C = colours || MINIMAP_COLOURS, t = x + y * world.size, g = world.ground[t];
  /* Shore but for the quays, built on (isQuay() in towns.js). */
  if (g === GROUND_SEA || (g === GROUND_SHORE && !(world.isQuay && world.isQuay(x, y)))) return [C.water, C.water, C.water, C.water];
  if ((world.isAirport && world.isAirport(t)) || (world.isStop && world.isStop(t)) || (world.station && world.station[t] >= 0)) {
    return [C.station, C.station, C.station, C.station];
  }
  if (world.isFactory && world.isFactory(t)) return [C.industry, C.industry, C.industry, C.industry];
  var h = C.heights[Math.min(world.tileHeight(x, y), C.heights.length - 1)];
  var middle = world.rail && world.rail[t] ? C.rail : world.road[t] ? C.road : world.house[t] >= 0 ? C.house : null;
  return middle ? [h[0], middle, middle, h[3]] : h.slice();
}

/* The map's tiles as a canvas, a pixel to a map pixel. */
function drawTiles(world) {
  var area = minimapArea(world), n = area.n, o = area.o, size = minimapSize(n);
  var c = document.createElement("canvas");
  c.width = size[0];
  c.height = size[1];
  var ctx = c.getContext("2d"), img = ctx.createImageData(size[0], size[1]), rgb = {};
  function put(px, py, colour) {
    var v = rgb[colour] || (rgb[colour] = [parseInt(colour.slice(1, 3), 16), parseInt(colour.slice(3, 5), 16), parseInt(colour.slice(5, 7), 16)]);
    img.data.set([v[0], v[1], v[2], 255], (py * size[0] + px) * 4);
  }
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      var at = tileCentre(x, y, n), four = tileColours(world, x + o, y + o);
      for (var i = 0; i < 4; i++) put(at[0] - 2 + i, at[1], four[i]);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/* Where world point (wx, wy) is on the small map, on the map itself
 * rather than one of its copies (Viewport.prototype.period()). */
function pointAt(view, wx, wy) {
  var P = view.period(), area = minimapArea(view.world);
  wx -= Math.floor(wx / P) * P;
  wy -= Math.floor(wy / P) * P;
  return pixelAt(2 * (wy - wx), wx + wy, area.n, area.o);
}

/* Everything that moves, as world points. */
function vehiclePoints(view) {
  var out = [];
  function add(k) { if (k) out.push([k.x, k.y]); }
  (view.trucks || []).forEach(add);
  (view.ships || []).forEach(add);
  (view.trains || []).forEach(function (train) { train.cars.forEach(add); });
  (view.aircraft || []).forEach(function (a) { if (!a.gone) add(a); });
  add(view.helicopter);
  return out;
}

/* The small map window `win` (#minimap), opened by `button`, over `view`. */
export function attachMinimap(win, button, view) {
  if (!win || !button || !view) return;
  var canvas = win.querySelector("canvas"), closeBox = win.querySelector(".closebox");
  var area = minimapArea(view.world), n = area.n, o = area.o, size = minimapSize(n), tiles = null, timer = null;
  canvas.width = size[0] * PIXEL;
  canvas.height = size[1] * PIXEL;
  var ctx = canvas.getContext("2d");

  function draw() {
    var C = MINIMAP_COLOURS, s = PIXEL;
    if (!tiles) tiles = drawTiles(view.world);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = C.outside;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(tiles, 0, 0, canvas.width, canvas.height);
    /* DrawVehicles(): two pixels each. */
    ctx.fillStyle = C.vehicle;
    vehiclePoints(view).forEach(function (p) {
      var at = pointAt(view, p[0], p[1]);
      ctx.fillRect((Math.round(at[0]) - 1) * s, Math.floor(at[1]) * s, 2 * s, s);
    });
    /* DrawTowns() */
    ctx.font = TOWN_FONT.replace("12px", 12 * s + "px");
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = C.town;
    (view.world.towns || []).forEach(function (t, i) {
      var name = view.townNames && view.townNames[i];
      if (!name) return;
      var at = tileCentre(t.x - o, t.y - o, n);
      ctx.fillText(name, at[0] * s, (at[1] + TOWN_PADDING) * s);
    });
    /* DrawMapIndicators(): the screen's corners. */
    var w = view.canvas.width / view.scale / 16, h = view.canvas.height / view.scale / 16;
    var mid = pixelAt(view.cu, view.cv, n, o), l = mid[0] - w / 2, r = mid[0] + w / 2, top = mid[1] - h / 2, bottom = mid[1] + h / 2;
    ctx.fillStyle = C.indicator;
    [[l, top, 1, 1], [r, top, -1, 1], [l, bottom, 1, -1], [r, bottom, -1, -1]].forEach(function (c) {
      var x = Math.round(c[0]) * s, y = Math.round(c[1]) * s;
      ctx.fillRect(c[2] > 0 ? x : x - (CORNER - 1) * s, y, CORNER * s, s);
      ctx.fillRect(x, c[3] > 0 ? y : y - (CORNER - 1) * s, s, CORNER * s);
    });
  }

  function set(open) {
    win.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-pressed", String(open));
    window.clearInterval(timer);
    timer = null;
    if (!open) return;
    draw();
    timer = window.setInterval(draw, REFRESH_MS);
  }

  /* A click or a drag moves the view to where it is. */
  var dragging = null;
  function moveTo(e) {
    var r = canvas.getBoundingClientRect();
    var px = (e.clientX - r.left) / r.width * size[0], py = (e.clientY - r.top) / r.height * size[1];
    var cam = cameraAt(px, py, n, o), w = view.world;
    /* Up by the ground's height there, so that ground is in the middle. */
    var tx = Math.floor((cam[1] - cam[0] / 2) / 32), ty = Math.floor((cam[1] + cam[0] / 2) / 32);
    view.cu = cam[0];
    view.cv = cam[1] - (w.isInner(tx, ty) ? w.tileHeight(tx, ty) * 8 : 0);
    view.wrap();
    view.invalidate();
    draw();
  }
  canvas.addEventListener("pointerdown", function (e) {
    if (e.button !== 0 || dragging !== null) return;
    dragging = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    moveTo(e);
    e.preventDefault();
  });
  canvas.addEventListener("pointermove", function (e) { if (e.pointerId === dragging) moveTo(e); });
  function end(e) { if (e.pointerId === dragging) dragging = null; }
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);

  button.addEventListener("click", function () { set(win.hidden); });
  if (closeBox) closeBox.addEventListener("click", function () { set(false); button.focus(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !win.hidden) set(false); });
}
