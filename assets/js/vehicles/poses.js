/*
 * How the vehicles' 3D models (trainmodels.js, roadmodels.js,
 * shipmodels.js, aircraftmodels.js, cyclistmodels.js) stand on the map: which way each is
 * turned, pitched and banked, and where on the canvas that puts it.
 * render/meshes.js draws them with the GPU, render/model.js without.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { AIRCRAFT } from "./aircraftmodels.js";
import { CARS } from "./cars.js";
import { CYCLIST_MODELS } from "./cyclistmodels.js";
import { ROAD_VEHICLES } from "./roadmodels.js";
import { SHIPS } from "./shipmodels.js";
import { TRAINS } from "./trainmodels.js";
import { DIR_DELTA } from "../world/map.js";
import { COS_VIEW, camera, onModel, screenOf } from "../world/camera.js";
import { wrap } from "../world/wrap.js";
import { clamp } from "../world/clamp.js";

/* A world unit along the ground is GROUND model units long, and one of
 * height RISE high (onModel() in world/camera.js). */
const GROUND = 2 * Math.SQRT2, RISE = 1 / COS_VIEW;

/* What of a model is drawn: all of it; its shadow, flat on the ground, in
 * black; its windows alone, lit; or its reflection in the water. */
export const BODY = 0, SHADOW = 1, WINDOWS = 2, REFLECTION = 3;
/* Reflections reach this many times further below the water than the ship
 * stands above it, more than a calm mirror would, so that from high above
 * more of them shows past the hull. */
const REFLECTION_STRETCH = 1.4;
/* A shadow's thickness, of its model's; not 0, which would leave its
 * faces no way to face. */
const FLAT = 0.001;

/* OpenGFX draws vehicles foreshortened by the way they go. So are the
 * models, each kind its length, width and height by these: side on, on
 * the diagonals the roads and tracks run along, and end on. */
const WHOLE = [1, 1, 1];
const ON_THE_ROAD = [WHOLE, [0.75, 0.95, 0.9], [0.72, 1, 1]];
const SETS = {
  train: { set: TRAINS, squash: [WHOLE, [0.75, 0.95, 0.86], WHOLE] },
  road: { set: ROAD_VEHICLES, squash: ON_THE_ROAD },
  car: { set: CARS, squash: ON_THE_ROAD },
  ship: { set: SHIPS, squash: [WHOLE, [0.96, 0.95, 1], WHOLE] },
  aircraft: { set: AIRCRAFT, squash: [WHOLE, WHOLE, WHOLE] },
  cyclist: { set: CYCLIST_MODELS, squash: [WHOLE, WHOLE, WHOLE] },
};
/* The helicopter is the last of the aircraft's models. */
export const HELICOPTER = 6;

/* Lit windows (WINDOWS): warm, as the towns' (WINDOW_COLOURS in
 * render/citylights.js), each a little brighter or darker than the next,
 * the share of them that is lit; the aircraft's cabins all alike. */
const WARM = [255, 204, 115], CABIN = [255, 214, 140];
const GLOWS = {
  train: { names: ["Glass", "Glass shine"], colour: WARM, share: 1, vary: 0.3 },
  ship: { names: ["Window"], colour: WARM, share: 0.9, vary: 0.3 },
  aircraft: { names: ["Window"], colour: CABIN, share: 1, vary: 0 },
};

/* The rotors: what turns, and about which axis. The tail's is behind TAIL.
 * And a cyclist's legs, whose feet go round with the pedals: a point of
 * them as far as it is down from the hip, HIP high, to the pedals, LEG
 * lower, on a circle of radius CRANK; the right leg half a turn after
 * the left. */
export const STILL = 0, MAIN_ROTOR = 1, TAIL_ROTOR = 2, LEFT_LEG = 3, RIGHT_LEG = 4;
const CRANK = 0.9, LEG = 3.1, HIP = 5.3;
const TAIL = -10;

function meanOf(points) {
  return [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);
}

