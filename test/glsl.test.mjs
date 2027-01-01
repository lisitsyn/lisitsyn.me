import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_SETUP } from "../assets/js/render/clouds.js";
import { translate } from "../assets/js/render/glsl.js";
import { mipLevels } from "../assets/js/render/gpu.js";
import { MESH_NAMES } from "../assets/js/render/meshes.js";
import { CLOUDS_GLSL } from "../assets/js/render/shaders/clouds.js";
import { SMOOTH_VEHICLE_SHADER } from "../assets/js/render/shaders/land.js";
import { MESH_SHADER, MESH_VERTEX_SHADER } from "../assets/js/render/shaders/meshes.js";
import { PLANE_VERTEX_SHADER, VEHICLE_VERTEX_SHADER } from "../assets/js/render/shaders/vehicles.js";
import { WATER_GLSL } from "../assets/js/render/water.js";

const vehicleAttributes = { attributes: ["aPos", "aFrom", "aTo", "aMeta"] };

test("the shaders the WebGPU renderer draws with translate to WGSL", () => {
  const G = WATER_GLSL;
  const pairs = [
    ["sea", G.sea], ["composite", G.composite], ["upscale", G.upscale, null, { flipY: true }], ["grass", G.grass], ["shade", G.shade], ["hints", G.hints], ["cloud shadow", CLOUDS_GLSL.shadow],
    ["vehicle", G.vehicle, G.vehicleVertex, vehicleAttributes], ["reflection", G.reflection, G.vehicleVertex, vehicleAttributes],
    ["window glow along rows", G.glowRows], ["and columns", G.glowColumns], ["wakes", G.wake, G.wakeVertex, vehicleAttributes],
    ["aircraft", G.aircraft, G.vehicleVertex, vehicleAttributes],
    ["smooth vehicles", G.smoothVehicle, G.vehicleVertex, { ...vehicleAttributes, flipY: true }],
    ["approach chart", G.chart, null, { flipY: true }],
    ["meshes", MESH_SHADER, MESH_VERTEX_SHADER, { attributes: MESH_NAMES }],
    ["smoke", G.puff, G.puffVertex, { attributes: ["aPos", "aPuff", "aLook"] }],
    ["sea lanes", G.dots, G.dotsVertex, { attributes: ["aPos", "aDot"] }],
    ["cloud shapes", CLOUDS_GLSL.shape], ["cloud light", CLOUDS_GLSL.light], ["clouds", CLOUDS_GLSL.draw, null, { flipY: true }],
  ];
  for (const [name, fragment, vertex, options] of pairs) {
    const info = translate(fragment, vertex || null, options || {});
    assert.ok(info.code.includes("fn fs_main"), `${name} has a fragment entry`);
  }
});

test("the smooth vehicles' shader reads the textures and uniforms the renderers give it", () => {
  const info = translate(SMOOTH_VEHICLE_SHADER, VEHICLE_VERTEX_SHADER, { ...vehicleAttributes, flipY: true });
  const textures = info.textures.map((t) => t.name).sort();
  assert.deepEqual(textures, ["uHeight", "uOrder", "uRail", "uShade", "uShadow", "uVehicleLayer", "uVehicles"]);
  for (const u of ["uSize", "uLowGrid", "uSeaScale", "uOrigin", "uPeriod", "uRollOrder", "uShadowGrid", "uShadowsOn", "uEffects", "uP3", "uHdrBoost", "zTargetHeight"]) {
    assert.ok(info.uniforms[u], `uniform ${u}`);
  }
  assert.ok(PLANE_VERTEX_SHADER.includes("-clip.y"), "WebGL's vertex shader turns it the right way up");
});

test("a uniform array sized by an int constant stays an array, as the shaders that use the headlights need", () => {
  const fragment = `#version 300 es
precision highp float;
const int COUNT = 64;
uniform vec4 uLights[COUNT];
uniform int uCount;
out vec4 fragColor;
void main() {
  vec4 sum = vec4(0.0);
  for (int k = 0; k < uCount; k++) { vec4 h = uLights[k]; sum += h; }
  fragColor = sum;
}`;
  const info = translate(fragment, null, {});
  assert.match(info.code, /z_uLights: array<vec4f, 64>/);
  assert.equal(info.uniforms.uLights.type.a, 64);
  assert.ok(info.uniforms.uCount.offset >= 64 * 16, "the array's room kept, after it");
  for (const name of ["composite", "smoothVehicle"]) {
    assert.match(translate(WATER_GLSL[name], name === "smoothVehicle" ? WATER_GLSL.vehicleVertex : null, name === "smoothVehicle" ? { ...vehicleAttributes, flipY: true } : {}).code, /z_uHeadlights: array<vec4f, \d+>/, name);
  }
});

test("an array size that is neither a number nor an int constant is an error, not a lone value", () => {
  assert.throws(() => translate(`#version 300 es
precision highp float;
uniform vec4 uLights[UNKNOWN];
out vec4 fragColor;
void main() { fragColor = uLights[0]; }`, null, {}), /array size "UNKNOWN"/);
});

test("a mipmapped texture has a whole number of levels down to 1 by 1, a power of two across or not, as the clouds' 768 is", () => {
  assert.equal(mipLevels(512), 10);
  assert.equal(mipLevels(768), 10);
  assert.equal(mipLevels(1), 1);
  assert.ok(Number.isInteger(mipLevels(CLOUD_SETUP.TEXELS)));
  assert.equal(CLOUD_SETUP.TEXELS >> (mipLevels(CLOUD_SETUP.TEXELS) - 1), 1, "the last level 1 texel across");
});
