import assert from "node:assert/strict";
import { test } from "node:test";
import { shortWay, wrap } from "../assets/js/world/wrap.js";

test("what goes off one edge comes on at the other, and what is on the map stays exactly where it is", () => {
  [[-1, 9], [10, 0], [25, 5], [-20, 0], [-0, 0], [0, 0], [9, 9]].forEach(([v, there]) => assert.deepEqual(wrap(v, 10), there));
  for (let i = 0; i < 1000; i++) {
    const v = i * 4.0951 + 0.1;
    assert.equal(wrap(v, 4096), v);
    assert.ok(Math.abs(wrap(v - 8192, 4096) - v) < 1e-9);
  }
  const under = wrap(-1e-20, 4096);
  assert.ok(under >= 0 && under < 4096, "a hair under 0 is still on the map");
});

test("the way from one place to another is the short one, over the edge if need be", () => {
  [[10, 10], [90, -10], [-90, 10], [-188, 12], [0, 0], [300, 0]].forEach(([d, way]) => { assert.ok(shortWay(d, 100) === way, `${d}: ${shortWay(d, 100)}`); });
  for (let d = -250; d <= 250; d += 7) {
    assert.ok(Math.abs(shortWay(d, 100)) <= 50);
    assert.equal(wrap(shortWay(d, 100), 100), wrap(d, 100), "to the same place");
  }
});
