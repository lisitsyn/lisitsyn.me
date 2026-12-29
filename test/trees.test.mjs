import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { TREES, TREE_NAMES, TREE_ROWS, treeAtlas, treePicture } from "../assets/js/render/treepictures.js";
import { treeCanvas, treeViewMethods } from "../assets/js/render/trees.js";
import { DEAD, GROWN, KINDS } from "../assets/js/world/forest.js";
import { TREE_CELL, TREE_STAGES, TREE_TURNS, greenGrowth } from "../assets/js/world/trees.js";
import { checkModels, countDrawn, drawWhole, worldOf } from "./helpers.mjs";

const [W, H, LEFT, TOP] = TREE_CELL;

/* Each picture on the map, as [picture, kind, stage, turn]. */
const pictures = TREE_ROWS.flatMap((kind) => Array.from({ length: TREE_STAGES * TREE_TURNS }, (_, i) => [kind, i % TREE_STAGES, Math.floor(i / TREE_STAGES)]))
  .filter(([kind, stage]) => greenGrowth(kind, stage) === stage).map((at) => [treePicture(...at), ...at]);

/* The share of a picture's pixels that `is` true for their red, green and blue. */
function shareOf(picture, is) {
  let n = 0;
  for (let i = 0; i < picture.data.length; i += 4) if (picture.data[i + 3] && is(...picture.data.subarray(i, i + 3))) n++;
  return n / countDrawn(picture);
}

test("there is a low-poly tree of every kind that grows", () => {
  assert.deepEqual([...TREE_ROWS].sort((a, b) => a - b), KINDS);
  checkModels(TREES, 20, 2400, "tree");
  assert.equal(TREE_NAMES.length, TREES.models.length);
});

test("each tree is whole in its cell, its foot where it stands", () => {
  for (const [picture, ...at] of pictures) {
    assert.equal(countDrawn(treePicture(...at, [W + 40, H + 40, LEFT - 20, TOP - 20])), countDrawn(picture), `${at}: cut off`);
    let lowest = 0;
    for (let k = 0; k < W * H; k++) if (picture.data[k * 4 + 3]) lowest = Math.floor(k / W);
    assert.ok(lowest + TOP >= 0 && lowest + TOP <= 6, `${at}: its foot is ${lowest + TOP} down`);
  }
});

test("no tree is drawn yellow or orange", () => {
  for (const [picture, ...at] of pictures) {
    const yellow = shareOf(picture, (r, g, b) => r > 150 && g > 90 && b < 70);
    assert.ok(yellow < 0.05, `${at}: ${yellow}`);
  }
});

test("a tree grows till it is grown, then thins, and shows different sides as it is turned", () => {
  for (const kind of TREE_ROWS) {
    const drawn = Array.from({ length: TREE_STAGES }, (_, stage) => countDrawn(treePicture(kind, stage, 0)));
    for (let stage = 1; stage <= GROWN; stage++) assert.ok(drawn[stage] > drawn[stage - 1], `${kind} at ${stage}: ${drawn}`);
    assert.ok(drawn[DEAD] < drawn[GROWN], `${kind} dead: ${drawn}`);
    assert.notDeepEqual(treePicture(kind, GROWN, 0).data, treePicture(kind, GROWN, 1).data);
  }
});

test("the leaves stay the same as the tree turns: a full turn draws it again", () => {
  assert.deepEqual(treePicture(1, GROWN, TREE_TURNS).data, treePicture(1, GROWN, 0).data);
});

test("a forest has trees of many kinds turned every way, at stages that are drawn", () => {
  const w = worldOf(3), kinds = new Set(), turns = new Array(TREE_TURNS).fill(0);
  for (let y = 0; y < w.size - 1; y++) {
    for (let x = 0; x < w.size - 1; x++) {
      const [slope, z] = w.slope(x, y);
      for (const [, sx, sy] of w.treeSprites(x, y, slope, z)) {
        const kind = sy / H, stage = sx / W % TREE_STAGES;
        assert.ok(TREE_ROWS.includes(kind) && greenGrowth(kind, stage) === stage, `kind ${kind} at stage ${stage}, on ${x},${y}`);
        kinds.add(kind);
        turns[Math.floor(sx / W / TREE_STAGES)]++;
      }
    }
  }
  const trees = turns.reduce((a, b) => a + b);
  assert.ok(trees > 1000 && kinds.size >= 12, `${trees} trees of ${kinds.size} kinds`);
  turns.forEach((n) => { assert.ok(n > trees / TREE_TURNS / 2, `${turns}`); });
});

test("a press finds the tree there, and it stays in its window whichever way it is turned", () => {
  const w = worldOf(3), world = Object.assign(Object.create(w), { houseSprites: () => [] });
  let pressed = 0;
  for (let t = 0; t < w.size * w.size && pressed < 200; t += 3) {
    const x = t % w.size, y = (t - x) / w.size;
    if (!w.treeCount[t] || !w.isInner(x, y)) continue;
    const [slope, z] = w.slope(x, y), e = w.treeSprites(x, y, slope, z).pop();
    /* Its trunk's foot, the camera over the tile. */
    const view = Object.assign(Object.create(treeViewMethods), { world, scale: 1, canvas: { width: 0, height: 0 }, cu: (y - x) * 32, cv: (x + y) * 16, originAtScreen: () => [-(y - x) * 32, -(x + y) * 16] });
    const hit = view.treeAt(e[5] - LEFT + 0.5 - view.cu, e[6] - TOP + 3.5 - view.cv);
    assert.ok(hit && hit.kind === "tree" && TREE_NAMES[hit.type], `the tree on ${x},${y}`);
    pressed++;
  }
  assert.equal(pressed, 200);
  TREE_ROWS.forEach((_, k) => {
    for (let i = 0; i < 4; i++) drawWhole(TREES, k * TREE_STAGES + GROWN, i * Math.PI / 4, i * Math.PI / 6, zoomOf("tree", k * TREE_STAGES + GROWN), 160, 120);
  });
});

test("the worker answers with the atlas the page would draw, and the page draws it without one", async () => {
  const own = await treeAtlas();
  const [kind, stage, turn] = [2, GROWN, 1], left = (turn * TREE_STAGES + stage) * W, picture = treePicture(kind, stage, turn).data;
  for (let y = 0; y < H; y++) {
    const at = ((kind * H + y) * own.width + left) * 4;
    assert.deepEqual(own.data.subarray(at, at + W * 4), picture.subarray(y * W * 4, (y + 1) * W * 4), `row ${y} of its cell`);
  }
  const answer = new Promise((resolve) => { globalThis.self = { postMessage: (atlas) => { resolve(atlas); } }; });
  await import("../assets/js/render/treeworker.js");
  assert.deepEqual(await answer, own);
  delete globalThis.self;

  let put = null;
  globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: (img) => { put = img; } }) }) };
  for (const made of [Promise.resolve(own), Promise.resolve(null), null, new Promise(() => {})]) {
    put = null;
    const canvas = await treeCanvas(made, 0);
    assert.deepEqual([canvas.width, canvas.height], [own.width, own.height]);
    assert.deepEqual(put.data, own.data);
  }
  delete globalThis.document;
});
