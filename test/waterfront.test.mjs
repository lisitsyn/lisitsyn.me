import assert from "node:assert/strict";
import { test } from "node:test";
import { facesWater, keepWindow, waterfrontMethods } from "../assets/js/render/waterfront.js";
import { GROUND_SEA } from "../assets/js/world/map.js";
import { WINDOW_COLOURS, markPanes } from "../assets/js/render/citylights.js";
import { WINDOW_FIRST, WINDOW_IDS } from "../assets/js/render/shaders/citylights.js";
import { REFLECT_GLASS, REFLECT_GLOW_ALPHA, REFLECT_IDS, REFLECT_TONES } from "../assets/js/render/shaders/common.js";
import { reflectedWorksPicture, worksGlassRows, worksPicture } from "../assets/js/render/works.js";
import { RIG_SPRITES, RIG_THIRDS } from "../assets/js/world/oilrigs.js";
import { worldOf } from "./helpers.mjs";

test("only houses with open sea right in front of them are mirrored in it", () => {
  for (const seed of [1, 2, 3, 4]) {
    const w = worldOf(seed), mirrored = waterfrontMethods.waterfrontHouses.call({ world: w });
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

test("a window's reflection keeps which window it is, how light its glass and how faded, as REFLECTION_SHADER reads them", () => {
  for (let id = 0; id < WINDOW_IDS; id++) {
    for (const c of WINDOW_COLOURS) {
      const d = new Uint8ClampedArray([...c, 255]);
      keepWindow(d, 0, WINDOW_FIRST + id, 0.6);
      assert.equal(d[3], REFLECT_GLOW_ALPHA);
      assert.ok([d[0], d[1], d[2]].every((v) => v % 5 === 0), "a canvas keeps fives exactly at that alpha");
      const more = Math.floor(d[2] / 5 / REFLECT_TONES), tone = (d[2] / 5 % REFLECT_TONES + REFLECT_GLASS) * 5;
      assert.equal(d[1] / 5 + more * REFLECT_IDS, id);
      assert.ok(Math.abs(tone - c[0]) <= 5, `${tone} for ${c}`);
      assert.ok(Math.abs(d[0] / 255 - 0.6) < 0.02);
    }
  }
});

test("the oil rigs' windows in the water are found on the rigs", () => {
  const squash = 0.7, isGlass = (v) => v >= WINDOW_FIRST && v < 255;
  let glass = 0, found = 0;
  for (const [x, y, w, h] of Object.values(RIG_SPRITES)) {
    const [, , , , left, top] = RIG_THIRDS.find((c) => c[0] === x && c[1] === y), tall = 2 * h;
    const real = worksPicture("rig", null, w, h, left, top).data, mirrored = reflectedWorksPicture("rig", null, w, tall, left, top, squash).data;
    const from = worksGlassRows("rig", null, left, top, squash);
    markPanes(real, w);
    markPanes(mirrored, w);
    for (let p = 0; p < w * tall; p++) {
      if (!isGlass(mirrored[p * 4 + 3])) continue;
      glass++;
      const row = from(p % w, Math.floor(p / w));
      if (row >= 0 && [0, 1, -1].some((k) => isGlass(real[((row + k) * w + p % w) * 4 + 3]))) found++;
    }
  }
  assert.ok(glass > 100);
  assert.ok(found > 0.85 * glass, `${found} of ${glass}`);
});
