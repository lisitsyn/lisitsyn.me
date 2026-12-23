/*
 * Seagulls: flocks that wheel over the coast, moving along it now and
 * then or trailing a ship that passes, each gull flapping and gliding in
 * turn, and sometimes hanging on the wind. They fly under the clouds and over everything on the ground.
 * OpenGFX has none, so they are drawn here, pixel by pixel.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { DIR_DELTA, GROUND_SHORE } from "../world/map.js";
import { SHOW_GULLS, isOn } from "../page/settings.js";
import { SIGN_TEXT, TEXT_HEIGHT } from "./money.js";
import { spriteIn, spriteRect } from "../vehicles/sprites.js";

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
const FLAP_FRAME_TIME = 0.09, FLAP_FOR = [0.7, 2], GLIDE_FOR = [1.5, 5], HANG_FOR = [6, 14];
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
 * round towards its y axis, and a row for each of WINGS: how far the wings
 * rise, in world units per unit out, near the body and at the tips. */
const GULL_HEADINGS = 16;
export const GULL_CELL = 11;
const WINGS = [[0.9, 1.1], [0.35, -0.1], [-0.6, -1]], FLAP_CYCLE = [0, 1, 2, 1], GLIDE_ROW = 1;
const GULL_VIEW = [GULL_CELL, GULL_CELL, -(GULL_CELL >> 1), -(GULL_CELL >> 1)];
/* Its shape in world units: half its span, how far the tips trail, how
 * deep the wings are at the body, half its length and half its width. */
const SPAN = 1.65, SWEEP = 0.45, CHORD = 0.5, LENGTH = 0.8, GIRTH = 0.12;
const WHITE = [255, 255, 252], GREY = [212, 219, 228], TIP = [44, 46, 54], BEAK = [240, 172, 40];

function between(range) { return range[0] + Math.random() * (range[1] - range[0]); }

function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

/* `d` along one axis of a map that repeats every `period`, the short way round. */
function shortWay(d, period) { return d - Math.round(d / period) * period; }

/* The pixels of the gull flying at `heading` radians with WINGS[row], as
 * [x, y, colour] in its cell, later ones over earlier ones. */
export function gullPixels(heading, row) {
  const f = [Math.cos(heading), Math.sin(heading)], g = [-f[1], f[0]], mid = GULL_CELL >> 1, out = [];
  /* The point `ahead` of its middle, `aside` to a side and `up`, as RemapCoords() shows it. */
  const plot = (ahead, aside, up, colour) => {
    const x = f[0] * ahead + g[0] * aside, y = f[1] * ahead + g[1] * aside;
    out.push([mid + Math.round((y - x) * 2), mid + Math.round(x + y - up), colour]);
  };
  const [inner, outer] = WINGS[row], bend = SPAN * 0.45;
  for (let u = 0; u <= SPAN; u += 0.05) {
    const up = u < bend ? u * inner : bend * inner + (u - bend) * outer, back = u < bend ? 0 : (u - bend) / (SPAN - bend) * SWEEP;
    /* White along the front, grey behind it, and narrower towards the black tips. */
    for (let c = CHORD * (1 - 0.6 * u / SPAN); c >= 0; c -= 0.05) {
      for (const side of [-1, 1]) plot(0.25 - back - c, side * u, up, u > SPAN * 0.84 ? TIP : c > CHORD * 0.35 ? GREY : WHITE);
    }
  }
  for (let a = -LENGTH; a <= LENGTH; a += 0.05) {
    for (const side of [-GIRTH, 0, GIRTH]) plot(a, side * (1 - Math.abs(a) / LENGTH), 0, WHITE);
  }
  plot(LENGTH + 0.2, 0, 0, BEAK);
  return out;
}

/* The sheet of every heading and wing, in its colours or, for the shadows, black. */
function gullSheet(black) {
  const c = document.createElement("canvas");
  c.width = GULL_HEADINGS * GULL_CELL;
  c.height = WINGS.length * GULL_CELL;
  const ctx = c.getContext("2d"), img = ctx.createImageData(c.width, c.height);
  for (let row = 0; row < WINGS.length; row++) {
    for (let col = 0; col < GULL_HEADINGS; col++) {
      for (const [x, y, rgb] of gullPixels(col / GULL_HEADINGS * 2 * Math.PI, row)) {
        img.data.set(black ? [0, 0, 0, 255] : [...rgb, 255], ((row * GULL_CELL + y) * c.width + col * GULL_CELL + x) * 4);
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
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
  this.gullSheet = gullSheet(false);
  this.gullShadows = gullSheet(true);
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
        x: gx, y: gy, z: w.pixelZ(gx, gy) + height, state: GULL_GLIDING, left: between(GLIDE_FOR), time: 0, way: 1, hung: 0, lean: 0,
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
  k.heading = shortWay(k.heading + Math.max(-most, Math.min(most, off)), 2 * Math.PI);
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
  if (!isOn(SHOW_GULLS)) return;
  const heard = this.gulls.filter((k) => k.flock === flock).map((k) => this.gullCallPoint(k)).filter((p) => this.textPointShows(p));
  if (heard.length) this.addTextAt(pick(heard), pick(CALLS), SIGN_TEXT, -1);
};

/* The screen pixel (from the map origin) a call from gull k rises from:
 * just over it. */
gullMethods.gullCallPoint = function (k) {
  return [(k.y - k.x) * 2, k.x + k.y - k.z - (GULL_CELL >> 1) - TEXT_HEIGHT];
};

/* The gulls in view, as entries like vehicleSprites()' in viewport.js:
 * { shadows, over }. Shadows are placed as in SetAircraftPosition(). */
gullMethods.seagullSprites = function () {
  const w = this.world, shadows = [], over = [];
  if (!isOn(SHOW_GULLS)) return { shadows, over };
  this.gulls.forEach((k) => {
    const col = (Math.round(k.heading / (2 * Math.PI) * GULL_HEADINGS) + GULL_HEADINGS) % GULL_HEADINGS;
    const row = k.state === GULL_FLAPPING ? FLAP_CYCLE[Math.floor(k.time / FLAP_FRAME_TIME) % FLAP_CYCLE.length] : GLIDE_ROW;
    const sprite = (sheet, y, z) => spriteIn(this, sheet, col * GULL_CELL, row * GULL_CELL, GULL_CELL, GULL_CELL, spriteRect(this, k, GULL_VIEW, k.x, y, z));
    const e = sprite(this.gullSheet, k.y, k.z), gy = k.y - (k.z - w.pixelZ(k.x, k.y)) / 8, shadow = sprite(this.gullShadows, gy, w.pixelZ(k.x, gy));
    if (e) over.push({ e, over: true });
    if (shadow) shadows.push({ e: shadow, shadow: true });
  });
  return { shadows, over };
};
