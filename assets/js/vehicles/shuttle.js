/*
 * The helicopter to the oil rigs: it flies from the heliport on a tower
 * in the biggest town (world/heliport.js) out to one of the rigs
 * (world/oilrigs.js), and back, to each rig in turn.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { HELIPORT_PAD } from "../world/heliport.js";
import { RIG_PAD } from "../world/oilrigs.js";
import { onSprite } from "./lights.js";
import { CLIMB_SPEED, CRUISE_HEIGHT, FLY_SPEED, ROTOR_Z_OFFSET, directionOf, rotorFrame } from "./helicopter.js";

export const shuttleMethods = {};

/* It waits on each helipad for WAIT seconds (from, to), at first for
 * FIRST_WAIT; its rotor stops ROTOR_REST seconds after it lands and
 * starts as long before it leaves. Then it climbs straight up to
 * CRUISE_HEIGHT above the ground, flies straight there, gathering speed
 * and slowing by ACCELERATION world units a second each second, never
 * under CREEP, and comes straight down. */
const WAIT = [8, 16], FIRST_WAIT = 5, ROTOR_REST = 2, ACCELERATION = 24, CREEP = 3;
/* Lower than PAD_LOW world units over the helipad it is drawn among the
 * buildings, so what is nearer the viewer covers it; higher, over them. */
const PAD_LOW = 40;
/* Its shadow falls on the helipad within PAD_HALF world units of its middle. */
const PAD_HALF = 7;

/* The helipads it flies between: the heliport's, then each rig's, the
 * nearest first, as world points [x, y, z]; [] without either. */
export function shuttlePads(world) {
  const h = world.heliport;
  if (!h || !world.rigs?.length) return [];
  const home = [h.x * 16 + HELIPORT_PAD[0], h.y * 16 + HELIPORT_PAD[1], world.tileHeight(h.x, h.y) * 8 + HELIPORT_PAD[2]];
  const far = (p) => Math.hypot(p[0] - home[0], p[1] - home[1]);
  const rigs = world.rigs.map((r) => [r.x * 16 + RIG_PAD[0], r.y * 16 + RIG_PAD[1], RIG_PAD[2]]).sort((a, b) => far(a) - far(b));
  return [home, ...rigs];
}

/* On the heliport, about to leave for the nearest rig. */
shuttleMethods.attachShuttle = function () {
  const pads = shuttlePads(this.world);
  if (!pads.length) return;
  const [x, y, z] = pads[0];
  this.shuttle = { x, y, z, pads, pad: pads[0], rig: 0, dir: directionOf(pads[1][0] - x, pads[1][1] - y), speed: 0, time: 0, rested: ROTOR_REST, wait: FIRST_WAIT, phase: "wait" };
  this.updateMode();
};

/* The helipad it flies to next: from the heliport the next rig's in turn,
 * from a rig the heliport's. */
function nextPad(k) {
  if (k.pad !== k.pads[0]) return k.pads[0];
  k.rig = k.rig % (k.pads.length - 1) + 1;
  return k.pads[k.rig];
}

/* `from` moved towards `to` by `by` at most. */
function towards(from, to, by) {
  return from + Math.sign(to - from) * Math.min(Math.abs(to - from), by);
}

