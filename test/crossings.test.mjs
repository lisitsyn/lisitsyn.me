import assert from "node:assert/strict";
import { test } from "node:test";
import { crossingColour } from "../assets/js/render/citylights.js";
import { trainMethods } from "../assets/js/vehicles/trains.js";
import { truckMethods } from "../assets/js/vehicles/trucks.js";
import { roadUsers, seedRandom, worldOf } from "./helpers.mjs";

const FRAME = 1 / 30;

seedRandom(31337);

test("road vehicles wait at level crossings for the trains, and never for long", () => {
  let waits = 0;
  for (const seed of [0, 1, 2]) {
    const w = worldOf(seed), view = { ...trainMethods, ...truckMethods, world: w, trucks: roadUsers(w), updateMode() {} }, size = w.size, still = view.trucks.map(() => 0);
    view.attachTrains();
    const tileOf = (x, y) => Math.floor(x / 16) + Math.floor(y / 16) * size;
    assert.ok(view.trains.length >= 2, `seed ${seed}: trains`);
    for (let f = 0; f < 120 / FRAME; f++) {
      view.updateTrains(FRAME);
      view.updateTrucks(FRAME);
      const railed = new Set(view.trains.flatMap((t) => t.cars.map((c) => tileOf(c.x, c.y))).filter((t) => w.rail[t] && w.road[t]));
      const closed = view.closedCrossings();
      view.trucks.forEach((k, i) => {
        const t = tileOf(k.x, k.y);
        assert.ok(!railed.has(t), `seed ${seed}: road vehicle ${i} on the crossing at ${t % size},${Math.floor(t / size)} with a train`);
        if (k.atCrossing) waits++;
        still[i] = k.speed < 0.5 ? still[i] + FRAME : 0;
        assert.ok(still[i] < 30, `seed ${seed}: road vehicle ${i} stuck at ${k.tx},${k.ty}`);
      });
      for (const t of closed) assert.ok(w.rail[t] && w.road[t], "only crossings close");
    }
  }
  assert.ok(waits > 0, "some waited for a train");
});

test("a level crossing's lamps are green while it is open, and flash red by turns while it is closed", () => {
  const w = worldOf(3), lamps = w.crossingLamps();
  const crossings = [];
  for (let t = 0; t < w.size * w.size; t++) if (w.rail[t] && w.road[t]) crossings.push(t);
  assert.ok(crossings.length > 0);
  for (const t of crossings) {
    const here = lamps.filter((l) => l.t === t);
    assert.equal(here.length, 8, "two on each of four posts");
    for (const l of here) assert.equal(Math.floor(l.x / 16) + Math.floor(l.y / 16) * w.size, t, "on its tile");
    for (const s of [0.1, 0.6]) assert.ok(here.every((l) => crossingColour(l, new Set(), s)[1] > 200), "green when open");
    const red = (s) => here.map((l) => crossingColour(l, new Set([t]), s));
    assert.ok(red(0.1).every((c, i) => !c === !!red(0.6)[i]), "by turns");
    assert.ok([...red(0.1), ...red(0.6)].filter(Boolean).every((c) => c[0] > 200 && c[1] < 80), "red when closed");
    assert.equal(red(0.1).filter(Boolean).length, 4, "one lit on each post");
  }
});