/* A model as it is drawn: its faces as { points, shade, glow, spin, hub },
 * shade being its material's [ramp, base, gain, across, dither], glow its
 * colour when lit, or null, and hub the point it spins about, or a
 * leg's [CRANK, LEG, HIP]; `points`,
 * the corners of all that does not spin; `reach`, [low, high] corners of
 * the box all of it stays in; and `light`. */
function modelFrom(kind, set, model) {
  const glows = GLOWS[kind], faces = model.map((face, n) => {
    const points = [];
    for (let i = 1; i < face.length; i += 3) points.push(face.slice(i, i + 3));
    const name = set.names[face[0]], pick = wrap(Math.sin((n + 1) * 12.9898) * 43758.5453, 1);
    const lit = glows?.names.includes(name) && pick < glows.share, k = 1 + (glows?.vary ?? 0) * (((pick * 97) % 1) - 0.5);
    const leg = kind === "cyclist" && name.startsWith("Leg");
    const spin = leg ? meanOf(points)[1] > 0 ? LEFT_LEG : RIGHT_LEG : name !== "Rotor" ? STILL : points[0][0] < TAIL ? TAIL_ROTOR : MAIN_ROTOR;
    return { points, shade: set.materials[face[0]], glow: lit ? glows.colour.map((c) => Math.min(255, Math.round(c * k))) : null, spin, hub: leg ? [CRANK, LEG, HIP] : [0, 0, 0] };
  });
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  function reachTo(p, by) {
    p.forEach((v, i) => {
      low[i] = Math.min(low[i], v - by[i]);
      high[i] = Math.max(high[i], v + by[i]);
    });
  }
  const points = faces.filter((f) => f.spin === STILL).flatMap((f) => f.points);
  points.forEach((p) => { reachTo(p, [0, 0, 0]); });
  faces.filter((f) => f.spin >= LEFT_LEG).forEach((f) => { f.points.forEach((p) => { reachTo(p, [CRANK, 0, CRANK]); }); });
  [MAIN_ROTOR, TAIL_ROTOR].forEach((spin) => {
    const blades = faces.filter((f) => f.spin === spin);
    if (!blades.length) return;
    const hub = meanOf(blades.flatMap((f) => f.points)), [a, b] = spin === MAIN_ROTOR ? [0, 1] : [0, 2];
    const far = Math.max(...blades.flatMap((f) => f.points.map((p) => Math.hypot(p[a] - hub[a], p[b] - hub[b]))));
    blades.forEach((f) => { f.hub = hub; });
    reachTo(hub, spin === MAIN_ROTOR ? [far, far, 0.5] : [far, 0.5, far]);
  });
  return { kind, faces, points, light: set.light, reach: [low, high] };
}

/* Every model of every kind, one after another, and where a kind's start. */
export const MODELS = [], FIRST = {};
for (const kind in SETS) {
  FIRST[kind] = MODELS.length;
  SETS[kind].set.models.forEach((model) => { MODELS.push(modelFrom(kind, SETS[kind].set, model)); });
}

/* How far a vehicle going `way`, a world vector, is turned on screen: 0
 * going right, a quarter turn going up. World x runs down to the left and
 * y down to the right (onModel()). */
export function turnOf(way) {
  const [right, away] = onModel(way[0], way[1]);
  return Math.atan2(away, right);
}

/* The world's unit vector that way: turnOf()'s inverse. */
export function wayOf(turn) {
  const c = Math.cos(turn) * Math.SQRT1_2, s = Math.sin(turn) * Math.SQRT1_2;
  return [-s - c, c - s];
}

export function turnOfDir(dir) { return turnOf(DIR_DELTA[dir]); }

/* How far vehicle k is turned as it is drawn: `facing`, which follows its
 * Direction `dir` smoothly once it moves. */
export function facingOf(k) { return k.facing ?? turnOfDir(k.dir); }

/* How far it is from turn `a` to turn `b`, the short way round, more than
 * 0 to the left. */
export function turnBetween(a, b) {
  const d = (b - a) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d <= -Math.PI ? d + 2 * Math.PI : d;
}

/* Turn `from` towards `to` by `by` at most; at once with nothing to turn from. */
export function easeTurn(from, to, by) {
  if (from === undefined) return to;
  const d = turnBetween(from, to);
  return Math.abs(d) <= by ? to : from + Math.sign(d) * by;
}

