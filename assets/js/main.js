/*
 * Random OpenTTD-style map drawn with OpenGFX sprites: an island with towns,
 * roads, trees, trucks, ships and aircraft. This module wires up the page: it loads
 * the sprites, generates the world, and starts the view, panning and timers.
 *
 * The generator and drawing rules are ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD): src/tgp.cpp, src/heightmap.cpp,
 * src/tile_map.cpp, src/landscape.cpp, src/clear_cmd.cpp, src/water_cmd.cpp,
 * src/tree_cmd.cpp, src/town_cmd.cpp and src/road_cmd.cpp.
 * Sprites come from OpenGFX (https://github.com/OpenTTD/OpenGFX).
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { FIRST_FLIGHT_DELAY, FLIGHT_INTERVAL, randomBetween } from "./aircraft.js";
import { MONEY_INTERVAL, TEXT_FONT } from "./money.js";
import { PauseControl } from "./pause.js";
import { Viewport } from "./viewport.js";
import { World } from "./world.js";

/* Atlases built from OpenGFX by tools/build_opengfx_atlas.py,
 * tools/build_opengfx_trees.py, tools/build_opengfx_town.py,
 * tools/build_opengfx_aircraft.py, tools/build_opengfx_trucks.py and
 * tools/build_opengfx_ships.py. */
var ATLAS_URL = "/assets/images/opengfx/terrain.png";
var TREES_URL = "/assets/images/opengfx/trees.png";
var TOWN_URL = "/assets/images/opengfx/town.png";
var TOWN_DATA_URL = "/assets/images/opengfx/town.json";
var AIRCRAFT_URL = "/assets/images/opengfx/aircraft.png";
var TRUCKS_URL = "/assets/images/opengfx/trucks.png";
var SHIPS_URL = "/assets/images/opengfx/ships.png";

function seedFromUrl() {
  var m = /[?&]seed=(\d+)/.exec(window.location.search);
  if (m) return parseInt(m[1], 10) >>> 0;
  return (Math.random() * 4294967296) >>> 0;
}

/* Dragging the map: IDLE until the primary button or a finger goes down,
 * then DRAGGING with that pointer until it is released or cancelled. Other
 * pointers are ignored while dragging. */
var DRAG_IDLE = "idle", DRAG_DRAGGING = "dragging";
function attachPanning(canvas, view) {
  var drag = { state: DRAG_IDLE, id: null, x: 0, y: 0 };
  canvas.addEventListener("pointerdown", function (e) {
    if (drag.state !== DRAG_IDLE || e.button !== 0) return;
    drag = { state: DRAG_DRAGGING, id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", function (e) {
    if (drag.state !== DRAG_DRAGGING || e.pointerId !== drag.id) return;
    view.pan(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  function end(e) {
    if (drag.state !== DRAG_DRAGGING || e.pointerId !== drag.id) return;
    drag = { state: DRAG_IDLE, id: null, x: 0, y: 0 };
    canvas.classList.remove("dragging");
  }
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
}

/* iOS Safari ignores user-scalable=no in the viewport meta tag; cancel its
 * pinch gestures so the page cannot be zoomed. */
function preventZoom() {
  ["gesturestart", "gesturechange", "gestureend"].forEach(function (type) {
    document.addEventListener(type, function (e) { e.preventDefault(); }, { passive: false });
  });
}

function loadImage(url) {
  return new Promise(function (resolve, reject) {
    var img = new Image();
    img.onload = function () { resolve(img); };
    img.onerror = reject;
    img.src = url;
  });
}

/* Startup: LOADING while the sprite sheets and town tables download, then
 * the world is generated once and the page RUNNING. If any of them fails,
 * the page stays on its black background. */
function start() {
  preventZoom();
  var canvas = document.getElementById("terrain");
  if (!canvas || !canvas.getContext) return;
  var pause = new PauseControl(document.getElementById("pause-button"));
  Promise.all([
    loadImage(ATLAS_URL), loadImage(TREES_URL), loadImage(TOWN_URL),
    fetch(TOWN_DATA_URL).then(function (r) { return r.json(); }),
  ]).then(function (loaded) {
    var view = new Viewport(canvas, new World(seedFromUrl(), loaded[3]), loaded.slice(0, 3), pause);
    view.resize();
    var holster = document.getElementById("holster");
    var statusbar = document.getElementById("statusbar");
    if (holster) view.showStartBelow(holster.getBoundingClientRect().bottom, statusbar ? statusbar.getBoundingClientRect().top : Infinity);
    window.addEventListener("resize", function () { view.resize(); });
    attachPanning(canvas, view);
    startFlights(view);
    startMoney(view);
    startTrucks(view);
    startShips(view);
  });
}

/* Show a CPM and a GMV every second while the page is visible and running. */
function startMoney(view) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  function run() {
    window.setInterval(function () {
      if (view.canSpawn()) view.showMoney();
    }, MONEY_INTERVAL);
  }
  if (document.fonts && document.fonts.load) document.fonts.load(TEXT_FONT).then(run, run);
  else run();
}

function startTrucks(view) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var sprites = new Image();
  sprites.onload = function () { view.attachTrucks(sprites); };
  sprites.src = TRUCKS_URL;
}

function startShips(view) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var sprites = new Image();
  sprites.onload = function () { view.attachShips(sprites); };
  sprites.src = SHIPS_URL;
}

/* Send an aircraft across the screen every now and then. */
function startFlights(view) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var planes = new Image();
  planes.onload = function () {
    view.attachAircraft(planes);
    function next(delay) {
      window.setTimeout(function () {
        if (view.canSpawn()) view.launchAircraft();
        next(randomBetween(FLIGHT_INTERVAL));
      }, delay);
    }
    next(randomBetween(FIRST_FLIGHT_DELAY));
  };
  planes.src = AIRCRAFT_URL;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start);
} else {
  start();
}
