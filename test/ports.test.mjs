import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { GROUND_SEA } from "../assets/js/world/map.js";
import { portMethods } from "../assets/js/world/ports.js";
import { makeRandom } from "../assets/js/world/random.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const FRAME = 1 / 30;

let realRandom;
beforeEach(() => {
  const rnd = makeRandom(977);
  realRandom = Math.random;
  Math.random = () => rnd.next() / 4294967296;
});
afterEach(() => {
  Math.random = realRandom;
});

test("each town by the sea gets at most one dock, its pier and berth on the sea", () => {
  let docks = 0;
  for (const seed of [5, 36, 101]) {
    const w = new World(seed, TOWN_DATA), sea = (x, y) => w.ground[x + y * w.size] === GROUND_SEA && !w.isRoll(x, y);
    assert.deepEqual(new World(seed, TOWN_DATA).ports, w.ports, `seed ${seed}: the same every time`);
    const towns = w.ports.filter((p) => p.town >= 0);
    assert.equal(new Set(towns.map((p) => p.town)).size, towns.length, `seed ${seed}: one a town`);
    for (const p of w.ports) {
      docks++;
      const t = p.x + p.y * w.size;
      assert.equal(w.house[t], -1, "no house on the dock");
      assert.equal(w.dockTile[t], p.d);
      assert.ok(w.isPier(p.pier[0] + p.pier[1] * w.size), "the pier is marked");
      assert.ok(sea(...p.pier) && sea(...p.berth), `${p.x},${p.y}: pier and berth on the sea`);
    }
  }
  assert.ok(docks >= 4, `${docks} docks`);
});

test("but for the docks and the harbours' roads and cottages, the map is as it was without ports", () => {
  const generatePorts = portMethods.generatePorts;
  try {
    for (const seed of [5, 36, 40]) {
      const w = new World(seed, TOWN_DATA), size = w.size;
      World.prototype.generatePorts = function () {};
      const before = new World(seed, TOWN_DATA);
      World.prototype.generatePorts = generatePorts;
      const docks = new Set();
      w.ports.forEach((p) => {
        docks.add(p.x + p.y * size);
        docks.add(p.pier[0] + p.pier[1] * size);
        const [dx, dy] = [[-1, 0], [0, 1], [1, 0], [0, -1]][p.d];
        /* The road's end behind the dock, which turns to it. */
        docks.add(p.x - dx + (p.y - dy) * size);
        (p.houses || []).forEach((t) => docks.add(t));
        (p.road || []).forEach((t) => [0, 1, -1, size, -size].forEach((o) => docks.add(t + o)));
      });
      for (const key of Object.keys(before)) {
        const a = before[key], b = w[key];
        if (!ArrayBuffer.isView(a)) continue;
        for (let t = 0; t < a.length; t++) {
          if (a[t] !== b[t]) assert.ok(docks.has(t), `seed ${seed}: ${key}[${t}] changed off the docks`);
        }
      }
      assert.deepEqual(before.towns.map((k) => [k.x, k.y]), w.towns.map((k) => [k.x, k.y]));
    }
  } finally {
    World.prototype.generatePorts = generatePorts;
  }
});

test("every map has two ports on one water, a harbour built where the towns have none", () => {
  let harbours = 0;
  for (let seed = 0; seed < 40; seed++) {
    const w = new World(seed, TOWN_DATA), size = w.size, water = w.seaWaters();
    const on = new Map();
    w.ports.forEach((p) => {
      const k = water[p.berth[0] + p.berth[1] * size];
      on.set(k, (on.get(k) || 0) + 1);
    });
    assert.ok([...on.values()].some((c) => c >= 2), `seed ${seed}: two ports on one water`);
    for (const p of w.ports.filter((q) => q.town < 0)) {
      harbours++;
      const [dx, dy] = [[-1, 0], [0, 1], [1, 0], [0, -1]][p.d], b = p.x - dx + (p.y - dy) * size;
      assert.ok(w.road[b], `seed ${seed}: a road behind the harbour at ${p.x},${p.y}`);
      assert.ok(w.roadExits(b % size, Math.floor(b / size)).length > 0, "joined to the roads");
      assert.ok(p.houses.length >= 3, `${p.houses.length} cottages`);
      p.houses.forEach((t) => assert.ok(Math.max(Math.abs(t % size - p.x), Math.abs(Math.floor(t / size) - p.y)) <= 4, "near the dock"));
      [p.x + p.y * size, b, ...p.houses].forEach((t) => assert.equal(w.treeType[t], 255, "no tree"));
    }
  }
  assert.ok(harbours >= 3, `${harbours} harbours`);
});

test("ferries sail from port to port over the sea and lie at each a while", () => {
  /* Seed 36's two ports are on the same water; seed 5's (117,101) and
   * (65,67), but not (150,91), the Swiss roll between. */
  for (const seed of [36, 5]) {
    const w = new World(seed, TOWN_DATA), view = { ...shipMethods, world: w, ships: [] };
    view.placeFerries();
    const ferries = view.ships.filter((k) => k.type === 2);
    assert.equal(ferries.length, 1, `seed ${seed}: one ferry`);
    const k = ferries[0], calls = [];
    let was = k.port;
    for (let f = 0; f < 600 / FRAME; f++) {
      view.updateShips(FRAME);
      const tx = Math.floor(k.x / 16), ty = Math.floor(k.y / 16);
      assert.ok(w.isSea(tx, ty) && !w.isPier(tx + ty * w.size), `seed ${seed}: at ${tx},${ty} on the sea`);
      const at = k.port && k.port.ship === k ? k.port : null;
      if (at && at !== was) calls.push(at);
      if (at && k.docked > 0 && k.speed === 0) assert.ok(Math.hypot(k.x - at.at[0], k.y - at.at[1]) < 8, "moored by the pier");
      was = at;
    }
    assert.ok(calls.length >= 3, `seed ${seed}: ${calls.length} calls in ten minutes`);
    calls.forEach((p, i) => {
      if (i) assert.notEqual(p, calls[i - 1], "on to another port each time");
    });
    if (seed === 5) assert.ok(calls.every((p) => p.x !== 150), "never across the Swiss roll");
  }
});

test("without two ports on the same water, ferries wander as other ships do", () => {
  const w = new World(5, TOWN_DATA);
  w.ports = w.ports.filter((p) => p.x === 150);
  const view = { ...shipMethods, world: w, ships: [{ type: 2, x: 50 * 16 + 8, y: 50 * 16 + 8, tx: 50, ty: 50, dir: 2 }] };
  view.placeFerries();
  assert.equal(view.ships.length, 1);
  assert.equal(view.ships[0].type, 2, "the ferry stays a ferry");
  assert.ok(!view.ships[0].port);
});
