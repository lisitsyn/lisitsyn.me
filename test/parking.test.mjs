import assert from "node:assert/strict";
import { test } from "node:test";
import { isYard, spurStation } from "../assets/js/vehicles/parking.js";
import { facingOf, wayOf } from "../assets/js/vehicles/poses.js";
import { CYCLISTS, FIRST_CAR, bodyOf, newTruck, truckMethods } from "../assets/js/vehicles/trucks.js";
import { roadTiles, roadUsers, seedRandom, worldOf } from "./helpers.mjs";

const FRAME = 1 / 60, w = worldOf(3);
seedRandom(41);

test("vehicles back into a station's bays, one each, one at a time and none touching, stand square to the platform and drive out again", () => {
  const view = { ...truckMethods, world: w, trucks: roadUsers(w) }, stages = new Map(), parked = new Set(), left = new Set();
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
  for (let f = 0; f < 90 / FRAME; f++) {
    view.updateTrucks(FRAME);
    const yards = new Map();
    view.trucks.forEach((k) => {
      const was = stages.get(k), stage = isYard(w, k.station) ? k.park && k.park.stage : undefined;
      if (was !== stage) {
        assert.equal(stage, was ? { in: "back", back: "stay", stay: "out", out: undefined }[was] : "in", `after ${was}`);
        if (was === "out") left.add(k);
        stages.set(k, stage);
      }
      if (!stage) return;
      yards.set(k.station, [...(yards.get(k.station) || []), k]);
      if (stage !== "stay") return;
      parked.add(k);
      const way = wayOf(facingOf(k));
      assert.equal(Math.floor(k.x / 16) + Math.floor(k.y / 16) * w.size, k.station, "in its station");
      assert.ok(Math.max(Math.abs(way[0]), Math.abs(way[1])) > 0.999, "square to it");
    });
    yards.forEach((ks) => {
      assert.ok(ks.length <= 2 && new Set(ks.map((k) => k.bay)).size === ks.length, "a bay each");
      assert.ok(ks.filter((k) => k.park.stage !== "stay").length <= 1, "one moves at a time");
      if (ks.length < 2) return;
      pairs++;
      for (const [a, b] of [ks, [ks[1], ks[0]]]) assert.ok(!outline(a).some((p) => within(b, p)), "neither touches the other");
    });
  }
  assert.ok(parked.size > 40 && left.size > 30 && pairs > 100, `${parked.size} parked, ${left.size} left, two at a time in ${pairs} frames`);
  for (const [name, is] of [["truck", (t) => t < 4], ["bus", (t) => t === 4 || t === 5], ["car", (t) => t >= FIRST_CAR]]) assert.ok([...parked].some((k) => is(k.type)), `a ${name} parks`);
});

test("cyclists keep out of the stations and off the roads that only lead to one", () => {
  const rideable = roadTiles(w).filter((t) => {
    const x = t % w.size, y = Math.floor(t / w.size), exits = w.roadExits(x, y);
    return !isYard(w, t) && (exits.length > 2 || exits.every((d) => spurStation(w, x, y, d) < 0));
  });
  const groups = Array.from({ length: 12 }, () => newTruck(w, rideable[Math.floor(Math.random() * rideable.length)], CYCLISTS));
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
