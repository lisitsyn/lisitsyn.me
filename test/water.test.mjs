import assert from "node:assert/strict";
import { test } from "node:test";
import { WATER_SETUP } from "../assets/js/render/water.js";
import { DEPTH_TILES } from "../assets/js/render/shaders/sea.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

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
    const world = new World(seed, TOWN_DATA);
    assert.deepEqual(WATER_SETUP.depthField(world), searchedDepth(world), `seed ${seed}`);
  }
});

test("the depth field is made once a world, for both renderers", () => {
  const world = new World(1, TOWN_DATA);
  assert.equal(WATER_SETUP.depthField(world), WATER_SETUP.depthField(world));
});
