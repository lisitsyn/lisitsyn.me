/*
 * Random OpenTTD-style map drawn with OpenGFX sprites: an island with towns,
 * roads, bus and truck stops, railways, an airport, factories, a Swiss roll over the sea, trees, trucks, trains, ships, aircraft, seagulls and a cat that a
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
import { attachAdvanced, sameMapQuery } from "./page/advanced.js";
import { startAnalytics } from "./page/analytics.js";
import { attachDiagnostics } from "./page/diagnostics.js";
import { attachNews } from "./page/news.js";
import { attachOrders } from "./page/orders.js";
import { attachPilot } from "./page/pilot.js";
import { eachInTurn, nextTask } from "./page/tasks.js";
import { watchForProblems } from "./page/problems.js";
import { attachToolbar } from "./page/toolbar.js";
import { PinchTrail, attachZoom } from "./page/zoomtools.js";
import { attachVehicleWindow } from "./page/vehiclewindow.js";
import { keepWindows, keptWindows } from "./page/keep.js";
import { CAT_URL } from "./extras/cat.js";
import { CAT_MOVE_INTERVAL, FIRST_CAT_MOVE_DELAY } from "./vehicles/helicopter.js";
import { randomBetween } from "./vehicles/aircraft.js";
import { attachHdrOption } from "./render/hdr.js";
import { CAT_IMAGE } from "./extras/cat.js";
import { attachHdrPortrait } from "./render/portrait.js";
import { DRAW_GPU, MODE_WIREFRAME, attachSettings, isOn, onEffectsChange } from "./page/settings.js";
import { attachMinimap } from "./page/minimap.js";
import { followTheSun } from "./page/daylight.js";
import { attachClock } from "./page/clock.js";
import { DragTrail, startGlide, wheelPan } from "./page/glide.js";
import { PROFILE_GPU } from "./render/profile.js";
import { MONEY_INTERVAL, TEXT_FONT } from "./extras/money.js";
import { groundAt, tileOf } from "./page/report.js";
import { PauseControl } from "./page/pause.js";
import { ROLL_URL, rollAtlas } from "./extras/swissroll.js";
import { HELICOPTER, facingOf, turnOf } from "./vehicles/poses.js";
import { MAIL_URL, roadModel } from "./vehicles/trucks.js";
import { TOWN_DATA } from "./world/towndata.js";
import { airportAtlas } from "./render/airport.js";
import { withDockModels } from "./render/docks.js";
import { withHeliportModel } from "./render/heliport.js";
import { withHouseModels } from "./render/houses.js";
import { grassOf, railAtlas, withFields, withGrounds, withRoads } from "./render/ways.js";
import { AIRPORT_GROUNDS, PLOTS, STOP_GROUNDS, WORKS_GROUNDS } from "./render/grounds.js";
import { sheetFor } from "./render/cells.js";
import { DOCK_CELLS } from "./world/ports.js";
import { STOP_CELLS } from "./world/stops.js";
import { withPosts } from "./render/posts.js";
import { withFences } from "./render/fences.js";
import { meshVertices } from "./render/meshes.js";
import { stampSteps } from "./render/stands.js";
import { setWireframe } from "./render/model.js";
import { withRocks } from "./render/rocks.js";
import { withSignalModels } from "./render/signals.js";
import { withStationModels, withStopModels } from "./render/stations.js";
import { treeCanvas } from "./render/trees.js";
import { WORKS_CELLS, withWorksModels } from "./render/works.js";
import { Viewport } from "./render/viewport.js";
import { turnCamera } from "./world/camera.js";
import { earlyWorld } from "./world/early.js";
import { tileSprites } from "./world/tiles.js";
import { terrainAtlas } from "./world/fields.js";
import { goTo, pageQuery, pixelRatio, prefersReducedMotion, windowHeight } from "./page/browser.js";

/* Atlases built from OpenGFX by tools/build_opengfx_atlas.py,
 * tools/build_opengfx_town.py, tools/build_opengfx_airport.py,
 * tools/build_opengfx_factory.py and tools/build_opengfx_stops.py. */
const ATLAS_URL = "/assets/images/opengfx/terrain.png";

