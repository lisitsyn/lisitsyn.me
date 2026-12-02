import assert from "node:assert/strict";
import { test } from "node:test";
import { keysVector, padVector } from "../assets/js/page/pilot.js";
import { screenToWorld } from "../assets/js/vehicles/helicopter.js";
import { rewardFor, wrappedGap } from "../assets/js/extras/courier.js";
import { TOWN_NAMES, nameTowns } from "../assets/js/extras/townnames.js";
import { ordersText } from "../assets/js/page/orders.js";

function toScreen([x, y]) {
  return [(y - x) * 2, x + y];
}

const SCREEN_DIRECTIONS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

for (const [sx, sy] of SCREEN_DIRECTIONS) {
  test(`steering (${sx}, ${sy}) on screen moves the helicopter that way on screen`, () => {
    const w = screenToWorld(sx, sy), s = toScreen(w);
    assert.ok(Math.abs(Math.hypot(w[0], w[1]) - 1) < 1e-9, "a world direction of length 1");
    const cross = s[0] * sy - s[1] * sx, dot = s[0] * sx + s[1] * sy;
    assert.ok(Math.abs(cross) < 1e-9 && dot > 0, `screen movement ${s} points along (${sx}, ${sy})`);
  });
}

test("no steering moves nothing", () => {
  assert.deepEqual(screenToWorld(0, 0), [0, 0]);
});

test("a press near the pad's middle hovers, and one past its edge is cut to length 1", () => {
  assert.deepEqual(padVector(105, 100, 100, 100, 50), [0, 0]);
  assert.deepEqual(padVector(100, 0, 100, 100, 50), [0, -1]);
  assert.deepEqual(padVector(125, 100, 100, 100, 50), [0.5, 0]);
});

test("held keys add up to a direction of length 1, and opposite keys cancel", () => {
  const [x, y] = keysVector(new Set(["ArrowUp", "KeyD"]));
  assert.ok(Math.abs(x - Math.SQRT1_2) < 1e-9 && Math.abs(y + Math.SQRT1_2) < 1e-9);
  assert.deepEqual(keysVector(new Set(["ArrowLeft", "ArrowRight"])), [0, 0]);
  assert.deepEqual(keysVector(new Set()), [0, 0]);
});

test("a longer flight pays more, in whole thousands", () => {
  assert.equal(rewardFor(0), 4000);
  assert.equal(rewardFor(16 * 30), 14000);
  assert.ok(rewardFor(16 * 60) > rewardFor(16 * 30));
});

test("gaps go the short way round the wrapping map", () => {
  assert.equal(wrappedGap(10, 20, 100), 10);
  assert.equal(wrappedGap(5, 95, 100), -10);
  assert.equal(wrappedGap(95, 5, 100), 10);
});

test("every town name is different", () => {
  assert.equal(new Set(TOWN_NAMES).size, TOWN_NAMES.length);
});

test("a map's towns get different names, the same ones every time for its seed", () => {
  const names = nameTowns(6, 1234);
  assert.equal(new Set(names).size, 6);
  assert.deepEqual(nameTowns(6, 1234), names);
  assert.ok(names.every((n) => TOWN_NAMES.includes(n)));
});

test("the orders window names the town and the reward, then celebrates the delivery", () => {
  const order = { name: "Great Snoring", reward: 12000 };
  assert.deepEqual(ordersText({ order, timer: null }, null), { head: "Citizens of Great Snoring demand the cat!", line: "$12,000 on delivery" });
  assert.deepEqual(ordersText({ order: null, timer: 1 }, order), { head: "Citizens of Great Snoring celebrate . . .", line: "The cat arrives! $12,000 paid." });
});
