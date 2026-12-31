import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseTime, sunNow } from "../assets/js/page/daylight.js";
import { shadowOf } from "../assets/js/vehicles/shadows.js";

const flat = () => 8;

test("a shadow falls away from the sun, further off the higher it is, and meets what lands", () => {
  try {
    for (const hour of [10, 12, 14]) {
      chooseTime(hour * 60);
      const [sx, sy] = sunNow(), low = shadowOf(100, 100, 28, flat), high = shadowOf(100, 100, 108, flat);
      const along = (s) => (100 - s.x) * sx + (100 - s.y) * sy, across = (s) => (100 - s.x) * sy - (100 - s.y) * sx;
      assert.ok(along(low) > 0 && Math.abs(along(high) - 5 * along(low)) < 1e-6 && Math.abs(across(high)) < 1e-6, `at ${hour}`);
      assert.ok(high.soft > low.soft && high.z === 8);
      const ground = shadowOf(100, 100, 8, flat);
      assert.deepEqual([ground.x, ground.y, ground.z, ground.soft], [100, 100, 8, 0]);
      assert.ok(high.shade < low.shade && low.shade < ground.shade, "fainter the higher it is");
    }
  } finally {
    chooseTime(null);
  }
});

test("a shadow climbs a hill: it is where the ray to the sun meets the land", () => {
  const [sx, sy, rise] = sunNow(), hill = (x, y) => Math.max(0, 0.4 * ((100 - x) * sx + (100 - y) * sy)), s = shadowOf(100, 100, 60, hill);
  const far = Math.hypot(100 - s.x, 100 - s.y);
  assert.ok(Math.abs(60 - rise * far - s.z) < 1, `${60 - rise * far} for ${s.z}`);
});

test("a shadow is faint by night", () => {
  try {
    chooseTime(12 * 60);
    const day = shadowOf(0, 0, 50, flat).shade;
    chooseTime(0);
    assert.ok(shadowOf(0, 0, 50, flat).shade < day / 2);
  } finally {
    chooseTime(null);
  }
});
