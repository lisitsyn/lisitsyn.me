/*
 * Zooming the map: in fixed steps, as OpenTTD's, from the size OpenTTD draws
 * it at, seen from the side, out to all of its land, seen from straight above. What
 * stands on it is drawn anew for each step (turned.js), the first time it is
 * shown, a task at a time, and kept.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { MAP_TILT, camera, groundUnder, screenOf, seenWay, worldWay, zoomCamera } from "../world/camera.js";
import { clamp } from "../world/clamp.js";
import { GROUND_SEA } from "../world/map.js";
import { tileSprites } from "../world/tiles.js";
import { turnedScenery } from "./turned.js";

export const zoomMethods = {};

/* Each step is half the size of the one before, but the last, which is as big
 * as fits all of the land, `fit`: at least LEAST_STEP times smaller. Each looks
 * from as much higher as the others. As { zoom, tilt }. */
const LEAST_STEP = 1.4;
export function zoomSteps(fit) {
  const all = Math.min(fit, 1 / LEAST_STEP), zooms = [1];
  while (zooms[zooms.length - 1] / 2 >= all * LEAST_STEP) zooms.push(zooms[zooms.length - 1] / 2);
  zooms.push(all);
  return zooms.map((zoom, i) => ({ zoom, tilt: i === zooms.length - 1 ? Math.PI / 2 : MAP_TILT + (Math.PI / 2 - MAP_TILT) * i / (zooms.length - 1) }));
}

/* The land of `world` as it is seen from straight above, at the size OpenTTD
 * draws the map: how wide and high it is, in sprite pixels, and the world point
 * in its middle. */
export function landSeen(world) {
  const n = world.size - 1, box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (world.ground[x + y * world.size] === GROUND_SEA) continue;
      const [a, b] = seenWay(x * 16 + 8, y * 16 + 8), u = b - a, v = a + b;
      box[0] = Math.min(box[0], u);
      box[1] = Math.min(box[1], v);
      box[2] = Math.max(box[2], u);
      box[3] = Math.max(box[3], v);
    }
  }
  const u = (box[0] + box[2]) / 2, v = (box[1] + box[3]) / 2;
  return { width: 2 * (box[2] - box[0]), height: 2 * (box[3] - box[1]), middle: worldWay((v - u) / 2, (v + u) / 2) };
}

/* The land fills this much of the screen's width, or of its height between the
 * status bar and as much at the top: BAR high each, in sprite pixels. */
const FILLED = 0.97, BAR = 28;
zoomMethods.zoomSteps = function () {
  this.land = this.land || landSeen(this.world);
  const w = this.canvas.width / this.scale, h = this.canvas.height / this.scale - 2 * BAR;
  return zoomSteps(FILLED * Math.min(w / this.land.width, h / this.land.height));
};

/* Which of them the map is at, or on its way to. */
zoomMethods.zoomStep = function () { return this.zoomTo?.step ?? 0; };

/* Whether it can zoom `by` more steps out: only the GPU draws it smaller. */
zoomMethods.canZoom = function (by) {
  const step = this.zoomStep() + by;
  return !!this.water && step >= 0 && step < this.zoomSteps().length;
};

/* Zoom `by` steps out, or, less than 0, in, what is at canvas pixel `at`, or in the
 * middle, staying there. */
zoomMethods.zoomBy = function (by, at = null) {
  const step = clamp(this.zoomStep() + by, 0, this.zoomSteps().length - 1);
  if (!this.water || step === this.zoomStep()) return;
  this.zoomTo = { step, at };
  this.zoomLast = this.zoomSteps().length - 1;
  this.zoomed?.();
  this.followZoom();
};

/* The canvas has changed size: all of the land is to fit it still, once it has
 * been that size a moment (FIT_MS). */
const FIT_MS = 150;
zoomMethods.fitZoom = function () {
  const last = this.zoomLast;
  this.zoomLast = this.zoomSteps().length - 1;
  this.zoomed?.();
  if (!this.zoomStep()) return;
  const step = this.zoomStep() === last ? this.zoomLast : Math.min(this.zoomStep(), this.zoomLast);
  this.zoomTo = { step, at: null };
  window.clearTimeout(this.fitting);
  this.fitting = window.setTimeout(() => { this.followZoom(); }, FIT_MS);
};

