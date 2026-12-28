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

test("road vehicles turn smoothly, only as they roll, and end up going the way they drive", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { newTruck, truckMethods } = await import("../assets/js/vehicles/trucks.js");
  const { facingOf, turnBetween, wayOf } = await import("../assets/js/vehicles/poses.js");
  const { makeRandom } = await import("../assets/js/world/random.js");
  const realRandom = Math.random, rnd = makeRandom(11), dt = 1 / 60;
  Math.random = () => rnd.next() / 4294967296;
  try {
    const w = new World(3, TOWN_DATA), roads = [...w.road.keys()].filter((t) => w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length);
    let turned = 0;
    for (let i = 0; i < 12; i++) {
      const k = newTruck(w, roads[rnd.range(roads.length)], 0), view = { world: w, trucks: [k] };
      truckMethods.updateTrucks.call(view, dt);
      let rate = 0, straight = 0;
      for (let f = 0; f < 40 / dt; f++) {
        const x = k.x, y = k.y, facing = facingOf(k), heading = k.heading;
        truckMethods.updateTrucks.call(view, dt);
        const by = turnBetween(facing, facingOf(k)), rolled = Math.hypot(k.x - x, k.y - y);
        assert.ok((k.park || Math.abs(by) < 0.23 * rolled + 1e-9), `${by} radians in ${rolled} units`);
        if (f && !k.park) assert.ok(Math.abs(by / dt - rate) < 0.7, `turning at ${rate}, then ${by / dt} radians a second`);
        rate = by / dt;
        turned += Math.abs(by);
        straight = k.turning || heading !== k.heading ? 0 : straight + rolled;
        /* Its front wheels, ahead of its middle, start on the next turn before it does. */
        const end = k.route[k.route.length - 1], left = end ? Math.hypot(end[0] - k.x, end[1] - k.y) : 0;
        if (straight > 20 && left > 4) {
          const [dx, dy] = wayOf(facingOf(k));
          assert.ok(((k.x - x) * dx + (k.y - y) * dy) / rolled > 0.995, "straight on after a turn");
        }
      }
    }
    assert.ok(turned > 40, `${turned} radians of turns`);
  } finally {
    Math.random = realRandom;
  }
});

test("trucks and buses show two red tail lamps by night and each cyclist one, only from behind", async () => {
  const { CYCLISTS, truckMethods } = await import("../assets/js/vehicles/trucks.js");
  const { MODE_NIGHT, isOn, setOn } = await import("../assets/js/page/settings.js");
  const { EFFECT_DAYLIGHT } = await import("../assets/js/page/settings.js");
  const realDocument = globalThis.document, night = isOn(MODE_NIGHT), daylight = isOn(EFFECT_DAYLIGHT);
  globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) };
  const { RIDERS } = await import("../assets/js/vehicles/cyclists.js");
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
    globalThis.document = realDocument;
  }
});

test("no truck, bus or car drifts: its back wheels only roll the way it points, and it stays by its way", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { FIRST_CAR, middleOf, newTruck, truckMethods } = await import("../assets/js/vehicles/trucks.js");
  const { facingOf, turnBetween, wayOf } = await import("../assets/js/vehicles/poses.js");
  const { makeRandom } = await import("../assets/js/world/random.js");
  const realRandom = Math.random, rnd = makeRandom(5), dt = 1 / 60;
  Math.random = () => rnd.next() / 4294967296;
  try {
    const w = new World(3, TOWN_DATA), roads = [...w.road.keys()].filter((t) => w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length);
    /* Half the way between the wheels of the models, on the map, and how far in it cuts at most, turning back at a road's end. */
    for (const [type, half, cuts] of [[0, 2.36, 3.8], [4, 2.36, 3.8], [FIRST_CAR, 1.43, 1.9], [FIRST_CAR + 6, 1.43, 1.9]]) {
      let turned = 0;
      for (let i = 0; i < 6; i++) {
        const k = newTruck(w, roads[rnd.range(roads.length)], type), view = { world: w, trucks: [k] };
        truckMethods.updateTrucks.call(view, dt);
        const back = () => middleOf(k).map((v, n) => v - wayOf(facingOf(k))[n] * half);
        let last = back(), rate = 0;
        for (let f = 0; f < 40 / dt; f++) {
          const facing = facingOf(k);
          truckMethods.updateTrucks.call(view, dt);
          const now = back(), [dx, dy] = wayOf(facingOf(k)), by = turnBetween(facing, facingOf(k));
          assert.ok(Math.abs((now[0] - last[0]) * dy - (now[1] - last[1]) * dx) < 0.01, `type ${type} slides sideways`);
          assert.ok(Math.hypot(middleOf(k)[0] - k.x, middleOf(k)[1] - k.y) < cuts, `type ${type} is off its way`);
          if (f) assert.ok(Math.abs(by / dt - rate) < 1.4, `type ${type} turning at ${rate}, then ${by / dt} radians a second`);
          rate = by / dt;
          turned += Math.abs(by);
          last = now;
        }
      }
      assert.ok(turned > 15, `type ${type}: ${turned} radians of turns`);
    }
  } finally {
    Math.random = realRandom;
  }
});
