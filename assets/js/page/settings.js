/*
 * The toolbar's settings menu: HDR where the screen can show it (hdr.js),
 * which of the map's shader effects are drawn, and whether trees, road
 * vehicles, trains, ships and aircraft are shown; and its night button;
 * all remembered in this browser. Every shader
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
/* Night: the map under the moon (NIGHT_GLSL), turned on and off by the
 * toolbar's night button (attachNightButton()). Off until turned on. */
export var MODE_NIGHT = 8192;
var DEFAULT_OFF = MODE_NIGHT;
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
var ALL = EFFECTS.concat(SHOWN).reduce(function (m, e) { return m | e[0]; }, 0) | MODE_NIGHT;
/* KEY holds the bits that are on; KNOWN_KEY the bits the menu had when
 * they were saved, so a setting added since starts as it does for a
 * first visit: on, but for DEFAULT_OFF. Without KNOWN_KEY, the menu had
 * the first seven. */
var KEY = "effects", KNOWN_KEY = "effects-known", FIRST_KNOWN = 127;

var effects = ALL & ~DEFAULT_OFF;
try {
  var saved = window.localStorage.getItem(KEY), known = window.localStorage.getItem(KNOWN_KEY);
  known = known !== null && /^\d+$/.test(known) ? parseInt(known, 10) : FIRST_KNOWN;
  if (saved !== null && /^\d+$/.test(saved)) effects = (parseInt(saved, 10) & known & ALL) | (ALL & ~known & ~DEFAULT_OFF);
} catch (e) { /* no storage: as for a first visit */ }
var listeners = [];

/* The effects that are on, as bits. */
export function effectsOn() { return effects; }

/* Whether `bit` is on. */
export function isOn(bit) { return (effects & bit) !== 0; }

/* Call listener(effects) whenever one is turned on or off. */
export function onEffectsChange(listener) { listeners.push(listener); }

/* Turn `bit` on or off, remember it and tell the listeners. */
function setOn(bit, on) {
  effects = on ? effects | bit : effects & ~bit;
  try {
    window.localStorage.setItem(KEY, String(effects));
    window.localStorage.setItem(KNOWN_KEY, String(ALL));
  } catch (err) { /* not remembered */ }
  listeners.forEach(function (listener) { listener(effects); });
}

/* The toolbar's night button: pressed while it is night, a press
 * switching between night and day. */
export function attachNightButton(button) {
  if (!button) return;
  function show() {
    var on = isOn(MODE_NIGHT);
    button.setAttribute("aria-pressed", String(on));
    button.title = on ? "Day" : "Night";
  }
  button.addEventListener("click", function () {
    setOn(MODE_NIGHT, !isOn(MODE_NIGHT));
    show();
  });
  show();
}

/* GLSL for every shader with a part in an effect, before anything that
 * uses it: effect(bit), whether that effect is on. */
export var EFFECTS_GLSL = `uniform int uEffects;
bool effect(int bit) { return (uEffects & bit) != 0; }`;

/* GLSL, after EFFECTS_GLSL and P3_GLSL (gl.js): night(shown), colour
 * `shown` as the canvas has it, at night under the moon: as dark as
 * NIGHT_LIGHT of the day's light, bluer, and with NIGHT_SATURATION of its
 * colour, as eyes see little colour in the dark. By day as it is. */
var NIGHT_LIGHT = "vec3(0.11, 0.15, 0.27)", NIGHT_SATURATION = "0.45";
export var NIGHT_GLSL = `vec3 night(vec3 shown) {
  if (!effect(${MODE_NIGHT})) return shown;
  vec3 l = p3Linear(max(shown, 0.0));
  float y = dot(l, vec3(0.2126, 0.7152, 0.0722));
  return p3Encode(mix(vec3(y), l, ${NIGHT_SATURATION}) * ${NIGHT_LIGHT});
}`;

/* What night does to a 2D canvas's picture where the GPU does not draw
 * it: this colour over it, much as night() would. */
export var NIGHT_VEIL = "rgba(6, 12, 32, 0.72)";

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
      list.appendChild(checkboxItem(e[1], (effects & e[0]) !== 0, function (checked) { setOn(e[0], checked); }));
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
