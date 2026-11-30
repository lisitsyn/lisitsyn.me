/*
 * High dynamic range: on a screen that can show brighter than white, the
 * sun's glitter on the sea, the foam and the clouds' sunlit tops are
 * shown brighter than white. Browsers show more than white only from a
 * WebGPU canvas made for it, so there the map is drawn with WebGPU
 * (watergpu.js) instead of WebGL, while HDR is wanted.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

import { checkboxItem, dividerItem } from "../page/settings.js";

/* How much brighter than white the brightest things may go: their light
 * is multiplied by up to 1 + HDR_BOOST (see hdrBoost() in gl.js). */
export var HDR_BOOST = 2.5;

/* Whether the visitor wants HDR: HDR_ON unless they turned it off in the
 * settings menu, remembered in this browser. */
var HDR_ON = "on", HDR_OFF = "off", HDR_KEY = "hdr";
var wanted = HDR_ON, listeners = [], available = false, items = [];
try {
  if (window.localStorage.getItem(HDR_KEY) === HDR_OFF) wanted = HDR_OFF;
} catch (e) { /* no storage: HDR stays on */ }

export function hdrWanted() { return wanted === HDR_ON; }

/* Call listener(on) whenever HDR is turned on or off. */
export function onHdrChange(listener) { listeners.push(listener); }

/* One WebGPU device, asked for once; null where there is none, or the
 * screen cannot show brighter than white. */
var deviceAsked = null;
export function hdrDevice() {
  if (deviceAsked) return deviceAsked;
  deviceAsked = Promise.resolve(null);
  if (!navigator.gpu || !window.matchMedia || !window.matchMedia("(dynamic-range: high)").matches) return deviceAsked;
  deviceAsked = navigator.gpu.requestAdapter()
    .then(function (adapter) { return adapter ? adapter.requestDevice() : null; })
    .catch(function () { return null; });
  return deviceAsked;
}

/* The WebGPU renderer is ready: the menu item may be shown. */
export function hdrAvailable() {
  available = true;
  showItems();
}

function showItems() {
  items.forEach(function (item) { item.hidden = !available; });
}

/* The settings menu's HDR checkbox, first in the <details> dropdown
 * `menu` with a divider after it: shown only once HDR can be shown,
 * ticked while it is wanted; unticking it turns HDR off, and the browser
 * remembers it. Call before attachSettings(). */
export function attachHdrOption(menu) {
  if (!menu) return;
  var list = menu.querySelector(".dropdown");
  items = [
    checkboxItem("HDR (brighter than white)", wanted === HDR_ON, function (checked) {
      wanted = checked ? HDR_ON : HDR_OFF;
      try {
        window.localStorage.setItem(HDR_KEY, wanted);
      } catch (e) { /* not remembered */ }
      listeners.forEach(function (listener) { listener(wanted === HDR_ON); });
    }),
    dividerItem(),
  ];
  items.forEach(function (item) { list.appendChild(item); });
  showItems();
}
