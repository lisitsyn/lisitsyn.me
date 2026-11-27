/*
 * The toolbar's settings menu: which of the map's shader effects are
 * drawn, remembered in this browser. Every shader that has a part in an
 * effect is given uEffects, a bit per effect that is on (EFFECTS_GLSL),
 * by both renderers (water.js, clouds.js and watergpu.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* The effects, in the menu's order: their bit, and their name there. */
export var EFFECT_CLOUDS = 1, EFFECT_SHADOWS = 2, EFFECT_WAVES = 4, EFFECT_REFLECTIONS = 8;
export var EFFECT_GRASS = 16, EFFECT_WIND = 32, EFFECT_TREES = 64;
var EFFECTS = [
  [EFFECT_CLOUDS, "Clouds"],
  [EFFECT_SHADOWS, "Cloud shadows"],
  [EFFECT_WAVES, "Waves and surf"],
  [EFFECT_REFLECTIONS, "Ship reflections"],
  [EFFECT_GRASS, "Grass detail"],
  [EFFECT_WIND, "Wind in the grass"],
  [EFFECT_TREES, "Swaying trees"],
];
var ALL = EFFECTS.reduce(function (m, e) { return m | e[0]; }, 0);
var KEY = "effects";

var effects = ALL;
try {
  var saved = window.localStorage.getItem(KEY);
  if (saved !== null && /^\d+$/.test(saved)) effects = parseInt(saved, 10) & ALL;
} catch (e) { /* no storage: everything on */ }
var listeners = [];

/* The effects that are on, as bits. */
export function effectsOn() { return effects; }

/* Call listener(effects) whenever one is turned on or off. */
export function onEffectsChange(listener) { listeners.push(listener); }

/* GLSL for every shader with a part in an effect, before anything that
 * uses it: effect(bit), whether that effect is on. */
export var EFFECTS_GLSL = [
  "uniform int uEffects;",
  "bool effect(int bit) { return (uEffects & bit) != 0; }",
].join("\n");

/* The menu: a checkbox per effect in the <details> dropdown `menu`. */
export function attachSettings(menu) {
  if (!menu) return;
  var list = menu.querySelector(".dropdown");
  EFFECTS.forEach(function (e) {
    var item = document.createElement("li"), label = document.createElement("label"), box = document.createElement("input");
    box.type = "checkbox";
    box.checked = (effects & e[0]) !== 0;
    box.addEventListener("change", function () {
      effects = box.checked ? effects | e[0] : effects & ~e[0];
      try {
        window.localStorage.setItem(KEY, String(effects));
      } catch (err) { /* not remembered */ }
      listeners.forEach(function (listener) { listener(effects); });
    });
    label.appendChild(box);
    label.appendChild(document.createTextNode(e[1]));
    item.appendChild(label);
    list.appendChild(item);
  });
  /* Closes on a click outside it or on Escape, as the help menu does. */
  document.addEventListener("click", function (e) {
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
}
