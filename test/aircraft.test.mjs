import assert from "node:assert/strict";
import { test } from "node:test";
import { aircraftMethods } from "../assets/js/vehicles/aircraft.js";

/* A screen at scale 2 with the map's origin at the canvas's corner. */
const view = { scale: 2, canvas: { width: 4000, height: 4000 }, originAt: () => [0, 0] };
const plane = { type: 0, dir: 2 };

/* Where the plane's sprite goes, in canvas pixels, at world (x, 500, 100). */
function leftAt(x, fine) {
  return aircraftMethods.aircraftSprite.call(view, null, plane, x, 500, 100, fine)[5];
}

test("a plane moves a canvas pixel at a time, not a sprite pixel", () => {
  const steps = new Set();
  for (let x = 100; x < 110; x += 0.25) steps.add(leftAt(x, true) - leftAt(x + 0.25, true));
  assert.deepEqual([...steps].sort(), [1], "a quarter world unit is half a sprite pixel, one canvas pixel");
});

test("a shadow stays on whole sprite pixels, as the ground's layer has them", () => {
  for (let x = 100; x < 110; x += 0.25) assert.equal(leftAt(x, false) % 2, 0);
});
