import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasOf, picturedPose } from "../assets/js/render/posepictures.js";
import { Viewport } from "../assets/js/render/viewport.js";
import { SPRITE_FIELDS } from "../assets/js/world/tiles.js";
import { poseOf } from "../assets/js/vehicles/poses.js";

globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
globalThis.document ??= { createElement: () => ({ getContext() { return { putImageData: (image) => { this.image = image; } }; } }) };

const SIZE = 2;
function spriteOf(pose, x = 100, y = 100) {
  const [left, top, w, h] = pose.box, e = [null, 0, 0, w, h, x + left * SIZE, y + top * SIZE, w * SIZE, h * SIZE];
  e.pose = pose;
  return e;
}

test("vehicles turned nearly alike share a picture, whatever their boxes, and stay where they are", () => {
  for (const kind of ["road", "car", "train", "cyclist", "aircraft"]) {
    const seen = new Set();
    for (let i = -10; i <= 10; i++) {
      const pose = poseOf(kind, 0, Math.PI / 6 + i * 0.003), e = canvasOf(spriteOf(pose));
      seen.add(e[0]);
      assert.equal(e[3] * SIZE, e[7], "all of it, at its size");
      assert.ok(Math.abs(e[5] - 100 - pose.box[0] * SIZE) <= SIZE && Math.abs(e[6] - 100 - pose.box[1] * SIZE) <= SIZE, `${kind} moved`);
    }
    assert.equal(seen.size, 1, kind);
  }
});

test("a full turn, and pedals gone round many times, bring back the same picture", () => {
  const at = (turn, spin) => canvasOf(spriteOf(poseOf("cyclist", 0, turn, { spin })))[0];
  assert.equal(at(0.3, 1), at(0.3 + 2 * Math.PI, 1 + 40 * Math.PI));
  assert.equal(at(-0.001, 0), at(0.001, 2 * Math.PI - 0.001));
  assert.notEqual(at(0.3, 1), at(0.3, 1 + Math.PI));
});

test("a shared picture is the model's own at a whole step", () => {
  const pose = poseOf("car", 0, Math.PI / 4), e = canvasOf(spriteOf(pose));
  assert.deepEqual(e[0].image.data, picturedPose(pose).data);
});

test("what is in front of a vehicle is drawn again only inside its rectangle, the part that is there", () => {
  const drawn = [], ctx = { drawImage: (...a) => { drawn.push(a); } }, size = 16, cells = size * size;
  const sprite = [0, 40, 60, 30, 50, 5, 7], view = {
    scale: SIZE, atlases: ["atlas"], sprites: [...sprite, ...Array(SPRITE_FIELDS - sprite.length).fill(0)],
    world: { size }, parentStart: new Int32Array(cells), parentEnd: new Int32Array(cells), copyOrigin: () => [0, 0],
  };
  view.parentEnd[6 + 6 * size] = SPRITE_FIELDS;
  const occlude = (tx, ty, rect) => { drawn.length = 0; Viewport.prototype.drawOccluders.call(view, ctx, tx, ty, rect); return drawn; };
  assert.deepEqual(occlude(5, 5, [20, 24, 10, 12]), [["atlas", 45, 65, 5, 6, 20, 24, 10, 12]]);
  assert.deepEqual(occlude(5, 5, [0, 0, 400, 400]), [["atlas", 40, 60, 30, 50, 10, 14, 60, 100]], "all of it");
  assert.deepEqual(occlude(5, 5, [200, 200, 10, 10]), [], "beside it");
  assert.deepEqual(occlude(6, 6, [20, 24, 10, 12]), [], "on its own tile");
});
