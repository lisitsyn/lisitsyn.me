/*
 * Seagulls: flocks that wheel over the coast, moving along it now and
 * then or trailing a ship that passes, each gull flapping and gliding in
 * turn, and sometimes hanging on the wind. They fly under the clouds and over everything on the ground.
 * They are one 3D model (gullmodel.js), its wings beating about two joints,
 * drawn once every way it is seen. A press on one opens it in the window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIR_DELTA, GROUND_SHORE } from "../world/map.js";
import { SHOW_CALLS, SHOW_GULLS, isOn } from "../page/settings.js";
import { SIGN_TEXT, TEXT_HEIGHT } from "./money.js";
import { spriteIn, spriteRect } from "../vehicles/sprites.js";
import { turnOf } from "../vehicles/poses.js";
import { castBy, shadowOf } from "../vehicles/shadows.js";
import { drawModel } from "../render/model.js";
import { GULL_MODEL } from "./gullmodel.js";
import { penOf } from "../render/pen.js";
import { MAP_TILT, screenOf } from "../world/camera.js";

export const gullMethods = {};

/* A flock to every SHORE_PER_FLOCK tiles of shore, up to MAX_FLOCKS, at
 * least FLOCK_GAP tiles apart to begin with, each of FLOCK_SIZE gulls
 * (from, to). */
const SHORE_PER_FLOCK = 40, MAX_FLOCKS = 14, FLOCK_GAP = 10, FLOCK_SIZE = [3, 7];
/* What a flock wheels round: a place on the coast (FLOCK_COAST), or a
 * ship under way (FLOCK_SHIP); for STAY seconds (from, to), then the next:
 * a ship within SHIP_REACH world units SHIP_CHANCE of the time, else
 * another place on the coast within COAST_REACH. */
export const FLOCK_COAST = "coast", FLOCK_SHIP = "ship";
const STAY = [25, 60], SHIP_REACH = 200, SHIP_CHANCE = 0.5, COAST_REACH = 320;
/* A gull's speed in world units a second (from, to; a ship makes 12), how
 * fast it turns in radians a second, how far out it wheels, and how high
 * over the ground, which it climbs and sinks to at CLIMB units a second. */
const GULL_SPEED = [20, 27], GULL_TURN = 1.5, WHEEL = [20, 60], GULL_HEIGHT = [26, 46], CLIMB = 7;
/* A gull is GULL_FLAPPING, its wings going round FLAP_CYCLE at a frame
 * every FLAP_FRAME_TIME seconds, or GULL_GLIDING or GULL_HANGING, its
 * wings held out, each for so many seconds (from, to); one that has to
 * climb flaps. */
export const GULL_FLAPPING = "flapping", GULL_GLIDING = "gliding", GULL_HANGING = "hanging";
const FLAP_TIME = 0.36, FLAP_FOR = [0.7, 2], GLIDE_FOR = [1.5, 5], HANG_FOR = [6, 14];
/* A gull hangs facing the wind, the one the ships at anchor face
 * (shipWind in ships.js), flying through the air as fast as it blows,
 * WIND_SPEED, so it stays where it is. Turning up to HANG_LEAN radians off
 * the wind, one way and the other every HANG_SWAY seconds, it slips
 * across it and back, and bobs HANG_BOB units up and down every HANG_LIFT
 * seconds. It takes HANG_EASE seconds to come to a stop, or to get going
 * again. HANG_CHANCE of the glides that end within HANG_WITHIN radians of
 * the wind, over the coast, end so. */
const WIND_SPEED = 20, HANG_LEAN = 0.4, HANG_SWAY = 8, HANG_BOB = 1.5, HANG_LIFT = 3.1, HANG_EASE = 1.5;
const HANG_CHANCE = 0.5, HANG_WITHIN = 1;

/* Now and then, every CALL_EVERY seconds (from, to) a flock, one of its
 * gulls in view calls, its call rising over it in white as the money
 * does (money.js): the herring gull's long call, a drawn-out kee-ow and
 * then laughing kyows; its soft mew, near enough a cat's meow to name
 * the mew gull; or its ha-ha-ha alarm. */
