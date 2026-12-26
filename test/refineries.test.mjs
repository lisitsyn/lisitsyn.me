import assert from "node:assert/strict";
import { test } from "node:test";
import { refineryLights } from "../assets/js/render/citylights.js";
import { BORDER, FLAME_COLOURS, FRAMES, flameFrame, flares } from "../assets/js/render/flares.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { DIAG, GROUND_SEA, GROUND_SHORE } from "../assets/js/world/map.js";
import { docksOf } from "../assets/js/world/ports.js";
import { makeRandom } from "../assets/js/world/random.js";
import { REFINERY_TILE, refineryPart } from "../assets/js/world/refineries.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const worlds = new Map(SEEDS.map((seed) => [seed, new World(seed, TOWN_DATA)]));
/* A refinery has 15 tiles, whichever its layout. */
const TILES = 15;

test("every map has three oil refineries, level, far apart and clear of everything", () => {
  for (const [seed, w] of worlds) {
    assert.equal(w.refineries.length, 3, `seed ${seed}`);
    w.refineries.forEach((r, i) => {
      w.refineries.slice(i + 1).forEach((q) => { assert.ok(Math.hypot(r.x - q.x, r.y - q.y) >= 32, "far apart"); });
    });
    let tiles = 0;
    w.factoryTile.forEach((k, t) => {
      if (k < REFINERY_TILE) return;
      tiles++;
      const x = t % w.size, y = (t - x) / w.size;
      assert.deepEqual(w.slope(x, y), [0, 1], `seed ${seed}: flat, a level above the sea, at ${x},${y}`);
      assert.ok(![GROUND_SEA, GROUND_SHORE].includes(w.ground[t]) && !w.road[t] && !w.rail[t] && w.house[t] < 0 && !w.isAirport(t) && w.treeCount[t] === 0, `nothing else at ${x},${y}`);
      assert.equal(w.factorySprites(x, y, 1).length, 1);
      for (const town of w.towns) assert.ok(Math.hypot(town.x - x, town.y - y) > Math.sqrt(town.radii[0]), "outside the towns");
    });
    assert.equal(tiles, 3 * TILES);
  }
});

test("each refinery has its own dock on the shore right beside it, clear of the other docks", () => {
  for (const [seed, w] of worlds) {
    for (const { dock } of w.refineries) {
      const [dx, dy] = DIAG[dock.d], t = dock.x + dock.y * w.size;
      assert.ok(w.factoryTile[dock.x - dx + (dock.y - dy) * w.size] >= REFINERY_TILE, `seed ${seed}: the refinery behind its dock at ${dock.x},${dock.y}`);
      assert.equal(w.ground[t], GROUND_SHORE);
      assert.equal(w.dockTile[t], dock.d);
      assert.deepEqual(dock.pier, [dock.x + dx, dock.y + dy]);
      assert.ok(w.isPier(dock.pier[0] + dock.pier[1] * w.size) && w.isSea(...dock.berth) && !w.isRoll(...dock.berth));
      assert.ok(w.house[t] < 0 && !w.road[t] && w.treeCount[t] === 0, "nothing else there");
      assert.equal(w.dockSprites(dock.x, dock.y, 0).length, 1);
      for (const p of docksOf(w)) if (p !== dock) assert.ok(Math.hypot(p.x - dock.x, p.y - dock.y) >= 8, "clear of the other docks");
    }
    assert.ok(w.ports.every((p) => w.refineries.every((r) => r.dock !== p)), "no ferries call there");
  }
});

test("the land and the water by a refinery are still what their heights make them", () => {
  for (const [seed, w] of worlds) {
    for (const r of w.refineries) {
      for (let y = r.y - 2; y < r.y + 7; y++) {
        for (let x = r.x - 2; x < r.x + 6; x++) {
          const [slope, z] = w.slope(x, y), g = w.ground[x + y * w.size];
          assert.equal(g === GROUND_SEA, slope === 0 && z === 0, `seed ${seed}: sea where it is flat at sea level, ${x},${y}`);
          if (g === GROUND_SHORE) assert.equal(z, 0, `seed ${seed}: shore at sea level, ${x},${y}`);
        }
      }
    }
  }
});

