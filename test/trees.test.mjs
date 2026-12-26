import assert from "node:assert/strict";
import { test } from "node:test";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

test("no tree is drawn yellow: neither the yellow kinds nor the stages that turn", () => {
  /* In trees.png, by row (kind), the columns (stages of growth) with a
   * fifth of their pixels or more yellow or orange, dead ones aside, whose
   * few leaves are brown. */
  const yellow = { 0: [5], 1: [5], 8: [5], 10: [0, 1, 2, 3, 4, 5, 6], 11: [0, 1, 2, 3, 4, 5, 6], 14: [4, 5], 15: [5], 16: [4, 5], 18: [5] };
  const w = new World(3, TOWN_DATA), kinds = new Set();
  let trees = 0;
  for (let y = 0; y < w.size - 1; y++) {
    for (let x = 0; x < w.size - 1; x++) {
      const [slope, z] = w.slope(x, y);
      for (const [, sx, sy] of w.treeSprites(x, y, slope, z)) {
        const row = sy / 80, stage = sx / 48;
        assert.ok(!yellow[row]?.includes(stage), `kind ${row} at stage ${stage}, on ${x},${y}`);
        kinds.add(row);
        trees++;
      }
    }
  }
  assert.ok(trees > 1000 && kinds.size === 17, `${trees} trees of ${kinds.size} kinds`);
});
