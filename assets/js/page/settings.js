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
import { pageQuery, readStored, store } from "./browser.js";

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
/* The advanced window's flags (advanced.js). With MODE_WIREFRAME everything is
 * drawn as the edges of its faces (render/shaders/wire.js, model.js), and
 * without DRAW_GPU the map as where there is no GPU; ?wireframe=1 and ?gpu=0
 * in the address do so too, and are not remembered. */
export const MODE_WIREFRAME = 1 << 17, FLAG_SWELL = 1 << 18, FLAG_FOAM = 1 << 19, FLAG_WAKES = 1 << 20;
export const FLAG_CONTRAILS = 1 << 21, FLAG_CLOUD_PUSH = 1 << 22, FLAG_VEHICLE_LIGHTS = 1 << 23, FLAG_LAMPS = 1 << 24;
export const FLAG_CITY_GLOW = 1 << 25, SHOW_TOWN_NAMES = 1 << 26, SHOW_MONEY = 1 << 27, SHOW_CALLS = 1 << 28;
export const SHOW_FLAMES = 1 << 29, DRAW_GPU = 1 << 30;
/* These take effect when the page is next loaded: the models' pictures are
 * drawn, and the renderer picked, as it starts. */
const ON_LOAD = MODE_WIREFRAME | DRAW_GPU;
const DEFAULT_OFF = MODE_NIGHT | MODE_WIREFRAME;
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
/* The advanced window's, by heading. */
export const ADVANCED = [
  ["Drawing", [[MODE_WIREFRAME, "Wireframe"], [DRAW_GPU, "Draw with the GPU"]]],
  ["Sea", [[FLAG_SWELL, "Swell"], [FLAG_FOAM, "Foam and whitecaps"], [FLAG_WAKES, "Ship wakes"]]],
  ["Sky", [[FLAG_CONTRAILS, "Contrails and Mach cones"], [FLAG_CLOUD_PUSH, "Clouds part when pressed"]]],
  ["Lights", [[FLAG_VEHICLE_LIGHTS, "Vehicle lights"], [FLAG_LAMPS, "Street and track lamps"], [FLAG_CITY_GLOW, "City glow on clouds"], [SHOW_FLAMES, "Refinery flames"]]],
  ["Text", [[SHOW_TOWN_NAMES, "Town and dock names"], [SHOW_MONEY, "Costs and income"], [SHOW_CALLS, "Radio calls, horns and gulls"]]],
];
const ADVANCED_FLAGS = ADVANCED.flatMap(([, flags]) => flags);
const ALL = EFFECTS.concat(SHOWN, ADVANCED_FLAGS).reduce((m, e) => m | e[0], 0) | MODE_NIGHT;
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
/* What the visitor chose, as stored; what the address says over it, as
 * [the bits it sets, those of them on]; and what is on. */
let chosen = saved === null ? ALL & ~DEFAULT_OFF : (saved & known & ALL) | (ALL & ~known & ~DEFAULT_OFF);
const wired = /[?&]wireframe=1(&|$)/.test(pageQuery()), gpuless = /[?&]gpu=0(&|$)/.test(pageQuery());
let asked = [(wired ? MODE_WIREFRAME : 0) | (gpuless ? DRAW_GPU : 0), wired ? MODE_WIREFRAME : 0];
let effects = wanted();
function wanted() { return (chosen & ~asked[0]) | asked[1]; }
const listeners = [];

/* The effects that are on, as bits. */
export function effectsOn() { return effects; }

/* Whether `bit` is on. */
export function isOn(bit) { return (effects & bit) !== 0; }

/* Everything the menu turns on or off, in its order, as { name, on }. */
export function settingsList() { return EFFECTS.concat(SHOWN, ADVANCED_FLAGS).map(([bit, name]) => ({ name, on: isOn(bit) })); }

/* Call listener(effects) whenever one is turned on or off. */
export function onEffectsChange(listener) { listeners.push(listener); }

/* Whether `bit` will be on once the page is loaded again, and whether any
 * flag waits for that. */
export function willBeOn(bit) { return (wanted() & bit) !== 0; }
export function waitsForLoad() { return ((wanted() ^ effects) & ON_LOAD) !== 0; }

/* Turn `bit` on or off, remember it and tell the listeners; those of
 * ON_LOAD as the page is next loaded, whatever this one's address says. */
export function setOn(bit, on) {
  chosen = on ? chosen | bit : chosen & ~bit;
  asked = asked.map((bits) => bits & ~bit);
  if (store(KEY, String(chosen))) store(KNOWN_KEY, String(ALL));
  if (bit & ON_LOAD) return;
  effects = on ? effects | bit : effects & ~bit;
  listeners.forEach((listener) => { listener(effects); });
}

/* The advanced flags as on a first visit. */
export function resetAdvanced() {
  ADVANCED_FLAGS.forEach(([bit]) => { if (willBeOn(bit) === ((DEFAULT_OFF & bit) !== 0)) setOn(bit, !(DEFAULT_OFF & bit)); });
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
 * effect, then one per thing that can be hidden; and what opens the
 * advanced window (advanced.js), with openAdvanced(). */
export function attachSettings(menu, openAdvanced) {
  if (!menu) return;
  const list = menu.querySelector(".dropdown");
  [EFFECTS, SHOWN].forEach((group, k) => {
    if (k) list.appendChild(dividerItem());
    group.forEach((e) => {
      list.appendChild(checkboxItem(e[1], (effects & e[0]) !== 0, (checked) => { setOn(e[0], checked); }));
    });
  });
  const item = document.createElement("li"), button = document.createElement("button");
  button.type = "button";
  button.textContent = "Advanced";
  button.setAttribute("aria-controls", "advanced");
  button.addEventListener("click", () => {
    menu.open = false;
    openAdvanced();
  });
  item.appendChild(button);
  list.append(dividerItem(), item);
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
