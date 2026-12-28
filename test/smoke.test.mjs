import assert from "node:assert/strict";
import { test } from "node:test";
import { plume, smokeMethods, smokingMouths } from "../assets/js/render/smoke.js";
import { PUFF_FIELDS } from "../assets/js/render/shaders/smoke.js";
import { EFFECT_SMOKE, setOn } from "../assets/js/page/settings.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { REFINERY_TILE, refineryPart } from "../assets/js/world/refineries.js";
import { World } from "../assets/js/world/world.js";

const world = new World(3, TOWN_DATA), mouths = smokingMouths(world), STILL = [0, 0];

/* The puffs of `mouth` at `seconds`, from (0, 0) at 1x, oldest first. */
function puffs(mouth, seconds, wind = STILL) {
  const data = new Float32Array(100 * PUFF_FIELDS), n = plume(mouth, seconds, wind, 0, 0, 1, data, 0);
  return Array.from({ length: n }, (_, i) => {
    const [x, y, r, seen, white, own] = data.subarray(i * PUFF_FIELDS, (i + 1) * PUFF_FIELDS);
    return { x, y, r, seen, white, own };
  });
}

test("each factory building smokes from one to three chimneys, every cooling tower and stack of the power stations, and the refineries' flares", () => {
  const byTile = new Map();
  mouths.forEach((m) => { const t = (m.x - 8) / 16 + (m.y - 8) / 16 * world.size; byTile.set(t, (byTile.get(t) || 0) + 1); });
  let checked = 0;
  world.factoryTile.forEach((k, t) => {
    const n = byTile.get(t) || 0;
    if (k >= REFINERY_TILE) assert.equal(n, refineryPart(k) === 2 ? 1 : 0, "a refinery's flare");
    else if (k >= 16) assert.equal(n, k - 16 < 2 ? 1 : 0, `power station tile ${k - 16}`);
    else if (k >= 0 && k % 4 === 0) assert.ok(n >= 1 && n <= 3, `${n} on a factory building`);
    else assert.equal(n, 0);
    checked += n;
  });
  assert.equal(checked, mouths.length);
  assert.ok(mouths.length > 20);
});

test("puffs start at the mouth unseen, rise, spread and fade to nothing, so none pops in or out", () => {
  for (const m of mouths.slice(0, 40)) {
    const all = puffs(m, 1234.5), old = all[0], young = all[all.length - 1];
    assert.ok(Math.hypot(young.x, young.y) < 16 && young.r < old.r, "young ones small, by the mouth");
    assert.ok(old.y < -25 && old.seen < 0.08, `old ones high and thin, ${old.y.toFixed(1)}, ${old.seen.toFixed(3)}`);
    all.forEach((p) => { assert.ok(p.seen >= 0 && p.seen <= 1 && p.r > 0 && p.y <= 0.01); });
  }
});

test("a plume moves smoothly from frame to frame, and leans the way the wind blows", () => {
  for (const m of mouths.slice(0, 20)) {
    for (let t = 50; t < 52; t += 1 / 60) {
      const next = new Map(puffs(m, t + 1 / 60, [3, -2]).map((p) => [p.own, p]));
      puffs(m, t, [3, -2]).forEach((p) => {
        const q = next.get(p.own);
        if (!q) assert.ok(p.seen < 0.01, "gone only once faded");
        else assert.ok(Math.hypot(q.x - p.x, q.y - p.y) < 1, "under a sprite pixel a frame");
      });
    }
    const [calm] = puffs(m, 60), [east] = puffs(m, 60, [-3, 3]), [west] = puffs(m, 60, [3, -3]);
    assert.ok(east.x > calm.x + 20 && west.x < calm.x - 20, "y - x is to the right on the screen");
  }
});

test("only plumes in view are drawn, and none with smoke turned off or no GPU", () => {
  const m = mouths[0], view = {
    ...smokeMethods, flamesInView: () => [], world, scale: 2, canvas: { width: 800, height: 600 }, water: { ms: 60000 },
    period: () => (world.size - 1) * 16, originAtScreen: () => [400 - m.u * 2, 300 - m.v * 2],
  };
  const all = view.smokePuffs();
  assert.ok(all.count > 0 && all.data.length >= all.count * PUFF_FIELDS);
  assert.ok(all.count < mouths.length * 10, "not those out of view");
  assert.equal(view.smokePuffs.call({ ...view, originAtScreen: () => [-1e6, 0] }), null);
  assert.equal(view.smokePuffs.call({ ...view, water: null }), null);
  setOn(EFFECT_SMOKE, false);
  assert.equal(view.smokePuffs(), null);
  setOn(EFFECT_SMOKE, true);
});

test("every refinery's flame burns on its pipe, over the smoke, leaning with the wind, with the smoke turned off too", async () => {
  const { flamePuff, flareMethods, flares } = await import("../assets/js/render/flares.js");
  const seen = flares(world), f = seen[0], view = {
    ...smokeMethods, ...flareMethods, world, scale: 2, canvas: { width: 800, height: 600 }, water: { ms: 60000 },
    period: () => (world.size - 1) * 16, originAtScreen: () => [400 - f.u * 2, 300 - f.v * 2],
  };
  const { FLAME_FOOT } = await import("../assets/js/render/shaders/smoke.js");
  assert.ok(seen.length > 0);
  const flames = (puffed) => Array.from({ length: puffed.count }, (_, i) => Array.from(puffed.data.subarray(i * PUFF_FIELDS, (i + 1) * PUFF_FIELDS))).map((p, i) => [p, i]).filter(([p]) => p[4] < 0);
  const both = view.smokePuffs(), burning = flames(both);
  assert.ok(burning.length > 0 && burning.length < both.count);
  burning.forEach(([, i]) => { assert.ok(i >= both.count - burning.length, "over the smoke"); });
  /* The pipe's top is 11.5, 25 sprite pixels into the flame's sprite, at (400, 300). */
  const [x, y, r] = burning[0][0];
  assert.ok(Math.abs(x - 423) < 0.01 && Math.abs(y + FLAME_FOOT * r - 350) < 0.01, `foot at ${x}, ${y + FLAME_FOOT * r}`);
  setOn(EFFECT_SMOKE, false);
  try {
    assert.equal(view.smokePuffs().count, burning.length);
  } finally {
    setOn(EFFECT_SMOKE, true);
  }
  const lean = (wind) => { const d = new Float32Array(PUFF_FIELDS); flamePuff(f, 10, wind, 0, 0, 1, d, 0); return d[4]; };
  assert.ok(lean([3, -3]) < lean([0, 0]) && lean([0, 0]) < lean([-3, 3]) && lean([-500, 500]) < -2, "y - x is to the right on the screen");
});
