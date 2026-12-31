/*
 * Navigation lights: on the aircraft's wingtips, red on the left and
 * green on the right, as real aircraft have them, and a red beacon on
 * top of the helicopter, day and night; red on the bow and stern of the
 * ships from dusk (vehicleLit() in page/daylight.js). Where they go is found
 * on their 3D models (endOf() in poses.js). They blink, each vehicle in
 * its own time, and are drawn over the night, as bright as HDR goes, as the money text is
 * (GLOW in shaders/common.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clock } from "../page/browser.js";
import { picturedPose } from "../render/posepictures.js";
import { newCanvas, penOf } from "../render/pen.js";
import { camera } from "../world/camera.js";

/* A light: a cross three sprite pixels wide, by default NAV_RED: its
 * middle's colour, then its arms'. */
const NAV_RED = [[255, 150, 150], [232, 40, 40]], LIGHT_SIZE = 3;
export const NAV_GREEN = [[170, 255, 170], [40, 200, 70]];
/* On for BLINK_ON of every BLINK_PERIOD seconds. */
const BLINK_PERIOD = 1.2, BLINK_ON = 0.45;

/* Whether lights blinking in phase `phase` (0 to 1) are on now. */
export function blinkOn(phase) {
  const t = clock() / 1000;
  return (t / BLINK_PERIOD + (phase || 0)) % 1 < BLINK_ON;
}

const lightCanvases = {};
function lightImage(colours) {
  const key = colours.join();
  if (lightCanvases[key]) return lightCanvases[key];
  const c = lightCanvases[key] = newCanvas(LIGHT_SIZE, LIGHT_SIZE);
  const ctx = penOf(c), img = ctx.createImageData(LIGHT_SIZE, LIGHT_SIZE);
  [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]].forEach((p) => {
    const k = (p[1] * LIGHT_SIZE + p[0]) * 4, rgb = colours[p[0] === 1 && p[1] === 1 ? 0 : 1];
    img.data.set([rgb[0], rgb[1], rgb[2], 255], k);
  });
  ctx.putImageData(img, 0, 0);
  return c;
}

/* A light on sprite pixel p (x, y) of a sprite drawn at canvas pixel
 * (dx, dy), scale s, in `colours` (as NAV_RED, which it is by default),
 * as drawImage()'s arguments marked glow. */
export function lightSprite(p, dx, dy, s, colours) {
  /* A sprite pixel at least, however small the map is. */
  const size = Math.max(LIGHT_SIZE * camera.zoom, 1) * s, left = dx + (p[0] + 0.5) * s - size / 2, top = dy + (p[1] + 0.5) * s - size / 2;
  const e = [lightImage(colours || NAV_RED), 0, 0, LIGHT_SIZE, LIGHT_SIZE, left, top, size, size];
  e.glow = true;
  return e;
}

/* A signal's lamp, 2 sprite pixels high and wide, or `across` wide, of one
 * colour, its top left at canvas pixel (dx, dy), as lightSprite(). */
export const LAMP_SIZE = 2;
const lampCanvases = {};
export function lampSprite(dx, dy, s, colour, across = LAMP_SIZE) {
  const key = colour.join();
  let c = lampCanvases[key];
  if (!c) {
    c = lampCanvases[key] = newCanvas(LAMP_SIZE, LAMP_SIZE);
    const ctx = penOf(c);
    ctx.fillStyle = `rgb(${key})`;
    ctx.fillRect(0, 0, LAMP_SIZE, LAMP_SIZE);
  }
  const e = [c, 0, 0, LAMP_SIZE, LAMP_SIZE, dx, dy, Math.max(across * camera.zoom, 1) * s, Math.max(LAMP_SIZE * camera.zoom, 1) * s];
  e.glow = true;
  return e;
}

/* Whether the sprite drawn as `e` (drawImage()'s arguments) has an opaque
 * pixel of its sheet's pixels `pix` within `slop` sprite pixels of canvas
 * pixel (px, py). */
export function onSprite(pix, e, px, py, slop) {
  const x = Math.floor((px - e[5]) * e[3] / e[7]), y = Math.floor((py - e[6]) * e[4] / e[8]);
  for (let j = Math.max(y - slop, 0); j <= Math.min(y + slop, e[4] - 1); j++) {
    for (let i = Math.max(x - slop, 0); i <= Math.min(x + slop, e[3] - 1); i++) {
      if (pix.data[((e[2] + j) * pix.width + e[1] + i) * 4 + 3] > 128) return true;
    }
  }
  return false;
}

/* As onSprite(), for the sprite of a model (poseSprite() in poses.js). */
export function onPose(e, px, py, slop) {
  const m = slop * e[7] / e[3];
  if (px < e[5] - m || py < e[6] - m || px >= e[5] + e[7] + m || py >= e[6] + e[8] + m) return false;
  return onSprite(picturedPose(e.pose), e, px, py, slop);
}
