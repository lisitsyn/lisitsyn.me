/*
 * The light over the map through the day, from the visitor's clock: the
 * sun's height over a map as far north as England (LATITUDE), white by
 * day, warming through the afternoon, golden as the sun goes down, then
 * dimming through blue dusk into the night (MODE_NIGHT in settings.js),
 * which comes on by itself when the sun is DARK_BELOW below the horizon
 * and goes off when it is back above that; all of it while the settings
 * menu's daylight cycle (EFFECT_DAYLIGHT) is on, else always day. The time window
 * (clock.js) can stop the clock at another hour of the day, chooseTime(),
 * as can ?time=HH:MM in the address, until it is set going again.
 *
 * The shaders take it as uLight (GRADE_GLSL in render/shaders/screen.js):
 * lightNow(), a colour each channel of the map's light is multiplied by
 * and how colourful it is, from both renderers (water.js, clouds.js and
 * watergpu.js), every frame.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { pageQuery, today } from "./browser.js";
import { EFFECT_DAYLIGHT, MODE_NIGHT, isOn, onEffectsChange, setNight } from "./settings.js";
import { wrap } from "../world/wrap.js";
import { clamp } from "../world/clamp.js";

/* Degrees north, and how often the clock is looked at again, in ms. */
const LATITUDE = 52, FOLLOW_EVERY = 5000;
/* The light by the sun's height in degrees, highest first: linear red,
 * green and blue it is multiplied by, and its colourfulness. The last is
 * the moonlight the night is under (NIGHT_LIGHT). */
export const SKY = [
  [25, 1, 1, 1, 1],
  [12, 1, 0.97, 0.9, 1],
  [4, 1, 0.84, 0.62, 1.05],
  [0, 0.86, 0.58, 0.4, 1],
  [-3, 0.36, 0.31, 0.42, 0.7],
  [-6, 0.16, 0.18, 0.32, 0.5],
  [-9, 0.11, 0.15, 0.27, 0.45],
];
export const DAY_LIGHT = SKY[0].slice(1), NIGHT_LIGHT = SKY[SKY.length - 1].slice(1);
/* The sun's height in degrees below which it is night. */
export const DARK_BELOW = -4;
/* Road vehicles, trains and ships put their lights on before that, each
 * in its own time as the sun comes down from LIGHTS_FROM to LIGHTS_BY,
 * and off as it goes back up; their beams, all but lost in the daylight
 * then, BEAMS_FROM of their strength, are at all of it by DARK_BELOW. */
const LIGHTS_FROM = 6, LIGHTS_BY = 1, BEAMS_FROM = 0.25;
const MINUTES_A_DAY = 1440;

/* The sun's height in degrees at `date`, by its local time, an hour back
 * in summer time, as if noon were the sun's highest. */
export function sunHeight(date) {
  const year = date.getFullYear(), jan = new Date(year, 0, 1), jul = new Date(year, 6, 1);
  const summer = date.getTimezoneOffset() < Math.max(jan.getTimezoneOffset(), jul.getTimezoneOffset());
  const day = (date - jan) / 86400000, hours = date.getHours() + date.getMinutes() / 60 - (summer ? 1 : 0);
  const rad = Math.PI / 180, tilt = -23.44 * Math.cos(2 * Math.PI * (day + 10) / 365) * rad;
  const lat = LATITUDE * rad, hour = (hours - 12) * 15 * rad;
  return Math.asin(Math.sin(lat) * Math.sin(tilt) + Math.cos(lat) * Math.cos(tilt) * Math.cos(hour)) / rad;
}

/* Where the sun is at `date`: [degrees up, degrees round from north, by east]. */
export function sunPlace(date) {
  const up = sunHeight(date), rad = Math.PI / 180;
  const summer = date.getTimezoneOffset() < Math.max(new Date(date.getFullYear(), 0, 1).getTimezoneOffset(), new Date(date.getFullYear(), 6, 1).getTimezoneOffset());
  const day = (date - new Date(date.getFullYear(), 0, 1)) / 86400000, tilt = -23.44 * Math.cos(2 * Math.PI * (day + 10) / 365) * rad;
  const from = Math.acos(clamp((Math.sin(tilt) - Math.sin(up * rad) * Math.sin(LATITUDE * rad)) / (Math.cos(up * rad) * Math.cos(LATITUDE * rad)), -1, 1)) / rad;
  return [up, date.getHours() + date.getMinutes() / 60 - (summer ? 1 : 0) < 12 ? from : 360 - from];
}

/* That sun as the shaders take it (uSun in render/shaders/sun.js): the world
 * x and y of the unit vector to it along the ground, how many sprite pixels up
 * it is each world unit that way, and how strong, 0 to 1. North is up the
 * screen. It is drawn no lower than SUN_LOWEST degrees, and SUN_RAISED of the
 * way up from there, or a winter's day would be all shadow; it fades out as it
 * sets, from SUN_FULL degrees up to SUN_GONE. */
const SUN_LOWEST = 22, SUN_RAISED = 0.75, SUN_FULL = 9, SUN_GONE = 0, UP_A_UNIT = 1 / 0.408;
export function sunVector([up, round]) {
  const rad = Math.PI / 180, right = Math.sin(round * rad), north = Math.cos(round * rad), high = SUN_LOWEST + SUN_RAISED * Math.max(up, 0);
  return [(-right - north) * Math.SQRT1_2, (right - north) * Math.SQRT1_2, Math.tan(high * rad) * UP_A_UNIT, clamp((up - SUN_GONE) / (SUN_FULL - SUN_GONE), 0, 1)];
}

