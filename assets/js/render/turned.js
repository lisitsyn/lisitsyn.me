/*
 * What stands still on a map that is turned or smaller (camera in world/camera.js): each
 * model in it is drawn once more, as it is seen then, into room made below the
 * pictures of its atlas, and beside each picture how near its every pixel is,
 * by which the vehicles among it are hidden (SPRITE_SHADER).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { nextTask } from "../page/tasks.js";
import { camera, nearness, screenOf } from "../world/camera.js";
import { ON_GROUND, SPRITE_FIELDS } from "../world/tiles.js";
import { markPanes } from "./citylights.js";
import { newCanvas, penOf, putPicture } from "./pen.js";
import { NEAR_MIDDLE, NEAR_STEP, TURNED } from "./shaders/sprites.js";
import { JOINED_PANES, NO_PANES, awayOf, cellOf, pictureOf } from "./stillcells.js";
import { clock } from "../page/browser.js";

const GAP = 1, LEAST_WIDE = 1024;

/* Where the faces of `cell`'s model, turned `turn`, are seen by `look`, as big
 * as it has it: [w, h, left, top] round them, from its origin, and how near its
 * middle is to that. */
function boxOf(cell, turn, look) {
  cell.made = cell.made || cell.faces();
  const c = Math.cos(turn), s = Math.sin(turn), up = look.cos, flat = look.sin, { zoom } = look;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, far = -Infinity, close = Infinity;
  cell.made.forEach((face) => {
    for (let i = 1; i < face.length; i += 3) {
      const x = face[i] * c - face[i + 1] * s + cell.shift, away = face[i] * s + face[i + 1] * c, y = -away * flat - face[i + 2] * up;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      far = Math.max(far, away);
      close = Math.min(close, away);
    }
  });
  left = Math.floor(left * zoom);
  top = Math.floor(top * zoom);
  return { box: [Math.max(Math.ceil(right * zoom) - left, 1), Math.max(Math.ceil(bottom * zoom) - top, 1), left, top], middle: -(far + close) / 4 };
}

/* `picture` (pictureOf()) `by` times smaller each way: each pixel the mean of
 * those that show something of the ones it is of, if enough do (SHOWN), and as
 * near as the nearest; or, where enough are a lit window's, one of those. */
const SHOWN = 0.36, GLAZED = 0.3;
export function smaller({ width, height, data, near }, by) {
  const w = width / by, h = height / by, out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4), near: new Float32Array(w * h).fill(-Infinity) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0], to = y * w + x;
      let shown = 0, panes = 0, pane = 0, most = -Infinity;
      for (let j = y * by; j < (y + 1) * by; j++) {
        for (let k = j * width + x * by, end = k + by; k < end; k++) {
          const alpha = data[k * 4 + 3];
          if (!alpha) continue;
          most = Math.max(most, near[k]);
          if (alpha < 255) {
            if (panes++ % 3 === 0) pane = k;
            continue;
          }
          shown++;
          for (let i = 0; i < 3; i++) sum[i] += data[k * 4 + i];
        }
      }
      if (shown + panes < SHOWN * by * by) continue;
      out.near[to] = most;
      if (panes > GLAZED * (shown + panes)) out.data.set(data.subarray(pane * 4, pane * 4 + 4), to * 4);
      else out.data.set([sum[0] / shown, sum[1] / shown, sum[2] / shown, 255], to * 4);
    }
  }
  return out;
}

/* The scenery of a map as `look`, the camera or one like it, sees it. seen(e) is sprite e
 * (atlasSprite() in world/map.js) as it is seen: { e, middle, picture }: the
 * sprite, its atlas's number with TURNED if it has a picture of its own, in
 * place of e where it has none; how near the middle of it is; and that
 * picture; or null where another sprite's picture has it. atlas(i, image) is atlas i, `image`, with the pictures drawn so far
 * below its own; `plain`, without the marks of windows. prepare(sprites) is a
 * promise of the pictures of all in that list (tileSprites()), drawn a task at a time. */
