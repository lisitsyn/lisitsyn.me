import assert from "node:assert/strict";
import { test } from "node:test";
import { WINDOW_COLOURS, factoryBeacons, markPanes } from "../assets/js/render/citylights.js";
import { WINDOW_FIRST, WINDOW_IDS } from "../assets/js/render/shaders/citylights.js";
import { AIRPORT_BUILDINGS } from "../assets/js/world/airport.js";
import { FACTORY_BUILDINGS, factoryMethods } from "../assets/js/world/factories.js";
import { STATION_BUILDINGS } from "../assets/js/world/rails.js";
import { worldOf } from "./helpers.mjs";

const W = 6, H = 3, BRICK = [140, 80, 60];

/* The marked pixels of a W by H wall with glass at `panes`, as [x, y]. */
function marked(panes, joined) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) d.set([...BRICK, 255], i * 4);
  panes.forEach(([x, y], k) => { d.set(WINDOW_COLOURS[k % WINDOW_COLOURS.length], (y * W + x) * 4); });
  markPanes(d, W, joined);
  const out = [];
  for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] < 255) out.push([i % W, Math.floor(i / W)]);
  return out;
}

test("glass is marked as a window, lone dots of it only where they count", () => {
  const pane = [[1, 0], [2, 0], [2, 1]], dot = [4, 2];
  assert.deepEqual(marked([...pane, dot]), [...pane, dot]);
  assert.deepEqual(marked([...pane, dot], true), pane);
  assert.deepEqual(marked([[5, 0], [0, 1]], true), [], "the ends of two rows are not beside each other");
});

test("each window has a number of its own, all over it, and a wall of glass one to each room", () => {
  const w = 24, d = new Uint8ClampedArray(w * 12 * 4).fill(255), glass = (x, y) => d.set(WINDOW_COLOURS[(x + y) % 2], (y * w + x) * 4);
  const cells = (x0, y0, wide, tall) => Array.from({ length: wide * tall }, (_, i) => [x0 + i % wide, y0 + Math.floor(i / wide)]);
  const [a, b, wall] = [cells(0, 1, 2, 4), cells(4, 1, 2, 4), cells(8, 0, 16, 10)];
  [...a, ...b, ...wall].forEach(([x, y]) => glass(x, y));
  markPanes(d, w);
  const ids = (list) => new Set(list.map(([x, y]) => d[(y * w + x) * 4 + 3]));
  assert.equal(ids(a).size, 1);
  assert.equal(ids(b).size, 1);
  assert.equal(ids([...a, ...b]).size, 2);
  assert.equal(ids(wall).size, 8);
  assert.ok([...ids(wall)].every((v) => v >= WINDOW_FIRST && v < WINDOW_FIRST + WINDOW_IDS));
  assert.ok(WINDOW_FIRST > 127 && WINDOW_FIRST + WINDOW_IDS < 250, "opaque to the sprite shader, and clear of 255");
});

test("the cells whose windows are marked are the factories' buildings, in every colour", () => {
  for (let colour = 0; colour < 4; colour++) {
    for (let k = 0; k < 3; k++) {
      const [[, x, y, w, h]] = factoryMethods.factorySprites.call({ factoryTile: [colour * 4 + k], size: 1 }, 0, 0, 0);
      assert.deepEqual(FACTORY_BUILDINGS[colour * 3 + k], [x, y, w, h]);
    }
  }
});

test("every factory has a beacon on each of its nine chimneys, one building's blinking together", () => {
  const world = worldOf(3), beacons = factoryBeacons(world);
  assert.ok(world.factories.length > 0);
  assert.equal(beacons.length, world.factories.length * 9);
  for (let i = 0; i < beacons.length; i += 3) {
    const [a, b, c] = beacons.slice(i, i + 3);
    assert.ok(a.phase === b.phase && b.phase === c.phase);
    assert.equal(world.factoryTile[a.tx + a.ty * world.size] % 4, 0);
  }
});

test("the airport's cells whose windows are marked all stand on it, and none is part of its ground", () => {
  const world = worldOf(3), { x, y, level } = world.airport, stand = new Set(), flat = new Set();
  for (let j = 0; j < 6; j++) {
    for (let i = 0; i < 6; i++) {
      world.airportSprites(x + i, y + j, level).forEach((e) => { stand.add(e.slice(1, 5).join()); });
      world.airportFlatSprites(x + i, y + j, level).forEach((e) => { flat.add(e.slice(1, 5).join()); });
    }
  }
  AIRPORT_BUILDINGS.forEach((cell) => {
    assert.ok(stand.has(cell.join()), `${cell} stands on the airport`);
    assert.ok(!flat.has(cell.join()));
  });
});

test("the stations' windows are marked in their buildings' cells alone", () => {
  const world = worldOf(3), cells = new Set();
  for (let t = 0; t < world.size * world.size; t++) {
    if (world.station[t] < 2) continue;
    world.stationRearSprites(t % world.size, Math.floor(t / world.size), 0).forEach((e) => { cells.add(e.slice(1, 5).join()); });
  }
  assert.ok(cells.size > 0);
  const marked = STATION_BUILDINGS.map((c) => c.join());
  for (const c of cells) assert.ok(marked.includes(c), c);
});