/* The light with the sun `height` degrees up, as [r, g, b, colourfulness]. */
export function skyLight(height) {
  if (height >= SKY[0][0]) return DAY_LIGHT.slice();
  for (let i = 1; i < SKY.length; i++) {
    if (height < SKY[i][0]) continue;
    const a = SKY[i - 1], b = SKY[i], t = (height - b[0]) / (a[0] - b[0]);
    return b.slice(1).map((v, k) => v + (a[k + 1] - v) * t);
  }
  return NIGHT_LIGHT.slice();
}

/* How many of the towns' rooms have a light on through the night, by the
 * hour, as a share: most in the evening, going out toward midnight, few
 * in the small hours, on again as people get up. */
const ROOMS_LIT = [[0, 0.26], [1, 0.14], [2, 0.08], [4.5, 0.08], [6, 0.26], [7, 0.4], [16, 0.4], [18, 0.5], [21, 0.52], [22.5, 0.42], [24, 0.26]];

/* That share at `date`. */
export function roomsLit(date) {
  const h = date.getHours() + date.getMinutes() / 60, i = ROOMS_LIT.findIndex((r) => r[0] > h), [a, b] = [ROOMS_LIT[i - 1], ROOMS_LIT[i]];
  return a[1] + (b[1] - a[1]) * (h - a[0]) / (b[0] - a[0]);
}

/* The minute of the day the clock is stopped at (chooseTime()), or null
 * while it goes; at first, any ?time=HH:MM. */
const asked = /[?&]time=(\d{1,2}):(\d{2})/.exec(pageQuery());
let chosen = asked ? (Number(asked[1]) * 60 + Number(asked[2])) % MINUTES_A_DAY : null;

/* The map's time: today at the chosen time, or now. */
export function mapTime() {
  const date = today();
  if (chosen !== null) date.setHours(Math.floor(chosen / 60), chosen % 60, 0, 0);
  return date;
}

/* The chosen minute of the day, or null while the clock goes. */
export function chosenTime() { return chosen; }

/* The sun now, moved on every SUN_EVERY minutes, as the land is shaded anew
 * for it, or with the daylight cycle off, where it is on DAY_SUN: a morning's. */
const SUN_EVERY = 4, DAY_SUN = sunVector([38, 125]);
let sun = DAY_SUN, sunFor = null;
export function sunNow() {
  if (!isOn(EFFECT_DAYLIGHT)) return DAY_SUN;
  const date = mapTime(), slot = Math.floor(date / 60000 / SUN_EVERY);
  if (slot !== sunFor) {
    sunFor = slot;
    sun = sunVector(sunPlace(new Date(slot * SUN_EVERY * 60000)));
  }
  return sun;
}

/* What the land's shade is drawn anew for: the sun's moving, but by night, when there is none. */
export function sunKey() {
  const now = sunNow();
  return now[3] > 0 ? now.join() : "night";
}

let height = sunHeight(mapTime()), dark = height < DARK_BELOW, minute = -1, lit = roomsLit(mapTime());
const light = new Float32Array(4), listeners = [];

/* Call listener(date) when the map's time changes, each minute and when
 * it is chosen. */
export function onTimeChange(listener) { listeners.push(listener); }

/* The sun where the map's time has it, night or day as it has; and the
 * listeners told of a new minute. */
function look() {
  const date = mapTime(), m = date.getHours() * 60 + date.getMinutes();
  height = sunHeight(date);
  dark = height < DARK_BELOW;
  lit = roomsLit(date);
  setNight(dark && isOn(EFFECT_DAYLIGHT));
  if (m !== minute) {
    minute = m;
    listeners.forEach((listener) => { listener(date); });
  }
}

/* Stop the clock at `m` minutes into the day, or with null set it going
 * again, the light and the night following. */
export function chooseTime(m) {
  chosen = m === null ? null : wrap(Math.round(m), MINUTES_A_DAY);
  look();
}

/* The light the map is under now: the sky's, or with the daylight
 * cycle off, the day's. */
export function lightNow() {
  light.set(isOn(EFFECT_DAYLIGHT) ? skyLight(height) : DAY_LIGHT);
  return light;
}

/* The share now, by the map's clock, for the shaders (uRoomsLit). */
export function roomsLitNow() { return lit; }

/* Whether vehicle number `i` has its lights on now. */
export function vehicleLit(i) {
  return isOn(MODE_NIGHT) || (isOn(EFFECT_DAYLIGHT) && height < LIGHTS_FROM - (LIGHTS_FROM - LIGHTS_BY) * (i * 0.618034 % 1));
}

/* How strong the beams of those lights are now, 0 to 1. */
export function beamStrength() {
  return clamp(1 - (1 - BEAMS_FROM) * (height - DARK_BELOW) / (LIGHTS_FROM - DARK_BELOW), BEAMS_FROM, 1);
}

/* Night as the sun has it, and again whenever dusk or dawn passes or
 * the daylight cycle is turned on or off. */
export function followTheSun() {
  look();
  onEffectsChange(look);
  setInterval(look, FOLLOW_EVERY);
}