setWireframe(isOn(MODE_WIREFRAME));

function randomSeed() {
  return (Math.random() * 4294967296) >>> 0;
}

function seedFromUrl() {
  const m = /[?&]seed=(\d+)/.exec(pageQuery());
  if (m) return parseInt(m[1], 10) >>> 0;
  return randomSeed();
}

/* For the next load, the windows as they are, not as on a first visit (keep.js). */
function keepOpenWindows() {
  const isOpen = (id) => document.getElementById(id)?.hidden === false;
  keepWindows({ manager: isOpen("holster"), minimap: isOpen("minimap"), diagnostics: isOpen("diagnostics"), advanced: isOpen("advanced") });
}

/* The toolbar's map button opens the page on a new random seed, so every
 * map has its own link and Back returns to the one before. */
function attachNewMap(button) {
  if (!button) return;
  button.addEventListener("click", () => {
    keepOpenWindows();
    const params = new URLSearchParams(pageQuery());
    params.set("seed", String(randomSeed()));
    /* A place on the old map is nowhere in particular on the new one. */
    params.delete("at");
    goTo(`?${params.toString()}`);
  });
}

/* Dragging the map: IDLE until the primary button or a finger goes down,
 * then DRAGGING with that pointer until it is released or cancelled. Other
 * pointers are ignored while dragging. A press that barely moves is a
 * click: on the cat it opens CAT_URL, on the mail truck or its sign MAIL_URL,
 * around the Swiss roll ROLL_URL; hovering there unrolls it,
 * on the airport's ground it shows or hides its approach chart
 * (aircraft.js), on a dock or an oil rig the sea lanes from it, each of whose names shows the dock
 * it goes to (sealanes.js), and on the helicopter it hands the visitor its controls
 * (pilot.js) and a town asks for the cat (orders.js). On a train's car, a
 * truck, a bus, a cyclist, a ship, an aircraft, the helicopter to the oil
 * rigs or a building of the airport, a factory, a power station or an oil
 * refinery it shows that vehicle, or the whole of the place
 * (vehiclewindow.js), found as the press begins, as they move on.
 * Pressing and dragging also push the clouds away (waterMethods.pushClouds()). */
