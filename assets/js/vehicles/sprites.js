/*
 * Where the vehicles' sprites go on the canvas, for the lists of them the
 * renderers draw.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { camera, screenOf } from "../world/camera.js";

/* Where a sprite with view v ([w, h, xoffs, yoffs]) at world point
 * (x, y, z) goes on viewport `view`, as [x, y, w, h], at the copy of the
 * map nearest the camera to `k`, the vehicle it is of. To the screen
 * pixel, not the sprite pixel, so it glides (SMOOTH_VEHICLE_SHADER in
 * render/shaders/land.js). */
export function spriteRect(view, k, v, x, y, z) {
  const s = view.scale, zoom = camera.zoom, o = view.originAt(k.x, k.y), [across, down] = screenOf(x, y, z);
  return [o[0] + Math.round((across + v[2] * zoom) * s), o[1] + Math.round((down + v[3] * zoom) * s), v[0] * zoom * s, v[1] * zoom * s];
}

/* The map is this small, and smaller, without the posts and signals along it. */
export const POSTS_SEEN = 0.4;

/* The w by h pixels of `image` from (sx, sy), in rectangle r of the
 * canvas, as drawImage()'s arguments; or null off screen. */
export function spriteIn(view, image, sx, sy, w, h, r) {
  if (r[0] + r[2] < 0 || r[0] > view.canvas.width || r[1] + r[3] < 0 || r[1] > view.canvas.height) return null;
  return [image, sx, sy, w, h, r[0], r[1], r[2], r[3]];
}
