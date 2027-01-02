/*
 * The sea lanes (world/lanes.js), which a click on a dock shows or hides: dots along
 * the routes from it, those bound out to starboard and those in on the other side: a town's over each edge of the
 * map to a town's dock on its next copy, and a refinery's, in the oil's colour, to the rigs and the towns of this island, and a rig's,
 * in the passengers', to the nearest town. At
 * the end of each is the name of what is there (docknames.js), and the town's. A click on that goes there.
 * A click on the airport shows its airways (airwaysOf() in vehicles/aircraft.js) the same way, up where they are flown, with the approach chart.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { camera, screenOf } from "../world/camera.js";
import { clamp } from "../world/clamp.js";
import { inLane, routesOf } from "../world/lanes.js";
import { shortWay } from "../world/wrap.js";
import { DOT_FIELDS, LANE_COLOURS } from "../render/shaders/dots.js";
import { stopName } from "./docknames.js";
import { signCanvas } from "./money.js";
import { nameTowns } from "./townnames.js";
import { airwayPoints, airwaysOf } from "../vehicles/aircraft.js";

export const seaLaneMethods = {};

/* A dot every point of a lane, DOT_RADIUS sprite pixels; on a smaller map as far apart on the screen. */
/* Kinds of lane, by LANE_COLOURS. */
const OIL = 1, CREW = 2, AIR = 3;
/* World units from one dot of an airway to the next. */
const AIR_STEP = 4;
const DOT_COLOURS = LANE_COLOURS.map((c) => `rgb(${c.map((v) => Math.round(v * 255)).join()})`), DOT_RADIUS = 1.1;
/* Screen pixels at 1x from a lane's end up to its name's bottom. */
const NAME_LIFT = 26, ENTRY_LIFT = 5;

/* Show the routes from `dock`, or none if they show already. Returns whether it has any:
 * one on a lake has none. */
seaLaneMethods.toggleSeaLanes = function (dock) {
  const shown = this.seaLanes?.dock;
  if (shown?.x !== dock.x || shown.y !== dock.y) return this.showSeaLanes(dock);
  this.seaLanes = null;
  this.requestFrame();
  return true;
};
seaLaneMethods.showSeaLanes = function (dock) {
  const { docks, from, oil, crew } = routesOf(this.world), index = (list) => list.findIndex((d) => d.x === dock.x && d.y === dock.y), k = index(docks), refinery = index(oil.docks), end = index(oil.ends);
  const lanes = k < 0 ? [] : from[k].map(({ points, to }) => ({ points, to: docks[to] }));
  if (refinery >= 0) lanes.push(...oil.ends.map((to, i) => ({ points: oil.from[refinery][i], to, kind: OIL })));
  if (end >= 0) lanes.push(...oil.docks.map((to, i) => ({ points: oil.from[i][end]?.toReversed(), to, kind: OIL })));
  crew.forEach(({ rig, to, points }) => {
    if (index([rig]) === 0) lanes.push({ points, to, kind: CREW });
    if (index([to]) === 0) lanes.push({ points: points.toReversed(), to: rig, kind: CREW });
  });
  const shown = lanes.filter(({ points }) => points);
  if (!shown.length) return false;
  this.seaLanes = { dock, lanes: shown.map((lane) => ({ ...lane, end: lane.points.at(-1), name: `${stopName(this.world, lane.to)}${lane.to.rig ? "" : `, ${townBy(this.world, lane.to)}`}` })) };
  this.requestFrame();
  return true;
};

/* Show the airways from the airport and its approach chart, or neither if they show already. */
seaLaneMethods.toggleAirways = function () {
  const shown = this.approachChart;
  this.toggleApproachChart();
  if (shown) {
    if (this.seaLanes?.dock.airport) this.seaLanes = null;
  } else this.showAirways();
  this.requestFrame();
};
/* As showSeaLanes() has the lanes: `to` the airport, on its next copy, named
 * where they leave the view, as they all go to the same place, and so are their entry points. */