const DRAG_IDLE = "idle", DRAG_DRAGGING = "dragging";
const CLICK_SLOP = 4;                // CSS pixels a click may wander
function attachPanning(canvas, view, pilot, orders, vehicleWindow) {
  let drag = { state: DRAG_IDLE, id: null, x: 0, y: 0, moved: 0, vehicle: null };
  /* A flick glides on after the pointer lets go (glide.js), but not with reduced motion. */
  let trail = new DragTrail(), glide = null;
  /* Two fingers on the map, or a trackpad, spread or pinched, zoom it (zoomtools.js) instead. */
  const pinch = new PinchTrail((by, x, y) => { zoomAt(view, by, x, y); });
  const still = prefersReducedMotion();
  function pixelAt(e) {
    const dpr = pixelRatio();
    return view.onNearestCopy(e.clientX * dpr, e.clientY * dpr);
  }
  function linkAt(e) {
    const [x, y] = pixelAt(e);
    return view.hitsCat(x, y) ? CAT_URL : view.hitsMailTruck(x, y) ? MAIL_URL : view.hitsRoll(x, y) ? ROLL_URL : null;
  }
  function harbourAt(x, y) {
    const dock = view.dockAt(x, y);
    return dock && { ...dock, dock: view.dockUnder(x, y) };
  }
  function onRoll(e) {
    return view.hitsRoll(...pixelAt(e));
  }
  canvas.addEventListener("pointerleave", () => { view.hoverRoll(false); });
  function onHelicopter(e) {
    return view.hitsHelicopter(...pixelAt(e));
  }
  function onAirport(e) {
    return view.hitsAirport(...pixelAt(e));
  }
  /* The vehicle, the airport, the works, the dock or the station pressed; `above` if it flies over what else is there. */
  function vehicleAt(e) {
    if (!vehicleWindow) return null;
    const [x, y] = pixelAt(e);
    const gull = view.gullAt(x, y);
    if (gull) return { ...gull, above: true };
    const plane = view.aircraftAt(x, y);
    if (plane) return { kind: "aircraft", type: plane.type, turn: facingOf(plane), above: true };
    if (view.hitsShuttle(x, y)) return { kind: "aircraft", type: HELICOPTER, turn: facingOf(view.shuttle), above: true };
    const car = view.carAt(x, y);
    if (car) return { kind: "train", type: car.type, turn: turnOf(car.way), above: false };
    const truck = view.truckAt(x, y), rider = !truck && view.riderAt(x, y);
    if (rider) return { kind: "cyclist", type: rider.type, turn: rider.facing, above: false };
    const k = truck || view.shipOn(x, y);
    if (k) return { ...(truck ? roadModel(k) : { kind: "ship", type: k.type }), turn: facingOf(k), above: false };
    if (view.hitsAirportBuilding(x, y)) return { kind: "airport", type: 0, turn: 0, above: false };
    const signal = view.signalAt(x, y);
    if (signal) return { ...signal, above: false };
    const post = view.postAt(x, y);
    if (post) return { ...post, turn: 0, above: false };
    const works = view.worksAt(x, y) || harbourAt(x, y) || view.stationAt(x, y) || view.heliportAt(x, y) || view.houseAt(x, y);
    if (works) return { ...works, turn: 0, above: false };
    const plant = view.treeAt(x, y) || view.rockAt(x, y) || view.fenceAt(x, y);
    return plant && { ...plant, above: false };
  }
  canvas.addEventListener("pointerdown", (e) => {
    view.touched();
    pinch.down(e);
    if (drag.state !== DRAG_IDLE || e.button !== 0) return;
    /* A touch catches the map as it glides. */
    if (glide) glide.stop();
    glide = null;
    trail = new DragTrail();
    trail.add(e.timeStamp, e.clientX, e.clientY);
    drag = { state: DRAG_DRAGGING, id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, vehicle: vehicleAt(e) };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add("dragging");
    view.pushClouds(e.clientX, e.clientY);
  });
  canvas.addEventListener("pointermove", (e) => {
    view.touched();
    if (drag.state !== DRAG_DRAGGING) {
      canvas.classList.toggle("on-link", linkAt(e) !== null || view.laneNamed(...pixelAt(e)) !== null || vehicleAt(e) !== null || onAirport(e) || (onHelicopter(e) && !view.piloting()));
      if (e.pointerType === "mouse") view.hoverRoll(onRoll(e));
      return;
    }
    if (pinch.move(e)) {
      /* Not a click, nor a flick, when the fingers lift. */
      drag.moved = Infinity;
      trail = new DragTrail();
      drag.x = drag.id === e.pointerId ? e.clientX : drag.x;
      drag.y = drag.id === e.pointerId ? e.clientY : drag.y;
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
    pinch.up(e);
    if (drag.state !== DRAG_DRAGGING || e.pointerId !== drag.id) return;
    const click = e.type === "pointerup" && drag.moved <= CLICK_SLOP;
    const vehicle = click ? drag.vehicle : null;
    const flick = !click && !still && e.type === "pointerup" ? trail.flick(e.timeStamp) : null;
    if (flick) glide = startGlide(flick, (dx, dy) => { view.pan(dx, dy); });
    drag = { state: DRAG_IDLE, id: null, x: 0, y: 0, moved: 0, vehicle: null };
    canvas.classList.remove("dragging");
    view.releaseClouds();
    /* The helicopter flies over everything, the cat on its rope too. */
    const flying = click && pilot && !view.piloting() && onHelicopter(e);
    const link = click && !flying && !vehicle?.above ? linkAt(e) : null, lane = click && !vehicle?.above && view.laneNamed(...pixelAt(e));
    if (flying && view.takeHelicopter()) {
      pilot.show();
      if (orders) orders.show();
    }
    else if (link) goTo(link);
    else if (lane) view.sailTo(lane);
    else if (vehicle && !(vehicle.dock && view.toggleSeaLanes(vehicle.dock))) vehicleWindow.show(vehicle, e.clientX, e.clientY);
    else if (click && onAirport(e)) view.toggleAirways();
  }
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  /* Two fingers on a trackpad, or a mouse wheel, scroll the map as a page
   * scrolls, anywhere on the page, over a window too, so the page itself
   * never scrolls off the map (but what scrolls on its own, a long menu,
   * does); a pinch (a wheel with ctrlKey) zooms the map instead of the page,
   * as Safari's own pinch gestures do. */
  window.addEventListener("wheel", (e) => {
    if (scrollsItself(e.target, e.deltaX, e.deltaY)) return;
    e.preventDefault();
    if (e.ctrlKey) {
      pinch.wheel(e);
      return;
    }
    if (glide) glide.stop();
    glide = null;
    view.touched();
    const d = wheelPan(e.deltaX, e.deltaY, e.deltaMode, windowHeight());
    view.pan(d[0], d[1]);
  }, { passive: false });
  ["gesturestart", "gesturechange"].forEach((type) => {
    document.addEventListener(type, (e) => { pinch.gesture(e); });
  });
}

/* Zoom `view` `by` steps out, what is at (x, y) in CSS pixels staying there. */
function zoomAt(view, by, x, y) {
  const dpr = pixelRatio();
  view.touched();
  view.zoomBy(by, [x * dpr, y * dpr]);
}

/* Whether element el, or one it is in, short of the page, would scroll
 * itself by (dx, dy): it can scroll that way and is not at its end. */
function scrollsItself(el, dx, dy) {
  for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.nodeType !== 1) continue;
    const style = window.getComputedStyle(el);
    const y = /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
    const x = /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
    if (y && ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight))) return true;
    if (x && ((dx < 0 && el.scrollLeft > 0) || (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth))) return true;
  }
  return false;
}

