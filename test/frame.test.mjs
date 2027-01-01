import assert from "node:assert/strict";
import { test } from "node:test";
import { frameOf, groundToDraw, shadowGrid } from "../assets/js/render/frame.js";
import { stepsAhead, twoSteps } from "../assets/js/render/keyframes.js";
import { program } from "../assets/js/render/gl.js";

const SEEN = { width: 1000, height: 600, origin: [-3210, 455], scale: 2, seconds: 5, sky: {}, roll: null };

test("two steps are held at a time, drawing only the new one as time goes on, and round the loop", () => {
  const drawn = [], steps = twoSteps(4, (step, slot, more) => { drawn.push([step, slot, more]); });
  assert.deepEqual(steps.at(0.125, "a"), { now: 0, next: 1, blend: 0.5 });
  steps.at(0.2, "b");
  assert.deepEqual(drawn, [[0, 0, "a"], [1, 1, "a"]]);
  assert.deepEqual(steps.at(0.25, "c"), { now: 1, next: 0, blend: 0 });
  steps.at(0.5);
  steps.at(0.75);
  assert.deepEqual(drawn.slice(2).map((d) => d[0]), [2, 3, 0]);
});

test("steps drawn ahead come a few parts at a time, whole by when they are needed, and at once after a jump", () => {
  const log = [], steps = stepsAhead(6, 4, (step, from, to, more) => { log.push([step, from, to, more]); }, (slot, more) => { log.push(["keep", slot, more]); });
  const since = () => log.splice(0);
  steps.each(() => { assert.fail("nothing is held yet"); });
  assert.deepEqual(steps.at(0, "a"), { now: 0, next: 1, blend: 0 });
  assert.deepEqual(since(), [[0, 0, 4, "a"], ["keep", 0, "a"], [1, 0, 4, "a"], ["keep", 1, "a"]]);
  steps.at(0.3 / 6, "b");
  steps.at(0.4 / 6, "b");
  steps.at(0.6 / 6, "b");
  assert.deepEqual(since(), [[2, 0, 2, "b"], [2, 2, 3, "b"]], "nothing for a frame with no part due");
  assert.deepEqual(steps.at(1 / 6, "c"), { now: 1, next: 0, blend: 0 });
  assert.deepEqual(since(), [[2, 3, 4, "c"], ["keep", 0, "c"]], "only what is left of it");
  steps.at(4.5 / 6, "d");
  assert.deepEqual(since(), [[4, 0, 4, "d"], ["keep", 0, "d"], [5, 0, 4, "d"], ["keep", 1, "d"], [0, 0, 2, "d"]], "and ahead round the loop");
  const held = [];
  steps.each((slot) => { held.push(slot); });
  assert.deepEqual(held.sort(), [0, 1]);
});

test("the ground is drawn anew only once the camera has gone some way", () => {
  const { key, low } = frameOf(SEEN);
  assert.equal(frameOf({ ...SEEN, origin: [-3215, 460] }).key, key);
  assert.notEqual(frameOf({ ...SEEN, origin: [-3210 - 600, 455] }).key, key);
  assert.ok(low.w * 2 > SEEN.width && low.h * 2 > SEEN.height, "and reaches beyond the canvas");
});

test("the sky's values are only for what is in it", () => {
  const empty = frameOf(SEEN).values, trails = { count: 2, data: new Float32Array(8) };
  assert.equal(empty.uTrailCount, 0);
  assert.ok(!("uTrails" in empty));
  const { values } = frameOf({ ...SEEN, sky: { trails } });
  assert.deepEqual([values.uTrailCount, values.uTrails], [2, trails.data]);
});

