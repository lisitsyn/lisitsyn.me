import assert from "node:assert/strict";
import { test } from "node:test";
import { WAVE_PAIRS, pairLoops, waveWeights } from "../assets/js/render/shaders/waves.js";
import { WATER_SETUP } from "../assets/js/render/water.js";
import { DEPTH_TILES } from "../assets/js/render/swell.js";
import { worldOf } from "./helpers.mjs";

/* depthField() by searching outwards from each sea tile, nearest first. */
function searchedDepth(world) {
  const n = world.size - 1, R = DEPTH_TILES, offsets = [], out = new Uint8Array(n * n);
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy <= R * R) offsets.push([dx, dy, Math.hypot(dx, dy)]);
    }
  }
  offsets.sort((a, b) => a[2] - b[2]);
  const wrap = (v) => v - Math.floor(v / n) * n;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let best = 0;
      if (world.isSea(x, y)) {
        best = R;
        const land = offsets.find((o) => !world.isSea(wrap(x + o[0]), wrap(y + o[1])));
        if (land) best = land[2];
      }
      out[x + y * n] = Math.round(best / R * 255);
    }
  }
  return out;
}

test("the depth field is the distance to the nearest land, the map wrapping round", () => {
  for (let seed = 0; seed < 12; seed++) {
    const world = worldOf(seed);
    assert.deepEqual(WATER_SETUP.depthField(world), searchedDepth(world), `seed ${seed}`);
  }
});

test("the depth field is made once a world, for both renderers", () => {
  const world = worldOf(1);
  assert.equal(WATER_SETUP.depthField(world), WATER_SETUP.depthField(world));
});

test("the waves blend evenly from each step to the next, two steps to a pair", () => {
  assert.ok(Number.isInteger(WAVE_PAIRS));
  for (const at of [0, 0.25, 0.9, 1, 1.5, 1.99]) {
    const weights = waveWeights(at / 2);
    assert.ok(Math.abs(weights[0] + weights[1] + weights[2] - 1) < 1e-9);
    assert.ok(Math.abs(weights[1] + 2 * weights[2] - at) < 1e-9, `${at} steps in`);
    assert.ok(weights.every((w) => w >= 0) && weights.includes(0), "only of the steps either side");
  }
  const a = pairLoops(7), b = pairLoops(8);
  assert.ok(Math.abs(a.uLoopNext - a.uLoop - (b.uLoop - a.uLoopNext)) < 1e-12);
});
