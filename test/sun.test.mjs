import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseTime, sunKey, sunPlace, sunVector } from "../assets/js/page/daylight.js";
import { STANDS_CELL, stampOf, standsOf } from "../assets/js/render/stands.js";
import { tileSprites } from "../assets/js/world/tiles.js";
import { testMaps } from "./helpers.mjs";

const at = (month, hour) => sunPlace(new Date(2026, month, 21, hour));

test("the sun goes from the east by the south to the west, further round and higher in summer", () => {
  for (const month of [0, 2, 9, 11]) {
    const [morning, noon, evening] = [9, 12, 15].map((h) => at(month, h));
    assert.ok(morning[1] > 90 && morning[1] < noon[1] && noon[1] < evening[1] && evening[1] < 270, `month ${month}: ${morning[1]}, ${noon[1]}, ${evening[1]}`);
    assert.ok(noon[0] > morning[0] && noon[0] > evening[0]);
  }
  assert.ok(at(5, 13)[0] > at(11, 12)[0] + 40, "higher in summer");
  assert.ok(at(5, 6)[1] < 90, "a summer's morning sun is north of east");
});

test("the shaders' sun points up the screen for north and right for east, and fades out as it sets", () => {
  const near = (a, b) => a.forEach((v, i) => { assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} for ${b}`); });
  near(sunVector([40, 0]).slice(0, 2), [-Math.SQRT1_2, -Math.SQRT1_2]);
  near(sunVector([40, 90]).slice(0, 2), [-Math.SQRT1_2, Math.SQRT1_2]);
  assert.equal(sunVector([40, 90])[3], 1);
  assert.equal(sunVector([-3, 250])[3], 0);
  assert.ok(sunVector([60, 180])[2] > sunVector([20, 180])[2] && sunVector([-3, 250])[2] > 0, "steeper the higher it is, and never level");
});

test("the land's shade is drawn anew as the sun moves, but not through the night", () => {
  const keys = (...minutes) => new Set(minutes.map((m) => { chooseTime(m); return sunKey(); })).size;
  try {
    assert.equal(keys(720, 721, 722, 723), 1, "every few minutes only");
    assert.equal(keys(720, 740, 760), 3);
    assert.equal(keys(0, 60, 120, 1380), 1, "the same all night");
  } finally {
    chooseTime(null);
  }
});

test("a model from above is as high as its roof, over its own ground only", () => {
  /* A flat roof 20 sprite pixels up over a tile, and a wall, which has no width from above. */
  const { x, y, w, h, high } = stampOf([[0, 0, 0, 20, -32, -32, 20, 0, -64, 20, 32, -32, 20], [0, 0, 0, 0, 32, -32, 0, 32, -32, 90, 0, 0, 90]]);
  assert.deepEqual([x + 0, y + 0, w, h], [0, 0, 16 / STANDS_CELL, 16 / STANDS_CELL]);
  assert.ok(high.every((v) => Math.abs(v - 20 * Math.cos(Math.PI / 6)) < 1e-4));
});

testMaps([1, 3], "the houses are there from above, and nothing stands over the roads but trees' crowns", (w) => {
  const { sprites, groundEnd } = w.tiles || tileSprites(w), { data, n } = standsOf(w, sprites, groundEnd), cells = 16 / STANDS_CELL;
  const highest = (tx, ty, inset) => {
    let most = 0;
    for (let j = inset; j < cells - inset; j++) for (let i = inset; i < cells - inset; i++) most = Math.max(most, data[(ty * cells + j) * n + tx * cells + i]);
    return most;
  };
  /* A tree's crown may hang over the road beside it. */
  const wooded = (t) => [-1, 0, 1].some((j) => [-1, 0, 1].some((i) => w.treeCount[t + i + j * w.size]));
  let houses = 0, roads = 0;
  for (let ty = 1; ty < w.size - 2; ty++) {
    for (let tx = 1; tx < w.size - 2; tx++) {
      const t = tx + ty * w.size;
      if (w.house[t] >= 0 && w.houseSprites(tx, ty, w.slope(tx, ty)[1]).length) houses += highest(tx, ty, 0) > 0;
      if (w.roadBits[t] && w.stopTile[t] < 0 && !wooded(t)) roads += highest(tx, ty, 3) > 0;
    }
  }
  assert.ok(houses > 100, `${houses} houses`);
  assert.equal(roads, 0, "over the middle of a road");
});
