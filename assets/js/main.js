/*
 * Random OpenTTD-style map drawn with OpenGFX sprites: an island with towns,
 * roads, bus and truck stops, railways, an airport, factories, a Swiss roll over the sea, trees, trucks, trains, ships, aircraft and a cat that a
 * helicopter moves about. This module, the page's only script, wires it up:
 * the analytics, the toolbar and news window (page/), then the map: it
 * loads the sprites, generates the world (world/), and starts the view
 * (render/), the vehicles (vehicles/), the extras (extras/), panning and
 * timers.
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
import { startAnalytics } from "./page/analytics.js";
import { attachNews } from "./page/news.js";
import { attachOrders } from "./page/orders.js";
import { attachPilot } from "./page/pilot.js";
import { attachToolbar } from "./page/toolbar.js";
import { keepWindows, keptWindows } from "./page/keep.js";
import { CAT_URL } from "./extras/cat.js";
import { CAT_MOVE_INTERVAL, FIRST_CAT_MOVE_DELAY } from "./vehicles/helicopter.js";
import { FIRST_FLIGHT_DELAY, FLIGHT_INTERVAL, randomBetween } from "./vehicles/aircraft.js";
import { attachHdrOption } from "./render/hdr.js";
import { attachHdrPortrait } from "./render/portrait.js";
import { attachNightButton, attachSettings, onEffectsChange } from "./page/settings.js";
import { attachMinimap } from "./page/minimap.js";
import { DragTrail, startGlide, wheelPan } from "./page/glide.js";
import { PROFILE_GPU } from "./render/profile.js";
import { MONEY_INTERVAL, TEXT_FONT } from "./extras/money.js";
import { PauseControl } from "./page/pause.js";
import { ROLL_URL, rollAtlas } from "./extras/swissroll.js";
import { MAIL_URL } from "./vehicles/trucks.js";
import { TOWN_DATA } from "./world/towndata.js";
import { Viewport } from "./render/viewport.js";
import { World } from "./world/world.js";
import { withPowerSprites } from "./world/power.js";

/* Atlases built from OpenGFX by tools/build_opengfx_atlas.py,
 * tools/build_opengfx_trees.py, tools/build_opengfx_town.py,
 * tools/build_opengfx_aircraft.py, tools/build_opengfx_trucks.py,
 * tools/build_opengfx_ships.py, tools/build_opengfx_rail.py,
 * tools/build_opengfx_airport.py, tools/build_opengfx_factory.py and
 * tools/build_opengfx_stops.py. */
var ATLAS_URL = "/assets/images/opengfx/terrain.png";
var TREES_URL = "/assets/images/opengfx/trees.png";
var TOWN_URL = "/assets/images/opengfx/town.png";
var RAIL_URL = "/assets/images/opengfx/rail.png";
var AIRPORT_URL = "/assets/images/opengfx/airport.png";
var FACTORY_URL = "/assets/images/opengfx/factory.png";
var STOPS_URL = "/assets/images/opengfx/stops.png";
var POWER_URL = "/assets/images/opengfx/power.png";
var AIRCRAFT_URL = "/assets/images/opengfx/aircraft.png";
var TRUCKS_URL = "/assets/images/opengfx/trucks.png";
/* Drawn by OpenAI's image model through tools/build_cyclists_sprite.py. */
var CYCLISTS_URL = "/assets/images/cyclists.png";
var SHIPS_URL = "/assets/images/opengfx/ships.png";
var TRAINS_URL = "/assets/images/opengfx/trains.png";
/* Drawn from a photo by tools/build_cat_sprite.py. */
var CAT_SPRITE_URL = "/assets/images/cat.png";
var HELICOPTER_URL = "/assets/images/opengfx/helicopter.png";

function randomSeed() {
  return (Math.random() * 4294967296) >>> 0;
}

function seedFromUrl() {
  var m = /[?&]seed=(\d+)/.exec(window.location.search);
  if (m) return parseInt(m[1], 10) >>> 0;
  return randomSeed();
}

