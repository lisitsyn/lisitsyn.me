import assert from "node:assert/strict";
import { test } from "node:test";
import { Nearby } from "../assets/js/vehicles/nearby.js";
import { gapAhead, gridOf } from "../assets/js/vehicles/trucks.js";
import { makeRandom } from "../assets/js/world/random.js";

/* The rules of gapAhead(), looking at every vehicle. */
const LANE_HALF = 2, FOLLOW_SAME = 0.3;
function gapAmongAll(places, i, look) {
  const [x, y, mx, my] = places.slice(i * 4, i * 4 + 4);
  let gap = Infinity, ahead = -1;
  for (let j = 0; j < places.length / 4; j++) {
    const [ox, oy, omx, omy] = places.slice(j * 4, j * 4 + 4), along = (ox - x) * mx + (oy - y) * my;
    if (along <= 0 || along > look || along >= gap) continue;
    if (Math.abs((ox - x) * my - (oy - y) * mx) > LANE_HALF || omx * mx + omy * my < FOLLOW_SAME) continue;
    gap = along;
    ahead = j;
  }
  return [gap, ahead];
}

test("the grid finds the same vehicle ahead as looking at them all, as they move", () => {
  const rnd = makeRandom(99), random = () => rnd.next() / 4294967296;
  /* Whole units, so some are equally near, over the map's edges and past where the grid repeats. */
  const COUNT = 400, WAYS = [[1, 0], [0, 1], [-1, 0], [0, -1], [Math.SQRT1_2, Math.SQRT1_2], [-0.6, 0.8]];
  const spot = () => Math.floor(random() * 300) - 100 + (random() < 0.3 ? 1024 : 0);
  const places = new Float64Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) places.set([spot(), spot(), ...WAYS[Math.floor(random() * WAYS.length)]], i * 4);
  const grid = gridOf(places);
  let found = 0;
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < COUNT; i++) {
      const got = gapAhead(places, grid, i, 89);
      assert.deepEqual(got, gapAmongAll(places, i, 89), `round ${round}, vehicle ${i}`);
      if (got[1] >= 0) found++;
      places[i * 4] = spot();
      places[i * 4 + 1] = spot();
      grid.place(i, places[i * 4], places[i * 4 + 1]);
    }
  }
  assert.ok(found > 300, `${found} had one ahead`);
});

test("a vehicle that moves leaves its old cell, wherever it was in it", () => {
  for (const mover of [0, 1, 2]) {
    const grid = new Nearby(3), seen = (x) => {
      const out = [];
      grid.within(x, 0, x + 1, 1, (i) => out.push(i));
      return out.sort();
    };
    for (let i = 0; i < 3; i++) grid.place(i, 5, 5);
    grid.place(mover, 205, 5);
    assert.deepEqual(seen(5), [0, 1, 2].filter((i) => i !== mover));
    assert.deepEqual(seen(205), [mover]);
  }
});