/* How steep ground that climbs `up` world units over `along` of them is, in radians. */
export function steepness(up, along) {
  return Math.atan2(up * RISE, along * GROUND);
}

function squashOf(kind, turn) {
  const [side, diagonal, end] = SETS[kind].squash;
  const t = Math.abs(Math.atan2(Math.sin(turn), Math.abs(Math.cos(turn)))) / (Math.PI / 4);
  const [a, b, f] = t < 1 ? [side, diagonal, t] : [diagonal, end, t - 1];
  return a.map((v, i) => v + (b[i] - v) * f);
}

/* The pose of vehicle `type` of `kind`, turned `turn`: { model, its number
 * in MODELS, turn, pitch (nose up), roll (left wing up), spin of the
 * rotor, part, form (by which its length, width and height are drawn), box
 * }, box being the [left, top, width, height] it is drawn in, in whole
 * sprite pixels from its origin. */
export function poseOf(kind, type, turn, { pitch = 0, roll = 0, spin = 0, part = BODY } = {}) {
  const model = FIRST[kind] + type, form = squashOf(kind, turn);
  if (part === SHADOW) form[2] = FLAT;
  if (part === REFLECTION) form[2] *= -REFLECTION_STRETCH;
  const pose = { model, turn, pitch, roll, spin, part, form, box: null }, [low, high] = MODELS[model].reach;
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  const place = placer(pose);
  for (let i = 0; i < 8; i++) {
    const p = place([i & 1 ? low[0] : high[0], i & 2 ? low[1] : high[1], i & 4 ? low[2] : high[2]]);
    left = Math.min(left, p[0]);
    right = Math.max(right, p[0]);
    bottom = Math.min(bottom, p[1]);
    top = Math.max(top, p[1]);
  }
  const x = Math.floor(left) - 1, y = Math.floor(-top) - 1;
  pose.box = [x, y, Math.ceil(right) + 1 - x, Math.ceil(-bottom) + 1 - y];
  return pose;
}

/* The function that takes a point of `pose`'s model to where it is on
 * screen: right, up and towards the viewer of its origin, in sprite
 * pixels. MESH_VERTEX_SHADER in render/shaders/meshes.js does the same. */
export function placer(pose) {
  const [fx, fy, fz] = pose.form, cr = Math.cos(pose.roll), sr = Math.sin(pose.roll), cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch);
  const ct = Math.cos(pose.turn), st = Math.sin(pose.turn), { zoom, sin, cos } = camera;
  return (p) => {
    const x = p[0] * fx, y = p[1] * fy, z = p[2] * fz;
    const y1 = y * cr - z * sr, z1 = y * sr + z * cr, x2 = x * cp - z1 * sp, z2 = x * sp + z1 * cp;
    const away = x2 * st + y1 * ct;
    return [(x2 * ct - y1 * st) * zoom, (away * sin + z2 * cos) * zoom, (z2 * sin - away * cos) * zoom];
  };
}

/* Point p of a spinning face, its rotor, or the pedals, turned by `spin`. */
export function spun(face, p, spin) {
  if (face.spin === STILL) return p;
  const c = Math.cos(spin), s = Math.sin(spin), h = face.hub, x = p[0] - h[0];
  if (face.spin >= LEFT_LEG) {
    const by = (face.spin === LEFT_LEG ? 1 : -1) * h[0] * clamp((h[2] - p[2]) / h[1], 0, 1);
    return [p[0] + by * c, p[1], p[2] - by * s];
  }
  if (face.spin === MAIN_ROTOR) return [h[0] + x * c - (p[1] - h[1]) * s, h[1] + x * s + (p[1] - h[1]) * c, p[2]];
  return [h[0] + x * c - (p[2] - h[2]) * s, p[1], h[2] + x * s + (p[2] - h[2]) * c];
}

/* The middle of what is drawn of `pose`, but its rotors, as [x, y] sprite
 * pixels from its origin, y down. */
function middleOf(pose) {
  const seen = MODELS[pose.model].points.map(placer(pose)), xs = seen.map((p) => p[0]), ys = seen.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, -(Math.min(...ys) + Math.max(...ys)) / 2];
}