/* The toolbar's map button opens the page on a new random seed, so every
 * map has its own link and Back returns to the one before. */
function attachNewMap(button) {
  if (!button) return;
  button.addEventListener("click", function () {
    /* The windows as they are, not as on a first visit (keep.js). */
    var manager = document.getElementById("holster"), minimap = document.getElementById("minimap");
    keepWindows({ manager: !!manager && !manager.hidden, minimap: !!minimap && !minimap.hidden });
    var params = new URLSearchParams(window.location.search);
    params.set("seed", String(randomSeed()));
    window.location.assign("?" + params.toString());
  });
}

/* Dragging the map: IDLE until the primary button or a finger goes down,
 * then DRAGGING with that pointer until it is released or cancelled. Other
 * pointers are ignored while dragging. A press that barely moves is a
 * click: on the cat it opens CAT_URL, on the mail truck or its sign MAIL_URL,
 * around the Swiss roll ROLL_URL; hovering there unrolls it,
 * on the airport it shows or hides its approach chart (aircraft.js), and on
 * the helicopter it hands the visitor its controls (pilot.js) and a town
 * asks for the cat (orders.js).
 * Pressing and dragging also push the clouds away (waterMethods.pushClouds()). */
var DRAG_IDLE = "idle", DRAG_DRAGGING = "dragging";
var CLICK_SLOP = 4;                // CSS pixels a click may wander
function attachPanning(canvas, view, pilot, orders) {
  var drag = { state: DRAG_IDLE, id: null, x: 0, y: 0, moved: 0 };
  /* A flick glides on after the pointer lets go (glide.js), but not with reduced motion. */
  var trail = new DragTrail(), glide = null;
  var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function linkAt(e) {
    var dpr = window.devicePixelRatio || 1, x = e.clientX * dpr, y = e.clientY * dpr;
    return view.hitsCat(x, y) ? CAT_URL : view.hitsMailTruck(x, y) ? MAIL_URL : view.hitsRoll(x, y) ? ROLL_URL : null;
  }
  function onRoll(e) {
    var dpr = window.devicePixelRatio || 1;
    return view.hitsRoll(e.clientX * dpr, e.clientY * dpr);
  }
  canvas.addEventListener("pointerleave", function () { view.hoverRoll(false); });
  function onHelicopter(e) {
    var dpr = window.devicePixelRatio || 1;
    return view.hitsHelicopter(e.clientX * dpr, e.clientY * dpr);
  }
  function onAirport(e) {
    var dpr = window.devicePixelRatio || 1;
    return view.hitsAirport(e.clientX * dpr, e.clientY * dpr);
  }
  canvas.addEventListener("pointerdown", function (e) {
    view.touched();
    if (drag.state !== DRAG_IDLE || e.button !== 0) return;
    /* A touch catches the map as it glides. */
    if (glide) glide.stop();
    glide = null;
    trail = new DragTrail();
    trail.add(e.timeStamp, e.clientX, e.clientY);
    drag = { state: DRAG_DRAGGING, id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add("dragging");
    view.pushClouds(e.clientX, e.clientY);
  });
  canvas.addEventListener("pointermove", function (e) {
    view.touched();
    if (drag.state !== DRAG_DRAGGING) {
      canvas.classList.toggle("on-link", linkAt(e) !== null || onAirport(e) || (onHelicopter(e) && !view.piloting()));
      if (e.pointerType === "mouse") view.hoverRoll(onRoll(e));
      return;
    }
    if (e.pointerId !== drag.id) return;
    drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
    view.pan(e.clientX - drag.x, e.clientY - drag.y);
    trail.add(e.timeStamp, e.clientX, e.clientY);
    view.pushClouds(e.clientX, e.clientY);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  function end(e) {
    if (drag.state !== DRAG_DRAGGING || e.pointerId !== drag.id) return;
    var click = e.type === "pointerup" && drag.moved <= CLICK_SLOP;
    var flick = !click && !still && e.type === "pointerup" ? trail.flick(e.timeStamp) : null;
    if (flick) glide = startGlide(flick, function (dx, dy) { view.pan(dx, dy); });
    drag = { state: DRAG_IDLE, id: null, x: 0, y: 0, moved: 0 };
    canvas.classList.remove("dragging");
    view.releaseClouds();
    /* The helicopter flies over everything, the cat on its rope too. */
    var flying = click && pilot && !view.piloting() && onHelicopter(e);
    var link = click && !flying ? linkAt(e) : null;
    if (flying && view.takeHelicopter()) {
      pilot.show();
      if (orders) orders.show();
    }
    else if (link) window.location.assign(link);
    else if (click && onAirport(e)) view.toggleApproachChart();
  }
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  /* Two fingers on a trackpad, or a mouse wheel, scroll the map as a page
   * scrolls, anywhere on the page, over a window too, so the page itself
   * never scrolls off the map (but what scrolls on its own, a long menu,
   * does); a pinch (a wheel with ctrlKey) would zoom the page, so it is
   * cancelled, as preventZoom() cancels Safari's. */
  window.addEventListener("wheel", function (e) {
    if (scrollsItself(e.target, e.deltaX, e.deltaY)) return;
    e.preventDefault();
    if (e.ctrlKey) return;
    if (glide) glide.stop();
    glide = null;
    view.touched();
    var d = wheelPan(e.deltaX, e.deltaY, e.deltaMode, window.innerHeight);
    view.pan(d[0], d[1]);
  }, { passive: false });
}

/* Whether element el, or one it is in, short of the page, would scroll
 * itself by (dx, dy): it can scroll that way and is not at its end. */
function scrollsItself(el, dx, dy) {
  for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.nodeType !== 1) continue;
    var style = window.getComputedStyle(el);
    var y = /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
    var x = /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
    if (y && ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight))) return true;
    if (x && ((dx < 0 && el.scrollLeft > 0) || (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth))) return true;
  }
  return false;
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

