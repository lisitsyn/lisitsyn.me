import assert from "node:assert/strict";
import { test } from "node:test";
import { drawsInSoftware } from "../assets/js/render/software.js";
import { SLOW_FRAMES, SLOW_FRAME_MS, waterMethods } from "../assets/js/render/water.js";
import { gpuWaterMethods } from "../assets/js/render/watergpu.js";

/* A context whose renderer is `name`, told by the debug extension or without it. */
function context(name, extension) {
  return {
    RENDERER: 1,
    getExtension: () => extension ? { UNMASKED_RENDERER_WEBGL: 2 } : null,
    getParameter: (what) => what === (extension ? 2 : 1) ? name : "WebKit WebGL",
  };
}

test("software renderers are told from GPUs", () => {
  for (const extension of [true, false]) {
    for (const name of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)", "llvmpipe (LLVM 15.0.7, 256 bits)",
      "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)", "Apple Software Renderer"]) assert.equal(drawsInSoftware(context(name, extension)), true, name);
    for (const name of ["ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)", "Apple GPU", "Adreno (TM) 610", "Mali-G57",
      "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)", "Mesa Intel(R) UHD Graphics 620 (KBL GT2)"]) assert.equal(drawsInSoftware(context(name, extension)), false, name);
  }
});

function view() {
  const removed = [], canvas = (name) => ({ remove() { removed.push(name); }, classList: { toggle() {}, contains: () => true }, style: {} });
  return {
    ...waterMethods, ...gpuWaterMethods, removed, setRollAmount() {}, resize() {}, dropZoom() {}, updateMode() {},
    water: { shader: { canvas: canvas("ground") }, clouds: { canvas: canvas("clouds") }, planes: { canvas: canvas("aircraft") } },
    gpuWater: { active: true, canvas: canvas("gpu ground"), clouds: canvas("gpu clouds"), planes: canvas("gpu aircraft") },
  };
}

test("frames that stay very slow give the GPU up, both renderers and all their canvases", () => {
  const v = view();
  for (let i = 1; i < SLOW_FRAMES; i++) v.noteFrame(SLOW_FRAME_MS + 1);
  assert.ok(v.water, "not before");
  v.noteFrame(SLOW_FRAME_MS + 1);
  assert.equal(v.water, null);
  assert.equal(v.gpuWater, null);
  assert.deepEqual(v.removed.sort(), ["aircraft", "clouds", "gpu aircraft", "gpu clouds", "gpu ground", "ground"]);
  v.noteFrame(SLOW_FRAME_MS + 1);
});

test("a hitch, however long, or an idle map's slower frames do not", () => {
  const v = view();
  for (let i = 0; i < 10 * SLOW_FRAMES; i++) v.noteFrame(i % SLOW_FRAMES ? 5000 : 1000 / 30);
  for (let i = 0; i < 10 * SLOW_FRAMES; i++) v.noteFrame(1000 / 30);
  assert.ok(v.water);
});
