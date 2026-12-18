/*
 * The map's glide after a flick: let go of it while dragging it fast,
 * and it carries on that way, slowing to a stop, as map apps do; and its
 * scrolling by a trackpad's two fingers or a mouse wheel (wheelPan()).
 * attachPanning() in main.js feeds it the drag and pans the view by what
 * it gives back each frame.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* The flick's speed is how far the pointer went in the last FLICK_WINDOW
 * ms before it let go; under MIN_FLICK CSS pixels a second, or held
 * still for longer than FLICK_WINDOW, there is no glide. It glides at
 * most MAX_GLIDE CSS pixels a second, slows by FRICTION (its speed falls
 * to 1/e every 1/FRICTION seconds, so it goes speed / FRICTION in all),
 * and stops under STOP_SPEED. */
var FLICK_WINDOW = 100, MIN_FLICK = 300, MAX_GLIDE = 4000, FRICTION = 4, STOP_SPEED = 20;

/* A drag's recent pointer positions, as { t, x, y } (ms, CSS pixels). */
export function DragTrail() {
  this.points = [];
}
DragTrail.prototype.add = function (t, x, y) {
  this.points.push({ t: t, x: x, y: y });
  while (this.points.length > 2 && t - this.points[1].t > FLICK_WINDOW) this.points.shift();
};

/* The flick's velocity in CSS pixels a second when it let go at time t,
 * as [vx, vy], or null for none. */
DragTrail.prototype.flick = function (t) {
  var recent = this.points.filter(function (p) { return t - p.t <= FLICK_WINDOW; });
  if (recent.length < 2) return null;
  var a = recent[0], b = recent[recent.length - 1], dt = (b.t - a.t) / 1000;
  if (dt <= 0) return null;
  var vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt, speed = Math.hypot(vx, vy);
  if (speed < MIN_FLICK) return null;
  var k = Math.min(1, MAX_GLIDE / speed);
  return [vx * k, vy * k];
};

/* Glide velocity v (CSS pixels a second) on by dt seconds: how far it
 * moves, as [dx, dy], and its velocity after, or null once it stops. */
export function glideStep(v, dt) {
  var keep = Math.exp(-FRICTION * dt), f = (1 - keep) / FRICTION;
  var next = [v[0] * keep, v[1] * keep];
  return { move: [v[0] * f, v[1] * f], v: Math.hypot(next[0], next[1]) < STOP_SPEED ? null : next };
}

/* Glide `pan` (dx, dy in CSS pixels) along at velocity v, a step each
 * animation frame, until it stops or stop() is called. */
export function startGlide(v, pan) {
  var last = null, frame = null;
  function step(now) {
    var dt = last === null ? 1 / 60 : Math.min((now - last) / 1000, 0.1);
    last = now;
    var s = glideStep(v, dt);
    pan(s.move[0], s.move[1]);
    v = s.v;
    frame = v ? window.requestAnimationFrame(step) : null;
  }
  frame = window.requestAnimationFrame(step);
  return {
    stop: function () {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
    },
  };
}

/* A wheel event's scroll as how far to pan the map, [dx, dy] in CSS
 * pixels: against the scroll, as a page's content moves, so two fingers
 * up a trackpad move the map up. deltaMode 1 counts in lines of
 * WHEEL_LINE pixels, 2 in pages of pageHeight. */
var WHEEL_LINE = 16;
export function wheelPan(deltaX, deltaY, deltaMode, pageHeight) {
  var k = deltaMode === 1 ? WHEEL_LINE : deltaMode === 2 ? pageHeight : 1;
  return [-deltaX * k, -deltaY * k];
}
