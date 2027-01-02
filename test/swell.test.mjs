import assert from "node:assert/strict";
import { test } from "node:test";
import { LOOP_SECONDS } from "../assets/js/render/shaders/waves.js";
import { SWELL, swellHeight } from "../assets/js/render/swell.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { wayOf } from "../assets/js/vehicles/poses.js";
import { worldOf } from "./helpers.mjs";

const w = worldOf(1), PERIOD = (w.size - 1) * 16, HIGHEST = SWELL.reduce((sum, v) => sum + v[3], 0);
/* Far out at sea. */
const SEA = [120, 150];
const view = (ms) => Object.assign(Object.create(shipMethods), { world: w, water: ms === null ? null : { ms } });

test("the swell repeats with the map and the loop, and is still on land", () => {
  for (let t = 0; t < 40; t++) {
    const z = swellHeight(w, ...SEA, t * 3.7);
    assert.ok(Math.abs(z) <= HIGHEST);
    assert.ok(Math.abs(z - swellHeight(w, SEA[0] + PERIOD, SEA[1] - PERIOD, t * 3.7 + LOOP_SECONDS)) < 1e-6);
  }
  const land = [...Array(w.size * w.size).keys()].find((k) => w.height[k] > 2);
  assert.equal(swellHeight(w, (land % w.size) * 16 + 8, Math.floor(land / w.size) * 16 + 8, 5) + 0, 0);
});

test("a ship rides up and down, its bow up where the water rises ahead of it and its left side where it rises there", () => {
  let least = Infinity, most = -Infinity, pitched = 0, rolled = 0;
  for (let i = 0; i < 200; i++) {
    const k = { type: 0, x: SEA[0], y: SEA[1], facing: i * 0.7, dir: 0 }, s = i * 0.9, ride = view(s * 1000).rideOf(k), [fx, fy] = wayOf(k.facing);
    least = Math.min(least, ride.z);
    most = Math.max(most, ride.z);
    const ahead = swellHeight(w, k.x + fx * 4, k.y + fy * 4, s) - swellHeight(w, k.x - fx * 4, k.y - fy * 4, s);
    /* Left is up the screen when it faces right: turn 0. */
    const [lx, ly] = wayOf(k.facing + Math.PI / 2), left = swellHeight(w, k.x + lx * 4, k.y + ly * 4, s) - swellHeight(w, k.x - lx * 4, k.y - ly * 4, s);
    if (Math.abs(ahead) > 1) { assert.equal(Math.sign(ride.pitch), Math.sign(ahead)); pitched++; }
    if (Math.abs(left) > 1) { assert.equal(Math.sign(ride.roll), Math.sign(left)); rolled++; }
    assert.ok(Math.abs(ride.pitch) < 0.35 && Math.abs(ride.roll) < 0.35);
  }
  assert.ok(most - least > 2, `${most - least} up and down`);
  assert.ok(pitched > 20 && rolled > 20, `${pitched} pitched, ${rolled} rolled`);
});

test("on the still sea drawn without a GPU ships lie level", () => {
  assert.deepEqual(view(null).rideOf({ type: 0, x: SEA[0], y: SEA[1], facing: 0, dir: 0 }), { z: 0, pitch: 0, roll: 0 });
});

test("the sea runs different ways in different places", () => {
  const main = new Set();
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const here = ([, , , high, ax, ay, from]) => high * (1 + Math.cos(2 * Math.PI * ((ax * x + ay * y) / 16 + from))) / 2;
      main.add(SWELL.reduce((a, b) => (here(b) > here(a) ? b : a)));
    }
  }
  const ways = [...main].map(([kx, ky]) => Math.atan2(ky, kx)).sort((a, b) => a - b);
  assert.ok(ways.length >= 4, `${ways.length} ways`);
  ways.slice(1).forEach((way, i) => { assert.ok(way - ways[i] > 0.5, ways.join()); });
});
