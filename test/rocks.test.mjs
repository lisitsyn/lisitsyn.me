import assert from "node:assert/strict";
import test from "node:test";
import { ROCKS, ROCK_NAMES, rockPicture } from "../assets/js/render/rocks.js";
import { drawModel } from "../assets/js/render/model.js";
import { GROUND_ROCKS } from "../assets/js/world/map.js";
import { ROCK_CELL, ROCK_KINDS, ROCK_TURNS } from "../assets/js/world/rocks.js";
import { worldOf } from "./helpers.mjs";

test("every rock's picture fits its cell, and differs by turn", () => {
  const [w, h] = ROCK_CELL;
  assert.equal(ROCK_NAMES.length, ROCK_KINDS);
  assert.equal(ROCKS.models.length, ROCK_KINDS);
  for (let kind = 0; kind < ROCK_KINDS; kind++) {
    const seen = new Set();
    for (let turn = 0; turn < ROCK_TURNS; turn++) {
      const { data } = rockPicture(kind, turn), on = (x, y) => data[(y * w + x) * 4 + 3] > 0;
      let count = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!on(x, y)) continue;
          count++;
          assert.ok(x > 0 && y > 0 && x < w - 1 && y < h - 1, `${ROCK_NAMES[kind]} is cut off`);
        }
      }
      assert.ok(count > 30, `${ROCK_NAMES[kind]}: ${count}`);
      seen.add(data.join());
    }
    assert.equal(seen.size, ROCK_TURNS);
  }
});

/* Pixels of nothing with the rock on all four sides, in `set`'s pictures. */
function holes(set) {
  let count = 0;
  for (let kind = 0; kind < ROCK_KINDS; kind++) {
    for (let turn = 0; turn < 6; turn++) {
      const out = { width: 80, height: 80, data: new Uint8ClampedArray(80 * 80 * 4) }, on = (p) => out.data[p * 4 + 3] > 0;
      drawModel(out, { ...set, middle: 0 }, kind, turn, Math.PI / 6, 2, 40, 50);
      for (let p = 80; p < 79 * 80; p++) if (!on(p) && on(p - 1) && on(p + 1) && on(p - 80) && on(p + 80)) count++;
    }
  }
  return count;
}

test("the grain of the stone leaves no holes in it", () => {
  const gappy = ROCKS.leaves.map((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, { ...v, solid: false }])));
  assert.equal(holes(ROCKS), 0);
  assert.ok(holes({ ...ROCKS, leaves: gappy }) > 0);
});

test("rocks stand on their own rocky tile, clear of what was built there, always the same", () => {
  for (const seed of [1, 2, 3]) {
    const w = worldOf(seed);
    let tiles = 0, bare = 0;
    for (let t = 0; t < w.ground.length; t++) {
      const x = t % w.size, y = (t - x) / w.size, rocks = w.rocksOn(x, y);
      if (!w.hasRocks(x, y)) {
        assert.equal(rocks.length, 0);
        continue;
      }
      tiles++;
      if (!rocks.length) bare++;
      assert.equal(w.ground[t], GROUND_ROCKS);
      assert.ok(!w.road[t] && !w.rail[t] && w.house[t] < 0 && !w.field[t] && !w.treeCount[t]);
      assert.deepEqual(w.rocksOn(x, y), rocks);
      rocks.forEach((r, i) => {
        assert.ok(r.x > x * 16 && r.x < x * 16 + 16 && r.y > y * 16 && r.y < y * 16 + 16);
        assert.ok(!i || rocks[i - 1].x + rocks[i - 1].y <= r.x + r.y);
      });
      w.rockSprites(x, y).forEach((e) => { assert.ok(e.every(Number.isInteger)); });
    }
    assert.ok(tiles > 20, `${tiles}`);
    assert.equal(bare, 0);
  }
});
