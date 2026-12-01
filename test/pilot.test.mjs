import assert from "node:assert/strict";
import { test } from "node:test";
import { keysVector, padVector } from "../assets/js/page/pilot.js";
import { screenToWorld } from "../assets/js/vehicles/helicopter.js";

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
