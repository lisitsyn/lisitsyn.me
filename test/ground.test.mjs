import assert from "node:assert/strict";
import { test } from "node:test";
import { Viewport } from "../assets/js/render/viewport.js";

const W = 400, H = 300;

/* A view of a map repeating every 160 world units, the ground drawn for
 * origin `from` or not at all (null), that notes the rectangles it draws. */
function view(from, to) {
  const drawn = [], moved = [];
  const v = Object.assign(Object.create(Viewport.prototype), {
    scale: 2, world: { size: 11 }, groundOrigin: from, groundDirty: true, origin: () => to, drawGroundIn: (...r) => { drawn.push(r); },
    ground: { width: W, height: H, getContext: () => ({ drawImage: (_, x, y) => { moved.push([x, y]); } }) },
  });
  v.drawGround();
  assert.equal(v.groundDirty, false);
  return { drawn, moved };
}

test("a scroll moves the ground and draws only the strips that come into view", () => {
  assert.deepEqual(view([10, 10], [15, 10]), { drawn: [[0, 0, 5, H]], moved: [[5, 0]] });
  assert.deepEqual(view([10, 10], [3, 14]), { drawn: [[W - 7, 0, 7, H], [0, 0, W, 4]], moved: [[-7, 4]] });
  assert.deepEqual(view([10, 10], [10, 10]), { drawn: [], moved: [] });
});

test("the camera jumping back a period, off the map's edge, is a small move too", () => {
  for (const [k, m] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1]]) {
    assert.deepEqual(view([0, 0], [(m - k) * 640 + 3, (k + m) * 320 - 2]).moved, [[3, -2]], `copy ${k}, ${m}`);
  }
});

test("the ground is drawn whole when it changed, or none of it stays in view", () => {
  assert.deepEqual(view(null, [10, 10]), { drawn: [[0, 0, W, H]], moved: [] });
  /* As far from every copy of the map as can be. */
  const v = view([0, 0], [640, 0]);
  assert.deepEqual(v, { drawn: [[0, 0, W, H]], moved: [] });
});
