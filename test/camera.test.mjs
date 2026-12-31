import assert from "node:assert/strict";
import { test } from "node:test";
import { CAMERA_GLSL } from "../assets/js/render/shaders/camera.js";
import { COS_VIEW, MAP_TILT, SIN_VIEW, groundOf, groundUnder, onModel, screenOf } from "../assets/js/world/camera.js";

const POINTS = [[0, 0, 0], [16, 0, 0], [0, 16, 8], [812.5, 97.25, 24], [-40, 1300, 3.5]];

test("a point of the world is seen where OpenTTD's RemapCoords() puts it, and found again there", () => {
  assert.deepEqual(screenOf(16, 0), [-32, 16], "x down to the left");
  assert.deepEqual(screenOf(0, 16), [32, 16], "y down to the right");
  assert.deepEqual(screenOf(16, 16, 8), [0, 24], "z up");
  POINTS.forEach(([x, y, z]) => assert.deepEqual(groundUnder(...screenOf(x, y, z), z), [x, y]));
});

test("the models' right and away are the screen's, seen from 30 degrees up", () => {
  POINTS.forEach(([x, y]) => {
    const [right, away] = onModel(x, y), [u, v] = screenOf(x, y);
    assert.deepEqual(groundOf(right, away), [x, y]);
    assert.ok(right === u && away * SIN_VIEW === -v);
  });
  assert.ok(Math.abs(Math.sin(MAP_TILT) - SIN_VIEW) < 1e-12 && Math.abs(Math.cos(MAP_TILT) - COS_VIEW) < 1e-12);
});

test("the shaders see the map the same way", () => {
  const body = (name) => CAMERA_GLSL.match(new RegExp(`${name}\\(.*?\\) \\{ return (.*); \\}`))[1];
  const run = (name, args) => new Function(...Object.keys(args), "vec2", `return ${body(name).replace(/ \* 0\.5$/, "")}`)(...Object.values(args), (a, b) => [a, b]);
  POINTS.forEach(([x, y, z]) => {
    const [u, v] = screenOf(x, y, z);
    assert.deepEqual(run("screenOf", { w: { x, y, z } }), [u, v]);
    assert.deepEqual(run("groundUnder", { at: { x: u, y: v }, z }).map((c) => c * 0.5), [x, y]);
  });
  const viewer = CAMERA_GLSL.match(/TO_VIEWER = vec3\((.*?)\)/)[1].split(",").map(Number);
  assert.ok(screenOf(...viewer).every((c) => Math.abs(c) < 1e-6) && Math.abs(Math.hypot(...viewer) - 1) < 1e-6);
});