shuttleMethods.updateShuttle = function (dt) {
  const k = this.shuttle;
  if (!k) return;
  const cruise = this.world.pixelZ(k.x, k.y) + CRUISE_HEIGHT;
  if (k.phase === "wait") {
    k.wait -= dt;
    k.rested += dt;
    if (rotorTurns(k)) k.time += dt;
    if (k.wait > 0) return;
    k.phase = "up";
    k.pad = nextPad(k);
    return;
  }
  k.time += dt;
  if (k.phase === "up") {
    k.z = towards(k.z, cruise, CLIMB_SPEED * dt);
    if (k.z === cruise) k.phase = "fly";
  } else if (k.phase === "fly") {
    const dx = k.pad[0] - k.x, dy = k.pad[1] - k.y, left = Math.hypot(dx, dy);
    k.speed = Math.min(k.speed + ACCELERATION * dt, FLY_SPEED, CREEP + Math.sqrt(2 * ACCELERATION * left));
    const move = Math.min(left, k.speed * dt);
    if (move < left) {
      k.dir = directionOf(dx, dy);
      k.x += dx / left * move;
      k.y += dy / left * move;
    } else {
      [k.x, k.y] = k.pad;
      k.speed = 0;
      k.phase = "down";
    }
    /* Follow the lie of the land. */
    k.z = towards(k.z, cruise, CLIMB_SPEED * dt);
  } else {
    k.z = towards(k.z, k.pad[2], CLIMB_SPEED * dt);
    if (k.z !== k.pad[2]) return;
    k.phase = "wait";
    k.rested = 0;
    k.wait = WAIT[0] + Math.random() * (WAIT[1] - WAIT[0]);
  }
};

function rotorTurns(k) {
  return k.phase !== "wait" || k.rested < ROTOR_REST || k.wait < ROTOR_REST;
}

/* How high what its shadow falls on is at world point (x, y): a helipad or the ground. */
function surface(world, k, x, y) {
  const pad = k.pads.find((p) => Math.abs(p[0] - x) <= PAD_HALF && Math.abs(p[1] - y) <= PAD_HALF);
  return pad ? pad[2] : world.pixelZ(x, y);
}

/* It in view, as entries like vehicleSprites()' in viewport.js: { shadows,
 * among, over }, its body and rotor in `among`, to go among the buildings
 * by depth, while it is low over a helipad, else in `over`. */
shuttleMethods.shuttleSprites = function () {
  const k = this.shuttle, out = { shadows: [], among: [], over: [] };
  if (!k || !this.helicopterSprites) return out;
  const under = surface(this.world, k, k.x, k.y), gy = k.y - (k.z - under) / 8;
  const shows = (e) => e[5] + e[7] >= 0 && e[6] + e[8] >= 0 && e[5] <= this.canvas.width && e[6] <= this.canvas.height;
  const shadow = this.helicopterSprite(this.helicopterShadow, 0, k.dir, k.x, gy, surface(this.world, k, k.x, gy), k);
  if (k.phase !== "wait" && shows(shadow)) out.shadows.push({ e: shadow, shadow: true });
  const low = k.phase !== "fly" && k.pads.some((p) => p[0] === k.x && p[1] === k.y && k.z - p[2] < PAD_LOW);
  const p = this.nearCamera(k.x, k.y);
  [this.helicopterSprite(this.helicopterSprites, 0, k.dir, k.x, k.y, k.z, k),
    this.helicopterSprite(this.helicopterSprites, 1, rotorTurns(k) ? rotorFrame(k.time) : 0, k.x, k.y, k.z + ROTOR_Z_OFFSET, k)].forEach((e) => {
    if (!shows(e)) return;
    if (low) out.among.push({ e, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: p[0] + p[1], standing: true });
    else out.over.push({ e, over: true });
  });
  return out;
};

/* Whether it is in view and moving, for the frame rate (frameMs() in viewport.js). */
shuttleMethods.shuttleMoving = function (sprites) {
  return !!this.shuttle && rotorTurns(this.shuttle) && sprites.among.length + sprites.over.length > 0;
};

/* Whether it is drawn at canvas pixel (px, py), give or take SHUTTLE_SLOP
 * sprite pixels; its rotor does not count. */
const SHUTTLE_SLOP = 3;
shuttleMethods.hitsShuttle = function (px, py) {
  const k = this.shuttle;
  if (!k || !this.helicopterSprites) return false;
  return onSprite(this.helicopterPixels, this.helicopterSprite(this.helicopterSprites, 0, k.dir, k.x, k.y, k.z, k), px, py, SHUTTLE_SLOP);
};
