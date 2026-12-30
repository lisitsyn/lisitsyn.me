/* The ground of the airport, the yards, the stations, the towns' plots and
 * the fields, as seen from above (render/grounds.js). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AIRPORT_GROUNDS, PLOTS, STOP_GROUNDS, WORKS_GROUNDS, groundOf, groundPicture } from "../assets/js/render/grounds.js";
import { GRAINS, POINT, WAY_TEXELS } from "../assets/js/render/texels.js";
import { flamePicture } from "../assets/js/render/flares.js";
import { FENCE_NAMES } from "../assets/js/render/fences.js";
import { BARE, CROPS, FENCE_CELL, FENCE_TOP, FENCE_VARIANTS } from "../assets/js/world/fields.js";
import { GARDENS } from "../assets/js/world/gardens.js";
import { REFINERY_FLAME } from "../assets/js/world/refineries.js";
import { ROAD_DIRS } from "../assets/js/world/towns.js";
import { YARDS } from "../assets/js/vehicles/parking.js";
import { testMaps } from "./helpers.mjs";

const LAST = WAY_TEXELS - 1, at = (p, i, j) => p.subarray((j * WAY_TEXELS + i) * 4, (j * WAY_TEXELS + i) * 4 + 4);
const isTaxiway = (ground) => ground?.[0] === "airport" && ground[1] >= 2636 && ground[1] <= 2644;
const clear = (p) => p.filter((v, i) => i % 4 === 3 && !v).length;

test("every ground is all covered, but where a taxiway leaves grass", () => {
  [...AIRPORT_GROUNDS, ...WORKS_GROUNDS, ...STOP_GROUNDS, ...PLOTS].forEach(([cell, ground]) => {
    const open = clear(groundPicture(ground));
    if (isTaxiway(ground)) assert.ok(open > 100 && open < WAY_TEXELS * WAY_TEXELS - 100, `${ground}: ${open}`);
    else assert.equal(open, 0, `${ground}`);
    assert.equal(cell.length, 6);
  });
});

test("a field is its crop's colour on average, and its rows run on into the next tile", () => {
  CROPS.forEach(({ stage, colour }) => {
    for (let grain = 0; grain < GRAINS; grain++) {
      const p = groundPicture(["field", stage, grain]), sum = [0, 0, 0];
      for (let q = 0; q < p.length; q += 4) sum.forEach((_, k) => { sum[k] += p[q + k]; });
      sum.forEach((v, k) => { assert.ok(Math.abs(v / (p.length / 4) - colour[k]) < 3, `stage ${stage}: ${v / (p.length / 4)} for ${colour[k]}`); });
      /* Light along the tops of the rows, dark between them, at both edges. */
      const row = (j, from) => { let v = 0; for (let i = from; i < from + 16; i++) v += at(p, i, j)[0]; return v; };
      for (const from of [0, WAY_TEXELS - 16]) assert.ok(row(0, from) + row(8, from) + row(16, from) + row(24, from) > row(4, from) + row(12, from) + row(20, from) + row(28, from), `stage ${stage}`);
    }
  });
});

test("every garden is a plot some house has, and its paths and graves lie in it", () => {
  const ids = PLOTS.filter(([, ground]) => ground[0] === "garden").map(([, ground]) => ground[1]);
  assert.deepEqual(ids.sort((a, b) => a - b), Object.keys(GARDENS).map(Number).sort((a, b) => a - b));
  Object.entries(GARDENS).forEach(([id, { paths, graves = [] }]) => {
    paths.forEach(([x0, x1, y0, y1]) => { assert.ok(x0 >= 0 && x0 < x1 && x1 <= 16 && y0 >= 0 && y0 < y1 && y1 <= 16, id); });
    graves.forEach(([x, y]) => { assert.ok(x > 1 && x < 15 && y > 1.2 && y < 15 && !paths.some(([x0, x1, y0, y1]) => x > x0 && x < x1 && y > y0 && y < y1), `${id}: ${x},${y}`); });
  });
});

