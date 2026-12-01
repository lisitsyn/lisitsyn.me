/*
 * The toolbar's settings menu: HDR where the screen can show it (hdr.js),
 * which of the map's shader effects are drawn, and whether trees, road
 * vehicles, trains, ships and aircraft are shown, remembered in this
 * browser. Every shader
 * that has a part in an effect, or draws trees, is given uEffects, a bit
 * per effect that is on (EFFECTS_GLSL), by both renderers (water.js,
 * clouds.js and watergpu.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* The effects, in the menu's order: their bit, and their name there. */
export var EFFECT_CLOUDS = 1, EFFECT_SHADOWS = 2, EFFECT_WAVES = 4, EFFECT_REFLECTIONS = 8;
/* 32 was the wind in the grass, since dropped; it is not reused, as
 * browsers may still have it saved. */
export var EFFECT_GRASS = 16, EFFECT_TREES = 64, EFFECT_HILLS = 1024;
export var SHOW_TREES = 128, SHOW_ROAD_VEHICLES = 256, SHOW_TRAINS = 512, SHOW_SHIPS = 2048, SHOW_AIRCRAFT = 4096;
/* Groups of the menu, a divider between them. */
var EFFECTS = [
  [EFFECT_CLOUDS, "Clouds"],
  [EFFECT_SHADOWS, "Cloud shadows"],
  [EFFECT_WAVES, "Waves and surf"],
  [EFFECT_REFLECTIONS, "Ship reflections"],
  [EFFECT_HILLS, "Smooth hills"],
  [EFFECT_GRASS, "Grass detail"],
  [EFFECT_TREES, "Swaying trees"],
];
var SHOWN = [
  [SHOW_TREES, "Trees"],
  [SHOW_ROAD_VEHICLES, "Road vehicles"],
  [SHOW_TRAINS, "Trains"],
  [SHOW_SHIPS, "Ships"],
  [SHOW_AIRCRAFT, "Aircraft"],
];
var ALL = EFFECTS.concat(SHOWN).reduce(function (m, e) { return m | e[0]; }, 0);
/* KEY holds the bits that are on; KNOWN_KEY the bits the menu had when
 * they were saved, so a setting added since starts on. Without KNOWN_KEY,
 * the menu had the first seven. */
var KEY = "effects", KNOWN_KEY = "effects-known", FIRST_KNOWN = 127;

var effects = ALL;
try {
  var saved = window.localStorage.getItem(KEY), known = window.localStorage.getItem(KNOWN_KEY);
  known = known !== null && /^\d+$/.test(known) ? parseInt(known, 10) : FIRST_KNOWN;
  if (saved !== null && /^\d+$/.test(saved)) effects = (parseInt(saved, 10) & known & ALL) | (ALL & ~known);
} catch (e) { /* no storage: everything on */ }
var listeners = [];

/* The effects that are on, as bits. */
export function effectsOn() { return effects; }

/* Whether `bit` is on. */
export function isOn(bit) { return (effects & bit) !== 0; }

/* Call listener(effects) whenever one is turned on or off. */
export function onEffectsChange(listener) { listeners.push(listener); }

/* GLSL for every shader with a part in an effect, before anything that
 * uses it: effect(bit), whether that effect is on. */
export var EFFECTS_GLSL = `uniform int uEffects;
bool effect(int bit) { return (uEffects & bit) != 0; }`;

/* A menu item with a checkbox named `name`, checked when `checked`;
 * onChange(checked) runs when it is ticked or unticked. */
export function checkboxItem(name, checked, onChange) {
  var item = document.createElement("li"), label = document.createElement("label"), box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.addEventListener("change", function () { onChange(box.checked); });
  label.appendChild(box);
  label.appendChild(document.createTextNode(name));
  item.appendChild(label);
  return item;
}

export function dividerItem() {
  var item = document.createElement("li");
  item.className = "divider";
  item.setAttribute("role", "separator");
  return item;
}

/* The menu: after what is already in the <details> dropdown `menu` (the
 * HDR item and its divider, see attachHdrOption()), a checkbox per
 * effect, then one per thing that can be hidden. */
export function attachSettings(menu) {
  if (!menu) return;
  var list = menu.querySelector(".dropdown");
  [EFFECTS, SHOWN].forEach(function (group, k) {
    if (k) list.appendChild(dividerItem());
    group.forEach(function (e) {
      list.appendChild(checkboxItem(e[1], (effects & e[0]) !== 0, function (checked) {
        effects = checked ? effects | e[0] : effects & ~e[0];
        try {
          window.localStorage.setItem(KEY, String(effects));
          window.localStorage.setItem(KNOWN_KEY, String(ALL));
        } catch (err) { /* not remembered */ }
        listeners.forEach(function (listener) { listener(effects); });
      }));
    });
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