/* Where to put the models of `kind`, of type `first` on, so they are where
 * their OpenGFX sprites were: `views` has, per type, the sprites' [w, h,
 * xoffs, yoffs] for Direction N.. round, and each model's middle goes
 * where the sprite's was. Returns a function of (type, turn), giving the
 * [x, y] sprite pixels from the vehicle's point on the map to the model's
 * origin; between two Directions, between theirs, or, `together`, their
 * mean whichever way it goes. */
export function seat(kind, first, views, together = false) {
  const table = views.map((dirs, type) => {
    const at = DIR_DELTA.map((_, dir) => {
      const v = dirs[dir % dirs.length], m = middleOf(poseOf(kind, first + type, turnOfDir(dir)));
      return [v[2] + v[0] / 2 - m[0], v[3] + v[1] / 2 - m[1]];
    });
    const mean = [0, 1].map((i) => at.reduce((sum, p) => sum + p[i], 0) / at.length);
    return together ? at.map(() => mean) : at;
  });
  return (type, turn) => {
    const f = wrap((Math.PI / 2 - turn) / (Math.PI / 4), 8), i = Math.floor(f) % 8, t = f - Math.floor(f);
    const a = table[type - first][i], b = table[type - first][(i + 1) % 8];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
}

/* Stands for the image of a sprite the GPU draws afresh each frame from a
 * model (render/meshes.js). */
export const LIVE = { live: true };

/* Whether any of a vehicle at world point (x, y, z) may be on screen, before
 * its pose is worked out: whether that point is, or is within MOST_REACH
 * sprite pixels, further than any model but an aircraft's goes from it. */
export const MOST_REACH = 64;
export function mayShow(view, x, y, z) {
  const [px, py] = view.canvasPoint(x, y, z), far = MOST_REACH * camera.zoom * view.scale;
  return px > -far && px < view.canvas.width + far && py > -far && py < view.canvas.height + far;
}

/* `pose` of vehicle k at world point (x, y, z) of viewport `view`, moved
 * by `off` sprite pixels (seat()), `size` of its full size, as drawImage()'s
 * arguments but for the image, LIVE, with the pose as `pose`; or null off
 * screen. To the screen pixel (spriteRect() in sprites.js), or, `whole`,
 * the sprite pixel. */
export function poseSprite(view, k, pose, off, x, y, z, size = 1, whole = false) {
  const s = view.scale, o = view.originAt(k.x, k.y), at = screenOf(x, y, z), u = at[0] + off[0] * camera.zoom, v = at[1] + off[1] * camera.zoom;
  const px = o[0] + (whole ? Math.round(u) * s : Math.round(u * s)), py = o[1] + (whole ? Math.round(v) * s : Math.round(v * s));
  const [left, top, w, h] = pose.box, r = [px + left * s * size, py + top * s * size, w * s * size, h * s * size];
  if (r[0] + r[2] < 0 || r[0] > view.canvas.width || r[1] + r[3] < 0 || r[1] > view.canvas.height) return null;
  const e = [LIVE, 0, 0, w, h, ...r];
  e.pose = pose;
  return e;
}

/* The sprite pixel of `e` (poseSprite()) that point p of its model is on,
 * as [x, y] in it. */
export function pixelOf(e, p) {
  const at = placer(e.pose)(p);
  return [Math.floor(at[0]) - e.pose.box[0], Math.floor(-at[1]) - e.pose.box[1]];
}

/* As e, a sprite of a pose, but drawn as `part` of it. */
export function partOf(e, part) {
  const out = e.slice();
  out.pose = { ...e.pose, part };
  return out;
}

/* The corners of model `type` of `kind` within `near` of as far as it goes
 * `along` a direction, averaged: a wingtip, a bow, the top. */
export function endOf(kind, type, along, near = 0.5) {
  const points = MODELS[FIRST[kind] + type].points, far = points.map((p) => p[0] * along[0] + p[1] * along[1] + p[2] * along[2]), most = Math.max(...far);
  return meanOf(points.filter((_, i) => far[i] >= most - near));
}
