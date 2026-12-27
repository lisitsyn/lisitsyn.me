/*
 * A helicopter that now and then flies the cat (cat.js) somewhere else.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIR_DELTA } from "../world/map.js";
import { lightSprite, sheetPixels, topmost } from "./lights.js";
import { spriteRect } from "./sprites.js";
import { clock } from "../page/browser.js";

export const helicopterMethods = {};

/* The Tricario Helicopter, the one OpenTTD sells in 1985, flies in from
 * off screen, hovers down over the cat and hooks it on a rope, carries it
 * to a free spot in view, lowers it to the ground, where the cat says
 * MEOW in rising green text like the GMV (money.js), and flies off. Its
 * rotor is a separate sprite ROTOR_Z_OFFSET above it, turning through
 * three frames (aircraft_cmd.cpp HelicopterTickHandler()).
 * The OpenGFX views for Direction N..NW and the rotor frames as [w, h,
 * xoffs, yoffs]; printed by tools/build_opengfx_helicopter.py. */
const HELICOPTER_VIEWS = [[12,16,-7,-8],[24,14,-14,-5],[33,10,-21,-4],[28,18,-17,-9],[12,22,-6,-13],[25,19,-9,-11],[33,13,-16,-6],[28,14,-14,-7]];
const ROTOR_VIEWS = [[22,10,-10,-3],[30,14,-14,-5],[30,14,-14,-5],[30,14,-14,-5]];
const HELICOPTER_CELL_W = 40, HELICOPTER_CELL_H = 32;
export const ROTOR_Z_OFFSET = 5;     // aircraft.h
const ROTOR_FRAME_TIME = 0.05;       // seconds per rotor frame
export const CRUISE_HEIGHT = 120;    // world units above the ground
/* World units between the ground and the paws of a cat on the rope, so
 * the cat, nearly as tall as the rope is long, clears the ground and its
 * shadow shows (catShadowSprite() in cat.js). */
const CARRY_CLEARANCE = 48;
const ROPE = 24;                     // world units from the helicopter to the cat
export const FLY_SPEED = 64;         // world units per second
export const CLIMB_SPEED = 32;       // world units per second
const MIN_HOP = 96;                  // world units, six tiles: the shortest move
const SHORT_HOP = 32;                 // world units, two tiles: the shortest on a small screen
export const CAT_MOVE_INTERVAL = [10000, 20000];   // ms between visits
export const FIRST_CAT_MOVE_DELAY = 1000;          // ms, and between retries
const NEAR_START = 48;               // world units from the cat on the first visit
/* Flown by the visitor (pilotMethods below): world units per second, how
 * fast the camera closes on the helicopter (per second, exponential), and
 * canvas pixels around its body that still count as a click on it. */
const PILOT_SPEED = 96;
const CAMERA_FOLLOW = 6;
const HIT_SLOP = 8;
/* World units: flying this near over the cat hooks it on; after setting
 * it down, the helicopter must first get this far away again; and it
 * sets the cat down on a free spot at most this far away. */
const PICKUP_REACH = 12;
const REARM_REACH = 32;
const DROP_REACH = 64;

/* The Direction (N..NW) closest to world movement (dx, dy). */
export function directionOf(dx, dy) {
  let best = 0, bestDot = -Infinity;
  DIR_DELTA.forEach((d, i) => {
    const dot = (d[0] * dx + d[1] * dy) / Math.sqrt(d[0] * d[0] + d[1] * d[1]);
    if (dot > bestDot) { bestDot = dot; best = i; }
  });
  return best;
}

helicopterMethods.attachHelicopter = function (sprites) {
  this.helicopterSprites = sprites;
  /* A black silhouette for the shadow, as in aircraftMethods.attachAircraft(). */
  const sil = document.createElement("canvas");
  sil.width = sprites.width;
  sil.height = sprites.height;
  const c = sil.getContext("2d");
  c.drawImage(sprites, 0, 0);
  c.globalCompositeOperation = "source-in";
  c.fillStyle = "#000";
  c.fillRect(0, 0, sil.width, sil.height);
  this.helicopterShadow = sil;
  /* Where its beacon goes in each view: on top of its body (lights.js). */
  const pix = this.helicopterPixels = sheetPixels(sprites);
  this.helicopterBeacons = HELICOPTER_VIEWS.map((v, dir) => topmost(pix, dir * HELICOPTER_CELL_W, 0, v[0], v[1]));
};

