/*
 * The game's pause state.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
/* The game's pause state: PAUSE_RUNNING or PAUSE_PAUSED, toggled by the
 * toolbar's pause button (when there is one). This is the only place the
 * state lives: the button's aria-pressed mirrors it, the view listens via
 * onChange(), and the status bar (assets/js/page/toolbar.js) via the
 * "pausechange" event on document. It exists before the map has loaded,
 * so pausing early works. */
var PAUSE_RUNNING = "running", PAUSE_PAUSED = "paused";
export function PauseControl(button) {
  this.state = PAUSE_RUNNING;
  this.button = button;
  this.listeners = [];
  if (button) button.addEventListener("click", this.toggle.bind(this));
}
PauseControl.prototype.isPaused = function () { return this.state === PAUSE_PAUSED; };
PauseControl.prototype.onChange = function (listener) { this.listeners.push(listener); };
PauseControl.prototype.toggle = function () {
  this.set(this.isPaused() ? PAUSE_RUNNING : PAUSE_PAUSED);
};
PauseControl.prototype.set = function (state) {
  if (state === this.state) return;
  this.state = state;
  var paused = this.isPaused();
  if (this.button) {
    this.button.setAttribute("aria-pressed", String(paused));
    document.dispatchEvent(new CustomEvent("pausechange", { detail: { paused: paused } }));
  }
  this.listeners.forEach(function (listener) { listener(state); });
};
