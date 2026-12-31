/*
 * The vehicle window (#vehicle): a press on a train's engine or car, a
 * truck, a bus, a cyclist, a ship, an aircraft or the helicopter to the oil rigs
 * (main.js) opens it beside the press, showing that vehicle's model (render/model.js) as it
 * was on the map. Dragging the model, or the arrow keys, turn it.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { windowHeight, windowWidth } from "./browser.js";
import { AIRPORT } from "../render/airport.js";
import { DOCKS } from "../render/docks.js";
import { GULLS } from "../extras/seagulls.js";
import { HELIPORT } from "../render/heliport.js";
import { HOUSES, HOUSE_NAMES } from "../render/houses.js";
import { drawModel, modelRadius } from "../render/model.js";
import { PARKS } from "../render/parks.js";
import { POSTS, POST_NAMES } from "../render/posts.js";
import { FENCES_3D, FENCE_NAMES } from "../render/fences.js";
import { ROCKS, ROCK_NAMES } from "../render/rocks.js";
import { SIGNALS } from "../render/signals.js";
import { STATIONS } from "../render/stations.js";
import { TREES, TREE_NAMES } from "../render/treepictures.js";
import { WORKS } from "../render/works.js";
import { AIRCRAFT } from "../vehicles/aircraftmodels.js";
import { CARS, CAR_NAMES } from "../vehicles/cars.js";
import { CYCLIST_MODELS } from "../vehicles/cyclistmodels.js";
import { ROAD_VEHICLES } from "../vehicles/roadmodels.js";
import { SHIPS } from "../vehicles/shipmodels.js";
import { TRAINS } from "../vehicles/trainmodels.js";
import { MAP_TILT } from "../world/camera.js";
import { clamp } from "../world/clamp.js";

/* By kind of vehicle, and for the airport, the heliport, the works, docks, stations, signals, posts, parks, trees, rocks, fences, seagulls and the towns' buildings: the
 * models, and by type (the rows of their sprites) the names OpenTTD gives them, or one for
 * all; the canvas's width and height, 320 CSS pixels wide on screen
 * (main.css), or `wide` where there is room; and the lowest it is seen
 * from, as only the aircraft and the seagulls have an underside. The helicopter is the last aircraft. */
const KINDS = {
  train: { set: TRAINS, names: ["UU '37'", "Floss '47'", "Passenger Carriage", "Mail Van", "Goods Van"], size: [80, 60], lowest: 0 },
  road: {
    set: ROAD_VEHICLES, size: [80, 60], lowest: 0,
    names: ["MPS Mail Truck", "Reynard Mail Truck", "Balogh Goods Truck", "Craighead Goods Truck", "MPS Regal Bus", "Hereford Leopard Bus"],
  },
  car: { set: CARS, names: CAR_NAMES, size: [80, 60], lowest: 0 },
  cyclist: { set: CYCLIST_MODELS, names: ["Cyclist in Red", "Cyclist in Yellow", "Cyclist in Blue", "Cyclist in White"], size: [80, 60], lowest: 0 },
  ship: { set: SHIPS, names: ["MPS Oil Tanker", "Yate Cargo Ship", "MPS Passenger Ferry"], size: [160, 120], lowest: 0 },
  aircraft: {
    set: AIRCRAFT, size: [160, 120], lowest: -Math.PI / 2,
    names: ["Yate Aerospace YAe46", "Dinger 100", "Luckett LB-11", "Darwin 400", "Darwin 300", "Yate Haugan", "Tricario Helicopter"],
  },
  factory: { set: WORKS.factory, name: "Factory", size: [480, 360], wide: 480, lowest: 0 },
  power: { set: WORKS.power, name: "Power Station", size: [480, 360], wide: 480, lowest: 0 },
  refinery: { set: WORKS.refinery, name: "Oil Refinery", size: [480, 360], wide: 480, lowest: 0 },
  rig: { set: WORKS.rig, name: "Oil Rig", size: [480, 360], wide: 480, lowest: 0 },
  dock: { set: DOCKS, name: "Dock", size: [240, 180], wide: 480, lowest: 0 },
  busstation: { set: STATIONS.busstation, name: "Bus Station", size: [160, 120], wide: 480, lowest: 0 },
  truckstation: { set: STATIONS.truckstation, name: "Truck Station", size: [160, 120], wide: 480, lowest: 0 },
  busstop: { set: STATIONS.busstop, name: "Bus Stop", size: [160, 120], wide: 480, lowest: 0 },
  railstation: { set: STATIONS.railstation, name: "Railway Station", size: [320, 240], wide: 480, lowest: 0 },
  signal: { set: SIGNALS, name: "Railway Signal", size: [80, 60], lowest: 0 },
  post: { set: POSTS, names: POST_NAMES, size: [80, 60], lowest: 0 },
  park: { set: PARKS, name: "Park", size: [160, 120], wide: 480, lowest: 0 },
  gull: { set: GULLS, name: "Herring Gull", size: [80, 60], lowest: -Math.PI / 2 },
  fence: { set: FENCES_3D, names: FENCE_NAMES, size: [80, 60], lowest: 0 },
  rock: { set: ROCKS, names: ROCK_NAMES, size: [80, 60], lowest: 0 },
  tree: { set: TREES, names: TREE_NAMES, size: [160, 120], lowest: 0 },
  house: { set: HOUSES, names: HOUSE_NAMES, size: [160, 120], wide: 480, lowest: 0 },
  heliport: { set: HELIPORT, name: "Heliport", size: [160, 120], wide: 480, lowest: 0 },
  airport: { set: AIRPORT, name: "City Airport", size: [480, 360], wide: 480, lowest: 0 },
};
const ROOM = 3;                      // canvas pixels left free around a model
const MAX_ZOOM = { train: 2, road: 2, car: 3, cyclist: 4, ship: 2.5, aircraft: 2.5, airport: 1, dock: 2, busstation: 2.5, truckstation: 2.5, busstop: 2.5, house: 2.5, signal: 2.5, post: 2.5, park: 2.5, tree: 2.5, rock: 2.5, fence: 2.5, gull: 5, heliport: 2.5, railstation: 2, factory: 2, power: 2, refinery: 2, rig: 2 };
const MAX_TILT = Math.PI / 2;        // straight down
const DRAG_TURN = 0.012;             // radians to a CSS pixel dragged
const KEY_TURN = Math.PI / 16;
const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const GAP = 24, MARGIN = 8;          // CSS pixels from the press, and from the screen's edges

