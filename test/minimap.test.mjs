import assert from "node:assert/strict";
import { test } from "node:test";
import { areaAround, cameraAt, minimapArea, minimapSize, pixelAt, tileAtPixel, tileCentre, tileColours } from "../assets/js/page/minimap.js";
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
    const whole = { ox: 0, oy: 0, n };
    assert.deepEqual(pixelAt(u, v, whole), tileCentre(x, y, n), `tile ${x},${y}`);
    assert.deepEqual(cameraAt(...tileCentre(x, y, n), whole), [u, v], `back to tile ${x},${y}`);
  }
});

test("tiles are drawn in OpenTTD's contour colours: water, stations and industries all over, roads, rails and houses in the middle", () => {
  const seen = new Set();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const t = x + y * world.size, four = tileColours(world, x, y);
      assert.equal(four.length, 4);
      const height = C.heights[world.tileHeight(x, y)];
      if (world.isRig(t)) {
        assert.deepEqual(four, [C.industry, C.industry, C.industry, C.industry]);
        seen.add("oil rig");
      } else if (world.ground[t] === GROUND_SEA) {
        assert.deepEqual(four, [C.water, C.water, C.water, C.water]);
        seen.add("water");
      } else if (world.isAirport(t) || world.isHeliport(t)) {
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
  assert.deepEqual([...seen].sort(), ["airport", "house", "industry", "land", "oil rig", "road", "water"]);
  assert.notDeepEqual(C.heights[0], C.heights[9], "higher land in other colours");
});

test("the small map shows the whole world, the island in the middle of its sea, and a click centres the tile clicked", () => {
  const area = minimapArea(world);
  assert.deepEqual([area.ox, area.oy, area.n], [0, 0, world.size - 1], "all of it");
  const mid = tileCentre(world.island.x + world.island.size / 2, world.island.y + world.island.size / 2, area.n);
  assert.ok(Math.abs(mid[0] - 2 * area.n) < 3 && Math.abs(mid[1] - area.n) < 3, "the island in the middle");
  for (const [x, y] of [[0, 0], [world.island.x + 40, world.island.y + 7], [area.n - 1, area.n - 1]]) {
    const u = (y - x) * 32, v = (x + y) * 16 + 16, at = tileCentre(x, y, area.n);
    assert.deepEqual(pixelAt(u, v, area), at, `tile ${x},${y} where it is drawn`);
    assert.deepEqual(cameraAt(...at, area), [u, v], `back to tile ${x},${y}`);
  }
});

test("every pixel of the small map on the map shows the tile tileCentre() puts there, and none past its edges", () => {
  const area = minimapArea(world), [w, h] = minimapSize(area.n), size = world.size - 1;
  for (let y = 0; y < area.n; y += 7) {
    for (let x = 0; x < area.n; x += 5) {
      const [cx, row] = tileCentre(x, y, area.n);
      for (let i = 0; i < 4; i++) assert.deepEqual(tileAtPixel(cx - 2 + i, row, area), [x + area.ox, y + area.oy, i], `tile ${x},${y} pixel ${i}`);
    }
  }
  for (const [px, py] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
    assert.equal(tileAtPixel(px, py, area), null, `corner ${px},${py}, past the map's edge, shows none: the map does not repeat there`);
  }
  void size;
});

test("panned far out to sea, or across the map's edge, the small map moves to have the view in its middle", () => {
  const start = minimapArea(world), size = world.size - 1;
  for (const [x, y] of [[5, 5], [size - 3, 40], [200, 230]]) {
    const u = (y - x) * 32, v = (x + y) * 16 + 16, moved = areaAround(u, v, start);
    assert.equal(moved.n, start.n, "as big");
    const [px, py] = pixelAt(u, v, moved);
    assert.ok(Math.abs(px - 2 * start.n) <= 2 && Math.abs(py - (start.n - 1)) <= 2, `tile ${x},${y} in the middle, at ${px},${py}`);
    /* The same place, on whichever copy of the map (they repeat; the view wraps). */
    const [cu, cv] = cameraAt(px, py, moved), P = size * 16;
    const wrapAt = (a, b) => { const wx = (b - a / 2) / 2, wy = (b + a / 2) / 2; return [((Math.round(wx) % P) + P) % P, ((Math.round(wy) % P) + P) % P]; };
    assert.deepEqual(wrapAt(cu, cv), wrapAt(u, v), "and a click there goes back to it");
  }
});
