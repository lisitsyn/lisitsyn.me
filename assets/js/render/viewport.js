/*
 * The view of the map: camera, drawing and the render loop; money text, aircraft, trucks, ships, trains, the cat and its helicopter add their methods from their modules.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { aircraftMethods } from "../vehicles/aircraft.js";
import { catMethods } from "../extras/cat.js";
import { courierMethods } from "../extras/courier.js";
import { townNameMethods } from "../extras/townnames.js";
import { ATLAS_TERRAIN, ATLAS_TREES } from "../world/map.js";
import { SPRITE_FIELDS, tileSprites } from "../world/tiles.js";
import { MODE_NIGHT, NIGHT_VEIL, SHOW_ROAD_VEHICLES, SHOW_SHIPS, SHOW_TRAINS, SHOW_TREES, isOn } from "../page/settings.js";
import { cpu, frame as profileFrame, now as profileNow } from "./profile.js";
import { helicopterMethods } from "../vehicles/helicopter.js";
import { moneyMethods } from "../extras/money.js";
import { PauseControl } from "../page/pause.js";
import { shuttleMethods } from "../vehicles/shuttle.js";
import { shipMethods } from "../vehicles/ships.js";
import { rollViewMethods } from "../extras/swissroll.js";
import { gullMethods } from "../extras/seagulls.js";
import { trainMethods } from "../vehicles/trains.js";
import { linerMethods } from "../vehicles/liners.js";
import { truckMethods } from "../vehicles/trucks.js";
import { airportViewMethods } from "./airport.js";
import { cityLightMethods } from "./citylights.js";
import { canvasOf } from "./posepictures.js";
import { dockNameMethods } from "../extras/docknames.js";
import { seaLaneMethods } from "../extras/sealanes.js";
import { dockViewMethods } from "./docks.js";
import { flareMethods } from "./flares.js";
import { heliportViewMethods } from "./heliport.js";
import { houseViewMethods } from "./houses.js";
import { smokeMethods } from "./smoke.js";
import { postViewMethods, postsOf } from "./posts.js";
import { fenceViewMethods } from "./fences.js";
import { rockViewMethods } from "./rocks.js";
import { signalViewMethods } from "./signals.js";
import { stationViewMethods } from "./stations.js";
import { treeViewMethods } from "./trees.js";
import { zoomMethods } from "./zoom.js";
import { worksViewMethods } from "./works.js";
import { waterfrontMethods } from "./waterfront.js";
import { waterMethods } from "./water.js";
import { gpuWaterMethods } from "./watergpu.js";
import { clock, isPageHidden, pixelRatio, windowHeight, windowWidth } from "../page/browser.js";
import { penOf } from "./pen.js";
import { camera, groundUnder, nearness, screenOf } from "../world/camera.js";
import { wrap } from "../world/wrap.js";
import { turnedScenery } from "./turned.js";

/* Sprite entries: atlas, sx, sy, w, h, left, top, and for a tree or
 * building the order of the tile it is drawn with (tileOrder()), which decides what
 * it hides (see vehicleSprites()), or -1 for the ground. */
/* While anything is busy (see frameMs()) the map draws every TICK_MS,
 * 60 times a second, so vehicles move in small, even steps. */
const TICK_MS = 1000 / 60;
/* Left alone for IDLE_AFTER_MS, with nothing pressed into the clouds,
 * the roll still and no vehicle moving on screen, the map draws only
 * every IDLE_FRAME_MS, 30 times a second; everything moves by the time
 * gone, so as far all the same. Any pointer on the map brings it back
 * at once. */
const IDLE_AFTER_MS = 3000, IDLE_FRAME_MS = 1000 / 30;
/* requestAnimationFrame's times wobble by a little: a frame is drawn once
 * this close to its time, or a frame due every second refresh would now
 * and then wait for a third, and the steps would come unevenly. */
const FRAME_SLACK_MS = 4;
/* How fast everything moves, against real time. */
const PACE = 0.75;
/* Sprites one after another in the list are side by side on the map, so
 * runs of RUN_SPRITES of them, with the rectangle each fits in, let
 * drawGroundIn() pass over most of the map at once. */
const RUN_SPRITES = 32, RUN_FIELDS = 6;
/* Trees and buildings up to this many tiles away from a vehicle, in x and
 * in y, can hide it; the tallest OpenGFX houses reach about 3 tiles up. */
const OCCLUDER_REACH = 4;
/* How many copies of the map either way may be in view. */
const COPIES = 3;

