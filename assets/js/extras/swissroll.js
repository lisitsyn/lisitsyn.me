/*
 * A Swiss roll: the classic test data set of manifold learning, 300 points
 * on a rolled-up sheet, coloured along the roll with the jet colour map.
 * It hangs over the sea near a coast, reflected in the water and under
 * the clouds, and in HDR its colours glow brighter than white (see the
 * composite shader in water.js). Clicking around it opens Tapkee, a
 * dimension reduction library that unrolls such data.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_ROLL } from "../world/map.js";
import { makeRandom } from "../world/random.js";

export var ROLL_URL = "https://tapkee.lisitsyn.me";

export var rollWorldMethods = {};
export var rollViewMethods = {};

/* The data: as scikit-learn's make_swiss_roll(), t = 1.5 pi (1 + 2 u) and
 * the sheet ROLL_WIDTH wide. The spiral stands in the vertical plane
 * across the view, (1, -1, 0) and up, so it faces the viewer, and the
 * sheet runs along x, down and to the left on screen, as in a 3D plot.
 * Sizes in world units: the spiral is SPIRAL_SCALE per unit of t, its
 * height stretched by HEIGHT_SCALE so it looks round on screen (a unit
 * across is 2 sqrt 2 pixels wide, a unit up 1 pixel tall), the sheet
 * SHEET_SCALE per unit, and its lowest point LIFT above the water. */
var ROLL_POINTS = 300, ROLL_SEED = 1, ROLL_WIDTH = 21;
var SPIRAL_SCALE = 1.1, HEIGHT_SCALE = 2.6, LIFT = 14, SHEET_SCALE = 1.4;
/* Each point is a ball BALL_RADIUS sprite pixels across its middle, lit
 * from the upper left, towards the viewer, along BALL_LIGHT (also in
 * BALL_SHADER in water.js). */
export var BALL_RADIUS = 1.9;
export var BALL_LIGHT = [-0.5, -0.6, 0.62];
/* The reflection fades from REFLECTION_ALPHA at the water down to
 * REFLECTION_ALPHA * (1 - REFLECTION_FADE) at its lowest point. */
var REFLECTION_ALPHA = 0.9, REFLECTION_FADE = 0.6;
/* A click this many sprite pixels around the roll's picture opens ROLL_URL. */
var CLICK_MARGIN = 24;

/* Where it may hang: sea for SITE_CLEAR tiles around its middle, so its
 * reflection has water to fall on and ships keep clear, with land within
 * COAST_REACH tiles; the one nearest the start tile wins. */
var SITE_CLEAR = 3, COAST_REACH = 6;

/* Unrolled, the sheet stands flat across the view, facing it, as its 2D
 * embedding: the place along the roll from left to right over
 * FLAT_WIDTH world units, the place across the sheet upwards over
 * FLAT_HEIGHT, its foot LIFT above the water. Unrolling takes
 * UNROLL_SECONDS; each point sets off later the further in along the
 * roll it is, by up to UNROLL_STAGGER of the way, so the outer end
 * swings out first, as the sheet peels off the roll. */
var FLAT_WIDTH = 42, FLAT_HEIGHT = 64;
var UNROLL_SECONDS = 1.2, UNROLL_STAGGER = 0.45;

/* The points as { roll, flat, v }: rolled up and unrolled, each [x, y, z]
 * in world units from the roll's middle at the water, and v the place
 * along the roll, 0 to 1, for the colour. */
var POINTS = (function () {
  var rnd = makeRandom(ROLL_SEED), out = [], lo = Infinity, d = Math.SQRT1_2;
  for (var i = 0; i < ROLL_POINTS; i++) {
    var u = rnd.next() / 4294967296, s = rnd.next() / 4294967296;
    var t = 1.5 * Math.PI * (1 + 2 * u);
    var across = t * Math.cos(t) * SPIRAL_SCALE, up = t * Math.sin(t) * SPIRAL_SCALE * HEIGHT_SCALE;
    var along = (s - 0.5) * ROLL_WIDTH * SHEET_SCALE, flat = (u - 0.5) * FLAT_WIDTH;
    out.push({ roll: [across * d + along, -across * d, up], flat: [flat * d, -flat * d, LIFT + s * FLAT_HEIGHT], v: u });
    lo = Math.min(lo, up);
  }
  out.forEach(function (p) { p.roll[2] += LIFT - lo; });
  return out;
})();

