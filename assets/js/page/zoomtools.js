/*
 * What zooms the map (render/zoom.js) a step at a time: the toolbar's two
 * buttons, + and - on the keyboard, and a pinch, of two fingers on the screen
 * or on a trackpad, or the wheel with ctrl held.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* The buttons, pressed or by their keys, for `view`; hidden where the map cannot
 * be zoomed, and disabled at the ends. */
const KEY_STEPS = { "+": -1, "=": -1, "-": 1, "_": 1 };
export function attachZoom(zoomIn, zoomOut, view) {
  const buttons = [[zoomIn, -1], [zoomOut, 1]].filter(([button]) => button);
  view.zoomed = function () {
    buttons.forEach(([button, by]) => {
      button.hidden = !view.water;
      button.disabled = !view.canZoom(by);
    });
  };
  view.zoomed();
  function zoom(by) {
    view.touched();
    view.zoomBy(by);
  }
  buttons.forEach(([button, by]) => { button.addEventListener("click", () => { zoom(by); }); });
  document.addEventListener("keydown", (e) => {
    if (!KEY_STEPS[e.key] || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.("input, select, textarea")) return;
    e.preventDefault();
    zoom(KEY_STEPS[e.key]);
  });
}

/* A pinch as steps, zoom(by, x, y) called for each, `by` 1 out or -1 in, at
 * (x, y) between the fingers, in CSS pixels: one each time they come SPREAD
 * times nearer or further apart. A wheel with ctrl, which a trackpad's pinch
 * comes as but in Safari, makes one each WHEEL_STEP it turns, a notch at most
 * one; it starts again after WHEEL_REST ms. */
const SPREAD = 1.5, WHEEL_STEP = 40, WHEEL_REST = 400;
export class PinchTrail {
  constructor(zoom) {
    this.zoom = zoom;
    this.fingers = new Map();
    this.from = 0;
    this.turned = 0;
    this.last = -Infinity;
  }

  apart() {
    const [a, b] = this.fingers.values();
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }

  down(e) {
    if (e.pointerType !== "touch") return;
    this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.fingers.size === 2) this.from = this.apart();
  }

  /* Whether it is of a pinch. */
  move(e) {
    if (!this.fingers.has(e.pointerId)) return false;
    this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.fingers.size !== 2) return false;
    const [a, b] = this.fingers.values();
    this.from = this.spread(this.apart(), this.from, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    return true;
  }

  up(e) {
    this.fingers.delete(e.pointerId);
    if (this.fingers.size === 2) this.from = this.apart();
  }

  /* Zooms if `now` is far enough from `from`; what to measure from next. */
  spread(now, from, x, y) {
    if (now > from * SPREAD || now < from / SPREAD) {
      this.zoom(now > from ? -1 : 1, x, y);
      return now;
    }
    return from;
  }

  wheel(e) {
    if (e.timeStamp - this.last > WHEEL_REST || e.deltaY * this.turned < 0) this.turned = 0;
    this.last = e.timeStamp;
    this.turned += e.deltaY;
    if (Math.abs(this.turned) < WHEEL_STEP) return;
    this.zoom(this.turned > 0 ? 1 : -1, e.clientX, e.clientY);
    this.turned = 0;
  }

  /* Safari's own, `scale` the spread since its start; but not a touch screen's, whose fingers move() has. */
  gesture(e) {
    if (this.fingers.size) return;
    this.scale = e.type === "gesturestart" ? e.scale : this.spread(e.scale, this.scale, e.clientX, e.clientY);
  }
}
