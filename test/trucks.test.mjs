import assert from "node:assert/strict";
import { test } from "node:test";
import { EFFECT_DAYLIGHT, MODE_NIGHT, isOn, setOn } from "../assets/js/page/settings.js";
import { RIDERS } from "../assets/js/vehicles/cyclists.js";
import { facingOf, turnBetween, wayOf } from "../assets/js/vehicles/poses.js";
import { CYCLISTS, FIRST_CAR, brakeLights, lanePoint, middleOf, newTruck, truckMethods } from "../assets/js/vehicles/trucks.js";
import { ROAD_DIRS } from "../assets/js/world/towns.js";
import { PLACING, fakeCanvases, roadTiles, seedRandom, worldOf } from "./helpers.mjs";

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
    ...PLACING, originAt: () => [400, 300], nearCamera: (x, y) => [x, y], trucks: [{ type, facing, x: 8, y: 8, ...more }],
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
    const [brake, ...others] = lamps(FIRST_CAR, Math.PI / 2, { braking: true });
    assert.equal(others.length, 1, "on by day while it brakes");
    assert.equal(lamps(0, -Math.PI / 2, { braking: true }).length, 0, "but not seen from in front");
    setOn(MODE_NIGHT, true);
    const [tail] = lamps(FIRST_CAR, Math.PI / 2);
    assert.ok(brake.e[7] === tail.e[7] && brake.e[0] !== tail.e[0], "as large as the tail lamps, but of another colour");
  } finally {
    setOn(MODE_NIGHT, night);
    setOn(EFFECT_DAYLIGHT, daylight);
  }
});

test("brake lights come on as a vehicle slows and stands, and go off as it drives on or has parked", () => {
  const dt = 1 / 60, run = (k, seconds, speedAt) => {
    const seen = [];
    for (let i = 0; i < seconds * 60; i++) {
      brakeLights(k, speedAt(i / 60) * dt, dt);
      seen.push(k.braking);
    }
    return seen;
  };
  const k = {}, full = 24;
  assert.ok(run(k, 2, () => full).every((on) => !on), "off at a steady speed");
  assert.ok(run(k, 1, (t) => full * (1 - t)).slice(30).every(Boolean), "on while it slows down");
  assert.ok(run(k, 5, () => 0).every(Boolean), "on while it waits");
  assert.ok(run(k, 3, (t) => Math.min(full, full * t)).slice(60).every((on) => !on), "off as it drives on");
  assert.ok(run(k, 3, (t) => full * (1 + 0.02 * Math.sin(t * 9))).every((on) => !on), "off as its speed wavers");
  k.park = {};
  run(k, 1, (t) => full * (1 - t));
  assert.equal(run(k, 4, () => 0).pop(), false, "off once parked");
});

/* Per type, half the way between its model's wheels, how far in it cuts at
 * most, the most it turns in a world unit, leaving
 * a road's end where it turned back, and the most its turning changes in a frame on the road, in radians a second. */
const DRIVES = [[0, 2.36, 3.8, 0.25, 0.7], [4, 2.36, 3.8, 0.25, 0.7], [FIRST_CAR, 1.43, 1.9, 0.4, 1.1], [FIRST_CAR + 6, 1.43, 1.9, 0.4, 1.1]];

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

/* A world of one straight road over tile (30, 30), which it enters by ROAD_DIRS[d], and ends on. */
function endingRoad(d) {
  const [, dx, dy] = ROAD_DIRS[d], size = 61, on = (x, y) => (dx ? y === 30 && (x - 30) * dx <= 0 : x === 30 && (y - 30) * dy <= 0) && Math.min(x, y) >= 0 && Math.max(x, y) < size;
  return { size, road: Array.from({ length: size * size }, (_, t) => on(t % size, Math.floor(t / size))), roadExits: (x, y) => ROAD_DIRS.flatMap(([, i, j], e) => on(x + i, y + j) ? [e] : []) };
}

test("where a road ends, trucks, buses and cars turn back in three goes, one at a time, their wheels on the road and turned no more than they can", () => {
  const dt = 1 / 60;
  for (const [d, [, dx, dy]] of ROAD_DIRS.entries()) {
    for (const [type, half, most] of [[0, 2.36, 55], [4, 2.36, 55], [FIRST_CAR, 1.43, 46]]) {
      const w = endingRoad(d), trucks = [3, 4].map((n) => {
        const x = dx ? 30 - dx * n : 30, y = dy ? 30 - dy * n : 30, p = lanePoint(x, y, d, 0);
        return { type, x: p[0], y: p[1], tx: x, ty: y, heading: d, route: [lanePoint(x, y, d, 8)] };
      });
      const view = { world: w, trucks }, name = `type ${type}, ROAD_DIRS[${d}]`, stages = trucks.map(() => []), last = [];
      for (let f = 0; f < 16 / dt; f++) {
        truckMethods.updateTrucks.call(view, dt);
        assert.ok(trucks.filter((k) => k.park).length <= 1, `${name}: one at a time`);
        trucks.forEach((k, i) => {
          const way = wayOf(facingOf(k)), middle = middleOf(k), axles = [-half, half].map((a) => [middle[0] + way[0] * a, middle[1] + way[1] * a]), before = last[i];
          last[i] = axles;
          if (!k.park) return;
          if (stages[i].at(-1) !== k.park.stage) stages[i].push(k.park.stage);
          for (const [x, y] of axles) {
            const deep = dx ? 8 + (x - 488) * dx : 8 + (y - 488) * dy, across = dx ? y - 480 : x - 480;
            assert.ok(deep < 8.5 && across > 3 && across < 12, `${name}: a wheel off the road at ${across}, ${deep}`);
          }
          /* Which way the front wheels point, from how they rolled. */
          const roll = [0, 1].map((n) => axles[1][n] - before[1][n]), far = Math.hypot(...roll);
          if (far < 0.03) return;
          const steer = Math.asin(Math.min(1, Math.abs(roll[0] * way[1] - roll[1] * way[0]) / far)) * 180 / Math.PI;
          assert.ok(steer < most, `${name}: wheels turned ${steer} degrees`);
        });
      }
      trucks.forEach((k, i) => {
        assert.deepEqual(stages[i], ["in", "back", "out"], name);
        const lane = lanePoint(k.tx, k.ty, (d + 2) % 4, 0);
        assert.ok(Math.abs(dx ? k.y - lane[1] : k.x - lane[0]) < 1e-6, `${name}: away in its lane`);
      });
    }
  }
});