/* A pinch does not zoom the page, whose map fills the screen: touch-action
 * in css/main.css says so, and for Safari its pinch gestures are cancelled. */
function preventZoom() {
  ["gesturestart", "gesturechange", "gestureend"].forEach((type) => {
    document.addEventListener(type, (e) => { e.preventDefault(); }, { passive: false });
  });
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = function () { resolve(img); };
    img.onerror = reject;
    img.src = url;
  });
}

/* Whether to try and draw with the GPU: not with reduced motion, nor where
 * ?gpu=0 or the advanced window (DRAW_GPU) says so. */
function drawsWithGpu() { return !prefersReducedMotion() && isOn(DRAW_GPU); }

/* A promise of the atlases (ATLAS_*) that are the same for every world, drawn
 * from `terrain`, the sprite sheet, a task at a time: the land's still
 * without its fields; and the grass to draw the rest of them on. */
async function sheetsOf(terrain) {
  const grass = grassOf(terrain);
  const [land, town, airport, roll, works, stops] = await eachInTurn([
    () => withFences(withRocks(terrainAtlas(terrain))),
    () => withHouseModels(withGrounds(withRoads(sheetFor(TOWN_DATA.sprites), grass, TOWN_DATA), PLOTS, grass)),
    () => withHeliportModel(withGrounds(airportAtlas(), AIRPORT_GROUNDS, grass)),
    rollAtlas,
    () => withWorksModels(withGrounds(sheetFor([...WORKS_CELLS, ...WORKS_GROUNDS].map((c) => c.cell || c[0])), WORKS_GROUNDS, grass)),
    () => withStopModels(withDockModels(withGrounds(sheetFor([...Object.values(STOP_CELLS), ...DOCK_CELLS, ...STOP_GROUNDS.map(([cell]) => cell)]), STOP_GROUNDS, grass))),
  ]);
  return { grass, land, town, airport, roll, works, stops };
}

/* The news when the browser's graphics fail, which goes for every page in it until it is started again. */
const GRAPHICS_LOST = ["Power cut at the graphics works!", "Your browser's graphics have stopped, so the map is plainer. Reload the page or, if that does not help, restart the browser."];

/* Startup: LOADING while the sprite sheet downloads and the world is
 * generated (world/early.js), then the page RUNNING. If any of them fails,
 * the page stays on its black background. It goes a task at a time
 * (nextTask()), so none of them holds the page up for long. */
