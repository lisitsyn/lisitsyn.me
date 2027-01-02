import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { program, programs } from "../assets/js/render/gl.js";
import { attachHdrPortrait } from "../assets/js/render/portrait.js";
import { Viewport } from "../assets/js/render/viewport.js";

afterEach(() => { delete globalThis.window; delete globalThis.document; });

/* A view that draws with WebGL, all of it stubbed. */
function viewOf(told) {
  const canvas = { remove() {} };
  return Object.assign(Object.create(Viewport.prototype), {
    water: { shader: { canvas, lost: false }, clouds: null, planes: null }, gaveUp: [], onGraphicsLost: () => { told.push("lost"); },
    dropGpuWater() {}, dropZoom() {}, setRollAmount() {}, resize() {}, updateMode() {},
  });
}

test("when WebGL's context is lost the page is told, once, and the map drawn without it", () => {
  const told = [], view = viewOf(told);
  view.water.shader.lost = true;
  assert.equal(view.drawWater([]), false);
  assert.equal(view.water, null);
  assert.equal(view.drawWater([]), false);
  view.loseGraphics();
  assert.deepEqual(told, ["lost"]);
});

test("a GPU given up as too slow has not failed", () => {
  const told = [], view = viewOf(told);
  view.dropWater("too slow");
  assert.deepEqual(told, []);
});

test("dropping the HDR portrait is safe with none, and before it is drawn", () => {
  attachHdrPortrait(null)();
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  const img = { hidden: false };
  attachHdrPortrait(img)();
  assert.equal(img.hidden, false);
});

test("a lost WebGL context makes no programs, rather than throw", () => {
  const none = () => null, gl = { createProgram: none, createShader: none, getExtension: none, shaderSource(s) { if (!s) throw new TypeError("no shader"); }, attachShader(p) { if (!p) throw new TypeError("no program"); } };
  assert.equal(program(gl, ""), null);
  assert.equal(programs(gl, { sea: [""] }), null);
  assert.equal(program({ ...gl, createProgram: () => ({}) }, ""), null);
});
