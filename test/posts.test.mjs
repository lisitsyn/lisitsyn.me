import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { streetLamps, trackLamps } from "../assets/js/render/citylights.js";
import { POSTS, POST_CELLS, POST_NAMES, postPicture, postViewMethods, postsOf } from "../assets/js/render/posts.js";
import { ATLAS_RAIL } from "../assets/js/world/map.js";
import { CROSSING_LAMPS, SIGNAL_CELLS, STATION_CELLS } from "../assets/js/world/rails.js";
import { countDrawn, drawWhole, worldOf } from "./helpers.mjs";

const drawnAt = (kind, x, y) => {
  const [, , w, h, left, top] = POST_CELLS[kind], i = (y - top) * w + x - left;
  assert.ok(x >= left && y >= top && x < left + w && y < top + h);
  return [...postPicture(kind).data.slice(i * 4, i * 4 + 4)];
};

test("each post is whole in a cell of its own", () => {
  const taken = [...Object.values(SIGNAL_CELLS), ...Object.values(STATION_CELLS)];
  POST_CELLS.forEach(([x, y, w, h], kind) => {
    assert.ok(x % 64 === 0 && y % 48 === 0 && w <= 64 && h <= 48 && x + w <= 512 && y + h <= 336 && !taken.some((c) => c[0] === x && c[1] === y), `${kind}`);
    const { data } = postPicture(kind);
    for (let k = 0; k < w * h; k++) assert.ok(!data[k * 4 + 3] || (k % w && k % w < w - 1 && k >= w && k < w * (h - 1)), `${kind}: not cut off`);
  });
});

test("the lights are on the posts: a street lamp's in its lantern, a crossing's over its two lamps", () => {
  const w = worldOf(3);
  streetLamps(w).concat(trackLamps(w)).forEach(({ x, y, z }) => { assert.ok(drawnAt(0, 0, Math.round(w.pixelZ(x, y) - z))[0] > 150, `the lantern's glass at ${x},${y}`); });
  /* A railway line's lights only the middle of that glass, two pixels high. */
  for (const [x, y, lit] of [[0, 0, 1], [1, 0, 1], [2, 0, 1], [1, 1, 1], [-1, 0, 0], [3, 0, 0], [1, 2, 0], [1, -1, 0]]) assert.equal(drawnAt(0, x, y - 12)[0] > 150, !!lit, `${x},${y}`);
  CROSSING_LAMPS.forEach((lamps, axis) => lamps.forEach(([x, y]) => {
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const [r, g, b, a] = drawnAt(1 + axis, x + i, y + j);
      assert.ok(a && r > 60 && g < 30 && b < 30, `axis ${axis}, ${x + i},${y + j}: ${r},${g},${b}`);
    }
  }));
});

test("a post stands under every lamp of the streets and lines, and on the four corners of each crossing", () => {
  const w = worldOf(3), posts = postsOf(w), lamps = streetLamps(w).concat(trackLamps(w));
  assert.equal(posts.filter((p) => p.kind === 0).length, lamps.length);
  const crossings = [...w.road.keys()].filter((t) => w.rail[t] && w.road[t]);
  assert.ok(crossings.length > 0);
  assert.equal(posts.filter((p) => p.kind).length, 4 * crossings.length);
  /* Off the roads and the tracks, between 5 and 11 across a tile. */
  posts.filter((p) => p.kind).forEach(({ x, y }) => { [x % 16, y % 16].forEach((v) => { assert.ok(v < 5 || v > 11, `${x},${y}`); }); });
});

test("a press finds a post, and its window shows it whole", () => {
  const w = worldOf(3), world = Object.assign(Object.create(w), { houseSprites: () => [] }), posts = postsOf(w), atlases = [];
  atlases[ATLAS_RAIL] = {};
  [0, 1, 2].forEach((kind) => {
    const post = posts.find((p) => p.kind === kind), at = [(post.y - post.x) * 2, post.x + post.y - post.z];
    const view = Object.assign(Object.create(postViewMethods), { world, posts, atlases, scale: 1, canvas: { width: 100, height: 100 }, originAt: () => [50 - at[0], 50 - at[1]], originAtScreen: () => [0, 0] });
    assert.deepEqual(view.postAt(50, 45), { kind: "post", type: kind });
    assert.equal(view.postAt(5, 95), null);
    assert.ok(POST_NAMES[kind]);
    for (let i = 0; i < 4; i++) assert.ok(countDrawn(drawWhole(POSTS, kind, i * Math.PI / 4, i * Math.PI / 6, zoomOf("post", kind), 80, 60)) > 40);
  });
});
