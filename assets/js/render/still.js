/*
 * Pictures of what stands still on the map, from its 3D model: as the map
 * is seen, drawn once into the atlases (works.js, docks.js), and as still
 * water mirrors it (waterfront.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { PART_SHIFT } from "../world/airport.js";
import { drawModel } from "./model.js";

const MAP_TILT = Math.PI / 6;

/* A picture w by h of `faces`, a model of `set` (as drawModel() takes it),
 * its top left (left, top) screen pixels from the model's origin, as {
 * data, width, height }, RGBA. */
export function stillPicture(set, faces, w, h, left, top) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  drawModel(out, { ...set, middle: 0, models: [faces] }, 0, 0, MAP_TILT, 1, PART_SHIFT - left, -top);
  return out;
}

/* The same of what the still water at its foot, z 0, shows of it, `squash`
 * of its height: seen from below, so its undersides and not its roofs. As
 * light as it is itself, so the light is mirrored too. */
export function mirroredPicture(set, faces, w, h, left, top, squash) {
  const mirrored = faces.map((face) => {
    const out = [face[0]];
    for (let i = face.length - 3; i > 0; i -= 3) out.push(face[i], face[i + 1], -squash * face[i + 2]);
    return out;
  });
  const [x, y, z] = set.light, c = Math.cos(MAP_TILT), s = Math.sin(MAP_TILT), away = y * s - z * c, up = -(y * c + z * s);
  return stillPicture({ ...set, light: [x, away * s + up * c, up * s - away * c] }, mirrored, w, h, left, top);
}

/* `faces` moved (dx, dy) sprite pixels to the right and away from the viewer. */
export function movedFaces(faces, dx, dy) {
  return faces.map((face) => face.map((v, i) => i === 0 ? v : i % 3 === 1 ? v + dx : i % 3 === 2 ? v + dy : v));
}
