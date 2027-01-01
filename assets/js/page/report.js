/*
 * The diagnostics window's text (diagnostics.js): all it takes to see
 * what the visitor sees and find what is wrong with it, as lines of
 * "name: value" under headings. A link that opens the same map at the
 * same place and time comes first.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { BUILD } from "./build.js";
import { clock, isPageHidden, pageAddress, pageQuery, pixelRatio, prefersReducedMotion, showsHdr, showsP3, today, touchPoints, userAgent, webGpu, windowHeight, windowWidth } from "./browser.js";
import { clockTime } from "./clock.js";
import { chosenTime, lightNow, mapTime } from "./daylight.js";
import { problems } from "./problems.js";
import { MODE_NIGHT, effectsOn, isOn, settingsList } from "./settings.js";
import { shipStops } from "../extras/docknames.js";
import { hdrWanted } from "../render/hdr.js";
import { GROUND_GRASS, GROUND_ROCKS, GROUND_ROUGH, GROUND_SEA, GROUND_SHORE } from "../world/map.js";
import { groundUnder } from "../world/camera.js";
import { wrap } from "../world/wrap.js";

const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"], ROAD_WAYS = ["NW", "SW", "SE", "NE"];
const GROUNDS = { [GROUND_GRASS]: "grass", [GROUND_ROUGH]: "rough", [GROUND_ROCKS]: "rocks", [GROUND_SEA]: "sea", [GROUND_SHORE]: "shore" };
const ROAD_VEHICLE_NAMES = { "-1": "cyclists" }, FIRST_BUS = 4, FIRST_CAR = 6;
/* Vehicles up to NEAR world units, two tiles, from where the map was pressed. */
const NEAR = 32;

const yes = (on) => (on ? "yes" : "no");
const at = (p) => `${p.x},${p.y}`;
const places = (list) => (list?.length ? list.map(at).join(" ") : "none");
const round = (v, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : String(v));

/* The world point [x, y], on the map itself, shown at canvas pixel (px, py)
 * of `view`: on ground of the height it has there. */
export function groundAt(view, px, py) {
  const o = view.origin(), u = (px - o[0]) / view.scale, v = (py - o[1]) / view.scale, P = view.period();
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < 12; i++) {
    [x, y] = groundUnder(u, v, z);
    z = view.world.pixelZ(x, y);
  }
  return [wrap(x, P), wrap(y, P)];
}

/* World point [x, y]'s tile. */
export function tileOf([x, y]) { return { x: Math.floor(x / 16), y: Math.floor(y / 16) }; }

/* What is on tile (x, y), in words. */
export function describeTile(w, { x, y }) {
  const t = x + y * w.size, [slope, height] = w.slope(x, y), out = [`${x},${y}`, GROUNDS[w.ground[t]] || `ground ${w.ground[t]}`, `height ${height}`, `slope ${slope}`];
  const marked = (map, name) => { if (map && map[t] >= 0) out.push(`${name} ${map[t]}`); };
  if (w.road[t]) out.push(`road bits ${w.roadBits[t]}, exits ${w.roadExits(x, y).map((d) => ROAD_WAYS[d]).join(" ") || "none"}${w.paved[t] ? ", paved" : ""}`);
  if (w.rail?.[t]) out.push(`rail bits ${w.rail[t]}`);
  marked(w.station, "railway station");
  marked(w.stopTile, "road stop");
  marked(w.house, "house");
  marked(w.airportTile, "airport tile");
  marked(w.factoryTile, "factory tile");
  marked(w.dockTile, "dock tile");
  marked(w.rigTile, "oil rig tile");
  if (w.isHeliport?.(t)) out.push("heliport");
  if (w.rollTile?.[t]) out.push("Swiss roll");
  if (w.isQuay?.(x, y)) out.push("quay");
  if (w.field?.[t]) out.push(`field ${w.field[t]}, crop ${w.fields[w.field[t] - 1].crop}`);
  if (w.treeCount?.[t]) out.push(`${w.treeCount[t]} trees of type ${w.treeType[t]}`);
  return out.join(", ");
}

