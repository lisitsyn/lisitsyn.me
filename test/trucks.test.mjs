import assert from "node:assert/strict";
import { test } from "node:test";
import { lanePoint } from "../assets/js/vehicles/trucks.js";
import { ROAD_DIRS } from "../assets/js/world/towns.js";

const ROAD_MIDDLE = 7;

function toScreen([x, y]) {
  return [(y - x) * 2, x + y];
}

for (const [d, [, dx]] of ROAD_DIRS.entries()) {
  test(`a road vehicle heading ROAD_DIRS[${d}] keeps to the left of the road, as in Britain`, () => {
    const from = toScreen(lanePoint(3, 4, d, -8)), to = toScreen(lanePoint(3, 4, d, 8));
    const lane = lanePoint(3, 4, d, 0);
    const middle = dx ? [lane[0], 4 * 16 + ROAD_MIDDLE] : [3 * 16 + ROAD_MIDDLE, lane[1]];
    const heading = [to[0] - from[0], to[1] - from[1]];
    const side = [toScreen(lane)[0] - toScreen(middle)[0], toScreen(lane)[1] - toScreen(middle)[1]];
    assert.ok(heading[0] * side[1] - heading[1] * side[0] < 0, "the lane is on the driver's left, screen y running down");
  });
}

test("the two lanes of a road lie either side of its middle, 2 world units out", () => {
  for (const d of [0, 1]) {
    const lateral = ROAD_DIRS[d][1] ? 1 : 0;
    const a = lanePoint(0, 0, d, 0)[lateral], b = lanePoint(0, 0, d + 2, 0)[lateral];
    assert.deepEqual([Math.abs(a - ROAD_MIDDLE), Math.abs(b - ROAD_MIDDLE), Math.sign(a - ROAD_MIDDLE) + Math.sign(b - ROAD_MIDDLE)], [2, 2, 0]);
  }
});