/* Startup: LOADING while the sprite sheets download, then
 * the world is generated once and the page RUNNING. If any of them fails,
 * the page stays on its black background. */
function start() {
  startAnalytics();
  /* After the new map button, the windows as they were (keep.js). */
  var kept = keptWindows();
  attachToolbar(kept);
  var news = attachNews(kept);
  attachHdrPortrait(document.querySelector("#bio .manager img"));
  preventZoom();
  attachNewMap(document.getElementById("new-map-button"));
  attachHdrOption(document.getElementById("settings-menu"));
  attachSettings(document.getElementById("settings-menu"));
  attachNightButton(document.getElementById("night-button"));
  var canvas = document.getElementById("terrain");
  if (!canvas || !canvas.getContext) return;
  var pause = new PauseControl(document.getElementById("pause-button"));
  Promise.all([
    loadImage(ATLAS_URL), loadImage(TREES_URL), loadImage(TOWN_URL), loadImage(RAIL_URL), loadImage(AIRPORT_URL), loadImage(FACTORY_URL), loadImage(STOPS_URL), loadImage(POWER_URL),
  ]).then(function (loaded) {
    /* The power stations' sprites go below the factories' (power.js). */
    var power = loaded.pop();
    loaded[5] = withPowerSprites(loaded[5], power);
    /* In ATLAS_* order: the roll's goes between the airport's and the factories'. */
    loaded.splice(5, 0, rollAtlas());
    var view = new Viewport(canvas, new World(seedFromUrl(), TOWN_DATA), loaded, pause);
    view.resize();
    /* ?at=X,Y centres the view on tile X, Y (as tools/check_hdr.py --at). */
    var at = /[?&]at=(\d+),(\d+)/.exec(window.location.search);
    if (at) view.centreOn([+at[1], +at[2]]);
    if (!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      view.attachWater(loaded[0]);
      /* ?profile=1 or sync times the WebGL renderer only, ?profile=frames
       * whichever draws (see profile.js). */
      if (!PROFILE_GPU) view.attachGpuWater();
    }
    /* Trees may be hidden with reduced motion too, so the ground is drawn again on any change. */
    onEffectsChange(function () {
      view.groundDirty = true;
      view.requestFrame();
    });
    var holster = document.getElementById("holster");
    var statusbar = document.getElementById("statusbar");
    var top = holster ? holster.getBoundingClientRect().bottom : 0;
    var bottom = statusbar ? statusbar.getBoundingClientRect().top : Infinity;
    if (holster) view.showStartBelow(top, bottom);
    window.addEventListener("resize", function () { view.resize(); });
    var orders = attachOrders(news, document.getElementById("courier-arrow"), document.getElementById("statusbar-money"), view);
    var pilot = attachPilot(document.getElementById("pilot"), view, orders && orders.hide);
    attachPanning(canvas, view, pilot, orders);
    startFlights(view);
    startMoney(view);
    startTownNames(view);
    startTrucks(view);
    startShips(view);
    startTrains(view);
    startCat(view, top, bottom);
    attachMinimap(document.getElementById("minimap"), document.getElementById("map-button"), view, !!kept && kept.minimap);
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

/* The town names are drawn in TEXT_FONT, so wait for it; they show
 * with reduced motion too. */
function startTownNames(view) {
  function run() { view.attachTownNames(); }
  if (document.fonts && document.fonts.load) document.fonts.load(TEXT_FONT).then(run, run);
  else run();
}

/* The mail truck's sign is drawn in TEXT_FONT, so wait for it too. */
function startTrucks(view) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var font = document.fonts && document.fonts.load ? document.fonts.load(TEXT_FONT).catch(function () {}) : null;
  /* The trucks go out without the cyclists if their sprite fails to load. */
  var cyclists = loadImage(CYCLISTS_URL).catch(function () { return null; });
  Promise.all([loadImage(TRUCKS_URL), cyclists, font]).then(function (loaded) { view.attachTrucks(loaded[0], loaded[1]); });
}

function startTrains(view) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var sprites = new Image();
  sprites.onload = function () { view.attachTrains(sprites); };
  sprites.src = TRAINS_URL;
}

function startShips(view) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var sprites = new Image();
  sprites.onload = function () { view.attachShips(sprites); };
  sprites.src = SHIPS_URL;
}