/* The red anti-collision beacon on top of the body of the helicopter, and of the oil rigs' (shuttle.js), day and night,
 * flashing BEACON_ON of every BEACON_PERIOD seconds, as drawImage()'s
 * arguments marked glow (lightSprite() in lights.js). */
const BEACON_PERIOD = 1, BEACON_ON = 0.15;
helicopterMethods.helicopterLights = function () {
  if (!this.helicopterBeacons || !beaconOn()) return [];
  return [this.helicopter, this.shuttle].filter((h) => h && this.helicopterBeacons[h.dir]).map((h) => {
    const e = this.helicopterSprite(this.helicopterSprites, 0, h.dir, h.x, h.y, h.z, h);
    return lightSprite(this.helicopterBeacons[h.dir], e[5], e[6], this.scale);
  });
};
function beaconOn() {
  const t = clock() / 1000;
  return t / BEACON_PERIOD % 1 < BEACON_ON;
}

/* Send the helicopter for the cat, if there is somewhere in view far
 * enough away to take it. It flies in from off screen, or on the first
 * visit starts just by the cat, so it is picked up within seconds of the
 * page opening; if it is still flying off after the last visit, it turns
 * back. Returns whether it went. */
helicopterMethods.launchHelicopter = function (nearby) {
  const cat = this.cat, h = this.helicopter;
  if (!cat || cat.z !== null || !this.helicopterSprites) return false;
  if (h && (h.piloted || h.carrying || h.steps.length > 1)) return false;
  /* Fly within the copy of the map in view (Viewport.prototype.period()). */
  let near = this.nearCamera(cat.x, cat.y);
  cat.x = near[0];
  cat.y = near[1];
  if (h) {
    near = this.nearCamera(h.x, h.y);
    h.x = near[0];
    h.y = near[1];
  }
  /* On a small screen every spot may be nearer than MIN_HOP: then the farthest, if past SHORT_HOP. */
  const all = this.catSpots(), gap = function (p) { return Math.hypot(p[0] - cat.x, p[1] - cat.y); };
  let spots = all.filter((p) => gap(p) >= MIN_HOP);
  if (!spots.length) spots = all.filter((p) => gap(p) >= SHORT_HOP).sort((a, b) => gap(b) - gap(a)).slice(0, 1);
  if (!spots.length) return false;
  const to = spots[Math.floor(Math.random() * spots.length)];
  const reach = this.offScreenReach(), start = nearby ? NEAR_START : reach;
  const away = DIR_DELTA[Math.floor(Math.random() * 8)], len = Math.hypot(away[0], away[1]);
  const from = h ? [h.x, h.y] : [cat.x + away[0] / len * start, cat.y + away[1] / len * start];
  const dx = to[0] - cat.x, dy = to[1] - cat.y, hop = Math.hypot(dx, dy);
  const exit = [to[0] + dx / hop * reach, to[1] + dy / hop * reach];
  const hookZ = this.hookZ.bind(this);
  this.helicopter = {
    x: from[0], y: from[1], z: h ? h.z : this.world.pixelZ(from[0], from[1]) + CRUISE_HEIGHT,
    dir: directionOf(cat.x - from[0], cat.y - from[1]), time: h ? h.time : 0, home: [cat.x, cat.y],
    steps: [
      { fly: [cat.x, cat.y] },
      { down: hookZ([cat.x, cat.y]) },
      { hook: true },
      { up: true },
      { fly: to },
      { down: hookZ(to) },
      { hook: false },
      { up: true },
      { fly: exit },
    ],
  };
  this.updateMode();
  return true;
};

/* The height the helicopter hovers at to hook or unhook the cat at world point p. */
helicopterMethods.hookZ = function (p) {
  return this.world.pixelZ(p[0], p[1]) + this.catHeight() + ROPE;
};