const CALL_EVERY = [6, 20], CALLS = ["KEE-OW", "KYOW KYOW KYOW", "KYOW KYOW", "MEW", "MEW", "HA-HA-HA"];

/* The sheet: GULL_HEADINGS columns, from flying along the world's x axis
 * round towards its y axis, and a row for each of WINGS: how far, in radians,
 * the wings are raised at the shoulder, and beyond that at the elbow, and
 * how far the gull leans to its left. FLAPS of a beat, in which the tips
 * follow the shoulders BEAT_LAG behind; then gliding level, and leaning to
 * the left and the right in a turn. */
const GULL_HEADINGS = 32;
export const GULL_CELL = 15;
const FLAPS = 6, BEAT = [0.15, 0.62], TIP_BEAT = [-0.12, 0.5], BEAT_LAG = 1.1, GLIDING = [0.2, -0.3], LEAN = 0.42;
export const WINGS = [
  ...Array.from({ length: FLAPS }, (_, i) => {
    const a = 2 * Math.PI * i / FLAPS;
    return [BEAT[0] + BEAT[1] * Math.cos(a), TIP_BEAT[0] + TIP_BEAT[1] * Math.cos(a - BEAT_LAG), 0];
  }),
  [...GLIDING, 0], [...GLIDING, LEAN], [...GLIDING, -LEAN],
];
const GLIDE_ROW = FLAPS, LEFT_ROW = FLAPS + 1, RIGHT_ROW = FLAPS + 2;
const GULL_VIEW = [GULL_CELL, GULL_CELL, -(GULL_CELL >> 1), -(GULL_CELL >> 1)];
/* It leans while it turns by more than LEANS_AT radians a second, the turn
 * taken over LEAN_EASE seconds. */
const LEANS_AT = 0.35, LEAN_EASE = 0.4;
/* The wings' joints in the model, across and up: SHOULDER and ELBOW in
 * models/build_animals.py. */
const SHOULDER = [0.45, 0.25], ELBOW = 2.7;

function between(range) { return range[0] + Math.random() * (range[1] - range[0]); }

function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

/* `d` along one axis of a map that repeats every `period`, the short way round. */
function shortWay(d, period) { return d - Math.round(d / period) * period; }

