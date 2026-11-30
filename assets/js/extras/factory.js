/*
 * A planned factory: a learned model scores every site on the map, the
 * best one gets a see-through wireframe factory, and text beside it
 * explains which factors put it there.
 *
 * The model is a ridge regression trained by tools/train_factory_model.mjs
 * on generated maps to predict a profit simulation from the cheap factors
 * below; its weights are in factorymodel.js. The training script imports
 * siteFactors() from here, so the page and the training see the same numbers.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { GROUND_ROCKS, GROUND_ROUGH } from "../world/map.js";
import { FACTORY_MODEL } from "./factorymodel.js";

export var factoryMethods = {};

/* A factory takes FOOTPRINT x FOOTPRINT tiles of clear land with no road,
 * house, rail or station on it, and corners at most MAX_SPREAD levels apart
 * (more would need terraforming, not just foundations). */
export var FOOTPRINT = 3;
var MAX_SPREAD = 2;
/* Buildings within NEAR tiles of the factory's middle buy its goods by
 * truck; those up to FAR tiles away less so. */
var NEAR = 12, FAR = 24;
/* Distances past NO_PATH tiles, or with no way there, count as NO_PATH. */
var NO_PATH = 64;
/* Road and station closeness: exp(-distance / REACH). */
var REACH = 4;

/* The factors, as the model sees them and the panel names them. raw holds,
 * per site: buildings near, buildings far, tiles to a road, tiles to a
 * station, levels to dig or fill, trees to clear, rough or rocky tiles. */
export var FACTORS = [
  { name: "Buildings within 12 tiles", show: function (v) { return String(v); } },
  { name: "Buildings 12–24 tiles away", show: function (v) { return String(v); } },
  { name: "Road", show: distance },
  { name: "Rail station", show: distance },
  { name: "Levelling", show: function (v) { return v ? v + (v === 1 ? " step" : " steps") : "none"; } },
  { name: "Trees to clear", show: function (v) { return String(v); } },
  { name: "Rough land", show: function (v) { return v ? v + (v === 1 ? " tile" : " tiles") : "none"; } },
];
export var FACTOR_COUNT = FACTORS.length;

function distance(v) {
  if (v >= NO_PATH) return "none near";
  return v <= 1 ? "next to it" : v + " tiles";
}

/* The model's inputs from a site's raw factors. */
export function featureVector(raw, k) {
  var f = new Float64Array(FACTOR_COUNT);
  f[0] = raw[k];
  f[1] = raw[k + 1];
  f[2] = Math.exp(-raw[k + 2] / REACH);
  f[3] = Math.exp(-raw[k + 3] / REACH);
  f[4] = raw[k + 4];
  f[5] = raw[k + 5];
  f[6] = raw[k + 6];
  return f;
}

/* Steps from the nearest source tile, moving to 4 neighbours where
 * pass(t) allows (or to 8, any tile, when diagonal), up to NO_PATH. */
function distances(w, sources, pass, diagonal) {
  var size = w.size, n = size * size, dist = new Uint8Array(n).fill(NO_PATH);
  var queue = new Int32Array(n), head = 0, tail = 0;
  sources.forEach(function (t) { dist[t] = 0; queue[tail++] = t; });
  var steps = diagonal ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (head < tail) {
    var t = queue[head++], x = t % size, y = (t - x) / size;
    if (dist[t] + 1 >= NO_PATH) continue;
    for (var i = 0; i < steps.length; i++) {
      var nx = x + steps[i][0], ny = y + steps[i][1], u = nx + ny * size;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size || dist[u] <= dist[t] + 1) continue;
      if (!diagonal && !pass(u)) continue;
      dist[u] = dist[t] + 1;
      queue[tail++] = u;
    }
  }
  return dist;
}

/* Counts of tiles where has(t), summed over any rectangle in O(1). */
function boxSums(w, has) {
  var size = w.size, dim = size + 1, sum = new Int32Array(dim * dim);
  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      sum[x + 1 + (y + 1) * dim] = (has(x + y * size) ? 1 : 0) + sum[x + (y + 1) * dim] + sum[x + 1 + y * dim] - sum[x + y * dim];
    }
  }
  return function (x0, y0, x1, y1) {
    x0 = Math.max(x0, 0); y0 = Math.max(y0, 0); x1 = Math.min(x1, size - 1); y1 = Math.min(y1, size - 1);
    if (x0 > x1 || y0 > y1) return 0;
    return sum[x1 + 1 + (y1 + 1) * dim] - sum[x0 + (y1 + 1) * dim] - sum[x1 + 1 + y0 * dim] + sum[x0 + y0 * dim];
  };
}

