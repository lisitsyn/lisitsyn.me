/*
 * Pictures of what stands still on the map, from its 3D model: as the map
 * is seen, drawn once into the atlases (works.js, docks.js, stations.js), and as still
 * water mirrors it (waterfront.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { PART_SHIFT } from "../world/airport.js";
import { ATLAS_TOWN } from "../world/map.js";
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

/* A copy of the atlas `image` with `pictures`, each [its cell, stillPicture()]. */
export function withPictures(image, pictures) {
  const c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(image, 0, 0);
  pictures.forEach(([[x, y, w, h], picture]) => {
    const img = ctx.createImageData(w, h);
    img.data.set(picture.data);
    ctx.putImageData(img, x, y);
  });
  return c;
}

/* Whether a house nearer the viewer than tile (x, y) covers canvas pixel
 * (px, py): one up to HOUSE_REACH tiles in front, as the tallest are. */
const HOUSE_REACH = 9;
export function houseCovers(view, px, py, x, y) {
  const w = view.world;
  for (let j = -HOUSE_REACH; j <= HOUSE_REACH; j++) {
    for (let i = Math.max(-HOUSE_REACH, 1 - j); i <= HOUSE_REACH; i++) {
      if (!w.isInner(x + i, y + j)) continue;
      for (const e of w.houseSprites(x + i, y + j, w.slope(x + i, y + j)[1])) {
        const [col, row] = pixelOn(view, e, px, py);
        if (col >= 0 && row >= 0 && col < e[3] && row < e[4] && drawnAt(view.atlases[ATLAS_TOWN], e[1] + col, e[2] + row)) return true;
      }
    }
  }
  return false;
}

/* The pixel of sprite `e` (atlasSprite() in world/map.js) at canvas pixel (px, py). */
export function pixelOn(view, e, px, py) {
  const o = view.originAtScreen(e[5], e[6]);
  return [Math.floor((px - o[0]) / view.scale - e[5]), Math.floor((py - o[1]) / view.scale - e[6])];
}

/* Whether pixel (x, y) of `image` is not transparent. */
let one = null;
function drawnAt(image, x, y) {
  if (!one) {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    one = c.getContext("2d", { willReadFrequently: true });
  }
  one.clearRect(0, 0, 1, 1);
  one.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
  return one.getImageData(0, 0, 1, 1).data[3] > 0;
}