/* The model's faces with its wings as `wings`, one of WINGS. */
const partOf = GULL_MODEL.names.map((name) => (name.startsWith("Inner") ? 1 : name.startsWith("Outer") ? 2 : 0));
export function gullFaces([raised, bent, lean]) {
  const cl = Math.cos(lean), sl = Math.sin(lean), turn = (y, z, a) => [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
  return GULL_MODEL.models[0].map((face) => {
    const part = partOf[face[0]], out = [face[0]], side = face[2] < 0 ? -1 : 1;
    for (let i = 1; i < face.length; i += 3) {
      let y = side * face[i + 1], z = face[i + 2];
      if (part === 2) {
        [y, z] = turn(y - ELBOW, z - SHOULDER[1], bent);
        y += ELBOW;
        z += SHOULDER[1];
      }
      if (part) {
        [y, z] = turn(y - SHOULDER[0], z - SHOULDER[1], raised);
        y += SHOULDER[0];
        z += SHOULDER[1];
      }
      y *= side;
      out.push(face[i], y * cl + z * sl, z * cl - y * sl);
    }
    return out;
  });
}

/* For the vehicle window: gliding. */
export const GULLS = { ...GULL_MODEL, models: [gullFaces(WINGS[GLIDE_ROW])] };

/* The gull flying at `heading` radians with WINGS[row], GULL_CELL square,
 * RGBA. As its wings are thinner than a pixel, it is drawn FINE times as big,
 * and a pixel is in it where COVERED of its FINE x FINE are, their colours
 * mixed. */
const FINE = 3, COVERED = 3, BIG = GULL_CELL * FINE;
const posed = WINGS.map(gullFaces), big = { width: BIG, height: BIG, data: new Uint8ClampedArray(BIG * BIG * 4) };
/* How far the model is turned to fly along `heading`. */
export const gullTurn = (heading) => turnOf([Math.cos(heading), Math.sin(heading)]);
export function gullPicture(heading, row) {
  drawModel(big, { ...GULL_MODEL, models: posed }, row, gullTurn(heading), MAP_TILT, FINE);
  const data = new Uint8ClampedArray(GULL_CELL * GULL_CELL * 4);
  for (let y = 0; y < GULL_CELL; y++) {
    for (let x = 0; x < GULL_CELL; x++) {
      const sum = [0, 0, 0];
      let n = 0;
      for (let k = 0; k < FINE * FINE; k++) {
        const p = ((y * FINE + Math.floor(k / FINE)) * BIG + x * FINE + k % FINE) * 4;
        if (!big.data[p + 3]) continue;
        n++;
        for (let c = 0; c < 3; c++) sum[c] += big.data[p + c];
      }
      if (n >= COVERED) data.set([...sum.map((v) => v / n), 255], (y * GULL_CELL + x) * 4);
    }
  }
  return data;
}

/* The sheet of every heading and wing, and the same in black for the shadows. */
function gullSheets() {
  const width = GULL_HEADINGS * GULL_CELL, height = WINGS.length * GULL_CELL;
  const sheets = [0, 1].map(() => {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return { c, ctx: penOf(c) };
  });
  const img = sheets[0].ctx.createImageData(GULL_CELL, GULL_CELL);
  for (let row = 0; row < WINGS.length; row++) {
    for (let col = 0; col < GULL_HEADINGS; col++) {
      img.data.set(gullPicture(col / GULL_HEADINGS * 2 * Math.PI, row));
      sheets[0].ctx.putImageData(img, col * GULL_CELL, row * GULL_CELL);
      for (let p = 0; p < img.data.length; p += 4) img.data.fill(0, p, p + 3);
      sheets[1].ctx.putImageData(img, col * GULL_CELL, row * GULL_CELL);
    }
  }
  return sheets.map(({ c }) => c);
}

/* The middles of the shore tiles of world w, as world points [x, y]. */
export function shorePlaces(w) {
  const out = [];
  for (let t = 0; t < w.ground.length; t++) {
    if (w.ground[t] === GROUND_SHORE) out.push([t % w.size * 16 + 8, Math.floor(t / w.size) * 16 + 8]);
  }
  return out;
}

/* Put the flocks out, the first on the shore nearest where the map starts. */
gullMethods.attachSeagulls = function () {
  const w = this.world, P = this.period(), start = this.start || w.startTile();
  [this.gullSheet, this.gullShadows] = gullSheets();
  this.shore = shorePlaces(w);
  this.flocks = [];
  this.gulls = [];
  if (!this.shore.length) return;
  const away = (p, x, y) => Math.hypot(shortWay(p[0] - x, P), shortWay(p[1] - y, P));
  const homes = [this.shore.reduce((a, b) => away(b, start[0] * 16, start[1] * 16) < away(a, start[0] * 16, start[1] * 16) ? b : a)];
  const wanted = Math.min(MAX_FLOCKS, Math.ceil(this.shore.length / SHORE_PER_FLOCK));
  for (let tries = 0; homes.length < wanted && tries < 20 * wanted; tries++) {
    const p = pick(this.shore);
    if (homes.every((h) => away(p, h[0], h[1]) >= FLOCK_GAP * 16)) homes.push(p);
  }
  homes.forEach(([x, y]) => {
    const flock = { state: FLOCK_COAST, x, y, ship: null, left: between(STAY), call: between(CALL_EVERY) }, turn = Math.random() < 0.5 ? 1 : -1;
    this.flocks.push(flock);
    for (let n = Math.floor(between([FLOCK_SIZE[0], FLOCK_SIZE[1] + 1])); n > 0; n--) {
      const at = Math.random() * 2 * Math.PI, wheel = between(WHEEL), height = between(GULL_HEIGHT);
      const gx = x + Math.cos(at) * wheel, gy = y + Math.sin(at) * wheel;
      this.gulls.push({
        flock, turn, wheel, height, speed: between(GULL_SPEED), heading: at + turn * Math.PI / 2,
        x: gx, y: gy, z: w.pixelZ(gx, gy) + height, state: GULL_GLIDING, left: between(GLIDE_FOR), time: 0, way: 1, hung: 0, lean: 0, turning: 0,
      });
    }
  });
  this.updateMode();
};

/* What `flock` wheels round next. */
function moveOn(view, flock) {
  const P = view.period(), near = (p, reach) => Math.hypot(shortWay(p.x - flock.x, P), shortWay(p.y - flock.y, P)) <= reach;
  const ships = view.ships.filter((k) => !(k.anchored > 0) && !(k.docked > 0) && near(k, SHIP_REACH));
  flock.left = between(STAY);
  flock.ship = ships.length && Math.random() < SHIP_CHANCE ? pick(ships) : null;
  flock.state = flock.ship ? FLOCK_SHIP : FLOCK_COAST;
  if (flock.ship) return;
  /* From far out behind a ship there may be no shore in reach: back to any. */
  const places = view.shore.filter((p) => near({ x: p[0], y: p[1] }, COAST_REACH));
  [flock.x, flock.y] = pick(places.length ? places : view.shore);
}

/* What gull k does after what it is doing: `climbing`, or facing the wind,
 * which is at `wind` radians, or neither. */
function nextState(k, climbing, wind) {
  if (climbing || k.state === GULL_HANGING) return GULL_FLAPPING;
  if (k.state === GULL_FLAPPING) return GULL_GLIDING;
  const facing = Math.abs(shortWay(wind - k.heading, 2 * Math.PI)) < HANG_WITHIN;
  return facing && !k.flock.ship && Math.random() < HANG_CHANCE ? GULL_HANGING : GULL_FLAPPING;
}

/* Fly gull k on by dt seconds round its flock's place: straight for it
 * from far off, and round it at `wheel` from it, spiralling out from
 * nearer. Hanging, it keeps to the wind instead, which it faces at `wind`
 * radians. k.way is how much of its own way it makes over the ground, from
 * 0, hanging, to 1. */
function fly(w, k, dt, period, wind) {
  const hanging = k.state === GULL_HANGING;
  let want = wind;
  if (hanging) {
    k.hung += dt;
    want += k.lean * Math.sin(k.hung / HANG_SWAY * 2 * Math.PI);
  } else {
    const dx = shortWay(k.flock.x - k.x, period), dy = shortWay(k.flock.y - k.y, period), d = Math.hypot(dx, dy) || 1;
    want = Math.atan2(dy, dx) - k.turn * Math.min(0.75 * Math.PI, Math.PI / 2 * k.wheel / d);
  }
  const off = shortWay(want - k.heading, 2 * Math.PI), most = GULL_TURN * dt;
  const turned = Math.max(-most, Math.min(most, off));
  k.heading = shortWay(k.heading + turned, 2 * Math.PI);
  if (dt > 0) k.turning += (turned / dt - k.turning) * Math.min(1, dt / LEAN_EASE);
  k.way = hanging ? Math.max(0, k.way - dt / HANG_EASE) : Math.min(1, k.way + dt / HANG_EASE);
  /* Against the wind it makes way only by the difference: across it. */
  const c = Math.cos(k.heading), s = Math.sin(k.heading), own = k.way * k.speed, blown = (1 - k.way) * WIND_SPEED;
  k.x += (c * own + (c - Math.cos(wind)) * blown) * dt;
  k.y += (s * own + (s - Math.sin(wind)) * blown) * dt;
  k.x -= Math.floor(k.x / period) * period;
  k.y -= Math.floor(k.y / period) * period;
  const bob = hanging ? HANG_BOB * Math.sin(k.hung / HANG_LIFT * 2 * Math.PI) : 0;
  const rise = w.pixelZ(k.x, k.y) + k.height + bob - k.z, climbing = rise > 2;
  k.z += Math.max(-CLIMB * dt, Math.min(CLIMB * dt, rise));
  k.time += dt;
  k.left -= dt;
  if (k.left > 0 && !(climbing && k.state !== GULL_FLAPPING)) return;
  k.state = nextState(k, climbing, wind);
  k.left = between(k.state === GULL_FLAPPING ? FLAP_FOR : k.state === GULL_GLIDING ? GLIDE_FOR : HANG_FOR);
  if (k.state !== GULL_HANGING) return;
  k.hung = 0;
  k.lean = Math.random() < 0.5 ? HANG_LEAN : -HANG_LEAN;
}

gullMethods.updateSeagulls = function (dt) {
  if (!this.gulls.length) return;
  this.flocks.forEach((flock) => {
    flock.left -= dt;
    if (flock.left <= 0 || flock.ship?.anchored > 0 || flock.ship?.docked > 0) moveOn(this, flock);
    if (flock.ship) {
      flock.x = flock.ship.x;
      flock.y = flock.ship.y;
    }
  });
  const period = this.period(), [wx, wy] = DIR_DELTA[this.shipWind || 0], wind = Math.atan2(wy, wx);
  this.gulls.forEach((k) => { fly(this.world, k, dt, period, wind); });
  if (this.gullsCall) this.flocks.forEach((flock) => { this.callFrom(flock, dt); });
};

/* After its time is up, one of `flock`'s gulls in view calls (CALL_EVERY).
 * Calls start once the text's font has loaded (gullsCall, main.js). */
gullMethods.callFrom = function (flock, dt) {
  flock.call -= dt;
  if (flock.call > 0) return;
  flock.call = between(CALL_EVERY);
  if (!isOn(SHOW_GULLS) || !isOn(SHOW_CALLS)) return;
  const heard = this.gulls.filter((k) => k.flock === flock).map((k) => this.gullCallPoint(k)).filter((p) => this.textPointShows(p));
  if (heard.length) this.addTextAt(pick(heard), pick(CALLS), SIGN_TEXT, -1);
};

/* The screen pixel (from the map origin) a call from gull k rises from:
 * just over it. */
gullMethods.gullCallPoint = function (k) {
  const [u, v] = screenOf(k.x, k.y, k.z);
  return [u, v - (GULL_CELL >> 1) - TEXT_HEIGHT];
};

/* Gull k's cell of the sheet, [column, row]. Its heading turns from the
 * map's x to its y axis, which is to its left. */
export function gullCell(k) {
  const col = ((Math.round(k.heading / (2 * Math.PI) * GULL_HEADINGS) % GULL_HEADINGS) + GULL_HEADINGS) % GULL_HEADINGS;
  if (k.state === GULL_FLAPPING) return [col, Math.floor(k.time / FLAP_TIME * FLAPS) % FLAPS];
  return [col, k.state === GULL_HANGING || Math.abs(k.turning) < LEANS_AT ? GLIDE_ROW : k.turning > 0 ? LEFT_ROW : RIGHT_ROW];
}

/* The gulls in view, as entries like vehicleSprites()' in viewport.js:
 * { shadows, over }. Shadows are where the sun throws them (shadowOf() in vehicles/shadows.js). */
gullMethods.seagullSprites = function () {
  const w = this.world, shadows = [], over = [];
  if (!isOn(SHOW_GULLS)) return { shadows, over };
  this.gulls.forEach((k) => {
    const at = shadowOf(k.x, k.y, k.z, (x, y) => w.pixelZ(x, y));
    const e = this.gullSprite(k, this.gullSheet, k.x, k.y, k.z), shadow = castBy(this.gullSprite(k, this.gullShadows, at.x, at.y, at.z), at);
    if (e) over.push({ e, over: true });
    if (shadow) shadows.push({ e: shadow, shadow: true });
  });
  return { shadows, over };
};
gullMethods.gullSprite = function (k, sheet, x, y, z) {
  const [col, row] = gullCell(k);
  return spriteIn(this, sheet, col * GULL_CELL, row * GULL_CELL, GULL_CELL, GULL_CELL, spriteRect(this, k, GULL_VIEW, x, y, z));
};

/* The gull at canvas pixel (px, py), as { kind, type, turn } for the window,
 * or null: within GULL_REACH sprite pixels of its middle, as it is small and
 * on the move. */
const GULL_REACH = 6;
gullMethods.gullAt = function (px, py) {
  if (!isOn(SHOW_GULLS)) return null;
  const k = this.gulls.find((gull) => {
    const e = this.gullSprite(gull, this.gullSheet, gull.x, gull.y, gull.z);
    return e && Math.hypot(px - e[5] - e[7] / 2, py - e[6] - e[8] / 2) <= GULL_REACH * this.scale;
  });
  return k ? { kind: "gull", type: 0, turn: gullTurn(k.heading) } : null;
};