/* Show the map as this.zoomTo has it, once its pictures are drawn; it may have
 * changed by then. */
zoomMethods.followZoom = async function () {
  if (this.zooming) return;
  this.zooming = true;
  try {
    while (this.water) {
      const to = this.zoomTo, look = lookOf(this.zoomSteps()[to.step]);
      if (look.zoom === camera.zoom && look.tilt === camera.tilt) break;
      const scenery = await this.sceneryFor(look);
      if (this.zoomTo === to && this.water) this.showZoom(look, scenery, to.at);
    }
  } finally { this.zooming = false; }
};

/* The camera as it would be, zoomed so. */
function lookOf({ zoom, tilt }) {
  const now = { zoom: camera.zoom, tilt: camera.tilt };
  zoomCamera(zoom, tilt);
  const look = { ...camera };
  zoomCamera(now.zoom, now.tilt);
  return look;
}

/* A promise of the pictures for `look`, or of null for the map as it is made.
 * The last SCENERIES are kept. */
const SCENERIES = 6;
zoomMethods.sceneryFor = async function (look) {
  if (!look.redrawn) return null;
  const kept = this.sceneries || (this.sceneries = new Map()), key = `${look.zoom} ${look.tilt}`;
  /* The one the page started with, turned. */
  if (this.scenery && !kept.size) kept.set(`${camera.zoom} ${camera.tilt}`, this.scenery);
  const scenery = kept.get(key) || turnedScenery(this.atlases, look);
  kept.delete(key);
  kept.set(key, scenery);
  if (kept.size > SCENERIES) kept.delete(kept.keys().next().value);
  await scenery.prepare(this.unturned.sprites);
  return scenery;
};

/* Show the map as `look` has it, with its pictures, what is at canvas pixel
 * `at`, or in the middle, staying there. But all of the land is shown with its own
 * middle in the middle; and zoomed in from there, unless moved or by a place on the
 * canvas, it is back where it was before. */
zoomMethods.showZoom = function (look, scenery, at) {
  const s = this.scale, whole = look.tilt === Math.PI / 2, left = this.leftFor, stays = left && !at && left.cu === this.cu && left.cv === this.cv;
  const across = at ? (at[0] - this.canvas.width / 2) / s : 0, down = at ? (at[1] - this.canvas.height / 2) / s : 0;
  const was = groundUnder(this.cu + across, this.cv + down), under = whole ? this.land.middle : stays ? left.under : was;
  zoomCamera(look.zoom, look.tilt);
  const [u, v] = screenOf(...under);
  this.cu = whole ? u : u - across;
  this.cv = whole ? v : v - down;
  this.scenery = scenery;
  if (scenery && !scenery.tiles) scenery.tiles = tileSprites(this.world, (e) => scenery.seen(e));
  Object.assign(this, scenery ? scenery.tiles : this.unturned);
  const { water } = this;
  if (water) {
    water.atlases = scenery ? water.base.map((image, i) => scenery.atlas(i, image)) : water.base;
    water.shader.show(this.sprites, this.groundEnd, water.atlases);
    this.gpuWater?.show(this.sprites, this.groundEnd, water.atlases);
  }
  /* What is kept by where it was on the screen. */
  this.mouths = this.beacons = this.flares = this.turnedMirrors = null;
  this.texts = [];
  this.dissolves = [];
  this.overlayKey = null;
  this.wrap();
  /* Where it was, and where all of the land is seen from. */
  this.leftFor = whole ? { under: stays ? left.under : was, cu: this.cu, cv: this.cv } : null;
  this.invalidate();
};

/* Nothing draws the map smaller any more: show it as it is made. */
zoomMethods.dropZoom = function () {
  this.zoomTo = null;
  if (camera.zoom !== 1) this.showZoom(lookOf({ zoom: 1, tilt: MAP_TILT }), null, null);
  this.zoomed?.();
};