/* The render loop is in one of three modes, and independently a frame is
 * either pending (a requestAnimationFrame callback is queued) or not:
 *   MODE_STILL      nothing moves; frames are drawn only when asked for,
 *                   after a camera move or a resize.
 *   MODE_ANIMATING  something moves; frames keep coming and things advance
 *                   once per tick, timed from the previous tick (lastTick).
 *   MODE_PAUSED     the pause button is down or the tab is in the
 *                   background; nothing advances, and frames are drawn
 *                   only when asked for.
 * updateMode() moves to the mode the scene is in. Entering MODE_ANIMATING
 * restarts the tick clock, so time spent still or paused never turns into
 * movement. */
const MODE_STILL = "still", MODE_ANIMATING = "animating", MODE_PAUSED = "paused";

/* atlases: images indexed by ATLAS_TERRAIN, ATLAS_TREES, ATLAS_TOWN, ATLAS_RAIL, ATLAS_AIRPORT, ATLAS_ROLL, ATLAS_FACTORY and ATLAS_STOPS;
 * pause: the PauseControl the toolbar's pause button drives. */
export class Viewport {
  constructor(canvas, world, atlases, pause) {
    this.canvas = canvas;
    this.ctx = penOf(canvas);
    this.world = world;
    this.atlases = atlases;
    this.centreOn(world.startTile());
    this.pause = pause || new PauseControl(null);
    /* Render loop state, see MODE_STILL. */
    this.mode = MODE_STILL;
    this.framePending = false;
    this.lastTick = null;
    this.shown = false;
    /* For the diagnostics window (page/report.js): the frames drawn, and
     * the renderers given up and why. */
    this.framesDrawn = 0;
    this.gaveUp = [];
    /* Called once the first frame is drawn, if set. */
    this.onShown = null;
    /* Called if the browser's graphics fail, if set (loseGraphics() in water.js). */
    this.onGraphicsLost = null;
    /* Without WebGL (see waterMethods.attachWater()), terrain is drawn
     * into this canvas, and what a camera move brings into view added to it
     * (drawGround()); frames copy it. groundOrigin is the map's origin it
     * is drawn for, null when all of it must be drawn anew. */
    this.ground = document.createElement("canvas");
    this.groundOrigin = null;
    this.groundDirty = true;
    this.aircraft = [];
    /* Contrails, which outlast their aircraft, and the time they age by. */
    this.contrails = [];
    this.skyTime = 0;
    this.trucks = [];
    this.mailTruck = null;
    this.ships = [];
    this.trains = [];
    this.flocks = [];
    this.gulls = [];
    this.signals = [];
    this.cat = null;
    this.helicopter = null;
    this.shuttle = null;
    this.texts = [];
    this.water = null;
    this.pause.onChange(() => { this.updateMode(); });
    document.addEventListener("visibilitychange", () => { this.updateMode(); });
    /* sprites, groundEnd, bounds, parentStart and parentEnd (world/tiles.js),
     * as the camera is turned; and as they are unturned. */
    this.unturned = world.tiles || tileSprites(world);
    this.scenery = camera.redrawn ? turnedScenery(atlases) : null;
    Object.assign(this, this.scenery ? tileSprites(world, (e) => this.scenery.seen(e)) : this.unturned);
    this.findMerchants();
  }