/* Can tile t hold part of a factory? */
function buildable(w, t) {
  var size = w.size, x = t % size, y = (t - x) / size;
  return w.isClear(x, y) && !w.road[t] && w.house[t] < 0 && !w.rail[t] && w.station[t] < 0;
}

/* Every site a factory fits on, by its north tile, with its raw factors
 * (FACTOR_COUNT per site, see FACTORS). */
export function siteFactors(w) {
  var size = w.size, n = size * size, F = FOOTPRINT;
  var free = new Uint8Array(n), roads = [], stations = [];
  for (var t = 0; t < n; t++) {
    free[t] = buildable(w, t) ? 1 : 0;
    if (w.road[t]) roads.push(t);
    if (w.station[t] >= 0) stations.push(t);
  }
  /* A new road can go over clear land and cross rails. */
  var toRoad = distances(w, roads, function (u) { return free[u] || w.rail[u]; }, false);
  var toStation = distances(w, stations, null, true);
  var houses = boxSums(w, function (u) { return w.house[u] >= 0; });
  var freeSum = boxSums(w, function (u) { return free[u]; });
  var sites = [], raw = [];
  for (var y = 0; y + F < size; y++) {
    for (var x = 0; x + F < size; x++) {
      if (freeSum(x, y, x + F - 1, y + F - 1) < F * F) continue;
      var lo = Infinity, hi = -Infinity, sum = 0, i, j;
      for (j = 0; j <= F; j++) {
        for (i = 0; i <= F; i++) {
          var h = w.tileHeight(x + i, y + j);
          lo = Math.min(lo, h); hi = Math.max(hi, h); sum += h;
        }
      }
      if (hi - lo > MAX_SPREAD) continue;
      var level = Math.round(sum / ((F + 1) * (F + 1))), dig = 0;
      for (j = 0; j <= F; j++) {
        for (i = 0; i <= F; i++) dig += Math.abs(w.tileHeight(x + i, y + j) - level);
      }
      var road = NO_PATH, station = NO_PATH, trees = 0, rough = 0;
      for (j = 0; j < F; j++) {
        for (i = 0; i < F; i++) {
          var u = x + i + (y + j) * size;
          road = Math.min(road, toRoad[u]);
          station = Math.min(station, toStation[u]);
          trees += w.treeCount[u];
          if (w.ground[u] === GROUND_ROUGH || w.ground[u] === GROUND_ROCKS) rough++;
        }
      }
      var cx = x + 1, cy = y + 1, near = houses(cx - NEAR, cy - NEAR, cx + NEAR, cy + NEAR);
      sites.push(x + y * size);
      raw.push(near, houses(cx - FAR, cy - FAR, cx + FAR, cy + FAR) - near, road, station, dig, trees, rough);
    }
  }
  return { sites: sites, raw: raw };
}

/* What the model predicts for a site, and each factor's share of it
 * against an average site: weight * (feature - mean) / std. */
export function explain(f) {
  var m = FACTORY_MODEL, parts = new Float64Array(FACTOR_COUNT), total = m.bias;
  for (var i = 0; i < FACTOR_COUNT; i++) {
    parts[i] = m.weights[i] * (f[i] - m.mean[i]) / m.std[i];
    total += parts[i];
  }
  return { profit: total, parts: parts };
}

/* The site the model likes best, or null when nothing fits. */
export function bestSite(w) {
  var s = siteFactors(w), best = null;
  for (var k = 0; k < s.sites.length; k++) {
    var e = explain(featureVector(s.raw, k * FACTOR_COUNT));
    if (!best || e.profit > best.profit) {
      best = { tile: s.sites[k], profit: e.profit, parts: e.parts, raw: s.raw.slice(k * FACTOR_COUNT, (k + 1) * FACTOR_COUNT) };
    }
  }
  if (best) best.candidates = s.sites.length;
  return best;
}

/* The factory as a blueprint: a hall with a sawtooth roof, windows, a
 * loading door and a chimney, see-through like a building under OpenTTD's
 * transparency option, in the white of its tile selection; the tiles it
 * takes and its dimensions are dashed on the ground. Sizes in world units
 * and heights in pixels at 1x. */