function smoothstep(x) { x = Math.min(Math.max(x, 0), 1); return x * x * (3 - 2 * x); }

/* Point p when unrolled by `amount`, 0 to 1. */
function placed(p, amount) {
  var k = smoothstep((amount * (1 + UNROLL_STAGGER) - (1 - p.v) * UNROLL_STAGGER));
  return [0, 1, 2].map(function (c) { return p.roll[c] + (p.flat[c] - p.roll[c]) * k; });
}

/* Screen position of world point [x, y, z] in sprite pixels (RemapCoords()),
 * with z negated when reflected in the water. */
function project(q, reflected) { return [(q[1] - q[0]) * 2, q[0] + q[1] - (reflected ? -q[2] : q[2])]; }

/* The picture's rectangle [left, top, w, h] in sprite pixels from the
 * roll's middle at the water, upright or reflected, holding it however
 * far unrolled: every point moves along a straight line from rolled to
 * unrolled, so the two ends bound it. */
function bounds(reflected) {
  var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  POINTS.forEach(function (p) {
    [p.roll, p.flat].forEach(function (w) {
      var q = project(w, reflected);
      lo = [Math.min(lo[0], q[0]), Math.min(lo[1], q[1])];
      hi = [Math.max(hi[0], q[0]), Math.max(hi[1], q[1])];
    });
  });
  var r = Math.ceil(BALL_RADIUS) + 1;
  return [Math.floor(lo[0]) - r, Math.floor(lo[1]) - r, Math.ceil(hi[0] - lo[0]) + 2 * r + 1, Math.ceil(hi[1] - lo[1]) + 2 * r + 1];
}
var UPRIGHT = bounds(false), REFLECTED = bounds(true);
var TOP = Math.max.apply(null, POINTS.map(function (p) { return Math.max(p.roll[2], p.flat[2]); }));

/* matplotlib's jet: blue, cyan, yellow, red, as 0..255. */
function jet(v) {
  function ch(c) { return Math.round(255 * Math.min(Math.max(1.5 - Math.abs(4 * v - c), 0), 1)); }
  return [ch(3), ch(2), ch(1)];
}

/* The points unrolled by `amount`, upright or reflected in the water,
 * far ones first, as { p, w }: the point and where it is. The camera
 * looks along (-1, -1, -2): nearer points have larger x + y + 2z. */
function backToFront(reflected, amount) {
  return POINTS.map(function (p) {
    var w = placed(p, amount), z = reflected ? -w[2] : w[2];
    return { p: p, w: w, depth: w[0] + w[1] + 2 * z };
  }).sort(function (a, c) { return a.depth - c.depth; });
}

/* The balls as instances for BALL_SHADER (water.js), BALL_FIELDS = 6
 * floats each: the middle, in sprite pixels from the roll's middle at
 * the water, its colour, 0 to 1, and its alpha. */
function ballInstances(reflected, amount) {
  var out = new Float32Array(POINTS.length * 6);
  backToFront(reflected, amount).forEach(function (e, i) {
    var q = project(e.w, reflected), colour = jet(e.p.v);
    var alpha = reflected ? REFLECTION_ALPHA * (1 - REFLECTION_FADE * e.w[2] / TOP) : 1;
    out.set([q[0], q[1], colour[0] / 255, colour[1] / 255, colour[2] / 255, alpha], i * 6);
  });
  return out;
}

/* Draw the points into `canvas` (made when null) as shaded balls, far
 * ones first, unrolled by `amount`, as BALL_SHADER does on the GPU;
 * returns the canvas. Pixels are opaque or clear, as OpenGFX sprites
 * are. Only where there is no GPU. */
