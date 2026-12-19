import assert from "node:assert/strict";
import { test } from "node:test";
import { facesWater, waterfrontMethods } from "../assets/js/render/waterfront.js";
import { GROUND_SEA } from "../assets/js/world/map.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

test("only houses with open sea right in front of them are mirrored in it", () => {
  for (const seed of [1, 2, 3, 4]) {
    const w = new World(seed, TOWN_DATA), mirrored = waterfrontMethods.waterfrontHouses.call({ world: w });
    assert.ok(mirrored.length > 0, `seed ${seed}: some are`);
    const sea = (x, y) => w.ground[x + y * w.size] === GROUND_SEA;
    for (const p of mirrored) {
      assert.ok(w.house[p.x + p.y * w.size] >= 0);
      assert.ok(sea(p.x + 1, p.y) || sea(p.x, p.y + 1) || sea(p.x + 1, p.y + 1), `sea in front of ${p.x},${p.y}`);
    }
    const kept = new Set(mirrored.map((p) => `${p.x},${p.y}`));
    for (let y = 0; y < w.size - 1; y++) {
      for (let x = 0; x < w.size - 1; x++) {
        if (w.house[x + y * w.size] >= 0 && facesWater(w, x, y)) assert.ok(kept.has(`${x},${y}`), `${x},${y} by the sea is mirrored`);
      }
    }
  }
});

test("a house with the sea only behind it, or a row behind the waterfront, faces no water", () => {
  const size = 8, ground = new Uint8Array(size * size).fill(0);
  /* Sea on row y = 0 and on column x = 6 and beyond. */
  for (let x = 0; x < size; x++) ground[x] = GROUND_SEA;
  for (let y = 0; y < size; y++) for (let x = 6; x < size; x++) ground[x + y * size] = GROUND_SEA;
  const w = { size, ground, isInner: (x, y) => x >= 0 && y >= 0 && x < size - 1 && y < size - 1 };
  assert.ok(!facesWater(w, 2, 1), "the sea behind it, at -y");
  assert.ok(facesWater(w, 5, 3), "the sea in front, at +x");
  assert.ok(!facesWater(w, 4, 3), "a row behind the one by the sea");
});