/* This page's address with the map's `seed` and time and, with `tile`, the
 * middle of the screen, over the parameters it has. */
export function linkTo(address, query, seed, tile, time) {
  const params = new URLSearchParams(query);
  params.set("seed", String(seed));
  if (tile) params.set("at", at(tile));
  params.set("time", time);
  return `${address}?${params.toString().replace(/%2C/g, ",").replace(/%3A/g, ":")}`;
}

/* What draws the map. */
function renderer(view) {
  if (view.gpuWater?.active) return "WebGPU (HDR)";
  return view.water ? "WebGL 2" : "2D canvas, without the GPU";
}

function roadVehicle(k) {
  const name = ROAD_VEHICLE_NAMES[k.type] || (k.type < FIRST_BUS ? "truck" : k.type < FIRST_CAR ? "bus" : "car");
  return `${name} type ${k.type} at ${k.tx},${k.ty} heading ${ROAD_WAYS[k.heading]}, speed ${round(k.speed)}${k.waited > 0 ? `, held up ${round(k.waited)} s` : ""}${k.ghost > 0 ? ", driving through" : ""}${k.atCrossing ? ", stopped at a crossing, station or road end" : k.waitsFor ? ", queued behind one that is" : ""}${k.park ? `, parking or turning back (${k.park.stage})` : ""}`;
}

function near(view, point) {
  const P = view.period(), short = (d) => d - Math.round(d / P) * P;
  const close = (k) => Math.hypot(short(k.x - point[0]), short(k.y - point[1])) <= NEAR;
  return view.trucks.filter(close).map(roadVehicle)
    .concat(view.ships.filter(close).map((k) => `ship type ${k.type} at ${k.tx},${k.ty} heading ${DIRECTIONS[k.dir] || "nowhere"}, speed ${round(k.speed)}${k.anchored > 0 ? ", at anchor" : ""}${k.docked > 0 ? ", in port" : ""}${k.stopped > 0 ? ", stopped for another" : ""}`));
}

function mapLines(view) {
  const w = view.world, count = (map) => map.reduce((n, v) => n + (v ? 1 : 0), 0);
  return [
    `size: ${w.size} tiles, island from ${at(w.island)}, ${w.island.size} tiles`,
    `opened at: ${view.start.join(",")}`,
    `towns: ${w.towns.map((t, i) => `${view.townNames?.[i] || `town ${i}`} ${at(t)}`).join("; ") || "none"}`,
    `road tiles: ${count(w.road)}, rail tiles: ${w.rail ? count(w.rail) : 0}, railway stations: ${w.railStations?.length || 0}`,
    `airport: ${w.airport ? at(w.airport) : "none"}, heliport: ${w.heliport ? at(w.heliport) : "none"}, Swiss roll: ${w.roll ? at(w.roll) : "none"}`,
    `factories: ${places(w.factories)}`,
    `power stations: ${places(w.powerStations)}`,
    `oil refineries: ${(w.refineries || []).map((r) => `${at(r)} (dock ${at(r.dock)})`).join(" ") || "none"}`,
    `ports: ${places(w.ports)}`,
    `oil rigs: ${places(w.rigs)}`,
    `ship stops: ${shipStops(w).map((s) => `${s.name} ${at(s)}`).join("; ") || "none"}`,
  ];
}