seaLaneMethods.showAirways = function () {
  const corner = this.homeCorner();
  if (!corner) return;
  const site = this.world.airport, dock = { x: site.x, y: site.y, berth: [site.x + 2.5, site.y + 2.5], airport: true }, name = `${townBy(this.world, dock)} Airport`;
  const geo = this.approachFor(corner), airways = airwaysOf(geo), lanes = airways.map((airway) => {
    const points = airwayPoints(airway, corner[2], AIR_STEP);
    return { points, to: dock, kind: AIR, end: points.at(-1), name };
  });
  /* Where those to each stack meet. */
  const entries = geo.stacks.filter((stack) => airways.some((airway) => airway.stack === stack)).map(({ entry, entryName }) => ({ at: [...entry, airways[0].low], name: entryName }));
  this.seaLanes = { dock, lanes, entries };
  this.requestFrame();
};

/* The name of the town nearest `dock` of world w, over the edges of the map too. */
function townBy(w, dock) {
  const n = w.size - 1, far = w.towns.map((t) => Math.hypot(shortWay(t.x - dock.x, n), shortWay(t.y - dock.y, n)));
  return nameTowns(w.towns.length, w.seed)[far.indexOf(Math.min(...far))];
}

/* Look at the dock `lane` goes to, and its routes, or at the airport. */
seaLaneMethods.sailTo = function (lane) {
  this.centreOn(lane.to.berth);
  this.wrap();
  if (!lane.to.airport) this.showSeaLanes(lane.to);
  this.invalidate();
};

/* The dots, as the GPU draws them (shaders/dots.js), or null without lanes: { data, at, radius }, `data`
 * each one's canvas pixels from the dock, the same until the map is turned or zoomed, and
 * `at` where the dock is, in whole canvas pixels, on each copy of the map some of them are in view of. */
seaLaneMethods.seaLaneDots = function () {
  const laid = this.seaLanes && this.laidLanes();
  if (!laid) return null;
  const at = this.lanePlaces(laid);
  return at.length ? { data: laid.data, at, radius: DOT_RADIUS * this.scale } : null;
};

/* The dots of the lanes that show, { data, box }, `box` the least and the most of them across and
 * down; and each lane's `seen`, its points in canvas pixels from the dock. */