function drawPoints(canvas, amount) {
  var b = UPRIGHT, LIGHT = BALL_LIGHT;
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = b[2];
    canvas.height = b[3];
  }
  var ctx = canvas.getContext("2d"), img = ctx.createImageData(b[2], b[3]), d = img.data;
  backToFront(false, amount).forEach(function (e) {
    var q = project(e.w, false), cx = q[0] - b[0], cy = q[1] - b[1], colour = jet(e.p.v), r = Math.ceil(BALL_RADIUS);
    for (var j = -r; j <= r; j++) {
      for (var i = -r; i <= r; i++) {
        var dx = (i + 0.5 - (cx % 1)) / BALL_RADIUS, dy = (j + 0.5 - (cy % 1)) / BALL_RADIUS, rr = dx * dx + dy * dy;
        if (rr > 1) continue;
        var nz = Math.sqrt(1 - rr), lit = Math.max(0, dx * LIGHT[0] + dy * LIGHT[1] + nz * LIGHT[2]);
        var shade = 0.45 + 0.75 * lit, spec = Math.pow(lit, 12) * 0.6;
        var px = Math.floor(cx) + i, py = Math.floor(cy) + j, k = (py * b[2] + px) * 4;
        if (px < 0 || py < 0 || px >= b[2] || py >= b[3]) continue;
        for (var c = 0; c < 3; c++) d[k + c] = Math.min(255, Math.round(colour[c] * shade + 255 * spec));
        d[k + 3] = 255;
      }
    }
  });
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/* The atlas for ATLAS_ROLL: the upright picture, rolled up. The view
 * draws into it again as it unrolls (updateRoll()). */
export function rollAtlas() { return drawPoints(null, 0); }

/* --- On the map ------------------------------------------------------ */

/* Pick where it hangs: the corner (x, y) between the four tiles under it.
 * After the towns, so it can be near the start tile; uses no random numbers. */
rollWorldMethods.generateSwissRoll = function () {
  var size = this.size, start = this.startTile(), best = null, bestDist = Infinity, r = SITE_CLEAR;
  this.rollTile = new Uint8Array(size * size);
  this.roll = null;
  /* Near the coast is near the island, not out in the open sea round it. */
  var lo = r + 1, hi = size - r - 1;
  if (this.island) {
    lo = Math.max(lo, this.island.x - COAST_REACH - 1);
    hi = Math.min(hi, this.island.x + this.island.size + COAST_REACH);
  }
  for (var y = lo; y < hi; y++) {
    for (var x = lo; x < hi; x++) {
      var dist = (x - start[0]) * (x - start[0]) + (y - start[1]) * (y - start[1]);
      if (dist >= bestDist || !this.rollSiteClear(x, y) || !this.nearCoast(x, y)) continue;
      best = [x, y];
      bestDist = dist;
    }
  }
  if (!best) return;
  this.roll = { x: best[0], y: best[1] };
  for (var j = -1; j <= 0; j++) {
    for (var i = -1; i <= 0; i++) this.rollTile[best[0] + i + (best[1] + j) * size] = 1;
  }
};

rollWorldMethods.rollSiteClear = function (x, y) {
  for (var j = -SITE_CLEAR; j < SITE_CLEAR; j++) {
    for (var i = -SITE_CLEAR; i < SITE_CLEAR; i++) {
      if (!this.isSea(x + i, y + j) || this.isApproach(x + i + (y + j) * this.size)) return false;
    }
  }
  return true;
};

rollWorldMethods.nearCoast = function (x, y) {
  for (var j = -COAST_REACH; j < COAST_REACH; j++) {
    for (var i = -COAST_REACH; i < COAST_REACH; i++) {
      if (this.isInner(x + i, y + j) && !this.isSea(x + i, y + j)) return true;
    }
  }
  return false;
};

/* Ships keep off the four tiles under it. */
rollWorldMethods.isRoll = function (x, y) {
  return !!this.rollTile && this.rollTile[x + y * this.size] === 1;
};

/* Its picture, as a sprite standing on tile (x, y): the nearest of the
 * four under it, so it is drawn after the tiles behind it. */
rollWorldMethods.rollSprites = function (x, y) {
  var r = this.roll;
  if (!r || x !== r.x || y !== r.y) return [];
  var u = (r.y - r.x) * 32, v = (r.x + r.y) * 16;
  return [[ATLAS_ROLL, 0, 0, UPRIGHT[2], UPRIGHT[3], u + UPRIGHT[0], v + UPRIGHT[1]]];
};

/* --- In the view ----------------------------------------------------- */