test("a WebGL program takes the values it uses, its own before the frame's", () => {
  const set = [], uniforms = [["uSize", "FLOAT_VEC2"], ["uOn", "BOOL"], ["uTiles[0]", "SAMPLER_2D"], ["uScale", "FLOAT"], ["uMissing", "FLOAT"]];
  const gl = new Proxy({}, {
    get: (_, k) => (k === "getProgramParameter" ? (_p, what) => (what === "ACTIVE_UNIFORMS" ? uniforms.length : true)
      : k === "getActiveUniform" ? (_p, i) => ({ name: uniforms[i][0], type: uniforms[i][1] })
        : k === "getUniformLocation" ? (_p, name) => name
          : k.startsWith("uniform") ? (at, v) => { set.push([k, at, v]); }
            : /^[A-Z]/.test(k) ? k : () => ({})),
  });
  program(gl, "").give({ uSize: [3, 4], uOn: true, uScale: 5, uOther: 1 }, { uScale: 0, uTiles: [1, 2] });
  assert.deepEqual(set, [["uniform2fv", "uSize", [3, 4]], ["uniform1i", "uOn", true], ["uniform1iv", "uTiles[0]", [1, 2]], ["uniform1f", "uScale", 0]]);
});

test("the clouds' shadow covers the canvas, its pixels staying put on the map as it is dragged", () => {
  const size = [500, 301];
  for (const at of [[0, 0], [-1605, 227.5], [37, -4001], [3.5, 8]]) {
    const { size: cells, grid: [left, top, cell] } = shadowGrid(size, at);
    [[left, 0], [top, 1]].forEach(([start, i]) => {
      assert.equal(Math.abs(start % cell), 0, "on the same grid wherever the map is");
      assert.ok(start + at[i] <= -2 * cell, "from before the canvas");
      assert.ok(start + at[i] + cells[i] * cell >= size[i] + 2 * cell, "to beyond it");
    });
    assert.deepEqual(cells, shadowGrid(size, [0, 0]).size, "as many of them wherever it is");
  }
});

test("a drag moves the ground along and draws only what comes into it, and where its old edge could not see beyond", () => {
  const at = (x, y, more) => frameOf({ ...SEEN, origin: [x, y], ...more }), was = at(0, 0), { w, h } = was.low;
  for (const [axis, by] of [[0, 128], [0, -128], [1, 128], [1, -256]]) {
    const to = at(axis ? 0 : -2 * by, axis ? -2 * by : 0), { kept, fresh, around, beyond } = groundToDraw(was, to), size = [w, h];
    assert.equal(to.low.anchor[axis] - was.low.anchor[axis], by);
    assert.equal(kept.from[axis] - kept.to[axis], by, "a pixel stays on its place of the map");
    assert.equal(kept.size[axis], size[axis] - Math.abs(by));
    /* Every pixel is drawn, or kept from a place 32 or more inside the old edge it came from. */
    for (let p = 0; p < size[axis]; p++) {
      const old = p + by, drawn = p >= fresh[axis] && p < fresh[axis] + fresh[2 + axis];
      assert.ok(drawn || (by > 0 ? old < size[axis] - 32 : old >= 32), `${axis} ${by} ${p}`);
    }
    assert.equal(fresh[3 - axis], size[1 - axis], "right across the other way");
    for (const [inner, outer] of [[fresh, around], [around, beyond]]) {
      assert.ok(outer[axis] === Math.max(inner[axis] - 32, 0) && outer[axis] + outer[2 + axis] === Math.min(inner[axis] + inner[2 + axis] + 32, size[axis]));
    }
  }
});

test("the whole ground is drawn the first time, after a jump or a move both ways, and when it looks different", () => {
  const at = (x, y, more) => frameOf({ ...SEEN, origin: [x, y], ...more }), was = at(0, 0), whole = [0, 0, was.low.w, was.low.h];
  for (const [from, to] of [[null, was], [was, at(-2000, 0)], [was, at(-256, -256)], [was, at(-256, 0, { scale: 1 })], [was, at(-256, 0, { width: 1002 })]]) {
    const { kept, fresh, around, beyond } = groundToDraw(from, to);
    assert.equal(kept, null);
    assert.deepEqual([fresh, around, beyond], [0, 0, 0].map(() => [0, 0, to.low.w, to.low.h]));
  }
  assert.deepEqual(groundToDraw(null, was).fresh, whole);
});