seaLaneMethods.laidLanes = function () {
  const { lanes, dock, laid } = this.seaLanes, s = this.scale, key = [s, camera.turn, camera.zoom, camera.tilt].join();
  if (laid?.key === key) return laid;
  const from = screenOf(...berthOf(dock)), step = Math.ceil(1 / camera.zoom), dots = new Map(), box = [0, 0, 0, 0];
  const pixelOf = ([x, y, z], up) => screenOf(x, y, up ? z : 0).map((v, i) => Math.round((v - from[i]) * s));
  lanes.forEach((lane) => {
    const air = lane.kind === AIR;
    lane.seen = lane.points.map((p) => pixelOf(p, air));
    /* Those bound in go along the other side, as the ships do; in the channel all are the same. */
    for (const way of air ? [1] : [1, -1]) for (let k = 0; k < lane.points.length - 1; k += step) {
      const [x, y] = air ? lane.seen[k] : pixelOf(inLane(lane.points, k, way));
      dots.set(`${x},${y}`, [x, y, lane.kind || 0]);
      [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    }
  });
  return this.seaLanes.laid = { key, box, data: new Float32Array([...dots.values()].flat()) };
};

/* Where the dock is, in whole canvas pixels, on each copy of the map, up to COPIES away, that what laidLanes() gave is in view of. */
const COPIES = 3;
seaLaneMethods.lanePlaces = function ({ box }) {
  const s = this.scale, P = this.period(), W = this.canvas.width, H = this.canvas.height, origin = this.origin(), [x, y] = berthOf(this.seaLanes.dock), r = DOT_RADIUS * s + 1, out = [];
  for (let k = -COPIES; k <= COPIES; k++) for (let m = -COPIES; m <= COPIES; m++) {
    const at = screenOf(x + k * P, y + m * P).map((v, i) => Math.round(origin[i] + v * s));
    if (at[0] + box[2] > -r && at[1] + box[3] > -r && at[0] + box[0] < W + r && at[1] + box[1] < H + r) out.push(at);
  }
  return out;
};
function berthOf(dock) { return dock.berth.map((t) => t * 16 + 8); }

/* The dots on the page's canvas `ctx`, where the GPU does not draw. */
seaLaneMethods.drawSeaLanes = function (ctx) {
  const dots = this.seaLaneDots();
  if (!dots) return;
  const { data, at, radius } = dots, W = this.canvas.width, H = this.canvas.height, size = Math.max(Math.round(radius * 2), 1), half = size >> 1;
  at.forEach(([ax, ay]) => {
    for (let i = 0; i < data.length; i += DOT_FIELDS) {
      ctx.fillStyle = DOT_COLOURS[data[i + 2]];
      const x = ax + data[i] - half, y = ay + data[i + 1] - half;
      if (x > -size && y > -size && x < W && y < H) ctx.fillRect(x, y, size, size);
    }
  });
};

/* The names where the lanes end, as townLabelSprites() has the towns'; that of an end out of
 * view is where its lane last leaves the canvas, NAME_INSET (across, down from the
 * top, up from the bottom) in from its edges, clear of the toolbar and the status bar, and
 * of the names before it. Of airways, which all have the same name, those that leave it
 * within NAME_GATHER of each other's names have one. */
const NAME_INSET = [10, 40, 34], NAME_APART = 2, NAME_GATHER = 60;
seaLaneMethods.laneNameSprites = function () {
  if (!this.seaLanes || !this.townLabels) return [];
  const s = this.scale, W = this.canvas.width, H = this.canvas.height, [side, top, bottom] = NAME_INSET.map((d) => d * s), out = [];
  const seen = ([x, y]) => x >= side && y >= top && x < W - side && y < H - bottom;
  const places = this.lanePlaces(this.laidLanes());
  (this.seaLanes.entries || []).forEach((entry) => {
    const c = entry.label || (entry.label = signCanvas(entry.name, null)), dw = c.width * s, dh = c.height * s, at = this.canvasPoint(...entry.at);
    if (seen(at)) out.push({ e: [c, 0, 0, c.width, c.height, Math.round(at[0] - dw / 2), Math.round(at[1] - ENTRY_LIFT * s - dh), dw, dh], over: true, glow: true });
  });
  this.seaLanes.lanes.forEach((lane) => {
    const c = lane.label || (lane.label = signCanvas(`To ${lane.name}`, null)), dw = c.width * s, dh = c.height * s, air = lane.kind === AIR, from = air && this.canvasPoint(...berthOf(lane.to), 0);
    const gate = air ? lane.seen.at(-1).map((v, i) => from[i] + v) : this.canvasPoint(...lane.end, 0);
    let x = gate[0] - dw / 2, y = gate[1] - NAME_LIFT * s - dh;
    /* Two routes to one dock. */
    if (seen(gate) && !air && out.some((o) => o.lane.to === lane.to)) return;
    if (!seen(gate)) {
      const last = lastSeen(lane.seen, air ? [from] : places, seen);
      if (!last) return;
      x = clamp(last[0] - dw / 2, side, Math.max(W - side - dw, side));
      y = clamp(last[1] - dh / 2, top, H - bottom - dh);
      const near = NAME_GATHER * s;
      if (air && out.some(({ e, lane: named }) => named && x < e[5] + e[7] + near && e[5] < x + dw + near && y < e[6] + e[8] + near && e[6] < y + dh + near)) return;
      const over = ({ e }) => x < e[5] + e[7] && e[5] < x + dw && y < e[6] + e[8] && e[6] < y + dh, up = y > H / 2 ? -1 : 1;
      for (let k = 0; k < out.length && out.some(over); k++) y += up * (dh + NAME_APART * s);
    }
    out.push({ e: [c, 0, 0, c.width, c.height, Math.round(x), Math.round(y), dw, dh], over: true, glow: true, lane });
  });
  return out;
};

/* The last of `points`, canvas pixels from the dock, that is `seen` with the dock at one of `places`. */
function lastSeen(points, places, seen) {
  const at = [0, 0];
  for (let i = points.length - 1; i >= 0; i--) {
    for (const [x, y] of places) {
      at[0] = x + points[i][0];
      at[1] = y + points[i][1];
      if (seen(at)) return at;
    }
  }
  return null;
}

/* The lane whose name is at canvas pixel (px, py), or null. */
seaLaneMethods.laneNamed = function (px, py) {
  return this.laneNameSprites().find(({ e }) => px >= e[5] && py >= e[6] && px < e[5] + e[7] && py < e[6] + e[8])?.lane || null;
};