/* Canvas pixels to a sprite pixel: as many as keep all of the model in the
 * window whichever way it turns, up to MAX_ZOOM. */
export function zoomOf(kind, type) {
  const { set, size } = KINDS[kind];
  return Math.min((size[1] / 2 - ROOM) / modelRadius(set, type), MAX_ZOOM[kind]);
}

/* The window `win`; returns { show }: show(vehicle, x, y) opens it on
 * `vehicle`, { kind, type, turn }, its kind (KINDS), its type and how far
 * it is turned on the map (turnOf() in vehicles/poses.js), pressed at (x, y) in CSS pixels; if it is open
 * already, it stays where it is. */
export function attachVehicleWindow(win) {
  if (!win) return null;
  const canvas = win.querySelector("canvas"), title = win.querySelector("h2");
  const ctx = canvas.getContext("2d");
  const statusbar = document.getElementById("statusbar");
  let image = null, kind = KINDS.train, type = 0, zoom = 1, turn = 0, tilt = MAP_TILT, held = null;

  function draw() {
    drawModel(image, kind.set, type, turn, tilt, zoom);
    ctx.putImageData(image, 0, 0);
  }
  function rotate(by, up) {
    turn = (turn + by) % (2 * Math.PI);
    tilt = clamp(tilt + up, kind.lowest, MAX_TILT);
    draw();
  }
  function close() { win.hidden = true; }
  /* On screen, above the status bar. */
  function moveTo(left, top) {
    const right = windowWidth() - win.offsetWidth - MARGIN;
    const bottom = windowHeight() - (statusbar ? statusbar.offsetHeight : 0) - win.offsetHeight - MARGIN;
    win.style.left = `${Math.round(Math.max(Math.min(left, right), MARGIN))}px`;
    win.style.top = `${Math.round(Math.max(Math.min(top, bottom), MARGIN))}px`;
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (held || e.button !== 0) return;
    held = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!held || e.pointerId !== held.id) return;
    rotate((e.clientX - held.x) * DRAG_TURN, (e.clientY - held.y) * DRAG_TURN);
    held.x = e.clientX;
    held.y = e.clientY;
  });
  function release(e) {
    if (!held || e.pointerId !== held.id) return;
    held = null;
    canvas.classList.remove("dragging");
  }
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("keydown", (e) => {
    const k = KEYS[e.key];
    if (!k || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    /* Not to the helicopter's controls too (pilot.js). */
    e.stopPropagation();
    rotate(k[0] * KEY_TURN, k[1] * KEY_TURN);
  });
  win.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close();
  });
  win.querySelector(".closebox").addEventListener("click", close);
  window.addEventListener("resize", () => { if (!win.hidden) moveTo(win.offsetLeft, win.offsetTop); });

  return {
    show(vehicle, x, y) {
      kind = KINDS[vehicle.kind];
      type = vehicle.type;
      zoom = zoomOf(vehicle.kind, type);
      turn = vehicle.turn;
      tilt = MAP_TILT;
      [canvas.width, canvas.height] = kind.size;
      canvas.style.width = kind.wide ? `${kind.wide}px` : "";
      image = ctx.createImageData(canvas.width, canvas.height);
      const name = kind.name || kind.names[type];
      title.textContent = name;
      canvas.setAttribute("aria-label", `${name}, a 3D model: the arrow keys turn it`);
      draw();
      if (win.hidden) {
        win.hidden = false;
        const fits = x + GAP + win.offsetWidth + MARGIN <= windowWidth();
        moveTo(fits ? x + GAP : x - GAP - win.offsetWidth, y - win.offsetHeight / 2);
      }
      canvas.focus({ preventScroll: true, focusVisible: false });
    },
  };
}
