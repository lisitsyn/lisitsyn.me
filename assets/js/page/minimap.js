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
/* Showing less than the whole map, the small map follows the view
 * (areaAround()) when its middle comes within FOLLOW of the small map's
 * size of its edge. Vehicles are VEHICLE_PX CSS pixels across. */
var FOLLOW = 0.15, VEHICLE_PX = 3;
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

/* The small map shows `area` (minimapArea()): n tiles a side from tile
 * (ox, oy), on a map `size` tiles a side that repeats (or not, without
 * it). The camera's (cu, cv) in OpenTTD screen pixels at 1x (RemapCoords(),
 * as in viewport.js) that puts map pixel (px, py) in the middle of the
 * view, and the other way round, with the point at height 0; on the copy
 * of the map nearest the area's middle. A tile's middle is 16 screen
 * pixels below its north corner, at v = 16 (x + y). */
export function cameraAt(px, py, area) {
  var d = (px - 2 * area.n) / 2, wx = ((py + 1 - d) / 2 + area.ox) * 16, wy = ((py + 1 + d) / 2 + area.oy) * 16;
  return [2 * (wy - wx), wx + wy];
}
export function pixelAt(u, v, area) {
  return pointPixel((v - u / 2) / 2, (v + u / 2) / 2, area);
}

/* Map pixel of world point (wx, wy), as pixelAt(). */
function pointPixel(wx, wy, area) {
  var lx = near(wx / 16 - area.ox, area), ly = near(wy / 16 - area.oy, area);
  return [2 * (ly - lx) + 2 * area.n, lx + ly - 1];
}

/* Tiles t from the area's corner, on the copy of the map nearest its middle. */
function near(t, area) {
  if (!area.size) return t;
  return t - Math.round((t - area.n / 2) / area.size) * area.size;
}

/* What the small map shows of `world`: all of it, the island in the
 * middle of its sea (WORLD_SIZE in map.js); as the area cameraAt() takes. */
export function minimapArea(world) {
  return { ox: 0, oy: 0, n: world.size - 1, size: world.size - 1 };
}

/* `area` moved, n the same, to have the camera (cu, cv) in its middle. */
export function areaAround(cu, cv, area) {
  var wx = (cv - cu / 2) / 2, wy = (cv + cu / 2) / 2, size = area.size;
  function wrap(t) { return ((Math.round(t) % size) + size) % size; }
  return { ox: wrap(wx / 16 - area.n / 2), oy: wrap(wy / 16 - area.n / 2), n: area.n, size: size };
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

/* Which of the map's tiles map pixel (px, py) of the small map shows, of
 * `area` (cameraAt()), as tileCentre() lays the tiles out: [x, y, which
 * of its four pixels], or null past the area's edges, where the small map
 * shows MINIMAP_COLOURS.outside, as OpenTTD's does round the map. */
export function tileAtPixel(px, py, area) {
  var n = area.n, size = area.size, p = ((py % 2) + 2) % 2, d = 2 * Math.floor((px - 2 * n + 2 - 2 * p) / 4) + p;
  var lx = (py - d) / 2, ly = (py + d) / 2;
  if (lx < 0 || ly < 0 || lx >= n || ly >= n) return null;
  var x = lx + area.ox, y = ly + area.oy;
  return [((x % size) + size) % size, ((y % size) + size) % size, px - (2 * d + 2 * n - 2)];
}

/* The map's tiles in `area` as a canvas, a pixel to a map pixel, clear around them. */
function drawTiles(world, area) {
  var size = minimapSize(area.n), tiles = world.size - 1;
  var c = document.createElement("canvas");
  c.width = size[0];
  c.height = size[1];
  var ctx = c.getContext("2d"), img = ctx.createImageData(size[0], size[1]), rgb = {}, colours = {};
  for (var py = 0; py < size[1]; py++) {
    for (var px = 0; px < size[0]; px++) {
      var at = tileAtPixel(px, py, area);
      if (!at) continue;
      var key = at[0] + at[1] * tiles;
      var four = colours[key] || (colours[key] = tileColours(world, at[0], at[1]));
      var colour = four[at[2]], v = rgb[colour] || (rgb[colour] = [parseInt(colour.slice(1, 3), 16), parseInt(colour.slice(3, 5), 16), parseInt(colour.slice(5, 7), 16)]);
      img.data.set([v[0], v[1], v[2], 255], (py * size[0] + px) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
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

/* The small map window `win` (#minimap), opened by `button`, over
 * `view`; open from the start if `open` (kept from the last map, keep.js). */
export function attachMinimap(win, button, view, open) {
  if (!win || !button || !view) return;
  var canvas = win.querySelector("canvas"), closeBox = win.querySelector(".closebox");
  var area = minimapArea(view.world), size = minimapSize(area.n), tiles = null, timer = null;
  canvas.width = size[0] * PIXEL;
  canvas.height = size[1] * PIXEL;
  var ctx = canvas.getContext("2d");

  function draw() {
    var C = MINIMAP_COLOURS, s = PIXEL;
    /* The view near the edge, or off it, panned out to sea: the small map
     * moves to have it in the middle (but not while dragged on). */
    var mid = pixelAt(view.cu, view.cv, area);
    if (dragging === null && area.n < area.size && (mid[0] < size[0] * FOLLOW || mid[0] > size[0] * (1 - FOLLOW) || mid[1] < size[1] * FOLLOW || mid[1] > size[1] * (1 - FOLLOW))) {
      area = areaAround(view.cu, view.cv, area);
      tiles = null;
      mid = pixelAt(view.cu, view.cv, area);
    }
    if (!tiles) tiles = drawTiles(view.world, area);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = C.outside;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(tiles, 0, 0, canvas.width, canvas.height);
    /* Canvas pixels to a CSS pixel as the window shows it, so the names
     * and the vehicles are as big on the screen whatever the map's size. */
    var css = canvas.width / (canvas.clientWidth || canvas.width);
    /* DrawVehicles(): VEHICLE_PX CSS pixels across. */
    ctx.fillStyle = C.vehicle;
    vehiclePoints(view).forEach(function (p) {
      var at = pointPixel(p[0], p[1], area), d = Math.max(s, Math.round(VEHICLE_PX * css));
      ctx.fillRect(Math.round(at[0] * s - d / 2), Math.round(at[1] * s - d / 4), d, Math.max(1, Math.round(d / 2)));
    });
    /* DrawTowns() */
    ctx.font = TOWN_FONT.replace("12px", Math.round(12 * css) + "px");
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = C.town;
    (view.world.towns || []).forEach(function (t, i) {
      var name = view.townNames && view.townNames[i];
      if (!name) return;
      var at = pointPixel((t.x + 0.5) * 16, (t.y + 0.5) * 16, area);
      ctx.fillText(name, at[0] * s, at[1] * s + TOWN_PADDING * css);
    });
    /* DrawMapIndicators(): the screen's corners. */
    var w = view.canvas.width / view.scale / 16, h = view.canvas.height / view.scale / 16;
    var l = mid[0] - w / 2, r = mid[0] + w / 2, top = mid[1] - h / 2, bottom = mid[1] + h / 2;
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
    var cam = cameraAt(px, py, area), w = view.world, k = area.size;
    /* Up by the ground's height there, so that ground is in the middle. */
    var tx = Math.floor((cam[1] - cam[0] / 2) / 32), ty = Math.floor((cam[1] + cam[0] / 2) / 32);
    tx = ((tx % k) + k) % k;
    ty = ((ty % k) + k) % k;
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
  if (open) set(true);
}
