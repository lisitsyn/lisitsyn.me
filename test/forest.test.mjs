import assert from "node:assert/strict";
import { test } from "node:test";
import { DEAD, GROWN, KINDS, TILE_TREES, growForest, roomOf, stageOf } from "../assets/js/world/forest.js";
import { makeRandom } from "../assets/js/world/random.js";

const N = 128, SEEDS = [1, 2, 3, 4, 5, 6];
const grow = (seed, plantable = () => true, height = () => 2) => growForest(makeRandom(seed), N, plantable, height);
const forests = SEEDS.map((seed) => grow(seed));

/* Which of `trees` are within `far` tiles of one, 2 at most, but itself. */
function nearIn(trees) {
  const tiles = new Map(), key = (x, y) => Math.floor(x) + Math.floor(y) * 1000;
  for (const tree of trees) tiles.set(key(tree.x, tree.y), [...(tiles.get(key(tree.x, tree.y)) || []), tree]);
  return (tree, far) => {
    const out = [];
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) out.push(...(tiles.get(key(tree.x + i, tree.y + j)) || []));
    return out.filter((o) => o !== tree && Math.hypot(o.x - tree.x, o.y - tree.y) < far);
  };
}
const share = (list, test) => list.filter(test).length / list.length;

test("every tree has room: none closer to another than the mean of their rooms, and no tile overfull", () => {
  for (const trees of forests) {
    const near = nearIn(trees), tiles = {};
    for (const tree of trees) {
      for (const o of near(tree, 1)) assert.ok(Math.hypot(o.x - tree.x, o.y - tree.y) >= (roomOf(o) + roomOf(tree)) / 2 - 1e-9);
      const t = `${Math.floor(tree.x)},${Math.floor(tree.y)}`;
      tiles[t] = (tiles[t] || 0) + 1;
    }
    assert.ok(Math.max(...Object.values(tiles)) <= TILE_TREES);
  }
});

test("trees stand in woods, of about as many on every map, with some alone in the open", () => {
  for (const trees of forests) {
    const near = nearIn(trees), even = trees.length / (N * N) * Math.PI * 4;
    const around = trees.reduce((sum, tree) => sum + near(tree, 2).length, 0) / trees.length;
    assert.ok(around > 4 * even, `${around.toFixed(1)} trees round each, ${even.toFixed(1)} were they spread evenly`);
    const alone = share(trees, (tree) => !near(tree, 2).length);
    assert.ok(alone > 0.01 && alone < 0.2, `${alone} alone`);
    assert.ok(trees.length > 2000 && trees.length < 7000, `${trees.length} trees`);
  }
});

test("a tree's neighbours are often of its kind, and some kinds are common and others rare", () => {
  for (const trees of forests) {
    const near = nearIn(trees), count = KINDS.map((kind) => share(trees, (tree) => tree.kind === kind)).sort((a, b) => b - a);
    const own = trees.flatMap((tree) => near(tree, 1.5).map((o) => o.kind === tree.kind));
    const byChance = count.reduce((sum, v) => sum + v * v, 0);
    assert.ok(share(own, (v) => v) > 1.5 * byChance, "patches of a kind");
    assert.ok(count[0] > 3 * count[8], `the commonest ${count[0]}, the ninth ${count[8]}`);
  }
});

test("a forest has trees of every stage, most of them alive", () => {
  const trees = grow(3), of = (stage) => share(trees, (tree) => stageOf(tree) === stage);
  for (let stage = 0; stage <= DEAD; stage++) assert.ok(of(stage) > 0.01, `stage ${stage}`);
  assert.ok(of(DEAD) < 0.12, `${of(DEAD)} dead`);
  assert.ok(of(GROWN) > 0.2, `${of(GROWN)} grown`);
});

test("conifers take the high ground, broadleaves the low", () => {
  const conifers = [2, 3, 5, 9, 12, 13], high = grow(4, undefined, () => 7), low = grow(4, undefined, () => 1);
  const are = (trees) => share(trees, (tree) => conifers.includes(tree.kind));
  assert.ok(are(high) > 0.7 && are(low) < 0.3, `${are(high)} high up, ${are(low)} low down`);
});

test("trees grow only where they may, and none where nothing can", () => {
  for (const tree of grow(2, (x) => x < 40)) assert.ok(tree.x < 40);
  assert.deepEqual(grow(2, () => false), []);
});
