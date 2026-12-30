import assert from "node:assert/strict";
import { test } from "node:test";
import { faceHeight } from "../assets/js/world/drape.js";
import { LAND_FIELDS, LAND_LEVEL, LAND_STEPS } from "../assets/js/world/land.js";
import { newWorld, range, testMaps, worldOf } from "./helpers.mjs";

const tiles = (w, check) => {
  for (let y = 0; y < w.size - 1; y++) {
    for (let x = 0; x < w.size - 1; x++) check(x, y);
  }
};
const facesAt = (w, x, y, fx, fy) => faceHeight(...[[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => w.tileHeight(x + i, y + j)), fx, fy) * 8;

testMaps(range(0, 5), "what is built, ploughed or by the sea keeps its heights, up to its very edges", (w) => {
  let kept = 0;
  tiles(w, (x, y) => {
    if (w.isOpen(x, y)) return;
    for (let j = 0; j <= LAND_STEPS; j++) {
      for (let i = 0; i <= LAND_STEPS; i++) assert.equal(w.landLift(x, y, i / LAND_STEPS, j / LAND_STEPS), 0, `tile ${x},${y}`);
    }
    kept++;
  });
  assert.ok(kept > 1000);
});

testMaps(range(0, 5), "open ground rises and dips, is not steep enough to hide what is behind it, and meets its neighbours", (w) => {
  let moved = 0, open = 0;
  tiles(w, (x, y) => {
    if (!w.isOpen(x, y)) return;
    open++;
    if (Math.abs(w.landLift(x, y, 0.5, 0.5)) > 0.5) moved++;
    for (let k = 0; k < 8; k++) {
      const a = w.pixelZ(x * 16 + k * 2, y * 16 + k * 2), b = w.pixelZ(x * 16 + k * 2 + 1, y * 16 + k * 2 + 1);
      assert.ok(Math.abs(b - a) < 2, `${b - a} down the screen at ${x},${y}`);
      const p = [x * 16, y * 16 + k * 2];
      assert.ok(Math.abs(w.pixelZ(p[0] - 1e-6, p[1]) - w.pixelZ(...p)) < 0.01, `a step at the edge of ${x},${y}`);
    }
  });
  assert.ok(moved > open / 4, `${moved} of ${open} tiles moved`);
});

test("animals and trees stand on the land the shader draws", () => {
  const w = worldOf(3);
  let checked = 0;
  tiles(w, (x, y) => {
    if (!w.isOpen(x, y)) return;
    const at = w.land[(x * LAND_STEPS + 1 + (y * LAND_STEPS + 1) * (w.size - 1) * LAND_STEPS) * LAND_FIELDS];
    assert.equal(w.pixelZ((x + 1 / LAND_STEPS) * 16, (y + 1 / LAND_STEPS) * 16), facesAt(w, x, y, 1 / LAND_STEPS, 1 / LAND_STEPS) + (at - LAND_LEVEL) / 8);
    checked++;
  });
  assert.ok(checked > 1000);
});

test("a map's land is the same each time", () => { assert.deepEqual(newWorld(4).land, worldOf(4).land); });