  /* The runs of sprites (RUN_SPRITES) from index `from` to `to`, as
   * RUN_FIELDS numbers each: where it starts and ends in sprites, and its
   * left, top, right and bottom, from the map origin at 1x. */
  spriteRuns(from, to) {
    const t = this.sprites, step = RUN_SPRITES * SPRITE_FIELDS, out = [];
    for (let start = from; start < to; start += step) {
      const end = Math.min(start + step, to), box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = start; i < end; i += SPRITE_FIELDS) {
        box[0] = Math.min(box[0], t[i + 5]);
        box[1] = Math.min(box[1], t[i + 6]);
        box[2] = Math.max(box[2], t[i + 5] + t[i + 3]);
        box[3] = Math.max(box[3], t[i + 6] + t[i + 4]);
      }
      out.push(start, end, ...box);
    }
    return Int32Array.from(out);
  }

  resize() {
    const dpr = pixelRatio();
    const cssW = windowWidth(), cssH = windowHeight();
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.overlayKey = null;
    /* WebGL draws the ground without it. */
    this.ground.width = this.water ? 1 : this.canvas.width;
    this.ground.height = this.water ? 1 : this.canvas.height;
    this.groundOrigin = null;
    /* Whole device pixels per sprite pixel keeps the pixel art crisp. */
    this.scale = Math.max(1, Math.round(dpr));
    this.wrap();
    this.invalidate();
  }

  /* The map wraps around in x and in y, like the earth around its axis:
   * going off one edge comes back on at the opposite one. The world repeats
   * every period() world units along both axes, and the map's edges are
   * always open sea at height 0 (coastLines() in tgp.js), so copies of the
   * map side by side meet without a seam. */
  period() {
    return (this.world.size - 1) * 16;
  }

  /* The world point under the middle of the screen, at height 0. */
  cameraPoint() {
    return groundUnder(this.cu, this.cv);
  }

  /* Keep the camera over the map itself rather than one of its copies. */
  wrap() {
    const P = this.period(), c = this.cameraPoint();
    const x = wrap(c[0], P), y = wrap(c[1], P);
    if (x === c[0] && y === c[1]) return;
    [this.cu, this.cv] = screenOf(x, y);
  }

  /* The copy of world point (wx, wy) nearest the camera, as the number of
   * periods [k, m] to add to it in x and in y. */
  nearestCopy(wx, wy) {
    const P = this.period(), c = this.cameraPoint(), k = Math.round((c[0] - wx) / P), m = Math.round((c[1] - wy) / P);
    if (camera.zoom === 1) return [k, m];
    /* On a smaller map, the one least far across the screen, against how wide it is, and
     * down it: on the screen if any is. */
    const [u, v] = screenOf(wx - c[0], wy - c[1]), { x, y } = this.copySteps(), W = this.canvas.width, H = this.canvas.height;
    let best = null, least = Infinity;
    for (let i = k - 1; i <= k + 1; i++) {
      for (let j = m - 1; j <= m + 1; j++) {
        const far = Math.max(Math.abs(u + i * x[0] + j * y[0]) / W, Math.abs(v + i * x[1] + j * y[1]) / H);
        if (far >= least) continue;
        least = far;
        best = [i, j];
      }
    }
    return best;
  }

  /* How far on the screen, in sprite pixels, a copy of the map is from the next, along x and along y. */
  copySteps() {
    const P = this.period();
    return { x: screenOf(P, 0), y: screenOf(0, P) };
  }

  /* Canvas pixel (px, py), or, on another copy of the map than the one all that
   * is there is found on (nearestCopy()), the same pixel of that. */
  onNearestCopy(px, py) {
    if (camera.zoom === 1) return [px, py];
    const s = this.scale, [x, y] = groundUnder((px - this.canvas.width / 2) / s + this.cu, (py - this.canvas.height / 2) / s + this.cv);
    return this.canvasPoint(x, y, 0);
  }

  /* Point [x, y] of the screen, in pixels `s` of which are a sprite pixel, and
   * where the same is on every other copy of the map that may be in view: only
   * on a smaller map is any. */
  everywhere([px, py], s = this.scale) {
    if (camera.zoom === 1) return [[px, py]];
    return this.copyShifts().map(([u, v]) => [px + u * s, py + v * s]);
  }

  /* How far those copies are from the one something is on, in sprite pixels, that one first, and how much nearer the viewer. */
  copyShifts() {
    const key = [...camera.values.uView, ...camera.values.uTurn, this.canvas.width, this.canvas.height, this.scale].join();
    if (this.shifts?.key === key) return this.shifts.list;
    const { x, y } = this.copySteps(), P = this.period(), W = this.canvas.width / this.scale + 128, H = this.canvas.height / this.scale + 128, list = [[0, 0, 0]];
    for (let k = -COPIES; k <= COPIES; k++) {
      for (let m = -COPIES; m <= COPIES; m++) {
        const u = k * x[0] + m * y[0], v = k * x[1] + m * y[1];
        if ((k || m) && Math.abs(u) < W && Math.abs(v) < H) list.push([u, v, nearness(k * P, m * P)]);
      }
    }
    this.shifts = { key, list };
    return list;
  }

  /* `list`, entries like vehicleSprites()', with those of the same on the other copies of the map in view. */
  onEveryCopy(list) {
    if (camera.zoom === 1 || this.copyShifts().length < 2) return list;
    const s = this.scale, W = this.canvas.width, H = this.canvas.height, out = [];
    list.forEach((v) => {
      out.push(v);
      if (!v.e) return;
      this.copyShifts().forEach(([du, dv, nearer], i) => {
        const x = v.e[5] + du * s, y = v.e[6] + dv * s;
        if (!i || x + v.e[7] < 0 || y + v.e[8] < 0 || x > W || y > H) return;
        const e = Object.assign(v.e.slice(), v.e);
        e[5] = x;
        e[6] = y;
        out.push({ ...v, e, depth: v.depth + nearer });
      });
    });
    return out;
  }

  /* World point (wx, wy) moved to its copy nearest the camera. */
  nearCamera(wx, wy) {
    const P = this.period(), k = this.nearestCopy(wx, wy);
    return [wx + k[0] * P, wy + k[1] * P];
  }

  /* The origin of copy [k, m] of the map, in canvas pixels. */
  copyOrigin(k, m) {
    const P = this.period(), s = this.scale, o = this.origin(), [u, v] = screenOf(k * P, m * P);
    return [o[0] + u * s, o[1] + v * s];
  }

  /* The origin to draw world point (wx, wy) from, so it shows at its copy
   * nearest the camera. Things on the map are drawn once, there: the screen
   * is smaller than the map, so no other copy of them is in view. */
  originAt(wx, wy) {
    const k = this.nearestCopy(wx, wy);
    return this.copyOrigin(k[0], k[1]);
  }

  /* originAt() for a point given in screen pixels from the map origin at 1x,
   * taken at height 0. */
  originAtScreen(u, v) {
    return this.originAt(...groundUnder(u, v));
  }

  /* The canvas pixel world point (x, y, z) shows at, not rounded, at its
   * copy nearest the camera; and that of a point given as originAtScreen()'s. */
  canvasPoint(x, y, z) {
    const s = this.scale, o = this.originAt(x, y), [u, v] = screenOf(x, y, z);
    return [o[0] + u * s, o[1] + v * s];
  }
  canvasPixel(u, v) {
    const s = this.scale, o = this.originAtScreen(u, v);
    return [o[0] + u * s, o[1] + v * s];
  }

  /* Put the start tile midway between the window and the status bar, so the
   * town is not hidden behind it (on phones the window fills the top). */
  /* Make tile start the start tile and put the camera centre on it, in
   * OpenTTD screen pixels at 1x zoom (screenOf()). */
  centreOn(start) {
    [this.cu, this.cv] = screenOf(start[0] * 16, start[1] * 16, this.world.tileHeight(start[0], start[1]) * 8);
    this.start = start;
  }

  showStartBelow(topCss, bottomCss) {
    const dpr = pixelRatio(), H = this.canvas.height;
    const y = (topCss * dpr + Math.min(bottomCss * dpr, H)) / 2;
    if (topCss * dpr > H * 0.8) return;
    const st = this.start;
    const [, v] = screenOf(st[0] * 16, st[1] * 16, this.world.tileHeight(st[0], st[1]) * 8);
    this.cv = v - (y - H / 2) / this.scale;
    this.wrap();
    this.invalidate();
  }

  pan(dxCss, dyCss) {
    const k = pixelRatio() / this.scale;
    this.cu -= dxCss * k;
    this.cv -= dyCss * k;
    this.wrap();
    this.invalidate();
  }

  invalidate() {
    this.groundDirty = true;
    this.requestFrame();
  }

  /* What the ground shows has changed, not just where the camera is. */
  redrawGround() {
    this.groundOrigin = null;
    this.invalidate();
  }

  requestFrame() {
    if (this.framePending) return;
    this.framePending = true;
    window.requestAnimationFrame((now) => { this.framePending = false; this.frame(now); });
  }

  nextMode() {
    if (this.pause.isPaused() || isPageHidden()) return MODE_PAUSED;
    return this.aircraft.length || this.contrails?.length || this.trucks.length || this.ships.length || this.trains.length || this.gulls.length || this.helicopter || this.shuttle || this.texts.length || this.water || this.rollMoving() ? MODE_ANIMATING : MODE_STILL;
  }

  updateMode() {
    const mode = this.nextMode();
    if (mode === MODE_ANIMATING && this.mode !== MODE_ANIMATING) this.lastTick = null;
    this.mode = mode;
    if (mode === MODE_ANIMATING) this.requestFrame();
  }

  /* Callers that want to be able to spawn something new: not while paused,
   * nor while the tab is in the background. */
  canSpawn() {
    return this.mode !== MODE_PAUSED && !isPageHidden();
  }

  origin() {
    const s = this.scale;
    return [Math.round(this.canvas.width / 2 - this.cu * s), Math.round(this.canvas.height / 2 - this.cv * s)];
  }

  /* The copies [k, m] of the map that reach into the screen, or within
   * `pad` canvas pixels of it, back to front. */
  copiesInView(pad) {
    const s = this.scale, b = this.bounds, p = pad || 0, W = this.canvas.width + p, H = this.canvas.height + p, out = [];
    for (let k = -COPIES; k <= COPIES; k++) {
      for (let m = -COPIES; m <= COPIES; m++) {
        const o = this.copyOrigin(k, m), x = o[0] + b[0] * s, y = o[1] + b[1] * s;
        if (x + b[2] * s >= -p && x <= W && y + b[3] * s >= -p && y <= H) out.push([k, m]);
      }
    }
    return out.sort((a, b) => nearness(...a) - nearness(...b));
  }

  /* How far, in canvas pixels, the ground drawn for map origin `from` has
   * to move to show the map from `to`: to the nearest copy of it, as the
   * camera jumps back a period when it leaves the map (wrap()). */
  groundShift(from, to) {
    const P = this.period() * this.scale, dx = to[0] - from[0], dy = to[1] - from[1];
    const [u, v] = screenOf(...groundUnder(dx, dy).map((c) => Math.round(c / P) * P));
    return [dx - u, dy - v];
  }

  /* Bring the ground up to date with the camera: moved as far as the
   * camera has, with only the strips that come into view along its edges
   * drawn, or all of it when it changed or none of it stays in view. */
  drawGround() {
    const w = this.ground.width, h = this.ground.height, o = this.origin();
    const [dx, dy] = this.groundOrigin ? this.groundShift(this.groundOrigin, o) : [w, h];
    this.groundOrigin = o;
    this.groundDirty = false;
    if (Math.abs(dx) >= w || Math.abs(dy) >= h) {
      this.drawGroundIn(0, 0, w, h);
      return;
    }
    if (!dx && !dy) return;
    penOf(this.ground).drawImage(this.ground, dx, dy);
    if (dx) this.drawGroundIn(dx > 0 ? 0 : w + dx, 0, Math.abs(dx), h);
    if (dy) this.drawGroundIn(0, dy > 0 ? 0 : h + dy, w, Math.abs(dy));
  }

  /* Draw the ground inside one rectangle of its canvas. Ground sprites
   * first, then trees and buildings on top of them, as OpenTTD draws parent
   * sprites after the ground (ViewportDrawParentSprites()), each layer in
   * every copy of the map in view. */
  drawGroundIn(left, top, width, height) {
    const ctx = penOf(this.ground), s = this.scale, t = this.sprites;
    const right = left + width, bottom = top + height;
    const atlases = this.atlases.slice();
    atlases[ATLAS_TERRAIN] = this.terrainAtlas();
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width, height);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(left, top, width, height);
    const copies = this.copiesInView().map((c) => this.copyOrigin(c[0], c[1]));
    const trees = isOn(SHOW_TREES);
    /* Made when first needed: the GPU draws the ground without them. */
    if (!this.runs) this.runs = [this.spriteRuns(0, this.groundEnd), this.spriteRuns(this.groundEnd, t.length)];
    this.runs.forEach((runs) => {
      copies.forEach((o) => {
        for (let r = 0; r < runs.length; r += RUN_FIELDS) {
          if (o[0] + runs[r + 4] * s <= left || o[0] + runs[r + 2] * s >= right || o[1] + runs[r + 5] * s <= top || o[1] + runs[r + 3] * s >= bottom) continue;
          for (let i = runs[r]; i < runs[r + 1]; i += SPRITE_FIELDS) {
            if (!trees && t[i] === ATLAS_TREES) continue;
            const sw = t[i + 3], sh = t[i + 4];
            const dx = o[0] + t[i + 5] * s, dy = o[1] + t[i + 6] * s;
            if (dx + sw * s <= left || dx >= right || dy + sh * s <= top || dy >= bottom) continue;
            ctx.drawImage(atlases[t[i]], t[i + 1], t[i + 2], sw, sh, dx, dy, sw * s, sh * s);
          }
        }
      });
    });
    ctx.restore();
  }

  /* The sprites of the trucks, buses, ships, rail vehicles, signals and the
   * cat in view, back to front, as { e, tx, ty }: e as drawImage()'s
   * arguments (see truckSprite() in trucks.js), and the tile it is on, at
   * its copy of the map nearest the camera. OpenTTD sorts vehicles in among
   * the parent sprites (ViewportSortParentSprites()): trees and buildings
   * on tiles nearer the viewer cover them. Where the
   * GPU draws the ground it draws these too (see VEHICLE_SHADER in
   * water.js); else drawVehicles() does. Aircraft go among them below the
   * clouds (landingSprites() in aircraft.js). */
  vehicleSprites() {
    const list = [];
    /* Road vehicles, ships and trains the settings menu hides still run, unseen. */
    if (isOn(SHOW_ROAD_VEHICLES)) list.push(...this.roadSprites());
    if (isOn(SHOW_SHIPS)) this.ships.forEach((k) => { list.push([k, this.shipSprite]); });
    if (isOn(SHOW_TRAINS)) {
      this.trains.forEach((train) => {
        train.cars.forEach((k) => { list.push([k, this.carSprite]); });
      });
    }
    if (!this.posts) this.posts = postsOf(this.world);
    this.posts.forEach((k) => { list.push([k, this.postSprite]); });
    this.signals.forEach((k) => { list.push([k, this.signalSprite]); });
    if (this.cat && this.cat.z === null) list.push([this.cat, this.catSpriteAt]);
    const roll = this.rollEntry(), out = roll ? [roll] : [];
    /* Posts, signals and the sitting cat hold still; anything else on screen
     * keeps the frame rate up (frameMs()). */
    const still = [this.postSprite, this.signalSprite, this.catSpriteAt];
    let moving = false;
    list.forEach((v) => {
      const e = v[1].call(this, v[0]);
      if (!e) return;
      if (!still.includes(v[1])) moving = true;
      const p = this.nearCamera(v[0].x, v[0].y);
      out.push({ e, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: nearness(...p), standing: v[1] === this.catSpriteAt });
    });
    /* Aircraft landing at the airport (aircraft.js). */
    this.landingSprites().forEach((v) => {
      out.push(v);
      moving = true;
    });
    /* The oil rigs' helicopter, low over a helipad (shuttle.js). */
    const shuttle = this.shuttleSprites();
    out.push(...shuttle.among);
    this.movingInView = moving || this.shuttleMoving(shuttle);
    /* By how near the viewer each is (nearness()), not by tile:
     * two wagons either side of a tile's edge would sort the wrong way
     * round, and swap as the train rolls. */
    return out.sort((a, b) => a.depth - b.depth);
  }

  /* Draw `vehicles` (from vehicleSprites()) on the page's canvas, over the
   * ground, each followed by the trees and buildings nearer the viewer
   * that cover it: the ground already has them, and drawing them again
   * over the vehicle puts it behind them. */
  drawVehicles(vehicles) {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    vehicles.forEach((v) => {
      /* The Swiss roll's place (rollEntry()): the ground has it here. */
      if (!v.e) return;
      const e = canvasOf(v.e);
      ctx.drawImage(...e);
      this.drawOccluders(ctx, v.tx, v.ty, e.slice(5));
    });
  }

  /* What goes over the vehicles but under the clouds, as entries like
   * vehicleSprites()': { shadows, over }, the shadows of the aircraft, the
   * helicopters and the seagulls, and then the seagulls, the mail truck's
   * sign, the helicopter and the town names. */
  flyingSprites() {
    const heli = this.helicopterSpriteList(), sign = this.mailSignSprite();
    const gulls = this.seagullSprites(), shuttle = this.shuttleSprites();
    this.gullsInView = gulls.over.length > 0;
    return {
      shadows: this.aircraftShadowSprites().concat(heli.filter((v) => v.shadow), shuttle.shadows, gulls.shadows),
      over: gulls.over.concat(sign ? [sign] : [], shuttle.over, heli.filter((v) => !v.shadow), this.townLabelSprites(), this.dockSignSprites(), this.laneNameSprites()),
    };
  }

  /* Draw entries like vehicleSprites()' on the page's canvas, shadows as
   * black, not soft but fainter the softer they would be; where the GPU
   * does not. */
  drawSprites(list) {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    list.forEach((v) => {
      ctx.globalAlpha = v.shadow ? v.e.cast.shade / (1 + v.e.cast.soft / 6) : 1;
      ctx.drawImage(...canvasOf(v.e));
    });
    ctx.globalAlpha = 1;
  }

  /* Draw entries like vehicleSprites()' on the page's canvas under the
   * night's veil (NIGHT_VEIL), as it covers what was drawn before it. */
  drawVeiled(list) {
    const ctx = this.ctx, c = this.veilCanvas || (this.veilCanvas = document.createElement("canvas"));
    list.forEach((v) => {
      const e = canvasOf(v.e), w = Math.ceil(e[7]), h = Math.ceil(e[8]);
      if (c.width < w) c.width = w;
      if (c.height < h) c.height = h;
      const g = penOf(c);
      g.clearRect(0, 0, c.width, c.height);
      g.imageSmoothingEnabled = false;
      g.globalCompositeOperation = "source-over";
      g.drawImage(e[0], e[1], e[2], e[3], e[4], 0, 0, e[7], e[8]);
      g.globalCompositeOperation = "source-atop";
      g.fillStyle = NIGHT_VEIL;
      g.fillRect(0, 0, w, h);
      ctx.drawImage(c, 0, 0, w, h, e[5], e[6], w, h);
    });
  }

  /* Draw lit windows and tail lamps, entries like vehicleSprites()' marked windows or tail, on
   * the page's canvas over the night's veil, but not where the trees and
   * buildings nearer the viewer cover them (drawOccluders()). */
  drawWindows(list) {
    const ctx = this.ctx, c = this.windowCanvas || (this.windowCanvas = document.createElement("canvas")), g = penOf(c);
    list.forEach((v) => {
      const e = canvasOf(v.e), w = Math.ceil(e[7]), h = Math.ceil(e[8]);
      if (c.width < w) c.width = w;
      if (c.height < h) c.height = h;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = "source-over";
      g.clearRect(0, 0, c.width, c.height);
      g.imageSmoothingEnabled = false;
      g.translate(-e[5], -e[6]);
      g.drawImage(...e);
      g.globalCompositeOperation = "destination-out";
      this.drawOccluders(g, v.tx, v.ty, e.slice(5));
      ctx.drawImage(c, 0, 0, w, h, e[5], e[6], w, h);
    });
  }

  /* With the GPU drawing everything else, the page's canvas holds only the
   * outline of the courier's landing spot (courier.js), which blinks: drawn
   * again only when that changes, and otherwise left as it is. */
  drawOverlay(now) {
    const key = [this.canvas.width, this.canvas.height, this.scale, this.courierKey(now)].join();
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawCourierTarget(now);
  }

  /* Draw again on `ctx`, back to front and only inside the canvas rectangle
   * rect, the trees and buildings nearer the viewer than tile (tx, ty), that
   * is on tiles with a bigger x + y: only their part in it, or a redrawn tree
   * would cover a nearer one beside the vehicle. The tile may be on a copy of
   * the map, and so may the tiles in front of it. Only without the GPU: with
   * it, the GPU puts vehicles behind them itself. */
  drawOccluders(ctx, tx, ty, rect) {
    const w = this.world, t = this.sprites, s = this.scale, n = w.size - 1;
    const r = OCCLUDER_REACH, trees = isOn(SHOW_TREES);
    const left = Math.floor(rect[0]), top = Math.floor(rect[1]), right = Math.ceil(rect[0] + rect[2]), bottom = Math.ceil(rect[1] + rect[3]);
    for (let d = 1; d <= 2 * r; d++) {
      for (let dx = Math.max(-r, d - r); dx <= r; dx++) {
        const cx = tx + dx, cy = ty + d - dx;
        const x = wrap(cx, n), y = wrap(cy, n);
        const from = this.parentStart[x + y * w.size], to = this.parentEnd[x + y * w.size];
        if (from >= to) continue;
        const o = this.copyOrigin((cx - x) / n, (cy - y) / n);
        for (let i = from; i < to; i += SPRITE_FIELDS) {
          if (!trees && t[i] === ATLAS_TREES) continue;
          const px = o[0] + t[i + 5] * s, py = o[1] + t[i + 6] * s;
          const x1 = Math.max(px, left), y1 = Math.max(py, top), wide = Math.min(px + t[i + 3] * s, right) - x1, high = Math.min(py + t[i + 4] * s, bottom) - y1;
          if (wide <= 0 || high <= 0) continue;
          ctx.drawImage(this.atlases[t[i]], t[i + 1] + (x1 - px) / s, t[i + 2] + (y1 - py) / s, wide / s, high / s, x1, y1, wide, high);
        }
      }
    }
  }

  /* A pointer is on the map: draw at the full rate for a while (see IDLE_AFTER_MS). */
  touched() {
    this.lastTouch = clock();
  }

  /* How long to wait between frames at time `now`. */
  frameMs(now) {
    const pressed = this.water && this.water.pushes && this.water.pushes.length;
    /* Aircraft in view, in the last frame drawn, keep the rate up; those out of it fly on unseen. */
    const flying = this.aircraft.length > 0 && this.aircraftInView;
    const busy = now - (this.lastTouch || 0) < IDLE_AFTER_MS || pressed || this.rollMoving() || this.piloting() || this.movingInView || this.gullsInView || flying;
    return busy ? TICK_MS : IDLE_FRAME_MS;
  }

  frame(now) {
    if (this.mode === MODE_ANIMATING) {
      /* Move things at most 60 times a second rather than every display
       * frame, which saves battery on faster screens, and 30 times when
       * nothing is busy (see frameMs()); camera moves still draw at once. */
      if (this.lastTick !== null && now - this.lastTick < this.frameMs(now) - FRAME_SLACK_MS && !this.groundDirty) {
        this.requestFrame();
        return;
      }
      /* Everything moves at PACE of real time (the sky slower still, CLOUD_PACE in clouds.js). */
      if (this.lastTick !== null) this.noteFrame(now - this.lastTick);
      const dt = this.lastTick === null ? 0 : Math.min((now - this.lastTick) / 1000, 0.1) * PACE;
      this.lastTick = now;
      const t = profileNow();
      this.updateTrucks(dt);
      this.updateShips(dt);
      this.updateTrains(dt);
      this.updateHelicopter(dt);
      this.updateShuttle(dt);
      this.updateAircraft(dt);
      this.updateSeagulls(dt);
      this.updateRoll(dt);
      this.updateTexts(dt);
      this.updateWater(dt);
      cpu("move", t);
    }
    this.framesDrawn += 1;
    /* With ?profile=1, the frame's parts are timed (see profile.js). */
    profileFrame(now);
    let t0 = profileNow();
    const vehicles = this.vehicleSprites(), flying = this.flyingSprites();
    cpu("vehicles", t0);
    t0 = profileNow();
    /* With the ground on the GPU (water.js, watergpu.js), the vehicles,
     * the Swiss roll, the shadows, the helicopter, the signs and the money
     * text are drawn there too, and this canvas has only the courier's
     * landing spot (drawOverlay()). */
    /* The runway's lights, and at night the towns' lamps among the
     * vehicles, and the ships' and helicopter's lights over everything,
     * as bright as HDR goes; the refineries' flames by day too. */
    const lamps = this.lampSprites().concat(this.flareSprites(), this.trainWindows(), this.trainLights(), this.tailLights()), lights = this.shipWindows().concat(this.navLights(), this.helicopterLights());
    /* The runway's lights, flush with the ground, under every vehicle; the
     * other lamps among them by depth, so what is nearer covers them. */
    const flush = lamps.filter((v) => v.flush);
    const among = this.onEveryCopy(vehicles.concat(lamps.filter((v) => !v.flush))).sort((a, b) => a.depth - b.depth);
    /* The ground and sea's own parts are timed in drawWater() (water.js). */
    cpu("lights", t0);
    t0 = profileNow();
    const onGpu = this.drawWater(this.onEveryCopy(flying.shadows.concat(flush)).concat(among, this.onEveryCopy(flying.over.concat(lights.map((e) => ({ e, glow: true })))), this.textSprites()));
    if (!onGpu) {
      if (this.groundDirty) this.drawGround();
      this.ctx.drawImage(this.ground, 0, 0);
      /* The approach chart is over all but the aircraft. */
      const corner = this.approachChart && this.airportCorner();
      this.drawVehicles(corner ? vehicles.filter((v) => !v.plane) : vehicles);
      if (corner) {
        this.drawApproachChart(this.ctx, this.originAt(corner[0], corner[1]));
        this.drawVehicles(vehicles.filter((v) => v.plane));
      }
      cpu("ground and sea on the CPU", t0);
    }
    t0 = profileNow();
    if (onGpu) {
      this.drawOverlay(now);
    } else {
      this.overlayKey = null;
      this.drawCourierTarget(now);
      this.drawSprites(flying.shadows.concat(flying.over));
      if (isOn(MODE_NIGHT)) {
        this.ctx.fillStyle = NIGHT_VEIL;
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        /* The town names, white by night too. */
        this.drawSprites(flying.over.filter((v) => v.glow));
      }
      /* What glows at night, over the night. */
      this.drawSeaLanes(this.ctx);
      this.drawSprites(flush);
      /* Aircraft on the runway over its lights, by night under the night as before. */
      if (flush.length) {
        const planes = vehicles.filter((v) => v.aircraft);
        if (isOn(MODE_NIGHT)) this.drawVeiled(planes);
        else this.drawSprites(planes);
      }
      this.drawWindows(vehicles.concat(lamps).filter((v) => v.windows || v.tail));
      this.drawSprites(lamps.filter((v) => !v.flush && !v.windows && !v.tail).concat(lights.map((e) => ({ e }))));
      this.drawTexts();
    }
    this.drawAircraft();
    if (this.onFrame) this.onFrame();
    cpu("overlays", t0);
    if (!this.shown) {
      /* Fade in once the first frame is on the canvas (see #terrain.ready in css/main.css). */
      this.shown = true;
      this.canvas.classList.add("ready");
      if (this.water) this.water.shader.canvas.classList.add("ready");
      if (this.water?.clouds) this.water.clouds.canvas.classList.add("ready");
      if (this.gpuWater?.active) [this.gpuWater.canvas, this.gpuWater.clouds].forEach((c) => { c.classList.add("ready"); });
      if (this.onShown) this.onShown();
    }
    this.updateMode();
  }
}

Object.assign(Viewport.prototype, airportViewMethods, dockViewMethods, heliportViewMethods, houseViewMethods, postViewMethods, rockViewMethods, fenceViewMethods, signalViewMethods, stationViewMethods, zoomMethods, treeViewMethods, worksViewMethods, cityLightMethods, flareMethods, smokeMethods, waterfrontMethods, moneyMethods, aircraftMethods, truckMethods, shipMethods, rollViewMethods, trainMethods, catMethods, courierMethods, townNameMethods, dockNameMethods, seaLaneMethods, linerMethods, gullMethods, helicopterMethods, shuttleMethods, waterMethods, gpuWaterMethods);
