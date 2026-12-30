import assert from "node:assert/strict";
import { test } from "node:test";
import { edgeCorners, edgesOf } from "../assets/js/render/meshes.js";
import { drawModel, setWireframe } from "../assets/js/render/model.js";

/* A square facing the viewer, 40 pixels a side. */
const SQUARE = { middle: 0, light: [0, 0, 1], materials: [[[[200, 100, 0]], 0, 0, 0, 0]], models: [[[0, -10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10]]] };
function pixels() {
  const out = { width: 60, height: 60, data: new Uint8ClampedArray(60 * 60 * 4) };
  drawModel(out, SQUARE, 0, 0, 0, 2);
  return (x, y) => [...out.data.slice((y * 60 + x) * 4, (y * 60 + x) * 4 + 4)];
}

test("a wireframe has its faces' edges bright, dark between them, and nothing more than the model", () => {
  const plain = pixels();
  setWireframe(true);
  try {
    const wire = pixels();
    assert.deepEqual(plain(30, 30), [200, 100, 0, 255]);
    assert.deepEqual(wire(30, 30), [56, 28, 0, 255]);
    assert.deepEqual(wire(10, 30), [219, 154, 89, 255]);
    assert.deepEqual(wire(5, 30), [0, 0, 0, 0]);
  } finally {
    setWireframe(false);
  }
  assert.deepEqual(pixels()(30, 30), plain(30, 30));
});

test("a vehicle's wireframe has the edges its surface turns or ends at, once, and no diagonals", () => {
  /* The top of a box, in two halves, and one side of it. */
  const left = { points: [[0, 0, 5], [5, 0, 5], [5, 5, 5], [0, 5, 5]] }, right = { points: [[5, 0, 5], [10, 0, 5], [10, 5, 5], [5, 5, 5]] };
  const side = { points: [[0, 0, 0], [5, 0, 0], [5, 0, 5], [0, 0, 5]] }, drawn = edgesOf([left, right, side]);
  assert.deepEqual([0, 1, 2, 3].map((i) => drawn(left, i)), [true, false, true, true], "but where the halves meet");
  assert.deepEqual([0, 1, 2, 3].map((i) => drawn(side, i)), [true, true, false, true], "but the one the top has");
  assert.deepEqual(edgeCorners(left, 2, drawn), [[1, 1, 0], [1, 1, 0], [1, 1, 1]], "first triangle: the side from corner 0 to 1");
  assert.deepEqual(edgeCorners(left, 3, drawn), [[1, 0, 1], [0, 1, 1], [0, 0, 1]], "second: from 2 to 3 and from 3 to 0");
});
