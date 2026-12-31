import assert from "node:assert/strict";
import { test } from "node:test";
import { CAT, CAT_VIEW, catMethods, catPicture, hookRow } from "../assets/js/extras/cat.js";
import { PLACING, checkModels, countDrawn, fakeCanvases, worldOf } from "./helpers.mjs";

fakeCanvases();

test("the cat's model has convex, flat faces, and fur", () => {
  checkModels(CAT, 1000, 3500, "cat");
  assert.equal(Object.keys(CAT.leaves[0]).length, 2, "white and brown");
});

test("the cat is whole in its picture, which is no bigger than it needs", () => {
  const [w, h, left, top] = CAT_VIEW, picture = catPicture();
  assert.equal(countDrawn(picture), countDrawn(catPicture([w + 40, h + 40, left + 20, top + 20])));
  const rows = [], cols = [];
  for (let p = 0; p < w * h; p++) if (picture.data[p * 4 + 3]) { cols.push(p % w); rows.push(Math.floor(p / w)); }
  const range = (list) => list.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
  const [x0, x1] = range(cols), [y0, y1] = range(rows);
  assert.ok(x0 <= 3 && x1 >= w - 5 && y0 <= 3 && y1 >= h - 5, `${[x0, x1, y0, y1]} of ${w} by ${h}`);
});

test("it looks at you: two blue eyes, side by side in the upper half, over a pink nose", () => {
  const { data, width, height } = catPicture(), blue = [], pink = [];
  for (let p = 0; p < width * height; p++) {
    const [r, g, b, a] = data.subarray(p * 4, p * 4 + 4);
    if (a && b > 100 && b > 2 * r) blue.push([p % width, Math.floor(p / width)]);
    if (a && r > 180 && g < 150 && b < 130) pink.push([p % width, Math.floor(p / width)]);
  }
  const middle = blue.reduce((s, [x]) => s + x, 0) / blue.length, eyes = [blue.filter(([x]) => x < middle), blue.filter(([x]) => x >= middle)];
  eyes.forEach((eye) => { assert.ok(eye.length >= 4 && eye.every(([, y]) => y < height / 2), `${eye.length} pixels`); });
  assert.ok(pink.length >= 3 && pink.every(([x, y]) => Math.abs(x - middle) < 8 && y > Math.min(...blue.map((e) => e[1]))));
});

test("the rope reaches the cat's head, between its ears", () => {
  const picture = catPicture(), [w] = CAT_VIEW, row = hookRow(picture), drawn = (y) => picture.data[(y * w + (w >> 1)) * 4 + 3] > 0;
  assert.ok(row > 3 && row < 25, `${row}`);
  assert.ok(drawn(row - 1) && !drawn(row - 2));
});

test("the cat sits on free land in view, its paws on the ground, and a press on it finds it", (t) => {
  globalThis.window = { devicePixelRatio: 1 };
  t.after(() => { delete globalThis.window; });
  const world = worldOf(3), start = world.startTile().map((v) => v * 16), canvas = { width: 1600, height: 1200 };
  const originAt = () => [800 - (start[1] - start[0]) * 2, 600 - (start[0] + start[1])];
  const view = Object.assign(Object.create(catMethods), { ...PLACING, world, canvas, scale: 1, originAt, origin: originAt, nearCamera: (x, y) => [x, y], requestFrame() {}, cat: null });
  view.attachCat(0, 1200);
  assert.ok(view.cat, "seated");
  const [x, y, w, h] = view.catRect(), [ox, oy] = originAt(), { x: wx, y: wy } = view.cat;
  assert.ok(Math.abs(x + w / 2 - (ox + (wy - wx) * 2)) <= 1);
  assert.ok(Math.abs(y + h - (oy + wx + wy - world.pixelZ(wx, wy))) <= 5);
  assert.ok(view.hitsCat(x + w / 2, y + h / 2) && !view.hitsCat(x - 5, y));
});
