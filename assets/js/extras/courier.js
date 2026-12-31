/*
 * The cat courier: while the visitor flies the helicopter (helicopter.js),
 * a town asks for the cat. Its landing spot is outlined on the map, an
 * arrow at the screen's edge points to it while it is out of view, and
 * setting the cat down there pays a reward in thousands, shown rising
 * like the GMV (money.js); then another town asks. The towns go by
 * their names on the map (townnames.js). page/orders.js shows the orders
 * as news and the earnings in the status bar.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { loadBalance, saveBalance } from "../page/balance.js";
import { TEXT_HEIGHT, TEXT_INCOME } from "./money.js";
import { randomBetween } from "../vehicles/aircraft.js";
import { pixelRatio } from "../page/browser.js";
import { screenOf } from "../world/camera.js";

export const courierMethods = {};

/* Rewards: REWARD_BASE thousand dollars, and a thousand more for every
 * REWARD_TILES tiles the cat has to go. */
const REWARD_BASE = 4, REWARD_TILES = 3;
/* World units from the spot's middle where the cat counts as delivered. */
const DELIVERY_REACH = 12;
/* Tiles past a town's inner zone where its landing spot may be. */
const SPOT_MARGIN = 4;
/* ms between a delivery and the next order, picked at random in this
 * range; the celebration stays in the news meanwhile. */
export const NEXT_ORDER_DELAY = [10000, 20000];
/* The outline's two colours, swapped every BLINK_MS: white and
 * the yellow of the status bar's news. */
const BLINK_MS = 400, OUTLINE = ["#fcfcfc", "#fcf880"];

/* The reward in dollars for carrying the cat `distance` world units. */
export function rewardFor(distance) {
  return (REWARD_BASE + Math.round(distance / 16 / REWARD_TILES)) * 1000;
}

/* The shortest gap from a to b on a map that wraps every `period` units. */
export function wrappedGap(a, b, period) {
  const d = b - a;
  return d - Math.round(d / period) * period;
}

/* The order state: no order until the visitor first takes the
 * helicopter, then { town, name, spot, reward } until the cat is
 * delivered, null for a while in NEXT_ORDER_DELAY, and a new order; the
 * money earned, kept over visits (balance.js). */
courierMethods.startCourier = function () {
  let c = this.courier;
  if (!c) c = this.courier = { order: null, earned: loadBalance(), timer: null };
  if (!c.order && c.timer === null) this.newCourierOrder();
  this.notifyCourier();
};

courierMethods.notifyCourier = function (delivered) {
  if (this.onCourierChange) this.onCourierChange(this.courier, delivered || null);
};

/* The world point [x, y] of tile (x, y)'s middle. */
function tileMiddle(x, y) {
  return [x * 16 + 8, y * 16 + 8];
}

/* The gap from the cat to point p, the shortest way round the map. */
courierMethods.catGap = function (p) {
  const P = this.period(), k = this.cat;
  return Math.hypot(wrappedGap(k.x, p[0], P), wrappedGap(k.y, p[1], P));
};

/* Ask a town other than the one the cat is nearest for the cat, at the
 * free spot nearest its middle. */
courierMethods.newCourierOrder = function () {
  const c = this.courier, w = this.world;
  c.order = null;
  if (!this.cat || !w.towns.length) return;
  let near = -1, best = Infinity;
  w.towns.forEach((t, i) => {
    const gap = this.catGap(tileMiddle(t.x, t.y));
    if (gap < best) { best = gap; near = i; }
  });
  const choices = [];
  w.towns.forEach((t, i) => {
    if (i === near && w.towns.length > 1) return;
    const middle = tileMiddle(t.x, t.y), spot = this.freeSpotsNear(middle[0], middle[1], (Math.sqrt(t.radii[0]) + SPOT_MARGIN) * 16)[0];
    if (spot) choices.push({ town: i, spot });
  });
  if (!choices.length) return;
  const pick = choices[Math.floor(Math.random() * choices.length)];
  c.order = { town: pick.town, name: this.townNames ? this.townNames[pick.town] : "the town", spot: pick.spot, reward: rewardFor(this.catGap(pick.spot)) };
};

/* The cat has just been set down by the visitor: if on the order's spot,
 * pay the reward over the cat's MEOW, and the next order comes in a while. */
courierMethods.courierLanded = function () {
  const c = this.courier, o = c && c.order;
  if (!o || this.catGap(o.spot) > DELIVERY_REACH) return;
  const k = this.cat, [u, v] = screenOf(k.x, k.y, this.world.pixelZ(k.x, k.y));
  this.addTextAt([u, v - this.catHeight() - TEXT_HEIGHT - 2], `+$${o.reward.toLocaleString("en-GB")}`, TEXT_INCOME, -1);
  c.earned += o.reward;
  saveBalance(c.earned);
  c.order = null;
  c.timer = window.setTimeout(() => {
    c.timer = null;
    this.newCourierOrder();
    this.notifyCourier();
  }, randomBetween(NEXT_ORDER_DELAY));
  this.notifyCourier(o);
};

/* The order's spot while the visitor flies: its middle and its four
 * corners on screen, in canvas pixels, or null. */
courierMethods.courierTarget = function () {
  const o = this.courier && this.courier.order;
  if (!o || !this.piloting()) return null;
  const p = o.spot, z = this.world.pixelZ(p[0], p[1]), s = this.scale, origin = this.originAt(p[0], p[1]);
  function at(dx, dy) { const [u, v] = screenOf(p[0] + dx, p[1] + dy, z); return [origin[0] + u * s, origin[1] + v * s]; }
  return { middle: at(0, 0), corners: [at(-16, -16), at(16, -16), at(16, 16), at(-16, 16)] };
};

/* What decides how the outline looks, for drawOverlay()'s key. */
courierMethods.courierKey = function (now) {
  const t = this.courierTarget();
  return t ? `${t.middle.join()}:${Math.floor(now / BLINK_MS) % 2}` : "";
};

/* Outline the order's 2x2 tiles on the page's canvas, like OpenTTD's
 * tile selection, blinking. */
courierMethods.drawCourierTarget = function (now) {
  const t = this.courierTarget();
  if (!t) return;
  const ctx = this.ctx, s = this.scale;
  ctx.save();
  ctx.lineWidth = 2 * s;
  ctx.strokeStyle = OUTLINE[Math.floor(now / BLINK_MS) % 2];
  ctx.beginPath();
  t.corners.forEach((q, i) => { if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
};

/* Where the arrow to the order's spot goes, in CSS pixels, when the spot
 * is outside the screen less `inset` ([top, right, bottom, left]): on that
 * edge, on the line from the screen's middle, with the angle it points
 * at in radians; or null when the spot is in view or there is none. */
courierMethods.courierArrow = function (inset) {
  const t = this.courierTarget();
  if (!t) return null;
  const dpr = pixelRatio(), x = t.middle[0] / dpr, y = t.middle[1] / dpr;
  const W = this.canvas.width / dpr, H = this.canvas.height / dpr;
  const left = inset[3], right = W - inset[1], top = inset[0], bottom = H - inset[2];
  if (x >= left && x <= right && y >= top && y <= bottom) return null;
  const cx = (left + right) / 2, cy = (top + bottom) / 2, dx = x - cx, dy = y - cy;
  const k = Math.min(dx ? (dx > 0 ? right - cx : left - cx) / dx : Infinity, dy ? (dy > 0 ? bottom - cy : top - cy) / dy : Infinity);
  return { x: cx + dx * k, y: cy + dy * k, angle: Math.atan2(dy, dx) };
};
