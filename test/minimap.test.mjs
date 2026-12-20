import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraAt, minimapArea, minimapSize, pixelAt, tileCentre, tileColours } from "../assets/js/page/minimap.js";
import { MINIMAP_COLOURS as C } from "../assets/js/page/minimapdata.js";
import { GROUND_SEA } from "../assets/js/world/map.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const world = new World(3, TOWN_DATA), n = world.size - 1;

test("the small map is the map on its corner, each tile four pixels wide in its row, all of them inside", () => {
  const [w, h] = minimapSize(n);
  assert.deepEqual([w, h], [4 * n, 2 * n - 1]);
  const taken = new Set();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const [cx, row] = tileCentre(x, y, n);
      assert.ok(cx - 2 >= 0 && cx + 2 <= w && row >= 0 && row < h, `tile ${x},${y} inside`);
      for (let i = -2; i < 2; i++) {
        const key = `${cx + i},${row}`;
        assert.ok(!taken.has(key), `no two tiles share pixel ${key}`);
        taken.add(key);
      }
    }
  }
  assert.deepEqual(tileCentre(0, 0, n), [2 * n, 0], "the north corner on top, in the middle");
  assert.deepEqual(tileCentre(n - 1, 0, n), [2, n - 1], "x towards the left");
  assert.deepEqual(tileCentre(0, n - 1, n), [4 * n - 2, n - 1], "y towards the right");
});

test("the view centred on a tile's middle is at that tile on the small map, and a click there centres it again", () => {
  for (const [x, y] of [[0, 0], [10, 50], [n - 1, n - 1], [60, 3]]) {
    const u = (y - x) * 32, v = (x + y) * 16 + 16;
    assert.deepEqual(pixelAt(u, v, n), tileCentre(x, y, n), `tile ${x},${y}`);
    assert.deepEqual(cameraAt(...tileCentre(x, y, n), n), [u, v], `back to tile ${x},${y}`);
  }
});

test("tiles are drawn in OpenTTD's contour colours: water, stations and industries all over, roads, rails and houses in the middle", () => {
  const seen = new Set();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const t = x + y * world.size, four = tileColours(world, x, y);
      assert.equal(four.length, 4);
      const height = C.heights[world.tileHeight(x, y)];
      if (world.ground[t] === GROUND_SEA) {
        assert.deepEqual(four, [C.water, C.water, C.water, C.water]);
        seen.add("water");
      } else if (world.isAirport(t)) {
        assert.deepEqual(four, [C.station, C.station, C.station, C.station]);
        seen.add("airport");
      } else if (world.isFactory(t)) {
        assert.deepEqual(four, [C.industry, C.industry, C.industry, C.industry]);
        seen.add("industry");
      } else if (world.road[t] && !world.rail[t] && !world.isStop(t) && world.station[t] < 0) {
        assert.deepEqual(four, [height[0], C.road, C.road, height[3]]);
        seen.add("road");
      } else if (world.house[t] >= 0) {
        assert.deepEqual(four, [height[0], C.house, C.house, height[3]]);
        seen.add("house");
      } else if (!world.rail[t] && !world.isStop(t) && world.station[t] < 0 && world.ground[t] !== 4) {
        assert.deepEqual(four, height, `plain land at ${x},${y} in its height's colours`);
        seen.add("land");
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["airport", "house", "industry", "land", "road", "water"]);
  assert.notDeepEqual(C.heights[0], C.heights[9], "higher land in other colours");
});

test("the small map shows the island and a little sea round it, not all the open sea, and a click still centres the tile clicked", () => {
  const area = minimapArea(world);
  assert.ok(area.o > 0 && area.o < world.island.x && area.o + area.n > world.island.x + world.island.size - 1, "round the island");
  assert.ok(area.n < world.size - 1, "less than the whole map");
  for (const [x, y] of [[area.o, area.o], [world.island.x + 40, world.island.y + 7], [area.o + area.n - 1, area.o + area.n - 1]]) {
    const u = (y - x) * 32, v = (x + y) * 16 + 16, at = tileCentre(x - area.o, y - area.o, area.n);
    assert.deepEqual(pixelAt(u, v, area.n, area.o), at, `tile ${x},${y} where it is drawn`);
    assert.deepEqual(cameraAt(...at, area.n, area.o), [u, v], `back to tile ${x},${y}`);
  }
});