function trafficLines(view) {
  const held = view.trucks.filter((k) => k.waited > 0).length, waiting = view.trucks.filter((k) => k.waitsFor).length;
  const lines = [
    `road vehicles: ${view.trucks.length}, held up ${held}, waiting at crossings, stations and road ends ${waiting}, parking ${view.trucks.filter((k) => k.park).length}`,
    `ships: ${view.ships.length}, at anchor ${view.ships.filter((k) => k.anchored > 0).length}, in port ${view.ships.filter((k) => k.docked > 0).length}`,
    `seagulls: ${view.gulls.length}`,
  ];
  view.trains.forEach((k, i) => {
    lines.push(`train ${i}: ${k.cars.length} cars at ${at(tileOf([k.cars[0].x, k.cars[0].y]))}, ${k.moving ? `to station ${k.trip.to}, speed ${round(k.speed)}` : `waiting at station ${k.station}, ${round(k.wait)} s left`}`);
  });
  view.aircraft.forEach((a, i) => {
    lines.push(`aircraft ${i}: type ${a.type}, ${a.phase}, at ${round(a.x / 16)},${round(a.y / 16)}, height ${round(a.z, 0)}, speed ${round(a.v)}`);
  });
  const h = view.helicopter;
  lines.push(`cat: ${view.cat ? at(tileOf([view.cat.x, view.cat.y])) : "none"}, helicopter: ${h ? at(tileOf([h.x, h.y])) + (view.piloting() ? ", piloted" : "") : "none"}`);
  return lines;
}

/* The report. `about` is what the page knows: { seed, view, software,
 * gpu, fps, pressed }, each null until known, `pressed` the world point
 * the map was last pressed at. */
export function report(about) {
  const { seed, view, software, gpu, fps, pressed } = about, time = mapTime(), stopped = chosenTime() !== null, ratio = pixelRatio();
  const middle = view ? groundAt(view, view.canvas.width / 2, view.canvas.height / 2) : null;
  const lines = [
    `link: ${linkTo(pageAddress(), pageQuery(), seed, middle && tileOf(middle), clockTime(time))}`,
    `seed: ${seed}`,
    `build: ${BUILD}`,
    `address flags: ${pageQuery() || "none"}`,
    `reported: ${today().toISOString()}, ${round(clock() / 1000, 0)} s after loading`,
  ];
  const section = (name, body) => { lines.push("", `[${name}]`, ...body); };
  const list = problems();
  section("problems", list.length ? list : ["none"]);
  if (view) {
    section("view", [
      `middle of the screen: ${describeTile(view.world, tileOf(middle))}`,
      `last pressed: ${pressed ? describeTile(view.world, tileOf(pressed)) : "nowhere yet"}`,
      ...(pressed ? near(view, pressed).map((s) => `  near it now: ${s}`) : []),
      `camera: ${round(view.cu)},${round(view.cv)}, scale ${view.scale}, canvas ${view.canvas.width}x${view.canvas.height}`,
      `loop: ${view.mode}, ${fps === null ? "rate not measured yet" : `${round(fps, 0)} frames/s`}`,
    ]);
  } else {
    section("view", ["the map has not started"]);
  }
  section("renderer", [
    `drawing with: ${view ? renderer(view) : "nothing yet"}`,
    `GPU: ${gpu || "unknown"}, software: ${software === null ? "unknown" : yes(software)}`,
    `given up: ${view?.gaveUp?.length ? view.gaveUp.join("; ") : "nothing"}`,
    `HDR: ${hdrWanted() ? "wanted" : "turned off"}, screen shows it: ${yes(showsHdr())}, WebGPU: ${yes(webGpu())}, wide colour: ${yes(showsP3())}`,
  ]);
  section("settings", [
    `on: ${settingsList().filter((s) => s.on).map((s) => s.name).join(", ") || "none"}`,
    `off: ${settingsList().filter((s) => !s.on).map((s) => s.name).join(", ") || "none"}`,
    `effects bits: ${effectsOn()}`,
    `map time: ${clockTime(time)}, ${stopped ? "stopped" : "going"}, night: ${yes(isOn(MODE_NIGHT))}, light: ${Array.from(lightNow(), (v) => round(v, 2)).join(" ")}`,
  ]);
  if (view) {
    section("map", mapLines(view));
    section("traffic", trafficLines(view));
  }
  section("browser", [
    userAgent(),
    `window: ${windowWidth()}x${windowHeight()} CSS px, pixel ratio ${ratio}, touch points: ${touchPoints()}`,
    `reduced motion: ${yes(prefersReducedMotion())}, page hidden: ${yes(isPageHidden())}`,
  ]);
  return lines.join("\n");
}
