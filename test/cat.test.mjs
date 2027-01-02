import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CAT_VIEW, catMethods, hookRow } from "../assets/js/extras/cat.js";
import { readSheet } from "../tools/trim_sheets.mjs";
import { PLACING, fakeCanvases, worldOf } from "./helpers.mjs";

fakeCanvases();

/* The cat's sprite, RGBA. */
const { w: width, h: height, rows, chunks } = readSheet("../cat");
const picture = { width, height, data: new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((c) => (c ? [...chunks.PLTE.subarray(c * 3, c * 3 + 3), 255] : [0, 0, 0, 0])))) };

test("the cat's sprite is CAT_VIEW in size, each pixel there or not, in OpenTTD's colours", () => {
  assert.deepEqual([picture.width, picture.height], CAT_VIEW);
  const palette = new Set(readFileSync(new URL("../models/palette.py", import.meta.url), "utf8").match(/\b[0-9a-f]{6}\b/g)), used = new Set();
  for (let i = 0; i < picture.data.length; i += 4) {
    assert.ok([0, 255].includes(picture.data[i + 3]));
    if (picture.data[i + 3]) used.add(Buffer.from(picture.data.subarray(i, i + 3)).toString("hex"));
  }
  assert.ok(used.size > 15 && [...used].every((c) => palette.has(c)), [...used].filter((c) => !palette.has(c)).join());
});

test("the cat is whole in its picture, which is no bigger than it needs", () => {
  const { width: w, height: h, data } = picture, rows = [], cols = [];
  for (let p = 0; p < w * h; p++) if (data[p * 4 + 3]) { cols.push(p % w); rows.push(Math.floor(p / w)); }
  const range = (list) => list.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
  const [x0, x1] = range(cols), [y0, y1] = range(rows);
  assert.ok(x0 > 0 && y0 > 0 && x1 < w - 1 && y1 < h - 1, "not cut off");
  assert.ok(x0 <= 4 && x1 >= w - 5 && y0 <= 5 && y1 >= h - 6, `${[x0, x1, y0, y1]} of ${w} by ${h}`);
});

test("it looks at you: two blue eyes, side by side in the upper half, over a pink nose", () => {
  const { data, width, height } = picture, blue = [], pink = [];
  for (let p = 0; p < width * height; p++) {
    const [r, g, b, a] = data.subarray(p * 4, p * 4 + 4);
    if (a > 127 && b > 100 && b > 1.6 * r) blue.push([p % width, Math.floor(p / width)]);
    if (a > 127 && r > 180 && g < 150 && b < 140) pink.push([p % width, Math.floor(p / width)]);
  }
  const middle = blue.reduce((s, [x]) => s + x, 0) / blue.length, eyes = [blue.filter(([x]) => x < middle), blue.filter(([x]) => x >= middle)];
  eyes.forEach((eye) => { assert.ok(eye.length >= 4 && eye.every(([, y]) => y < height / 2), `${eye.length} pixels`); });
  /* Its ears are pink inside too. */
  const nose = pink.filter(([, y]) => y > blue.reduce((s, e) => s + e[1], 0) / blue.length);
  assert.ok(nose.length >= 3 && nose.every(([x]) => Math.abs(x - middle) < width / 8), `${nose.length} pink: ${nose.join(" ")}`);
});

test("the rope reaches the cat's head, between its ears", () => {
  const [w] = CAT_VIEW, row = hookRow(picture), drawn = (y) => picture.data[(y * w + (w >> 1)) * 4 + 3] > 127;
  assert.ok(row > 3 && row < 25, `${row}`);
  assert.ok(drawn(row - 1) && !drawn(row - 2));
});

/* Canvases that have the cat's sprite drawn on them. */
function catCanvases() {
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, fillRect() {}, getImageData: () => picture }) }) };
}

test("the cat sits on free land in view, its paws on the ground, and a press on it finds it", (t) => {
  globalThis.window = { devicePixelRatio: 1 };
  t.after(() => { delete globalThis.window; });
  const world = worldOf(3), start = world.startTile().map((v) => v * 16), canvas = { width: 1600, height: 1200 };
  const originAt = () => [800 - (start[1] - start[0]) * 2, 600 - (start[0] + start[1])];
  const view = Object.assign(Object.create(catMethods), { ...PLACING, world, canvas, scale: 1, originAt, origin: originAt, nearCamera: (x, y) => [x, y], requestFrame() {}, cat: null });
  view.setCatView(0, 1200);
  assert.equal(view.cat, null, "not before its picture is here");
  catCanvases();
  view.attachCat({ width: CAT_VIEW[0], height: CAT_VIEW[1] });
  assert.ok(view.cat, "seated");
  const [x, y, w, h] = view.catRect(), [ox, oy] = originAt(), { x: wx, y: wy } = view.cat;
  assert.ok(Math.abs(x + w / 2 - (ox + (wy - wx) * 2)) <= 1);
  assert.ok(Math.abs(y + h - (oy + wx + wy - world.pixelZ(wx, wy))) <= 5);
  assert.ok(view.hitsCat(x + w / 2, y + h / 2) && !view.hitsCat(x - 5, y));
});