var HALL_H = 18, TOOTH_H = 9, CHIMNEY = [3, 3, 9, 9], CHIMNEY_H = 46, CHIMNEY_RINGS = [8, 22];
var WINDOW_LOW = 6, WINDOW_HIGH = 12, WINDOW_W = 3, WINDOW_STEP = 8;
var DOOR = [20, 30], DOOR_H = 12, DOOR_SLATS = 3, MULLION_STEP = 8;
var DIMENSION_GAP = 6, TICK = 2;
var WIRE = "rgba(252, 252, 252, 0.95)", DETAIL = "rgba(252, 252, 252, 0.6)", PLAN = "rgba(252, 252, 252, 0.45)";
var GLASS = "rgba(160, 210, 252, 0.22)";

/* The page opens on the factory rather than the town nearest the map's
 * middle: the best site is often far from there. Call before anything
 * else uses the start tile. */
factoryMethods.attachFactory = function (panel) {
  this.factory = bestSite(this.world);
  this.factoryPanel = panel;
  if (!this.factory || !panel) return;
  var f = this.factory, w = this.world, x = f.tile % w.size, y = (f.tile - x) / w.size, base = 0;
  this.centreOn([x + (FOOTPRINT >> 1), y + (FOOTPRINT >> 1)]);
  for (var j = 0; j <= FOOTPRINT; j++) {
    for (var i = 0; i <= FOOTPRINT; i++) base = Math.max(base, w.tileHeight(x + i, y + j));
  }
  f.x = x;
  f.y = y;
  f.z = base * 8;
  fillPanel(panel, f);
  /* The explainer waits for a click or tap on the factory, which shows or hides it. */
  this.factoryPanelOpen = false;
  this.requestFrame();
};

factoryMethods.toggleFactoryPanel = function () {
  this.factoryPanelOpen = !this.factoryPanelOpen;
  this.factoryPanelAt = null;
  this.requestFrame();
};

/* Screen point of world point (wx, wy) at height z, in canvas pixels, on
 * the copy of the map where the factory is nearest the camera. */
factoryMethods.screenPoint = function (wx, wy, z) {
  var f = this.factory, s = this.scale, o = this.originAt((f.x + FOOTPRINT / 2) * 16, (f.y + FOOTPRINT / 2) * 16);
  return [o[0] + (wy - wx) * 2 * s, o[1] + (wx + wy - z) * s];
};

/* The blueprint's lines as pairs of [wx, wy, z]: edges (the outline),
 * details (windows, door, glazing bars, chimney rings) and plan (dashed,
 * on the ground); and the glass faces as lists of points. Worked out
 * once per factory. */
factoryMethods.factoryShape = function () {
  var held = this.factoryShapeHeld;
  if (held && held.factory === this.factory) return held.shape;
  var shape = this.buildFactoryShape();
  this.factoryShapeHeld = { factory: this.factory, shape: shape };
  return shape;
};

