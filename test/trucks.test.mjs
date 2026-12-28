import assert from "node:assert/strict";
import { test } from "node:test";
import { EFFECT_DAYLIGHT, MODE_NIGHT, isOn, setOn } from "../assets/js/page/settings.js";
import { RIDERS } from "../assets/js/vehicles/cyclists.js";
import { facingOf, turnBetween, wayOf } from "../assets/js/vehicles/poses.js";
import { CYCLISTS, FIRST_CAR, lanePoint, middleOf, newTruck, truckMethods } from "../assets/js/vehicles/trucks.js";
import { ROAD_DIRS } from "../assets/js/world/towns.js";
import { fakeCanvases, roadTiles, seedRandom, worldOf } from "./helpers.mjs";

const ROAD_MIDDLE = 7;
seedRandom(11);
fakeCanvases();

function toScreen([x, y]) {
  return [(y - x) * 2, x + y];
}

test("a road vehicle keeps to the left of the road, as in Britain, whichever way it goes", () => {
  for (const [d, [, dx]] of ROAD_DIRS.entries()) {
    const from = toScreen(lanePoint(3, 4, d, -8)), to = toScreen(lanePoint(3, 4, d, 8));
    const lane = lanePoint(3, 4, d, 0);
    const middle = dx ? [lane[0], 4 * 16 + ROAD_MIDDLE] : [3 * 16 + ROAD_MIDDLE, lane[1]];
    const heading = [to[0] - from[0], to[1] - from[1]];
    const side = [toScreen(lane)[0] - toScreen(middle)[0], toScreen(lane)[1] - toScreen(middle)[1]];
    assert.ok(heading[0] * side[1] - heading[1] * side[0] < 0, `heading ROAD_DIRS[${d}], the lane is on the driver's left, screen y running down`);
  }
});

test("the two lanes of a road lie either side of its middle, 2 world units out", () => {
  for (const d of [0, 1]) {
    const lateral = ROAD_DIRS[d][1] ? 1 : 0;
    const a = lanePoint(0, 0, d, 0)[lateral], b = lanePoint(0, 0, d + 2, 0)[lateral];
    assert.deepEqual([Math.abs(a - ROAD_MIDDLE), Math.abs(b - ROAD_MIDDLE), Math.sign(a - ROAD_MIDDLE) + Math.sign(b - ROAD_MIDDLE)], [2, 2, 0]);
  }
});

test("trucks and buses show two red tail lamps by night and each cyclist one, only from behind", () => {
  const night = isOn(MODE_NIGHT), daylight = isOn(EFFECT_DAYLIGHT);
  const lamps = (type, facing, more) => truckMethods.tailLights.call({
    ...truckMethods, scale: 2, canvas: { width: 800, height: 600 }, world: { pixelZ: () => 0 },
    originAt: () => [400, 300], nearCamera: (x, y) => [x, y], trucks: [{ type, facing, x: 8, y: 8, ...more }],
  });
  try {
    setOn(EFFECT_DAYLIGHT, false);
    setOn(MODE_NIGHT, true);
    for (let type = 0; type < 6; type++) {
      const [a, b, ...rest] = lamps(type, Math.PI / 2);
      assert.equal(rest.length, 0);
      assert.ok(a.lit && b.lit && a.e[5] !== b.e[5] && Math.abs(a.e[6] - b.e[6]) <= 1, "side by side, driving away");
      assert.equal(lamps(type, -Math.PI / 2).length, 0, "hidden, driving nearer");
    }
    /* A group rides the way of its route: -x and -y are away from the viewer. */
    assert.equal(lamps(CYCLISTS, 0, { route: [[-100, -100]] }).length, RIDERS, "one a rider");
    assert.equal(lamps(CYCLISTS, 0, { route: [[100, 100]] }).length, 0, "hidden, riding nearer");
    setOn(MODE_NIGHT, false);
    assert.equal(lamps(0, Math.PI / 2).length + lamps(CYCLISTS, 0, { route: [[-100, -100]] }).length, 0, "off by day");
  } finally {
    setOn(MODE_NIGHT, night);
    setOn(EFFECT_DAYLIGHT, daylight);
  }
});

/* Per type, half the way between its model's wheels, how far in it cuts at
 * most, turning back at a road's end, the most it turns in a world unit, and
 * the most its turning changes in a frame on the road, in radians a second. */
const DRIVES = [[0, 2.36, 3.8, 0.23, 0.7], [4, 2.36, 3.8, 0.23, 0.7], [FIRST_CAR, 1.43, 1.9, 0.4, 1.1], [FIRST_CAR + 6, 1.43, 1.9, 0.4, 1.1]];

test("trucks, buses and cars never drift: they turn smoothly, only as they roll, the way their wheels point, and go straight on after", () => {
  const w = worldOf(3), roads = roadTiles(w), dt = 1 / 60;
  for (const [type, half, cuts, most, jerk] of DRIVES) {
    let turned = 0;
    for (let i = 0; i < 12; i++) {
      const k = newTruck(w, roads[Math.floor(Math.random() * roads.length)], type), view = { world: w, trucks: [k] };
      truckMethods.updateTrucks.call(view, dt);
      const back = () => middleOf(k).map((v, n) => v - wayOf(facingOf(k))[n] * half);
      let last = back(), rate = 0, straight = 0;
      for (let f = 0; f < 40 / dt; f++) {
        const x = k.x, y = k.y, facing = facingOf(k), heading = k.heading;
        truckMethods.updateTrucks.call(view, dt);
        const now = back(), [dx, dy] = wayOf(facingOf(k)), by = turnBetween(facing, facingOf(k)), rolled = Math.hypot(k.x - x, k.y - y);
        assert.ok(Math.abs((now[0] - last[0]) * dy - (now[1] - last[1]) * dx) < 0.01, `type ${type} slides sideways`);
        assert.ok(Math.hypot(middleOf(k)[0] - k.x, middleOf(k)[1] - k.y) < cuts, `type ${type} is off its way`);
        if (!k.park) assert.ok(Math.abs(by) < most * rolled + 1e-9, `type ${type}: ${by} radians in ${rolled} units`);
        if (f) assert.ok(Math.abs(by / dt - rate) < (k.park ? 1.4 : jerk), `type ${type} turning at ${rate}, then ${by / dt} radians a second`);
        rate = by / dt;
        turned += Math.abs(by);
        last = now;
        straight = k.turning || heading !== k.heading ? 0 : straight + rolled;
        /* Its front wheels, ahead of its middle, start on the next turn before it does. */
        const end = k.route[k.route.length - 1], left = end ? Math.hypot(end[0] - k.x, end[1] - k.y) : 0;
        if (rolled > 1e-3 && straight > 20 && left > 4) assert.ok(((k.x - x) * dx + (k.y - y) * dy) / rolled > 0.995, `type ${type} goes straight on after a turn`);
      }
    }
    assert.ok(turned > 40, `type ${type}: ${turned} radians of turns`);
  }
});
