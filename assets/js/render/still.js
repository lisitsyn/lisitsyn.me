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
import { copyOf, newCanvas, penOf, putPicture } from "./pen.js";
import { MAP_TILT, groundUnder, nearness, worldWay } from "../world/camera.js";
import { wrap } from "../world/wrap.js";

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

/* For a pixel (col, row) of mirroredPicture() of the same `faces`, the
 * pixel's row in stillPicture() of what it mirrors, by those of `faces`
 * whose material `is` says so: the nearest there; or -1. */
export function mirroredFrom(set, faces, is, left, top, squash) {
  const c = Math.cos(MAP_TILT), s = Math.sin(MAP_TILT), shown = faces.filter((face) => is(set.names[face[0]]));
  return (col, row) => {
    const x = col + 0.5 - PART_SHIFT + left, down = row + 0.5 + top;
    let nearest = Infinity, from = -1;
    shown.forEach((face) => {
      /* Where the face crosses this column: its ends, as [y, z]. */
      const ends = [];
      for (let i = 1; i < face.length; i += 3) {
        const j = i + 3 < face.length ? i + 3 : 1, a = face[i], b = face[j];
        if ((a <= x) === (b <= x)) continue;
        const t = (x - a) / (b - a);
        ends.push([face[i + 1] + t * (face[j + 1] - face[i + 1]), face[i + 2] + t * (face[j + 2] - face[i + 2])]);
      }
      if (ends.length < 2) return;
      const [p, q] = ends, mirrored = (e) => squash * e[1] * c - e[0] * s, t = (down - mirrored(p)) / (mirrored(q) - mirrored(p));
      if (!(t > -0.1 && t < 1.1)) return;
      const y = p[0] + t * (q[0] - p[0]), z = p[1] + t * (q[1] - p[1]);
      if (y >= nearest) return;
      nearest = y;
      from = Math.floor(-y * s - z * c - top);
    });
    return from;
  };
}

/* `faces` moved (dx, dy) sprite pixels to the right and away from the viewer. */
export function movedFaces(faces, dx, dy) {
  return faces.map((face) => face.map((v, i) => i === 0 ? v : i % 3 === 1 ? v + dx : i % 3 === 2 ? v + dy : v));
}

/* A copy of the atlas `image` with `pictures`, each [its cell, stillPicture()]. */
export function withPictures(image, pictures) {
  const c = copyOf(image), ctx = penOf(c);
  pictures.forEach(([[x, y], picture]) => { putPicture(ctx, picture, x, y); });
  return c;
}

/* Whether a house nearer the viewer than tile (x, y) covers canvas pixel
 * (px, py): one up to HOUSE_REACH tiles in front, as the tallest are. */
const HOUSE_REACH = 9;
export function houseCovers(view, px, py, x, y) {
  const w = view.world;
  for (let j = -HOUSE_REACH; j <= HOUSE_REACH; j++) {
    for (let i = -HOUSE_REACH; i <= HOUSE_REACH; i++) {
      if (nearness(i, j) < 0.5 || !w.isInner(x + i, y + j)) continue;
      for (const e of w.houseSprites(x + i, y + j, w.slope(x + i, y + j)[1])) {
        const seen = view.scenery?.seen(e);
        if (view.scenery) {
          if (seen && shownAt(view, e, seen.picture, px, py)) return true;
          continue;
        }
        const [col, row] = pixelOn(view, e, px, py);
        if (col >= 0 && row >= 0 && col < e[3] && row < e[4] && drawnAt(view.atlases[ATLAS_TOWN], e[1] + col, e[2] + row)) return true;
      }
    }
  }
  return false;
}

/* The sprite at canvas pixel (px, py) of what stands on the tiles, the
 * nearest to the viewer, or null; also if it is behind a house. `reach` is
 * how many tiles nearer the viewer than the point pressed it can stand;
 * spritesOf(world, x, y, slope, z) has a tile's sprites, back to front, and
 * pictureOf(sprite) the picture of one. */
export function standingAt(view, px, py, reach, spritesOf, pictureOf) {
  /* The tile there, were it at sea level: what is drawn there stands on it
   * or, being tall or high up, nearer the viewer. */
  const w = view.world, n = w.size - 1, u = (px - view.canvas.width / 2) / view.scale + view.cu, v = (py - view.canvas.height / 2) / view.scale + view.cv;
  const [x0, y0] = groundUnder(u, v).map((c) => Math.floor(c / 16));
  for (let depth = reach * 2; depth >= -1; depth--) {
    for (let i = Math.ceil(depth / 2) - 2; i <= Math.floor(depth / 2) + 2; i++) {
      const [dx, dy] = worldWay(i, depth - i).map(Math.round), x = wrap(x0 + dx, n), y = wrap(y0 + dy, n);
      if (!w.isInner(x, y)) continue;
      const e = spritesOf(w, x, y, ...w.slope(x, y)).reverse().find((s) => shownAt(view, s, pictureOf(s), px, py));
      if (e) return houseCovers(view, px, py, x, y) ? null : e;
    }
  }
  return null;
}

/* Whether sprite e's picture, `picture`, or on a turned map the one it has
 * there (turned.js), shows something at canvas pixel (px, py). */
export function shownAt(view, e, picture, px, py) {
  const seen = view.scenery?.seen(e);
  if (seen === null) return false;
  if (seen) e = seen.e;
  const { data, width, height } = seen?.picture || picture, [col, row] = pixelOn(view, e, px, py);
  return col >= 0 && row >= 0 && col < width && row < height && data[(row * width + col) * 4 + 3] > 0;
}

/* The pixel of sprite `e` (atlasSprite() in world/map.js) at canvas pixel (px, py). */
export function pixelOn(view, e, px, py) {
  const o = view.originAtScreen(e[5], e[6]);
  return [Math.floor((px - o[0]) / view.scale - e[5]), Math.floor((py - o[1]) / view.scale - e[6])];
}

/* Whether pixel (x, y) of `image` is not transparent. */
let one = null;
export function drawnAt(image, x, y) {
  if (!one) one = penOf(newCanvas(1, 1));
  one.clearRect(0, 0, 1, 1);
  one.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
  return one.getImageData(0, 0, 1, 1).data[3] > 0;
}