async function start() {
  watchForProblems();
  const loadTag = startAnalytics();
  /* After the new map button, the windows as they were (keep.js). */
  const kept = keptWindows();
  attachToolbar(kept);
  await nextTask();
  attachClock(document.getElementById("statusbar-date"), document.getElementById("clock"));
  const news = attachNews(kept);
  const dropHdrPortrait = attachHdrPortrait(document.querySelector("#bio .manager img"));
  preventZoom();
  attachNewMap(document.getElementById("new-map-button"));
  attachHdrOption(document.getElementById("settings-menu"));
  /* Begun by the script at the top of index.html, which picked the seed. */
  const early = window.earlyWorld || { seed: seedFromUrl(), made: null };
  let shown = null;
  function loadAgain() {
    keepOpenWindows();
    goTo(sameMapQuery(pageQuery(), early.seed, shown && tileOf(groundAt(shown, shown.canvas.width / 2, shown.canvas.height / 2))));
  }
  const menu = document.getElementById("settings-menu");
  attachSettings(menu, attachAdvanced(document.getElementById("advanced"), menu, loadAgain, !!kept?.advanced));
  followTheSun();
  const canvas = document.getElementById("terrain");
  if (!canvas || !canvas.getContext) return;
  const pause = new PauseControl(document.getElementById("pause-button"));
  const image = loadImage(ATLAS_URL);
  const diagnostics = attachDiagnostics(document.getElementById("diagnostics"), document.getElementById("diagnostics-button"), !!kept?.diagnostics);
  diagnostics.know({ seed: early.seed });
  /* What needs no world is drawn while the worker is still making it. */
  const sheets = image.then(sheetsOf);
  if (drawsWithGpu()) sheets.then(() => eachInTurn([meshVertices, ...stampSteps()]));
  Promise.all([sheets, earlyWorld(early.made, early.seed, TOWN_DATA, sheets)]).then(async ([{ grass, land, town, airport, roll, works, stops }, { world, software }]) => {
    const trees = await treeCanvas(isOn(MODE_WIREFRAME) ? null : early.trees);
    const [, rail] = await eachInTurn([() => withFields(land, world, grass), () => withPosts(withSignalModels(withStationModels(railAtlas(grass, world))))]);
    await nextTask();
    /* ?turn=54 turns the map that many degrees to the left under
     * the viewer. It is made unturned, its sprites too, for what stands where (Viewport). */
    const turned = drawsWithGpu() && !software && /[?&]turn=(-?\d+(?:\.\d+)?)(&|$)/.exec(pageQuery());
    if (turned && turned[1] % 360) {
      world.tiles = world.tiles || tileSprites(world);
      turnCamera(turned[1] * Math.PI / 180);
    }
    /* In ATLAS_* order. */
    const view = new Viewport(canvas, world, [land, trees, town, rail, airport, roll, works, stops], pause);
    view.onShown = loadTag;
    view.onGraphicsLost = () => {
      dropHdrPortrait();
      news?.show(...GRAPHICS_LOST);
    };
    /* Before the first frame, which resize() asks for. Without a GPU the
     * map is drawn as it is with reduced motion, but moving. */
    if (drawsWithGpu() && !software) await view.attachWater(land);
    shown = view;
    view.resize();
    /* ?at=X,Y centres the view on tile X, Y (as tools/check_hdr.py --at). */
    const at = /[?&]at=(\d+),(\d+)/.exec(pageQuery());
    if (at) view.centreOn([+at[1], +at[2]]);
    /* ?profile=1 or sync times the WebGL renderer only, ?profile=frames
     * whichever draws (see profile.js). */
    if (drawsWithGpu() && !software && !PROFILE_GPU) view.attachGpuWater();
    diagnostics.know({ software });
    diagnostics.watch(view);
    /* Trees may be hidden with reduced motion too, so the ground is drawn again on any change. */
    onEffectsChange(() => {
      view.redrawGround();
    });
    const holster = document.getElementById("holster");
    const statusbar = document.getElementById("statusbar");
    const top = holster ? holster.getBoundingClientRect().bottom : 0;
    const bottom = statusbar ? statusbar.getBoundingClientRect().top : Infinity;
    if (holster && !at) view.showStartBelow(top, bottom);
    window.addEventListener("resize", () => {
      view.resize();
      view.fitZoom();
    });
    attachZoom(document.getElementById("zoom-in-button"), document.getElementById("zoom-out-button"), view);
    /* ?zoom=2 starts two steps out. */
    const out = /[?&]zoom=(\d)(&|$)/.exec(pageQuery());
    if (out) view.zoomBy(+out[1]);
    const orders = attachOrders(news, document.getElementById("courier-arrow"), document.getElementById("statusbar-money"), view);
    const pilot = attachPilot(document.getElementById("pilot"), view, orders && orders.hide);
    attachPanning(canvas, view, pilot, orders, attachVehicleWindow(document.getElementById("vehicle")));
    await nextTask();
    startFlights(view);
    startMoney(view);
    startTownNames(view);
    startTrucks(view);
    startShips(view);
    await nextTask();
    startTrains(view);
    await nextTask();
    if (!prefersReducedMotion()) startSeagulls(view);
    startCat(view, top, bottom);
    attachMinimap(document.getElementById("minimap"), document.getElementById("map-button"), view, !!kept && kept.minimap);
  });
}