export function turnedScenery(widths, look = { ...camera }) {
  /* A smaller map's pictures are drawn as big as the others, or a little bigger, and made smaller. */
  const by = Math.ceil(1 / look.zoom);
  const drawn = new Map(), shelves = new Map();
  function room(atlas, w, h, start) {
    if (!shelves.has(atlas)) shelves.set(atlas, { x: 0, y: start, tall: 0, wide: Math.max(LEAST_WIDE, widths[atlas].width), pictures: [] });
    const shelf = shelves.get(atlas);
    if (shelf.x + w > shelf.wide) Object.assign(shelf, { x: 0, y: shelf.y + shelf.tall + GAP, tall: 0 });
    const at = [shelf.x, shelf.y];
    shelf.x += w + GAP;
    shelf.tall = Math.max(shelf.tall, h);
    return at;
  }
  function draw(atlas, cell) {
    const turn = cell.turn + look.turn, { box, middle } = boxOf(cell, turn, look), [w, h, , top] = box;
    let picture = pictureOf(cell, turn, box.map((v) => v * by), look.tilt, look.zoom * by);
    const unmarked = picture.data.slice();
    if (cell.panes !== NO_PANES) markPanes(picture.data, w * by, cell.panes === JOINED_PANES);
    const plain = by > 1 ? null : { ...picture, data: unmarked };
    if (by > 1) picture = smaller(picture, by);
    const depth = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    picture.near.forEach((near, k) => {
      const away = awayOf(-(top + Math.floor(k / w) + 0.5) / look.zoom, near, look);
      depth.data.set([near === -Infinity ? 0 : Math.round(NEAR_MIDDLE - away / 2 / NEAR_STEP), Math.round(cell.lit * 255), 0, 255], k * 4);
    });
    const [x, y] = room(atlas, 2 * w, h, widths[atlas].height);
    shelves.get(atlas).pictures.push({ picture, plain, depth, x, y });
    return { x, y, box, middle, picture };
  }
  function seen(e) {
    const cell = cellOf(e, look);
    if (!cell) return { e: [...e.slice(0, 7), e[7] ?? Math.round(nearness(e.stands[0], e.stands[1]))], middle: nearness(e.stands[0], e.stands[1]), picture: null };
    if (cell.spare) return null;
    const key = `${e[0]} ${e[1]} ${e[2]}`, x = e.stands[0] + cell.from[0], y = e.stands[1] + cell.from[1], near = nearness(x, y);
    if (!drawn.has(key)) drawn.set(key, draw(e[0], cell));
    const { x: sx, y: sy, box: [w, h, left, top], middle, picture } = drawn.get(key), [u, v] = screenOf(x, y, e.stands[2]);
    return { e: [e[0] | TURNED, sx, sy, w, h, Math.round(u) + left, Math.round(v) + top, e[7] === ON_GROUND && e.lies ? ON_GROUND : Math.round(near)], middle: near + middle, picture };
  }
  function atlas(i, image, plain = false) {
    const shelf = shelves.get(i);
    if (!shelf) return image;
    const c = newCanvas(shelf.wide, shelf.y + shelf.tall), ctx = penOf(c);
    ctx.drawImage(image, 0, 0);
    shelf.pictures.forEach((p) => {
      putPicture(ctx, plain ? p.plain : p.picture, p.x, p.y);
      putPicture(ctx, p.depth, p.x + p.depth.width, p.y);
    });
    return c;
  }
  const TASK_MS = 8;
  async function prepare(sprites) {
    let since = clock();
    for (let i = 0; i < sprites.length; i += SPRITE_FIELDS) {
      const e = [sprites[i], sprites[i + 1], sprites[i + 2]], key = e.join(" "), cell = drawn.has(key) ? null : cellOf(e, look);
      if (!cell || cell.spare) continue;
      drawn.set(key, draw(e[0], cell));
      if (clock() - since < TASK_MS) continue;
      await nextTask();
      since = clock();
    }
  }
  return { look, seen, atlas, prepare };
}
