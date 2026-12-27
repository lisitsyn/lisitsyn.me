import assert from "node:assert/strict";
import { test } from "node:test";
import { DOCK_MIRRORS, DOCK_SPRITES } from "../assets/js/world/ports.js";
import { dockReflections } from "../assets/js/render/waterfront.js";

/* A canvas as far as the mirroring needs one: its pixels. */
function canvas(width = 1, height = 1) {
  const c = { width, height, data: null };
  const pixels = () => {
    if (c.data?.length !== c.width * c.height * 4) c.data = new Uint8ClampedArray(c.width * c.height * 4);
    return c.data;
  };
  const row = (x, y, w) => [(y * c.width + x) * 4, (y * c.width + x + w) * 4];
  c.getContext = () => ({
    drawImage: (image) => { pixels().set(image.data); },
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let j = 0; j < h; j++) data.set(pixels().subarray(...row(x, y + j, w)), j * w * 4);
      return { width: w, height: h, data };
    },
    putImageData: (img, x, y) => {
      for (let j = 0; j < img.height; j++) pixels().set(img.data.subarray(j * img.width * 4, (j + 1) * img.width * 4), row(x, y + j, img.width)[0]);
    },
  });
  return c;
}

/* The docks mirrored, with each sprite's pixels as paint(id, col, row). */
function mirrored(paint) {
  const atlas = canvas(400, 420);
  atlas.data = new Uint8ClampedArray(400 * 420 * 4);
  for (const id in DOCK_SPRITES) {
    const [x, y, w, h] = DOCK_SPRITES[id];
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) atlas.data.set(paint(id, col, row), ((y + row) * 400 + x + col) * 4);
  }
  const before = globalThis.document;
  globalThis.document = { createElement: () => canvas() };
  try {
    const { sheet, cells } = dockReflections(atlas);
    return (id, col, row) => sheet.data.subarray(((cells[id][1] + row) * sheet.width + cells[id][0] + col) * 4).subarray(0, 4);
  } finally {
    globalThis.document = before;
  }
}
const NONE = [0, 0, 0, 0];

test("what is level on a dock's crane is level in its reflection, not skewed along the pier's edge", () => {
  for (const id of [2731, 2732]) {
    const [x0, x1] = DOCK_MIRRORS[id].things[0], at = mirrored((i, col, row) => (+i === id && row === 2 && col >= x0 && col <= x1 ? [0, 200, 0, 255] : NONE));
    const rows = new Set();
    let seen = 0;
    for (let row = 0; row < 90; row++) for (let col = 0; col < 64; col++) if (at(id, col, row)[3]) { rows.add(row); seen++; }
    assert.equal(seen, x1 - x0 + 1, "all of it");
    assert.equal(rows.size, 1, `in one row: ${[...rows]}`);
  }
});

test("a dock's deck is not in its reflection, its walls are, right below it", () => {
  const at = mirrored((id, col, row) => (row > DOCK_MIRRORS[id].corner - Math.floor(Math.abs(col - 32) / 2) ? NONE : [90, 90, 90, 255]));
  for (const id in DOCK_SPRITES) {
    for (let col = 0; col < 64; col++) {
      const sea = DOCK_MIRRORS[id].corner - Math.floor(Math.abs(col - 32) / 2);
      if (sea >= DOCK_SPRITES[id][3]) continue;
      assert.ok(at(id, col, sea + 1)[3] > 0, "the wall");
      assert.equal(at(id, col, sea + 8)[3], 0, "no deck");
      assert.equal(at(id, col, sea - 1)[3], 0, "nothing above the water");
    }
  }
});