test("a station is open to its road, and its lines are either side of its bays", () => {
  for (let d = 0; d < 4; d++) {
    const from = (d + 2) % 4, p = groundPicture(["stop", d, 0]), [, ax, ay] = ROAD_DIRS[from], { platform, bays } = YARDS[from];
    /* How light it is about a place, as placer() in parking.js has it. */
    const light = (across, deep) => {
      const x = 8 + ax * (deep - 8) - ay * (8 - across), y = 8 + ay * (deep - 8) + ax * (8 - across);
      let sum = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) sum += at(p, Math.min(Math.max(Math.floor(x / POINT) + i, 0), LAST), Math.min(Math.max(Math.floor(y / POINT) + j, 0), LAST))[0] / 9;
      return sum;
    };
    for (const across of [5, 8, 12]) assert.ok(light(across, 0.4) < 110, `way ${d}: the way in at ${across}`);
    assert.ok(light(platform / 2, 8) > 90 && light(8, 14.8) > 90, `way ${d}: the pavement`);
    bays.forEach((bay) => { assert.ok(light(platform + 4, bay) < light(platform + 4, (bays[0] + bays[1]) / 2) - 40, `way ${d}: the bay at ${bay}`); });
  }
});

testMaps([1, 2, 3], "a taxiway runs on from one tile to the next, and what is made ground has its own", (w) => {
  const n = w.size, kinds = new Set();
  for (let t = 0; t < n * n; t++) {
    const ground = groundOf(w, t), x = t % n, y = Math.floor(t / n);
    if (ground) kinds.add(ground[0]);
    if (w.field[t] > 0) assert.deepEqual(ground.slice(0, 2), ["field", w.cropAt(t).tall ? BARE : w.cropAt(t).stage]);
    if (w.factoryTile[t] >= 0) assert.ok(["concrete", "cinders"].includes(ground[0]));
    if (w.house[t] >= 0) assert.equal(ground === null, w.isQuay(x, y));
    if (!isTaxiway(ground)) continue;
    [[1, 0], [0, 1]].forEach(([dx, dy]) => {
      const next = groundOf(w, t + dx + dy * n);
      if (!isTaxiway(next)) return;
      let apart = 0;
      for (let k = 0; k < WAY_TEXELS; k++) apart += (at(groundPicture(ground), dx ? LAST : k, dy ? LAST : k)[3] > 0) !== (at(groundPicture(next), dx ? 0 : k, dy ? 0 : k)[3] > 0);
      /* Two that cross are a quarter of a tile apart. */
      assert.ok(apart <= WAY_TEXELS / 4 + 2, `${ground} and ${next}: ${apart}`);
    });
  }
  ["airport", "concrete", "cinders", "stop", "garden", "paved", "field"].forEach((kind) => { assert.ok(kinds.has(kind), kind); });
});

testMaps([1, 2, 3], "a garden's fences stand along its far edges, on its own ground", (w) => {
  let fences = 0;
  for (let t = 0; t < w.size * w.size; t++) {
    const x = t % w.size, y = Math.floor(t / w.size), z = w.slope(x, y)[1], list = w.gardenSprites(x, y, z);
    if (!list.length) continue;
    assert.equal(list.length, 2);
    const [w0, , cx, cy] = FENCE_CELL, top = z + (w.isQuay(x, y) ? 1 : 0), variants = FENCE_NAMES.length;
    list.forEach((e, k) => {
      const kind = Math.floor((e[2] - FENCE_TOP) / FENCE_CELL[1]) * FENCE_VARIANTS;
      assert.ok(kind < variants && /^(Garden|Picket)/.test(FENCE_NAMES[kind]), FENCE_NAMES[kind]);
      assert.equal(e[1] / w0 % 2, 1 - k);
      assert.deepEqual([e[5] + cx - (y - x) * 32, e[6] + cy - (x + y) * 16 + top * 8], [k ? 14 : -14, 9]);
      fences++;
    });
  }
  assert.ok(fences > 40, `${fences}`);
});

test("without a GPU, a refinery's flame rises from the mast to a tip", () => {
  const [w, h] = REFINERY_FLAME, d = flamePicture(w, h), wide = (y) => Array.from({ length: w }, (_, x) => d[(y * w + x) * 4 + 3]).filter(Boolean).length;
  assert.ok(wide(h - 1) > 0 && wide(h - 1) < 6 && wide(Math.round(h * 0.65)) > 6 && wide(1) < 4, [h - 1, Math.round(h * 0.65), 1].map(wide).join());
});
