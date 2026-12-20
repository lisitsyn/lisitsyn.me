import assert from "node:assert/strict";
import { test } from "node:test";
import { translate } from "../assets/js/render/glsl.js";
import { WATER_GLSL } from "../assets/js/render/water.js";
import { CLOUDS_GLSL } from "../assets/js/render/clouds.js";
import { SMOOTH_VEHICLE_SHADER } from "../assets/js/render/shaders/land.js";
import { PLANE_VERTEX_SHADER, VEHICLE_VERTEX_SHADER } from "../assets/js/render/shaders/vehicles.js";

const vehicleAttributes = { attributes: ["aPos", "aFrom", "aTo", "aMeta"] };

test("the shaders the WebGPU renderer draws with translate to WGSL", () => {
  const G = WATER_GLSL;
  const pairs = [
    ["sea", G.sea], ["composite", G.composite], ["upscale", G.upscale, null, { flipY: true }], ["grass", G.grass],
    ["vehicle", G.vehicle, G.vehicleVertex, vehicleAttributes], ["reflection", G.reflection, G.vehicleVertex, vehicleAttributes],
    ["aircraft", G.aircraft, G.vehicleVertex, vehicleAttributes],
    ["smooth vehicles", G.smoothVehicle, G.vehicleVertex, { ...vehicleAttributes, flipY: true }],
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
  assert.deepEqual(textures, ["uClouds", "uCloudsNext", "uHeight", "uOrder", "uRail", "uVehicleLayer", "uVehicles"]);
  for (const u of ["uSize", "uLowGrid", "uSeaScale", "uOrigin", "uPeriod", "uRollOrder", "uCloudBlend", "uCloudDrift", "uEffects", "uP3", "uHdrBoost", "zTargetHeight"]) {
    assert.ok(info.uniforms[u], `uniform ${u}`);
  }
  assert.ok(PLANE_VERTEX_SHADER.includes("-clip.y"), "WebGL's vertex shader turns it the right way up");
});
