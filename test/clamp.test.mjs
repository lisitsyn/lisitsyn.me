import assert from "node:assert/strict";
import { test } from "node:test";
import { clamp, smoothstep } from "../assets/js/world/clamp.js";

test("a number is kept between two others, and one that is there already stays as it is", () => {
  assert.deepEqual([-7, 0.3, 9].map((v) => clamp(v, -1, 2)), [-1, 0.3, 2]);
});

test("smoothstep goes from 0 to 1, either way, level at both ends and beyond them", () => {
  assert.deepEqual([1, 2, 3, 4, 9].map((v) => smoothstep(2, 4, v)), [0, 0, 0.5, 1, 1]);
  assert.deepEqual([1, 2, 3, 4, 9].map((v) => smoothstep(4, 2, v)), [1, 1, 0.5, 0, 0]);
  assert.ok(smoothstep(0, 1, 0.01) < 0.001);
});
