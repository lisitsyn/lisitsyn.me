import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRandom } from "../assets/js/world/random.js";

function draw(rnd, count, n) {
  return Array.from({ length: count }, () => rnd.range(n));
}

test("the same seed gives the same sequence", () => {
  assert.deepEqual(draw(makeRandom(42), 100, 1000), draw(makeRandom(42), 100, 1000));
});

test("different seeds give different sequences", () => {
  assert.notDeepEqual(draw(makeRandom(1), 100, 1000), draw(makeRandom(2), 100, 1000));
});

test("range(n) returns integers from 0 to n - 1 and reaches both ends", () => {
  const values = draw(makeRandom(3), 10000, 6);
  assert.ok(values.every((v) => Number.isInteger(v) && v >= 0 && v < 6));
  assert.deepEqual([...new Set(values)].sort(), [0, 1, 2, 3, 4, 5]);
});