factoryMethods.buildFactoryShape = function () {
  var f = this.factory, x0 = f.x * 16, y0 = f.y * 16, x1 = x0 + FOOTPRINT * 16, y1 = y0 + FOOTPRINT * 16;
  var z0 = f.z, z1 = z0 + HALL_H, roof = z1 + TOOTH_H, edges = [], details = [], plan = [], faces = [], i, k;
  function box(ax, ay, bx, by, lo, hi) {
    var c = [[ax, ay], [bx, ay], [bx, by], [ax, by]];
    for (var i = 0; i < 4; i++) {
      var p = c[i], q = c[(i + 1) % 4];
      edges.push([[p[0], p[1], lo], [q[0], q[1], lo]], [[p[0], p[1], hi], [q[0], q[1], hi]], [[p[0], p[1], lo], [p[0], p[1], hi]]);
    }
    faces.push([[bx, ay, lo], [bx, by, lo], [bx, by, hi], [bx, ay, hi]]);
    faces.push([[ax, by, lo], [bx, by, lo], [bx, by, hi], [ax, by, hi]]);
  }
  /* A rectangle on the wall x = x1 (from u to v along y) or y = y1 (along x). */
  function opening(onX, u, v, lo, hi) {
    var p = onX ? function (a, z) { return [x1, a, z]; } : function (a, z) { return [a, y1, z]; };
    details.push([p(u, lo), p(v, lo)], [p(u, hi), p(v, hi)], [p(u, lo), p(u, hi)], [p(v, lo), p(v, hi)]);
  }
  box(x0, y0, x1, y1, z0, z1);
  /* Windows along the south-west wall; on the south-east one, windows either side of a roller door. */
  for (i = 3; i + WINDOW_W < FOOTPRINT * 16; i += WINDOW_STEP) {
    opening(true, y0 + i, y0 + i + WINDOW_W, z0 + WINDOW_LOW, z0 + WINDOW_HIGH);
    if (i + WINDOW_W < DOOR[0] - 2 || i > DOOR[1] + 2) opening(false, x0 + i, x0 + i + WINDOW_W, z0 + WINDOW_LOW, z0 + WINDOW_HIGH);
  }
  opening(false, x0 + DOOR[0], x0 + DOOR[1], z0, z0 + DOOR_H);
  for (k = 1; k <= DOOR_SLATS; k++) {
    var slat = z0 + DOOR_H * k / (DOOR_SLATS + 1);
    details.push([[x0 + DOOR[0], y1, slat], [x0 + DOOR[1], y1, slat]]);
  }
  /* One roof tooth per tile along y: upright glass with glazing bars at its north side, the roof sloping down to the south. */
  for (k = 0; k < FOOTPRINT; k++) {
    var ya = y0 + k * 16, yb = ya + 16;
    edges.push([[x0, ya, z1], [x0, ya, roof]], [[x1, ya, z1], [x1, ya, roof]], [[x0, ya, roof], [x1, ya, roof]]);
    edges.push([[x0, ya, roof], [x0, yb, z1]], [[x1, ya, roof], [x1, yb, z1]]);
    faces.push([[x0, ya, roof], [x1, ya, roof], [x1, yb, z1], [x0, yb, z1]]);
    for (i = MULLION_STEP; i < FOOTPRINT * 16; i += MULLION_STEP) details.push([[x0 + i, ya, z1], [x0 + i, ya, roof]]);
    details.push([[x0, ya + 8, z1 + TOOTH_H / 2], [x1, ya + 8, z1 + TOOTH_H / 2]]);
  }
  var cx0 = x0 + CHIMNEY[0], cy0 = y0 + CHIMNEY[1], cx1 = x0 + CHIMNEY[2], cy1 = y0 + CHIMNEY[3];
  box(cx0, cy0, cx1, cy1, roof, z0 + CHIMNEY_H);
  CHIMNEY_RINGS.forEach(function (h) {
    var z = roof + h;
    details.push([[cx0, cy1, z], [cx1, cy1, z]], [[cx1, cy0, z], [cx1, cy1, z]]);
  });
  /* The tiles it takes, and its length along both visible sides with end ticks. */
  for (k = 1; k < FOOTPRINT; k++) {
    plan.push([[x0 + k * 16, y0, z0], [x0 + k * 16, y1, z0]], [[x0, y0 + k * 16, z0], [x1, y0 + k * 16, z0]]);
  }
  var dx = x1 + DIMENSION_GAP, dy = y1 + DIMENSION_GAP;
  plan.push([[dx, y0, z0], [dx, y1, z0]], [[dx - TICK, y0, z0], [dx + TICK, y0, z0]], [[dx - TICK, y1, z0], [dx + TICK, y1, z0]]);
  plan.push([[x0, dy, z0], [x1, dy, z0]], [[x0, dy - TICK, z0], [x0, dy + TICK, z0]], [[x1, dy - TICK, z0], [x1, dy + TICK, z0]]);
  return { edges: edges, details: details, plan: plan, faces: faces };
};

/* The factory's screen rectangle as [x, y, w, h]. */
factoryMethods.factoryRect = function () {
  var shape = this.factoryShape(), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], self = this;
  shape.edges.concat(shape.details, shape.plan).forEach(function (e) {
    e.forEach(function (p) {
      var q = self.screenPoint(p[0], p[1], p[2]);
      lo = [Math.min(lo[0], q[0]), Math.min(lo[1], q[1])];
      hi = [Math.max(hi[0], q[0]), Math.max(hi[1], q[1])];
    });
  });
  return [lo[0], lo[1], hi[0] - lo[0], hi[1] - lo[1]];
};