test("each refinery has a truck station on a road from its town", () => {
  for (const [seed, w] of worlds) {
    for (const { entrance, town } of w.refineries) {
      const e = entrance.x + entrance.y * w.size, seen = new Set([e]), queue = [e];
      assert.ok(w.road[e] && w.stopTile[e] >= 0, `seed ${seed}: a truck station at ${entrance.x},${entrance.y}`);
      for (const t of queue) {
        for (const n of [t - 1, t + 1, t - w.size, t + w.size]) {
          if (!w.road[n] || seen.has(n)) continue;
          seen.add(n);
          queue.push(n);
        }
      }
      assert.ok(queue.some((t) => Math.hypot(t % w.size - town.x, Math.floor(t / w.size) - town.y) < Math.sqrt(town.radii[0])), `seed ${seed}: its road reaches its town`);
    }
  }
});

test("the same seed puts the refineries in the same places", () => {
  assert.deepEqual(new World(3, TOWN_DATA).refineries, worlds.get(3).refineries);
});

test("each distillation column has a flame and lamps", () => {
  const w = worlds.get(3), lights = refineryLights(w), fires = flares(w);
  w.factoryTile.forEach((k, t) => {
    if (refineryPart(k) !== 2) return;
    const own = lights.filter((l) => l.tx + l.ty * w.size === t);
    assert.ok(own.some((l) => l.steady), `at tile ${t}`);
    assert.equal(fires.filter((f) => f.tx + f.ty * w.size === t).length, 1, `one flame at tile ${t}`);
  });
});

test("the flame turns through its colours frame by frame, its foot in place, and loops", () => {
  const w = 6, h = 25, src = new Uint8ClampedArray(w * h * 4), wide = w + 2 * BORDER;
  for (let p = 0; p < w * h; p++) src.set([...FLAME_COLOURS[p % 7], 255], p * 4);
  const frames = Array.from({ length: FRAMES }, (_, i) => flameFrame(src, w, h, i));
  const colour = (f, x, y) => FLAME_COLOURS.findIndex((c) => c[1] === f[(y * wide + x) * 4 + 1]);
  frames.forEach((f, i) => {
    let burning = 0;
    for (let p = 0; p < wide * h; p++) if (f[p * 4 + 3]) burning++;
    assert.equal(burning, w * h, "no pixel bent off the edge or onto another");
    const next = frames[(i + 1) % FRAMES];
    for (let x = 0; x < w; x++) assert.equal(colour(next, x + BORDER, h - 1), (colour(f, x + BORDER, h - 1) + 1) % 7, "the next colour, the foot unmoved");
  });
  assert.ok(frames.some((f) => f[(BORDER - 1) * 4 + 3]) && frames.some((f) => !f[BORDER * 4 + 3]), "the tip bends both ways");
});

test("tankers sail between the oil rigs and the refineries' docks, by the sea", () => {
  const FRAME = 1 / 20, real = Math.random;
  try {
    for (const seed of [3, 5]) {
      const rnd = makeRandom(seed);
      Math.random = () => rnd.next() / 4294967296;
      const w = worlds.get(seed), view = { ...shipMethods, world: w, ships: [] };
      view.placeTankers();
      assert.equal(view.ships.length, 4, "one more than there are refineries");
      const calls = view.ships.map((k) => [k.port]);
      assert.equal(calls.filter(([p]) => !p.rig).length, 3, "one at each dock at first");
      for (let f = 0; f < 900 / FRAME; f++) {
        view.updateShips(FRAME);
        view.ships.forEach((k, i) => {
          const tx = Math.floor(k.x / 16), ty = Math.floor(k.y / 16), t = tx + ty * w.size;
          assert.ok(w.isSea(tx, ty) && !w.isPier(t) && !w.isRig(t) && !w.isRoll(tx, ty), `seed ${seed}: at ${tx},${ty} on the sea`);
          if (k.port?.ship === k && calls[i].at(-1) !== k.port) calls[i].push(k.port);
        });
      }
      calls.forEach((ports, i) => {
        assert.ok(ports.length >= 4, `seed ${seed}: tanker ${i} made ${ports.length - 1} trips in fifteen minutes`);
        ports.forEach((p, j) => { if (j) assert.notEqual(!p.rig, !ports[j - 1].rig, "from a rig to a refinery and back"); });
      });
    }
  } finally {
    Math.random = real;
  }
});
