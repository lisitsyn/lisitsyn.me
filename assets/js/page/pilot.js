/*
 * The helicopter's controls, once a click on it hands them to the visitor
 * (helicopter.js takeHelicopter()): a small window with a round pad, and
 * the arrow or WASD keys. Pressing the pad flies the helicopter toward
 * where it is pressed, faster the further out; the knob shows the way.
 * Flying over the cat hooks it on (helicopter.js); the drop button or
 * Space sets it down on a free spot nearby. The close box or Escape hands
 * the controls back.
 *
 * The controls are PILOT_HIDDEN or PILOT_SHOWN. main.js starts them with
 * attachPilot() and calls show() when the visitor takes the helicopter.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
var PILOT_HIDDEN = "hidden", PILOT_SHOWN = "shown";
/* Presses within this share of the pad's radius from its middle hover. */
var DEAD_ZONE = 0.2;
/* How long the drop button says there is no room, in ms. */
var NO_ROOM_MS = 1200;
/* How far out the knob goes, as a share of the pad's radius. */
var KNOB_REACH = 0.55;
var KEYS = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0],
};

/* The screen vector, each part in -1..1, for a press at (x, y) on a pad
 * with its middle at (cx, cy) and radius r: [0, 0] within DEAD_ZONE, and
 * no longer than 1. */
export function padVector(x, y, cx, cy, r) {
  var sx = (x - cx) / r, sy = (y - cy) / r, len = Math.hypot(sx, sy);
  if (len < DEAD_ZONE) return [0, 0];
  return len > 1 ? [sx / len, sy / len] : [sx, sy];
}

/* The screen vector of the keys held, of length 1, or [0, 0]. */
export function keysVector(held) {
  var sx = 0, sy = 0;
  held.forEach(function (code) { sx += KEYS[code][0]; sy += KEYS[code][1]; });
  var len = Math.hypot(sx, sy);
  return len ? [sx / len, sy / len] : [0, 0];
}

/* onHide: called when the visitor hands the controls back. */
export function attachPilot(root, view, onHide) {
  if (!root) return null;
  var pad = root.querySelector(".pad"), knob = root.querySelector(".knob"), drop = root.querySelector(".drop");
  var state = PILOT_HIDDEN, press = null, held = new Set(), noRoom = null;
  var dropLabel = drop.textContent;

  /* The drop button is live only while the cat hangs on the rope. */
  function refresh() {
    drop.disabled = !view.canDropCat();
  }
  view.onPilotChange = refresh;
  function dropCat() {
    if (!view.canDropCat()) return;
    if (view.dropCat()) return;
    window.clearTimeout(noRoom);
    drop.textContent = "No room here";
    noRoom = window.setTimeout(function () { drop.textContent = dropLabel; }, NO_ROOM_MS);
  }
  drop.addEventListener("click", dropCat);

  function steer() {
    var v = press ? press.v : keysVector(held);
    var r = pad.clientWidth / 2 * KNOB_REACH;
    knob.style.transform = "translate(" + v[0] * r + "px, " + v[1] * r + "px)";
    view.steerHelicopter(v[0], v[1]);
  }
  function set(next) {
    state = next;
    root.hidden = state === PILOT_HIDDEN;
    press = null;
    held.clear();
    if (state === PILOT_HIDDEN) {
      view.releaseHelicopter();
      if (onHide) onHide();
    }
    else steer();
    refresh();
  }
  function aim(e) {
    var b = pad.getBoundingClientRect();
    press.v = padVector(e.clientX, e.clientY, b.left + b.width / 2, b.top + b.height / 2, b.width / 2);
    steer();
  }

  pad.addEventListener("pointerdown", function (e) {
    if (press) return;
    press = { id: e.pointerId, v: [0, 0] };
    pad.setPointerCapture(e.pointerId);
    aim(e);
  });
  pad.addEventListener("pointermove", function (e) {
    if (press && e.pointerId === press.id) aim(e);
  });
  function lift(e) {
    if (!press || e.pointerId !== press.id) return;
    press = null;
    steer();
  }
  pad.addEventListener("pointerup", lift);
  pad.addEventListener("pointercancel", lift);
  root.querySelector(".closebox").addEventListener("click", function () { set(PILOT_HIDDEN); });

  document.addEventListener("keydown", function (e) {
    if (state === PILOT_HIDDEN || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape") return set(PILOT_HIDDEN);
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) dropCat();
      return;
    }
    if (!KEYS[e.code]) return;
    e.preventDefault();
    held.add(e.code);
    steer();
  });
  document.addEventListener("keyup", function (e) {
    if (!held.delete(e.code)) return;
    steer();
  });
  /* Keys let go of in another window never come up here. */
  window.addEventListener("blur", function () {
    held.clear();
    if (state === PILOT_SHOWN) steer();
  });

  return { show: function () { set(PILOT_SHOWN); } };
}
