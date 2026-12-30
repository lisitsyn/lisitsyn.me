import assert from "node:assert/strict";
import test from "node:test";
import { FENCES_3D, FENCE_NAMES, fenceFaces, fencePicture } from "../assets/js/render/fences.js";
import { BALE_CELL, BALE_TURNS, FENCE_CELL, FENCE_FALLS, FENCE_KINDS, FENCE_LEVEL, FENCE_RISES, FENCE_VARIANTS, FENCE_VIEWS } from "../assets/js/world/fields.js";
import { range, worldOf } from "./helpers.mjs";

const [W, H, X, Y] = FENCE_CELL, types = range(0, FENCE_KINDS * FENCE_VARIANTS - 1), on = ({ data }, x, y) => data[(y * W + x) * 4 + 3] > 0;

test("every fence's picture fits its cell", () => {
  /* And the bale, last. */
  assert.equal(FENCES_3D.models.length, types.length + 1);
  assert.equal(FENCE_NAMES.length, types.length + 1);
  types.forEach((type) => {
    for (let view = 0; view < FENCE_VIEWS; view++) {
      const picture = fencePicture(type, view);
      let count = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (on(picture, x, y)) { count++; assert.ok(x && y && x < W - 1 && y < H - 1, `${FENCE_NAMES[type]}, view ${view}, is cut off`); }
      assert.ok(count > 60, `${FENCE_NAMES[type]}, view ${view}: ${count}`);
    }
  });
});

test("a bale's picture fits its cell, whichever way it lies", () => {
  const [w, h] = BALE_CELL;
  for (let turn = 0; turn < BALE_TURNS; turn++) {
    const { data } = fencePicture(types.length, turn), drawn = [];
    for (let p = 0; p < w * h; p++) if (data[p * 4 + 3]) drawn.push([p % w, Math.floor(p / w)]);
    assert.ok(drawn.length > 50 && drawn.every(([x, y]) => x && y && x < w - 1 && y < h - 1), `turn ${turn}: ${drawn.length}`);
  }
});

test("a fence stands on the ground at both its ends, on every slope", () => {
  /* The foot of its edge, 16 pixels either side of its middle: from the
   * nearer end, half a tile below it, to the other, a tile up, or a level
   * more or less. */
  const levels = { [FENCE_LEVEL]: 0, [FENCE_FALLS]: 8, [FENCE_RISES]: -8 };
  types.forEach((type) => Object.entries(levels).forEach(([slope, up]) => [0, 1].forEach((side) => {
    const feet = fenceFaces(type, Number(slope) + side).flatMap((f) => range(0, (f.length - 1) / 3 - 1).map((i) => f.slice(1 + i * 3, 4 + i * 3)));
    for (const [at, height] of [[side ? -1 : 1, 0], [side ? 1 : -1, up]]) {
      const end = feet.filter(([x]) => Math.abs(x - at * 16 * Math.SQRT2) < 5), low = Math.min(...end.map(([, , z]) => z * Math.cos(Math.PI / 6)));
      assert.ok(end.length && Math.abs(low - height) < 2.2, `${FENCE_NAMES[type]}, slope ${slope}, side ${side}: ${low} for ${height}`);
    }
  })));
});

test("fences go only where their cells are", () => {
  for (const seed of [1, 2, 3]) {
    const w = worldOf(seed), seen = new Set();
    for (let y = 0; y < w.size - 1; y++) {
      for (let x = 0; x < w.size - 1; x++) {
        w.fenceSprites(x, y).forEach((e) => {
          assert.ok(e.every(Number.isInteger) && e[1] >= 0 && e[1] < W * FENCE_VIEWS * FENCE_VARIANTS && e[3] === W && e[4] === H);
          assert.equal(e[6] + Y - (x + y) * 16 - 24 + 8 * w.height[x + 1 + (y + 1) * w.size], 0);
          assert.equal(Math.abs(e[5] + X - (y - x) * 32), 16);
          seen.add(e[1] / W);
        });
      }
    }
    assert.ok(seen.size > FENCE_VIEWS, `${seen.size}`);
  }
});
