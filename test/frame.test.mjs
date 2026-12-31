import assert from "node:assert/strict";
import { test } from "node:test";
import { frameOf } from "../assets/js/render/frame.js";
import { twoSteps } from "../assets/js/render/keyframes.js";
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
  steps.forget();
  steps.at(0.75);
  assert.deepEqual(drawn.slice(5).map((d) => d[0]), [3, 0], "both again once forgotten");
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