/* Once TEXT_FONT has loaded, or failed to, a task of its own. */
function textFont() {
  return (document.fonts?.load ? document.fonts.load(TEXT_FONT) : Promise.resolve()).then(nextTask, nextTask);
}

/* Show a CPM and a GMV every second while the page is visible and running. */
function startMoney(view) {
  if (prefersReducedMotion()) return;
  function run() {
    window.setInterval(() => {
      if (view.canSpawn()) view.showMoney();
    }, MONEY_INTERVAL);
  }
  textFont().then(run);
}

/* The gulls' calls are drawn in TEXT_FONT, so they start once it has loaded. */
function startSeagulls(view) {
  view.attachSeagulls();
  function run() { view.gullsCall = true; }
  textFont().then(run);
}

/* The town names are drawn in TEXT_FONT, so wait for it; they show
 * with reduced motion too. */
function startTownNames(view) {
  function run() { view.attachTownNames(); }
  textFont().then(run);
}

/* The mail truck's sign is drawn in TEXT_FONT, so wait for it too. */
function startTrucks(view) {
  if (prefersReducedMotion()) return;
  textFont().then(() => { view.attachTrucks(); });
}

function startTrains(view) {
  if (prefersReducedMotion()) return;
  view.attachTrains();
}

function startShips(view) {
  if (prefersReducedMotion()) return;
  view.attachShips();
  view.attachLiners();
}

/* The cat sits still, so it shows with reduced motion too; only then
 * does the helicopter never come for it. It sits below the manager
 * window, or anywhere above the status bar once that is closed. */
function startCat(view, top, bottom) {
  view.setCatView(top, bottom);
  /* Without its picture, no cat. */
  loadImage(CAT_IMAGE).then((image) => { view.attachCat(image); }, () => {});
  document.addEventListener("managerchange", (e) => {
    const holster = document.getElementById("holster");
    view.setCatView(e.detail.open && holster ? holster.getBoundingClientRect().bottom : 0, bottom);
  });
  if (prefersReducedMotion()) return;
  view.attachShuttle();
  /* Later visits: if the helicopter is still busy with the last one,
   * try again every FIRST_CAT_MOVE_DELAY. */
  function next(delay) {
    window.setTimeout(() => {
      if (view.canSpawn() && view.launchHelicopter(false)) next(randomBetween(CAT_MOVE_INTERVAL));
      else next(FIRST_CAT_MOVE_DELAY);
    }, delay);
  }
  /* The first visit comes as soon as the page is in view and the cat
   * has a spot (on a phone, maybe only once the manager window is closed). */
  function first() {
    window.setTimeout(() => {
      if (!view.canSpawn() || !view.launchHelicopter(true)) return first();
      next(randomBetween(CAT_MOVE_INTERVAL));
    }, FIRST_CAT_MOVE_DELAY);
  }
  first();
}

/* Put the aircraft on the map. */
function startFlights(view) {
  if (!prefersReducedMotion()) view.attachAircraft();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start);
} else {
  start();
}
