/*
 * The toolbar's settings menu: HDR where the screen can show it (hdr.js),
 * which of the map's shader effects are drawn, and whether trees, road
 * vehicles, trains, ships and aircraft are shown; and its night button;
 * all remembered in this browser. Every shader
 * that has a part in an effect, or draws trees, is given uEffects, a bit
 * per effect that is on (EFFECTS_GLSL in
 * render/shaders/screen.js), by both renderers (water.js,
 * clouds.js and watergpu.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { readStored, store } from "./browser.js";

/* The effects, in the menu's order: their bit, and their name there. */
export const EFFECT_CLOUDS = 1, EFFECT_SHADOWS = 2, EFFECT_WAVES = 4, EFFECT_REFLECTIONS = 8;
/* 32 was the wind in the grass, since dropped; it is not reused, as
 * browsers may still have it saved. */
export const EFFECT_GRASS = 16, EFFECT_TREES = 64, EFFECT_HILLS = 1024;
export const SHOW_TREES = 128, SHOW_ROAD_VEHICLES = 256, SHOW_TRAINS = 512, SHOW_SHIPS = 2048, SHOW_AIRCRAFT = 4096;
/* Night: the map under the moon (lightNow() in daylight.js), on from
 * dusk to dawn by the map's clock (followTheSun() there) while the
 * daylight cycle (EFFECT_DAYLIGHT) is on. Not in the menu, as such. */
export const MODE_NIGHT = 8192;
export const SHOW_GULLS = 16384;
/* The light changing through the day and night with the map's clock
 * (daylight.js); off, always day. */
export const EFFECT_DAYLIGHT = 32768;
/* Smoke and steam from the chimneys (render/smoke.js). */
export const EFFECT_SMOKE = 65536;
const DEFAULT_OFF = MODE_NIGHT;
/* Groups of the menu, a divider between them. */
const EFFECTS = [
  [EFFECT_CLOUDS, "Clouds"],
  [EFFECT_SHADOWS, "Cloud shadows"],
  [EFFECT_SMOKE, "Smoke and steam"],
  [EFFECT_WAVES, "Waves and surf"],
  [EFFECT_REFLECTIONS, "Ship reflections"],
  [EFFECT_HILLS, "Smooth hills"],
  [EFFECT_GRASS, "Grass detail"],
  [EFFECT_TREES, "Swaying trees"],
  [EFFECT_DAYLIGHT, "Daylight cycle"],
];
const SHOWN = [
  [SHOW_TREES, "Trees"],
  [SHOW_ROAD_VEHICLES, "Road vehicles"],
  [SHOW_TRAINS, "Trains"],
  [SHOW_SHIPS, "Ships"],
  [SHOW_AIRCRAFT, "Aircraft"],
  [SHOW_GULLS, "Seagulls"],
];
const ALL = EFFECTS.concat(SHOWN).reduce((m, e) => m | e[0], 0) | MODE_NIGHT;
/* KEY holds the bits that are on; KNOWN_KEY the bits the menu had when
 * they were saved, so a setting added since starts as it does for a
 * first visit: on, but for DEFAULT_OFF. Without KNOWN_KEY, the menu had
 * the first seven. */
const KEY = "effects", KNOWN_KEY = "effects-known", FIRST_KNOWN = 127;

/* The bits stored under `key`, or `otherwise`. */
function storedBits(key, otherwise) {
  const s = readStored(key);
  return s !== null && /^\d+$/.test(s) ? parseInt(s, 10) : otherwise;
}

const known = storedBits(KNOWN_KEY, FIRST_KNOWN), saved = storedBits(KEY, null);
let effects = saved === null ? ALL & ~DEFAULT_OFF : (saved & known & ALL) | (ALL & ~known & ~DEFAULT_OFF);
const listeners = [];

/* The effects that are on, as bits. */
export function effectsOn() { return effects; }

/* Whether `bit` is on. */
export function isOn(bit) { return (effects & bit) !== 0; }

/* Everything the menu turns on or off, in its order, as { name, on }. */
export function settingsList() { return EFFECTS.concat(SHOWN).map(([bit, name]) => ({ name, on: isOn(bit) })); }

/* Call listener(effects) whenever one is turned on or off. */
export function onEffectsChange(listener) { listeners.push(listener); }

/* Turn `bit` on or off, remember it and tell the listeners. */
export function setOn(bit, on) {
  effects = on ? effects | bit : effects & ~bit;
  if (store(KEY, String(effects))) store(KNOWN_KEY, String(ALL));
  listeners.forEach((listener) => { listener(effects); });
}

/* Turn the night on or off, if it is not already. */
export function setNight(on) {
  if (isOn(MODE_NIGHT) !== on) setOn(MODE_NIGHT, on);
}

/* What night does to a 2D canvas's picture where the GPU does not draw
 * it: this colour over it, much as night() would. */
export const NIGHT_VEIL = "rgba(6, 12, 32, 0.72)";

/* A menu item with a checkbox named `name`, checked when `checked`;
 * onChange(checked) runs when it is ticked or unticked. */
export function checkboxItem(name, checked, onChange) {
  const item = document.createElement("li"), label = document.createElement("label"), box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.addEventListener("change", () => { onChange(box.checked); });
  label.appendChild(box);
  label.appendChild(document.createTextNode(name));
  item.appendChild(label);
  return item;
}

export function dividerItem() {
  const item = document.createElement("li");
  item.className = "divider";
  item.setAttribute("role", "separator");
  return item;
}

/* The menu: after what is already in the <details> dropdown `menu` (the
 * HDR item and its divider, see attachHdrOption()), a checkbox per
 * effect, then one per thing that can be hidden. */
export function attachSettings(menu) {
  if (!menu) return;
  const list = menu.querySelector(".dropdown");
  [EFFECTS, SHOWN].forEach((group, k) => {
    if (k) list.appendChild(dividerItem());
    group.forEach((e) => {
      list.appendChild(checkboxItem(e[1], (effects & e[0]) !== 0, (checked) => { setOn(e[0], checked); }));
    });
  });
  /* Closes on a click outside it or on Escape, as the help menu does. */
  document.addEventListener("click", (e) => {
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
}