/* The height the helicopter flies at over its spot: CRUISE_HEIGHT, or
 * high enough to keep a cat on the rope CARRY_CLEARANCE off the ground. */
helicopterMethods.cruiseZ = function () {
  const h = this.helicopter, ground = this.world.pixelZ(h.x, h.y);
  return ground + (h.carrying ? Math.max(CRUISE_HEIGHT, CARRY_CLEARANCE + this.catHeight() + ROPE) : CRUISE_HEIGHT);
};

/* World units from the middle of the screen to past its corners: a
 * world unit moves at least 2 screen pixels, and the helicopter flies
 * CRUISE_HEIGHT pixels above its ground spot. */
helicopterMethods.offScreenReach = function () {
  const halfW = this.canvas.width / this.scale / 2, halfH = this.canvas.height / this.scale / 2;
  return Math.sqrt(halfW * halfW + halfH * halfH) / 2 + CRUISE_HEIGHT;
};

helicopterMethods.updateHelicopter = function (dt) {
  let h = this.helicopter, w = this.world;
  if (!h) return;
  h.time += dt;
  /* Flown by the visitor, it follows h.steps only while it hooks or
   * sets down the cat, and is steered between. */
  if (h.piloted && !h.steps.length) this.flyPiloted(dt);
  let left = dt;
  while (h && left > 0 && h.steps.length) {
    const step = h.steps[0], cruise = this.cruiseZ();
    if (step.fly) {
      const dx = step.fly[0] - h.x, dy = step.fly[1] - h.y, dist = Math.hypot(dx, dy);
      const move = Math.min(dist, FLY_SPEED * left);
      if (dist > 0) {
        h.dir = directionOf(dx, dy);
        h.x += dx / dist * move;
        h.y += dy / dist * move;
      }
      /* Follow the lie of the land at cruise height. */
      const dz = this.cruiseZ() - h.z;
      h.z += Math.sign(dz) * Math.min(Math.abs(dz), CLIMB_SPEED * left);
      left -= move / FLY_SPEED;
      if (move < dist) break;
    } else if (step.down !== undefined || step.up) {
      const target = step.up ? cruise : step.down, gap = target - h.z, climb = Math.min(Math.abs(gap), CLIMB_SPEED * left);
      h.z += Math.sign(gap) * climb;
      left -= climb / CLIMB_SPEED;
      if (climb < Math.abs(gap)) break;
    } else {
      /* Hook the cat on, or set it down where it hangs. */
      h.carrying = step.hook;
      if (!step.hook) {
        this.cat.x = h.x;
        this.cat.y = h.y;
        this.cat.z = null;
        this.showMeow();
        if (h.piloted) this.courierLanded();
      }
    }
    h.steps.shift();
    if (!h.steps.length && !h.piloted) this.helicopter = h = null;
    else if (!h.steps.length) this.notifyPilot();
  }
  if (h?.carrying) {
    this.cat.x = h.x;
    this.cat.y = h.y;
    this.cat.z = h.z - ROPE - this.catHeight();
  }
  if (h?.piloted) this.followHelicopter(dt);
};

/* A helicopter sprite or its shadow, as drawImage()'s arguments: row 0
 * the body in view `col`, row 1 the rotor in frame `col`, at world
 * (x, y, z), of helicopter `k`. */
helicopterMethods.helicopterSprite = function (img, row, col, x, y, z, k = this.helicopter) {
  const v = (row ? ROTOR_VIEWS : HELICOPTER_VIEWS)[col];
  return [img, col * HELICOPTER_CELL_W, row * HELICOPTER_CELL_H, v[0], v[1], ...spriteRect(this, k, v, x, y, z)];
};

/* The frame a rotor that has turned for `time` seconds shows. */
export function rotorFrame(time) {
  return 1 + Math.floor(time / ROTOR_FRAME_TIME) % 3;
}

/* One pixel of the rope's colour, stretched along it. */
let rope = null;
function ropePixel() {
  if (!rope) {
    rope = document.createElement("canvas");
    rope.width = rope.height = 1;
    const ctx = rope.getContext("2d");
    ctx.fillStyle = "#101010";
    ctx.fillRect(0, 0, 1, 1);
  }
  return rope;
}

