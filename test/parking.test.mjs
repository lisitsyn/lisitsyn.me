import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { isYard, spurStation } from "../assets/js/vehicles/parking.js";
import { facingOf, wayOf } from "../assets/js/vehicles/poses.js";
import { CYCLISTS, FIRST_CAR, bodyOf, newTruck, truckMethods } from "../assets/js/vehicles/trucks.js";
import { makeRandom } from "../assets/js/world/random.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const FRAME = 1 / 60, w = new World(3, TOWN_DATA);
const tiles = [...w.road.keys()].filter((t) => w.road[t] && !isYard(w, t) && w.roadExits(t % w.size, Math.floor(t / w.size)).length);

let realRandom, rnd;
beforeEach(() => {
  rnd = makeRandom(41);
  realRandom = Math.random;
  Math.random = () => rnd.next() / 4294967296;
});
afterEach(() => {
  Math.random = realRandom;
});

/* Real traffic for `seconds`; each(view) after every frame. */
function traffic(seconds, each) {
  const view = { ...truckMethods, world: w, trucks: [] };
  for (let i = 0; i < 192; i++) view.trucks.push(newTruck(w, tiles[rnd.range(tiles.length)], i % (FIRST_CAR + 12)));
  for (let f = 0; f < seconds / FRAME; f++) {
    view.updateTrucks(FRAME);
    each(view);
  }
}

test("vehicles back into a station's bays, stand there square to the platform and drive out again", () => {
  const seen = new Map(), parked = new Set(), left = new Set();
  traffic(90, (view) => {
    view.trucks.forEach((k, i) => {
      const was = seen.get(i), stage = k.park && k.park.stage;
      if (was !== stage) {
        const next = { in: "back", back: "stay", stay: "out", out: undefined }[was];
        if (was) assert.equal(stage, next, `${was}, then ${stage}`);
        else assert.equal(stage, "in", `starts with ${stage}`);
        if (was === "out") left.add(i);
        seen.set(i, stage);
      }
      if (stage !== "stay") return;
      parked.add(i);
      const way = wayOf(facingOf(k)), t = Math.floor(k.x / 16) + Math.floor(k.y / 16) * w.size;
      assert.equal(t, k.station, "in its station");
      assert.ok(Math.max(Math.abs(way[0]), Math.abs(way[1])) > 0.999, "square to it");
    });
  });
  assert.ok(parked.size > 40 && left.size > 30, `${parked.size} parked, ${left.size} left`);
  for (const [name, is] of [["truck", (t) => t < 4], ["bus", (t) => t === 4 || t === 5], ["car", (t) => t >= FIRST_CAR]]) {
    assert.ok([...parked].some((i) => is(i % (FIRST_CAR + 12))), `a ${name} parks`);
  }
});

test("in a station no two vehicles share a bay, move at once or touch", () => {
  /* Half the length and width of a truck or bus, and of a car, on the map. */
  const halves = (k) => (k.type < FIRST_CAR ? [3.7, 1.35] : [2.3, 0.9]);
  const outline = (k) => {
    const m = bodyOf(k), [dx, dy] = wayOf(facingOf(k)), [long, wide] = halves(k);
    return [-1, -0.5, 0, 0.5, 1].flatMap((s) => [-1, 1].map((r) => [m[0] + dx * s * long - dy * r * wide, m[1] + dy * s * long + dx * r * wide]));
  };
  const within = (k, p) => {
    const m = bodyOf(k), [dx, dy] = wayOf(facingOf(k)), [long, wide] = halves(k), x = p[0] - m[0], y = p[1] - m[1];
    return Math.abs(x * dx + y * dy) < long && Math.abs(x * dy - y * dx) < wide;
  };
  let pairs = 0;
  traffic(90, (view) => {
    const yards = new Map();
    view.trucks.filter((k) => k.park).forEach((k) => { yards.set(k.station, [...(yards.get(k.station) || []), k]); });
    yards.forEach((ks) => {
      assert.ok(ks.length <= 2 && new Set(ks.map((k) => k.bay)).size === ks.length, "a bay each");
      assert.ok(ks.filter((k) => k.park.stage !== "stay").length <= 1, "one moves at a time");
      if (ks.length < 2) return;
      pairs++;
      for (const [a, b] of [ks, [ks[1], ks[0]]]) assert.ok(!outline(a).some((p) => within(b, p)), "neither touches the other");
    });
  });
  assert.ok(pairs > 100, "two at a time now and then");
});

test("cyclists keep out of the stations and off the roads that only lead to one", () => {
  const groups = Array.from({ length: 12 }, () => newTruck(w, tiles.filter((t) => {
    const x = t % w.size, y = Math.floor(t / w.size), exits = w.roadExits(x, y);
    return exits.length > 2 || exits.every((d) => spurStation(w, x, y, d) < 0);
  })[rnd.range(200)], CYCLISTS));
  groups.forEach((k) => {                  // each on its own: they do not hold one another up
    const view = { ...truckMethods, world: w, trucks: [k] };
    let before = k.tx + k.ty * w.size, way = k.heading;
    for (let f = 0; f < 200 / FRAME; f++) {
      view.updateTrucks(FRAME);
      const t = k.tx + k.ty * w.size;
      assert.ok(!isYard(w, t), `cyclists in the station at ${k.tx},${k.ty}`);
      if (t !== before && f > 60 / FRAME) assert.ok(spurStation(w, before % w.size, Math.floor(before / w.size), way) < 0, "on the way to one");
      before = t;
      way = k.heading;
    }
  });
});

test("a bus stands at each bus stop on its way, and a car does not", () => {
  for (const [type, stands] of [[4, true], [FIRST_CAR, false]]) {
    const road = { size: 1000, roadExits: () => [1, 3], stopTile: { [12 + 50 * 1000]: 8 } };
    const k = { type, x: 5 * 16, y: 50 * 16 + 9, dir: 0, tx: 5, ty: 50, heading: 1, route: [[5 * 16 + 16, 50 * 16 + 9]] };
    const view = { ...truckMethods, world: road, trucks: [k] };
    let still = 0, at = 0;
    for (let f = 0; f < 15 / FRAME; f++) {
      const x = k.x;
      view.updateTrucks(FRAME);
      if (k.x - x < 0.001) {
        still += FRAME;
        at = k.x;
      }
    }
    assert.ok(k.x > 14 * 16, "drives on");
    assert.ok(stands ? still > 2.5 && still < 3.5 && Math.abs(at - (12 * 16 + 8)) < 0.5 : still === 0, `type ${type} stands ${still.toFixed(1)} s at ${at}`);
  }
});
