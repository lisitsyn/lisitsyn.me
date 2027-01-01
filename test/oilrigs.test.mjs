import assert from "node:assert/strict";
import { test } from "node:test";
import { rigLights } from "../assets/js/render/citylights.js";
import { linerMethods } from "../assets/js/vehicles/liners.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { MOST_RIGS, RIG_H, RIG_LEGS, RIG_SPRITES, RIG_W, rigTiles, rigUniform, rigWaterline } from "../assets/js/world/oilrigs.js";
import { newWorld, range, seedRandom, testMaps, worldOf } from "./helpers.mjs";

const SEEDS = range(1, 8);
seedRandom(77);

testMaps(SEEDS, "every map has three to five oil rigs, well apart, 16 to 24 tiles out in the open sea", (w) => {
  assert.ok(w.rigs.length >= 3 && w.rigs.length <= 5, `${w.rigs.length} rigs`);
  w.rigs.forEach((r, i) => {
    w.rigs.slice(i + 1).forEach((q) => { const n = w.size - 1, wrap = (d) => d - Math.round(d / n) * n; assert.ok(Math.hypot(wrap(r.x - q.x), wrap(r.y - q.y)) >= 36, "far apart"); });
    let nearest = Infinity;
    for (let y = 0; y < w.size - 1; y++) {
      for (let x = 0; x < w.size - 1; x++) {
        if (w.isSea(x, y)) continue;
        const dx = Math.max(r.x - x, 0, x - (r.x + RIG_W - 1)), dy = Math.max(r.y - y, 0, y - (r.y + RIG_H - 1));
        nearest = Math.min(nearest, Math.max(dx, dy));
      }
    }
    assert.ok(nearest >= 16 && nearest <= 24, `${nearest} tiles off land`);
    for (const p of w.ports) assert.ok(Math.hypot(p.x - r.x, p.y - r.y) >= 9, "clear of the ports");
  });
});

testMaps(SEEDS, "a rig marks its six tiles, still sea, and has a sprite on three", (w) => {
  const marked = w.rigTile.reduce((n, k) => n + (k >= 0 ? 1 : 0), 0);
  assert.equal(marked, w.rigs.length * RIG_W * RIG_H);
  for (const r of w.rigs) {
    let sprites = 0;
    for (let dy = 0; dy < RIG_H; dy++) {
      for (let dx = 0; dx < RIG_W; dx++) {
        assert.ok(w.isSea(r.x + dx, r.y + dy) && w.isRig(r.x + dx + (r.y + dy) * w.size));
        sprites += w.rigSprites(r.x + dx, r.y + dy).length;
      }
    }
    assert.equal(sprites, rigTiles(r).length);
    assert.equal(sprites, 3);
  }
});

test("ships keep off the oil rigs", () => {
  const w = newWorld(3), view = { ...shipMethods, ...linerMethods, world: w, updateMode() {} };
  view.attachShips();
  assert.ok(view.ships.length > 10);
  for (let f = 0; f < 20 * 600; f++) {
    view.updateShips(1 / 20);
    view.ships.forEach((k) => { assert.ok(!w.isRig(Math.floor(k.x / 16) + Math.floor(k.y / 16) * w.size), `a ship at ${k.x},${k.y}`); });
  }
});

test("each rig has a blinking beacon, four green helideck lights and a flare, inside its sprites", () => {
  const w = worldOf(3), lights = rigLights(w);
  assert.equal(lights.length, w.rigs.length * 8);
  assert.equal(lights.filter((l) => l.phase !== undefined).length, w.rigs.length);
  assert.equal(lights.filter((l) => l.steady).length, w.rigs.length * 4);
  assert.equal(lights.filter((l) => l.flame !== undefined).length, w.rigs.length * 3);
  for (const l of lights) {
    const [e] = w.rigSprites(l.tx, l.ty);
    assert.ok(l.u >= e[5] && l.u < e[5] + e[3] && l.v >= e[6] && l.v < e[6] + e[4]);
  }
});

test("a rig's reflection fades from one line across its three sprites, lowest at the front leg", () => {
  const w = worldOf(3), [r] = w.rigs, sea = new Map();
  rigTiles(r).forEach(([x, y]) => {
    const [e] = w.rigSprites(x, y), id = w.rigSpriteId(x, y);
    for (let col = 0; col < RIG_SPRITES[id][2]; col++) sea.set(e[5] + col, e[6] + rigWaterline(id, col));
  });
  const columns = [...sea.keys()].sort((a, b) => a - b), front = (r.y - r.x) * 32;
  columns.forEach((u, i) => {
    if (i) assert.ok(u === columns[i - 1] + 1 && Math.abs(sea.get(u) - sea.get(u - 1)) <= 1, "unbroken");
  });
  assert.equal(Math.max(...sea.values()), sea.get(front));
  /* It is level under the helideck, 27 pixels left of the front leg and beyond. */
  const deck = columns.filter((u) => u <= front - 27).map((u) => sea.get(u));
  assert.ok(deck.length > 30 && deck.every((v) => v === deck[0]), "level under the helideck");
});

test("the sea shader is told of every rig, and its legs stand at the waterline", () => {
  for (const w of SEEDS.map(worldOf)) {
    const told = rigUniform(w);
    assert.ok(w.rigs.length > 0 && w.rigs.length <= MOST_RIGS);
    for (let i = 0; i < MOST_RIGS; i++) {
      const r = w.rigs[i];
      assert.deepEqual([...told.slice(4 * i, 4 * i + 4)], r ? [r.x * 16, r.y * 16, 1, 0] : [0, 0, 0, 0]);
    }
  }
  /* The front leg, in the middle third of the rig (tile 1, 1; at 0 across). */
  const [x, y] = RIG_LEGS[3], s = RIG_SPRITES[2097], foot = rigWaterline(2097, -s[4]) + 32 + s[5];
  assert.equal(x, y, "straight ahead");
  assert.ok(Math.abs(x + y - foot) <= 2, `${x + y} down, the rig's foot ${foot}`);
});
