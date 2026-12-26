import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { test } from "node:test";
import { drapeCrop, toneCrop } from "../assets/js/world/fields.js";
import { SLOPE_STEEP, SLOPE_TO_SPRITE } from "../assets/js/world/map.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { NO_TREE } from "../assets/js/world/trees.js";
import { World } from "../assets/js/world/world.js";

const worlds = [1, 2, 3, 4, 5, 6].map((seed) => new World(seed, TOWN_DATA));

test("every map has farmland, and only on free land", () => {
  worlds.forEach((w) => {
    let tiles = 0;
    w.field.forEach((f, t) => {
      if (!f) return;
      const x = t % w.size, y = (t - x) / w.size;
      tiles++;
      assert.ok(w.fields[f - 1], `field ${f} on map ${w.seed}`);
      assert.ok(w.isClear(x, y) && !w.road[t] && !w.rail[t] && w.house[t] < 0 && w.treeType[t] === NO_TREE, `${x},${y} on map ${w.seed}`);
      assert.equal(w.slope(x, y)[0] & SLOPE_STEEP, 0);
    });
    assert.ok(tiles > 200, `${tiles} tiles of field on map ${w.seed}`);
  });
});

test("the same seed lays the same fields", () => {
  assert.deepEqual(new World(3, TOWN_DATA).field, worlds[2].field);
});

test("fences stand only where a field meets something else", () => {
  const w = worlds[2];
  let fences = 0;
  for (let y = 0; y < w.size - 1; y++) {
    for (let x = 0; x < w.size - 1; x++) {
      const t = x + y * w.size, edges = [t + 1, t + w.size].filter((u) => w.field[u] !== w.field[t]).length, got = w.fenceSprites(x, y).length;
      assert.ok(got <= edges, `${x},${y}`);
      fences += got;
    }
  }
  assert.ok(fences > 100, `${fences} fences`);
});

test("a crop is brought to its colour on average, its bales left as they are", () => {
  const d = new Uint8ClampedArray(64 * 48 * 4);
  for (let p = 0; p < 64 * 31 * 4; p += 4) d.set((p / 4) % 2 ? [40, 60, 20, 255] : [80, 20, 40, 255], p);
  d.set([200, 180, 120, 255], (10 * 64 + 30) * 4);
  toneCrop(d, [100, 80, 50]);
  const mean = [0, 1, 2].map((k) => { let s = 0; for (let p = 0; p < 64 * 31 * 4; p += 4) s += d[p + k]; return s / (64 * 31); });
  [100, 80, 50].forEach((v, k) => { assert.ok(Math.abs(mean[k] - v) < 2, `${mean}`); });
  assert.deepEqual([...d.slice((10 * 64 + 30) * 4, (10 * 64 + 30) * 4 + 4)], [200, 180, 120, 255]);
});

/* Which pixels of terrain.png, one byte each, are opaque: its rows. */
function terrainRows() {
  const png = readFileSync(new URL("../assets/images/opengfx/terrain.png", import.meta.url)), idat = [];
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  return Array.from({ length: height }, (_, y) => {
    assert.equal(raw[y * (width + 1)], 0, "written unfiltered (build_opengfx_atlas.py)");
    return raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1));
  });
}

test("a crop draped over a slope covers just what the grass's sprite does there", () => {
  const rows = terrainRows();
  const cell = (col) => {
    const d = new Uint8ClampedArray(64 * 48 * 4);
    for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) if (rows[y][col * 64 + x]) d.fill(255, (y * 64 + x) * 4, (y * 64 + x) * 4 + 4);
    return d;
  };
  for (let slope = 0; slope < 15; slope++) {
    const out = new Uint8ClampedArray(64 * 48 * 4), grass = cell(SLOPE_TO_SPRITE[slope]);
    drapeCrop(cell(0), out, slope, grass);
    assert.deepEqual(out, grass, `slope ${slope}`);
  }
});

test("a level crop is draped as it is", () => {
  const d = new Uint8ClampedArray(64 * 48 * 4), rows = terrainRows();
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) if (rows[y][x]) d.set([x, y, 7, 255], (y * 64 + x) * 4);
  const out = new Uint8ClampedArray(d.length);
  drapeCrop(d, out, 0, d);
  assert.deepEqual(out, d);
});