/* The helicopter, as entries like vehicleSprites()' in viewport.js:
 * its shadow and that of the cat it carries (shadow: true, see
 * drawSprites()), then, over everything
 * but aircraft (over: true), the cat it carries on a rope, its body and
 * its rotor. */
helicopterMethods.helicopterSpriteList = function () {
  const h = this.helicopter, w = this.world;
  if (!h) return [];
  /* Shadow placement as in SetAircraftPosition(). */
  const gy = h.y - (h.z - w.pixelZ(h.x, h.y)) / 8;
  const out = [{ e: this.helicopterSprite(this.helicopterShadow, 0, h.dir, h.x, gy, w.pixelZ(h.x, gy)), shadow: true }];
  const catShadow = h.carrying ? this.catShadowSprite() : null;
  if (catShadow) out.push({ e: catShadow, shadow: true });
  if (h.carrying) {
    const r = this.catRect(), s = this.scale, o = this.originAt(h.x, h.y);
    const top = o[1] + Math.round((h.x + h.y - h.z) * s), cat = this.catSpriteAt();
    out.push({ e: [ropePixel(), 0, 0, 1, 1, Math.round(r[0] + r[2] / 2 - s / 2), top, s, r[1] - top], over: true });
    if (cat) out.push({ e: cat, over: true });
  }
  out.push({ e: this.helicopterSprite(this.helicopterSprites, 0, h.dir, h.x, h.y, h.z), over: true });
  out.push({ e: this.helicopterSprite(this.helicopterSprites, 1, rotorFrame(h.time), h.x, h.y, h.z + ROTOR_Z_OFFSET), over: true });
  return out;
};

/* The world direction, of length 1, that moves a point the way screen
 * vector (sx, sy) points, screen y running down: the inverse of
 * RemapCoords() (u = 2 (y - x), v = x + y). [0, 0] for no movement. */
export function screenToWorld(sx, sy) {
  const wx = (sy - sx / 2) / 2, wy = (sy + sx / 2) / 2, len = Math.hypot(wx, wy);
  return len ? [wx / len, wy / len] : [0, 0];
}

/* Is canvas pixel (px, py) on the helicopter's body, give or take HIT_SLOP? */
helicopterMethods.hitsHelicopter = function (px, py) {
  const h = this.helicopter;
  if (!h || !this.helicopterSprites) return false;
  const e = this.helicopterSprite(this.helicopterSprites, 0, h.dir, h.x, h.y, h.z), pad = HIT_SLOP * this.scale;
  return px >= e[5] - pad && py >= e[6] - pad && px < e[5] + e[7] + pad && py < e[6] + e[8] + pad;
};

/* The visitor takes the controls: the helicopter stops its errand and
 * hovers, the camera glides onto it and then follows it, and
 * steerHelicopter() flies it. A cat on the rope stays on it. */
helicopterMethods.takeHelicopter = function () {
  const h = this.helicopter;
  if (!h) return false;
  h.piloted = true;
  h.steps = [];
  h.steer = [0, 0];
  h.armed = true;
  this.updateMode();
  this.notifyPilot();
  return true;
};

/* Tell the controls (pilot.js) that what they offer may have changed. */
helicopterMethods.notifyPilot = function () {
  if (this.onPilotChange) this.onPilotChange();
};

/* Can the visitor set the cat down now: flying it, the cat on the rope,
 * and not busy hooking or unhooking? */
helicopterMethods.canDropCat = function () {
  const h = this.helicopter;
  return !!(h?.piloted && h.carrying && !h.steps.length);
};

/* Set the cat down on the free spot nearest the helicopter, if one is
 * within DROP_REACH: fly there, hover down, unhook and climb back.
 * Returns whether there was room. */
helicopterMethods.dropCat = function () {
  const h = this.helicopter;
  if (!this.canDropCat()) return false;
  const best = this.freeSpotsNear(h.x, h.y, DROP_REACH)[0];
  if (!best) return false;
  h.steps = [{ fly: best }, { down: this.hookZ(best) }, { hook: false }, { up: true }];
  h.armed = false;
  this.notifyPilot();
  return true;
};