/* The roll's middle at the water on screen, in canvas pixels, at the copy
 * of the map nearest the camera. */
rollViewMethods.rollOrigin = function () {
  var r = this.world.roll, wx = r.x * 16, wy = r.y * 16, o = this.originAt(wx, wy), s = this.scale;
  return [o[0] + (wy - wx) * 2 * s, o[1] + (wx + wy) * s];
};

/* The roll for the GPU to draw (BALL_SHADER in water.js), if it or its
 * reflection is in view, as { base, upright, reflected, count, tile }:
 * its middle at the water in sprite pixels from the canvas's corner;
 * its balls upright and reflected (see ballInstances()), the same
 * arrays until it moves; how many; and x + y of the tile it is drawn
 * with (see rollSprites()), at the copy of the map nearest the camera.
 * Or null. */
rollViewMethods.rollBalls = function () {
  var r = this.world.roll;
  if (!r) return null;
  var o = this.rollOrigin(), s = this.scale, W = this.canvas.width, H = this.canvas.height;
  if (o[0] + (UPRIGHT[0] + UPRIGHT[2]) * s < 0 || o[0] + UPRIGHT[0] * s > W) return null;
  if (o[1] + (REFLECTED[1] + REFLECTED[3]) * s < 0 || o[1] + UPRIGHT[1] * s > H) return null;
  var amount = this.rollAmount || 0, balls = this.rollBallCache;
  if (!balls || balls.amount !== amount) {
    balls = this.rollBallCache = { amount: amount, upright: ballInstances(false, amount), reflected: ballInstances(true, amount) };
  }
  var p = this.nearCamera(r.x * 16, r.y * 16);
  return {
    base: [Math.floor(o[0] / s), Math.floor(o[1] / s)], upright: balls.upright, reflected: balls.reflected,
    count: POINTS.length, tile: Math.floor(p[0] / 16) + Math.floor(p[1] / 16),
  };
};

/* Its place among the vehicles (vehicleSprites() in viewport.js), where
 * the GPU draws it, as { roll, depth }; or null. */
rollViewMethods.rollEntry = function () {
  var r = this.world.roll;
  if (!r || !this.water) return null;
  var p = this.nearCamera(r.x * 16, r.y * 16);
  return { roll: true, depth: p[0] + p[1] };
};

/* Is canvas pixel (px, py) on or around the roll or its reflection? */
rollViewMethods.hitsRoll = function (px, py) {
  if (!this.world.roll) return false;
  var o = this.rollOrigin(), s = this.scale, m = CLICK_MARGIN;
  var left = o[0] + (UPRIGHT[0] - m) * s, top = o[1] + (UPRIGHT[1] - m) * s;
  var right = o[0] + (UPRIGHT[0] + UPRIGHT[2] + m) * s, bottom = o[1] + (REFLECTED[1] + REFLECTED[3] + m) * s;
  return px >= left && px < right && py >= top && py < bottom;
};

/* Hovering over or around it unrolls it to 2D; moving away rolls it up
 * again. With reduced motion it goes there at once. */
rollViewMethods.hoverRoll = function (on) {
  if (!this.world.roll || this.rollTarget === (on ? 1 : 0)) return;
  this.rollTarget = on ? 1 : 0;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) this.setRollAmount(this.rollTarget);
  this.updateMode();
};

/* Is it unrolling or rolling up? */
rollViewMethods.rollMoving = function () {
  return !!this.world.roll && (this.rollAmount || 0) !== (this.rollTarget || 0);
};

rollViewMethods.updateRoll = function (dt) {
  if (!this.rollMoving()) return;
  var a = this.rollAmount || 0, step = dt / UNROLL_SECONDS;
  this.setRollAmount(this.rollTarget > a ? Math.min(a + step, 1) : Math.max(a - step, 0));
};

/* Unroll it by `amount`. The GPU draws it ball by ball each frame
 * (rollBalls()); without one, draw it into its atlas and have the
 * ground drawn again with it. */
rollViewMethods.setRollAmount = function (amount) {
  this.rollAmount = amount;
  if (!this.water) {
    drawPoints(this.atlases[ATLAS_ROLL], amount);
    this.groundDirty = true;
  }
  this.requestFrame();
};