/* The cat sits still, so it shows with reduced motion too; only then
 * does the helicopter never come for it. It sits below the manager
 * window, or anywhere above the status bar once that is closed. */
function startCat(view, top, bottom) {
  var sprite = new Image();
  sprite.onload = function () {
    view.attachCat(sprite, top, bottom);
    document.addEventListener("managerchange", function (e) {
      var holster = document.getElementById("holster");
      view.setCatView(e.detail.open && holster ? holster.getBoundingClientRect().bottom : 0, bottom);
    });
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var helicopter = new Image();
    helicopter.onload = function () {
      view.attachHelicopter(helicopter);
      /* Later visits: if the helicopter is still busy with the last one,
       * try again every FIRST_CAT_MOVE_DELAY. */
      function next(delay) {
        window.setTimeout(function () {
          if (view.canSpawn() && view.launchHelicopter(false)) next(randomBetween(CAT_MOVE_INTERVAL));
          else next(FIRST_CAT_MOVE_DELAY);
        }, delay);
      }
      /* The first visit comes as soon as the page is in view and the cat
       * has a spot (on a phone, maybe only once the manager window is closed). */
      function first() {
        window.setTimeout(function () {
          if (!view.canSpawn() || !view.launchHelicopter(true)) return first();
          next(randomBetween(CAT_MOVE_INTERVAL));
        }, FIRST_CAT_MOVE_DELAY);
      }
      first();
    };
    helicopter.src = HELICOPTER_URL;
  };
  sprite.src = CAT_SPRITE_URL;
}

/* Send an aircraft to land at the airport every now and then. */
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