/* Screen vector (sx, sy), each in -1..1, screen y running down: the
 * direction to fly in, and how fast, as a share of PILOT_SPEED. */
helicopterMethods.steerHelicopter = function (sx, sy) {
  const h = this.helicopter;
  if (!h || !h.piloted) return;
  h.steer = [sx, sy];
  this.touched();
};

/* The visitor lets go: the helicopter sets down any cat it carries on the
 * free spot in view nearest it, as on an errand, and flies off. */
helicopterMethods.releaseHelicopter = function () {
  const h = this.helicopter;
  if (!h || !h.piloted) return;
  h.piloted = false;
  this.notifyPilot();
  const reach = this.offScreenReach(), away = DIR_DELTA[h.dir], len = Math.hypot(away[0], away[1]);
  if (h.carrying) {
    /* With no free spot about as far as the screen reaches, the cat goes back where it was picked up. */
    const to = this.freeSpotsNear(h.x, h.y, this.offScreenReach())[0] || this.nearCamera(h.home[0], h.home[1]);
    h.steps = [{ fly: to }, { down: this.hookZ(to) }, { hook: false }, { up: true }, { fly: [to[0] + away[0] / len * reach, to[1] + away[1] / len * reach] }];
  } else {
    h.steps = [{ up: true }, { fly: [h.x + away[0] / len * reach, h.y + away[1] / len * reach] }];
  }
  this.updateMode();
};

/* A piloted helicopter: fly as steered at cruise height over the land,
 * and hook the cat on when flying over it. */
helicopterMethods.flyPiloted = function (dt) {
  const h = this.helicopter;
  const len = Math.min(1, Math.hypot(h.steer[0], h.steer[1]));
  if (len > 0) {
    const d = screenToWorld(h.steer[0], h.steer[1]);
    h.dir = directionOf(d[0], d[1]);
    h.x += d[0] * PILOT_SPEED * len * dt;
    h.y += d[1] * PILOT_SPEED * len * dt;
  }
  const dz = this.cruiseZ() - h.z;
  h.z += Math.sign(dz) * Math.min(Math.abs(dz), CLIMB_SPEED * dt);
  const cat = this.cat;
  if (h.carrying || !cat || cat.z !== null) return;
  const c = this.nearCamera(cat.x, cat.y), gap = Math.hypot(c[0] - h.x, c[1] - h.y);
  if (gap > REARM_REACH) h.armed = true;
  if (!h.armed || gap > PICKUP_REACH) return;
  h.steps = [{ fly: c }, { down: this.hookZ(c) }, { hook: true }, { up: true }];
  this.notifyPilot();
};

/* Keep the camera on a piloted helicopter. */
helicopterMethods.followHelicopter = function (dt) {
  const h = this.helicopter;
  /* Glide the camera's centre onto the helicopter's screen point. */
  const near = this.nearCamera(h.x, h.y), k = 1 - Math.exp(-CAMERA_FOLLOW * dt);
  const du = (near[1] - near[0]) * 2 - this.cu, dv = near[0] + near[1] - h.z - this.cv;
  if (Math.abs(du) + Math.abs(dv) > 0.01) {
    this.cu += du * k;
    this.cv += dv * k;
    this.wrap();
    this.invalidate();
  }
  /* Keep it on the copy of the map in view, so it never drifts far. */
  const k2 = this.nearestCopy(h.x, h.y), P = this.period();
  if (!k2[0] && !k2[1]) return;
  h.x += k2[0] * P;
  h.y += k2[1] * P;
  h.steps.forEach((step) => { if (step.fly) step.fly = [step.fly[0] + k2[0] * P, step.fly[1] + k2[1] * P]; });
  if (h.carrying) {
    this.cat.x = h.x;
    this.cat.y = h.y;
  }
};

/* Is the visitor flying the helicopter? */
helicopterMethods.piloting = function () {
  return !!this.helicopter?.piloted;
};
