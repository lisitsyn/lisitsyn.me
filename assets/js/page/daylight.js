/*
 * The light over the map through the day, from the visitor's clock: the
 * sun's height over a map as far north as England (LATITUDE), white by
 * day, warming through the afternoon, golden as the sun goes down, then
 * dimming through blue dusk into the night (MODE_NIGHT in settings.js),
 * which comes on by itself when the sun is DARK_BELOW below the horizon
 * and goes off when it is back above that. The night button can still
 * turn the night on or off, until the next dusk or dawn. The time window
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
import { MODE_NIGHT, isOn, setNight } from "./settings.js";

/* Degrees north, and how often the clock is looked at again, in ms. */
const LATITUDE = 52, FOLLOW_EVERY = 5000;
/* The light by the sun's height in degrees, highest first: linear red,
 * green and blue it is multiplied by, and its colourfulness. The last is
 * the moonlight the night is under (NIGHT_LIGHT), and what a night the
 * button turns on by day is under too. */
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

let height = sunHeight(mapTime()), dark = height < DARK_BELOW, minute = -1;
const light = new Float32Array(4), listeners = [];

/* Call listener(date) when the map's time changes, each minute and when
 * it is chosen. */
export function onTimeChange(listener) { listeners.push(listener); }

/* The sun where the map's time has it; night or day as it does when
 * that passes dusk or dawn (or `always`); and the listeners told of a
 * new minute. */
function look(always) {
  const date = mapTime(), m = date.getHours() * 60 + date.getMinutes();
  height = sunHeight(date);
  if (always || (height < DARK_BELOW) !== dark) {
    dark = height < DARK_BELOW;
    setNight(dark);
  }
  if (m !== minute) {
    minute = m;
    listeners.forEach((listener) => { listener(date); });
  }
}

/* Stop the clock at `m` minutes into the day, or with null set it going
 * again, the light and the night following. */
export function chooseTime(m) {
  chosen = m === null ? null : ((Math.round(m) % MINUTES_A_DAY) + MINUTES_A_DAY) % MINUTES_A_DAY;
  look(false);
}

/* The light the map is under now: the sky's, but for a night the button
 * turned on by day, under the moon, and a day it turned on by night,
 * white. */
export function lightNow() {
  const night = isOn(MODE_NIGHT);
  light.set(night === dark ? skyLight(height) : night ? NIGHT_LIGHT : DAY_LIGHT);
  return light;
}

/* Night as the sun has it, and again whenever dusk or dawn passes. */
export function followTheSun() {
  look(true);
  setInterval(() => { look(false); }, FOLLOW_EVERY);
}
