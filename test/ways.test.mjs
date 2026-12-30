import assert from "node:assert/strict";
import { test } from "node:test";
import { WAYS_ACROSS, WAYS_TOP, grassOf, railAtlas, wayPicture, waysTexture } from "../assets/js/render/ways.js";
import { groundOf } from "../assets/js/render/grounds.js";
import { WAY_TEXELS } from "../assets/js/render/texels.js";
import { ROAD_DIRS } from "../assets/js/world/towns.js";
import { trackCells } from "../assets/js/world/track.js";
import { testMaps, worldOf } from "./helpers.mjs";

const LAST = WAY_TEXELS - 1, HALF = WAY_TEXELS / 2;
/* The n-th point along the edge of a picture that is the d-th way from its middle, and that of the tile there. */
const edgePoint = (d, n) => { const [, dx, dy] = ROAD_DIRS[d]; return [dx ? (dx > 0 ? LAST : 0) : n, dy ? (dy > 0 ? LAST : 0) : n]; };
const roadBits = Array.from({ length: 15 }, (_, i) => i + 1);

test("a road reaches the edges it goes to, at the same place on each, and no others", () => {
  roadBits.forEach((bits) => {
    const p = wayPicture({ bits }), clear = ([x, y]) => !p[(y * WAY_TEXELS + x) * 4 + 3];
    ROAD_DIRS.forEach(([bit], d) => {
      const wide = Array.from({ length: WAY_TEXELS }, (_, n) => n).filter((n) => !clear(edgePoint(d, n)));
      if (!(bits & bit)) assert.ok(wide.every((n) => n < 0.3 * WAY_TEXELS || n > 0.7 * WAY_TEXELS), `ways ${bits}, edge ${d}`);
      else assert.ok(Math.abs(wide.length - 0.55 * WAY_TEXELS) <= 2 && Math.abs(wide[0] + wide.at(-1) - LAST) <= 1, `ways ${bits}, edge ${d}: ${wide.length} wide from ${wide[0]}`);
    });
  });
});

test("a paved road's tile is all covered", () => {
  roadBits.forEach((bits) => {
    const p = wayPicture({ bits, paved: true });
    for (let q = 3; q < p.length; q += 4) assert.equal(p[q], 255, `ways ${bits}`);
  });
});

testMaps([1, 2, 3], "every road and track of the map is in the GPU's texture, and joins on to the next tile's", (w) => {
  const { data, width, height } = waysTexture(w), n = w.size;
  assert.equal(data.length, width * height * 4);
  assert.ok(n <= WAYS_TOP && width <= 2048 && height <= 4096, `${width} by ${height}`);
  const numberOf = (t) => { const q = (Math.floor(t / n) * width + t % n) * 4; return data[q] + data[q + 1] * 256; };
  const point = (t, [x, y]) => {
    const k = numberOf(t) - 1;
    return data[((WAYS_TOP + Math.floor(k / WAYS_ACROSS) * WAY_TEXELS + y) * width + k % WAYS_ACROSS * WAY_TEXELS + x) * 4 + 3];
  };
  let joins = 0;
  for (let t = 0; t < n * n; t++) {
    const kind = numberOf(t);
    if (w.rail[t]) assert.ok(kind, `the track on tile ${t}`);
    if (!w.rail[t] && !w.road[t]) assert.equal(!!kind, !!groundOf(w, t), `tile ${t}`);
    if (!kind || !w.road[t] || w.rail[t] || w.stopTile[t] >= 0) continue;
    ROAD_DIRS.forEach(([bit, dx, dy], d) => {
      const next = t + dx + dy * n;
      if (!(w.roadBits[t] & bit) || !w.road[next] || !numberOf(next) || !(w.roadBits[next] & ROAD_DIRS[(d + 2) % 4][0])) return;
      assert.ok(point(t, edgePoint(d, HALF)) && point(next, edgePoint((d + 2) % 4, HALF)), `tiles ${t} and ${next}`);
      joins++;
    });
  }
  assert.ok(joins > 500, `${joins} joins`);
});

test("the railway's atlas has room for every tile of track, and each is drawn", (t) => {
  const drawn = new Set(), real = globalThis.document;
  t.after(() => { globalThis.document = real; });
  const picture = (w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255), width: w });
  globalThis.document = { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: (x, y, w, h) => picture(w, h), createImageData: picture,
    putImageData: (img, x, y) => { drawn.add(`${x},${y}`); },
  }) }) };
  [1, 3].forEach((seed) => {
    const w = worldOf(seed), c = railAtlas(grassOf({ width: 1216, height: 192 }), w);
    trackCells(w).forEach(([tile, [x, y, wide, high]]) => {
      assert.ok(x + wide <= c.width && y + high <= c.height, `tile ${tile}'s cell at ${x},${y} in ${c.width} by ${c.height}`);
      assert.ok(drawn.has(`${x},${y}`), `tile ${tile}`);
    });
    drawn.clear();
  });
});