factoryMethods.hitsFactory = function (px, py) {
  if (!this.factory) return false;
  var r = this.factoryRect();
  return px >= r[0] && py >= r[1] && px < r[0] + r[2] && py < r[1] + r[3];
};

factoryMethods.drawFactory = function () {
  if (!this.factory) return;
  var ctx = this.ctx, s = this.scale, self = this, shape = this.factoryShape();
  function at(p) { return self.screenPoint(p[0], p[1], p[2]); }
  ctx.save();
  ctx.fillStyle = GLASS;
  shape.faces.forEach(function (face) {
    ctx.beginPath();
    face.forEach(function (p, i) { var q = at(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
    ctx.closePath();
    ctx.fill();
  });
  ctx.lineWidth = Math.max(1, Math.round(s / 2));
  function stroke(lines, colour, dash) {
    ctx.strokeStyle = colour;
    ctx.setLineDash(dash);
    ctx.beginPath();
    lines.forEach(function (e) {
      var a = at(e[0]), b = at(e[1]);
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
    });
    ctx.stroke();
  }
  stroke(shape.plan, PLAN, [2 * s, 2 * s]);
  stroke(shape.details, DETAIL, []);
  stroke(shape.edges, WIRE, []);
  ctx.restore();
  this.placeFactoryPanel();
};

/* The panel goes beside the factory, to its left when it fits, and
 * hides while the factory is off screen. */
var PANEL_GAP = 12;                // CSS px
factoryMethods.placeFactoryPanel = function () {
  var panel = this.factoryPanel;
  if (!panel) return;
  var dpr = window.devicePixelRatio || 1, r = this.factoryRect().map(function (v) { return v / dpr; });
  var W = window.innerWidth, H = window.innerHeight;
  var onScreen = r[0] + r[2] > 0 && r[0] < W && r[1] + r[3] > 0 && r[1] < H;
  var open = this.factoryPanelOpen && onScreen;
  if (panel.hidden === !open && !open) return;
  panel.hidden = !open;
  if (!open) return;
  var pw = panel.offsetWidth, ph = panel.offsetHeight;
  var left = r[0] - PANEL_GAP - pw;
  if (left < 8) left = r[0] + r[2] + PANEL_GAP;
  if (left < 8 || left + pw > W - 8) left = Math.min(Math.max(r[0] + r[2] / 2 - pw / 2, 8), W - pw - 8);
  /* The manager window stays on top of it (main.css). */
  var top = Math.min(Math.max(r[1] + r[3] / 2 - ph / 2, 8), H - ph - 36);
  var at = Math.round(left) + "," + Math.round(top);
  if (at === this.factoryPanelAt) return;
  this.factoryPanelAt = at;
  panel.style.left = Math.round(left) + "px";
  panel.style.top = Math.round(top) + "px";
};

function money(v) {
  var k = Math.round(v);
  return (k < 0 ? "−$" : "$") + Math.abs(k) + "k";
}

/* The panel's text: the prediction, then the factors by how much they
 * moved it, each with a bar against the biggest. */
function fillPanel(panel, f) {
  var m = FACTORY_MODEL;
  panel.querySelector(".factory-summary").textContent =
    "Best of " + f.candidates.toLocaleString("en") + " sites: " + money(f.profit) + " a year predicted, against " + money(m.bias) + " for an average site.";
  var order = FACTORS.map(function (_, i) { return i; });
  order.sort(function (a, b) { return Math.abs(f.parts[b]) - Math.abs(f.parts[a]); });
  var most = Math.max(Math.abs(f.parts[order[0]]), 1);
  var list = panel.querySelector(".factory-factors");
  list.textContent = "";
  order.forEach(function (i) {
    var li = document.createElement("li"), p = f.parts[i];
    li.className = p >= 0 ? "up" : "down";
    var name = document.createElement("span"), value = document.createElement("span");
    var bar = document.createElement("span"), fill = document.createElement("i"), points = document.createElement("span");
    name.className = "name"; name.textContent = FACTORS[i].name;
    value.className = "value"; value.textContent = FACTORS[i].show(f.raw[i]);
    bar.className = "bar"; fill.style.width = Math.round(Math.abs(p) / most * 100) + "%"; bar.appendChild(fill);
    points.className = "points"; points.textContent = (p >= 0 ? "+" : "") + money(p);
    li.append(name, value, bar, points);
    list.appendChild(li);
  });
}
