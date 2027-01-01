import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseTime, sunKey } from "../assets/js/page/daylight.js";
import { cloudDrift, cloudSteps, cloudWindAt } from "../assets/js/render/clouds.js";
import { FLOW_WINDOW } from "../assets/js/render/shaders/clouds.js";
import { WORLD_SIZE } from "../assets/js/world/map.js";

const P = 4592, LOOP = 720;

test("the clouds' wind is a smooth field that swirls without piling up anywhere, with still places, and repeats with the map", () => {
  let still = 0, sum = 0, n = 0, fastest = 0;
  for (let y = 0; y < P; y += 64) {
    for (let x = 0; x < P; x += 64) {
      const v = cloudWindAt(x, y, 100, P), speed = Math.hypot(v[0], v[1]);
      sum += speed;
      n++;
      fastest = Math.max(fastest, speed);
      if (speed < 1) still++;
      /* Divergence by central differences, against how fast it changes. */
      const h = 1, dx = cloudWindAt(x + h, y, 100, P)[0] - cloudWindAt(x - h, y, 100, P)[0], dy = cloudWindAt(x, y + h, 100, P)[1] - cloudWindAt(x, y - h, 100, P)[1];
      assert.ok(Math.abs(dx + dy) / (2 * h) < 1e-6, `no divergence at ${x},${y}`);
      assert.deepEqual(cloudWindAt(x + P, y - P, 100, P).map((c) => c.toFixed(6)), v.map((c) => c.toFixed(6)), "repeats with the map");
    }
  }
  const mean = sum / n;
  assert.ok(mean > 3 && mean < 9, `about as fast as the clouds drifted, ${mean.toFixed(1)} world units a second on average`);
  assert.ok(fastest < 20, `never a gale, ${fastest.toFixed(1)} at most`);
  assert.ok(still / n > 0.01 && still / n < 0.25, `still in places: ${(100 * still / n).toFixed(1)}% under 1`);
});

test("the wind turns slowly and comes round again each loop of the sky", () => {
  const a = cloudWindAt(1000, 2000, 10, P), b = cloudWindAt(1000, 2000, 10 + LOOP, P), c = cloudWindAt(1000, 2000, 11, P);
  assert.deepEqual(a.map((x) => x.toFixed(6)), b.map((x) => x.toFixed(6)), "the same a loop on");
  assert.ok(Math.hypot(c[0] - a[0], c[1] - a[1]) < 0.2, "little change in a second");
  assert.deepEqual(cloudDrift(LOOP + 5), [5, 0], "the shaders' clock wraps with the loop");
});

test("the clouds slide with the wind only so long that they keep their shape, not drawn out into thin bands", () => {
  const period = (WORLD_SIZE - 1) * 16;
  /* How much a round cloud is drawn out, as the ratio of its axes, at
   * three quarters of the way through a slide, where the layer still
   * shows by half. */
  let worst = 1, sum = 0, n = 0;
  for (let s = 0; s < 720; s += 90) {
    for (let x = 0; x < period; x += 48) {
      for (let y = 0; y < period; y += 48) {
        const v = cloudWindAt(x, y, s, period), vx = cloudWindAt(x + 1, y, s, period), vy = cloudWindAt(x, y + 1, s, period);
        const k = 0.75 * FLOW_WINDOW, a = 1 - k * (vx[0] - v[0]), b = -k * (vy[0] - v[0]), c = -k * (vx[1] - v[1]), d = 1 - k * (vy[1] - v[1]);
        const A = a * a + c * c, B = a * b + c * d, C = b * b + d * d, root = Math.sqrt((A - C) ** 2 + 4 * B * B);
        const ratio = Math.sqrt((A + C + root) / (A + C - root));
        worst = Math.max(worst, ratio);
        sum += ratio;
        n++;
      }
    }
  }
  assert.ok(sum / n < 1.3, `drawn out ${(sum / n).toFixed(2)} times on average`);
  assert.ok(worst < 1.8, `and ${worst.toFixed(2)} times at most`);
  assert.equal(720 % FLOW_WINDOW, 0, "the window divides the sky's loop");
});

test("when the sun moves, the clouds are lit again, from the noise they have", () => {
  const shapes = [], lights = [];
  const keys = cloudSteps((time, top, rows) => { shapes.push([top, rows]); }, (slot, again) => { lights.push([slot, again]); });
  chooseTime(12 * 60);
  const noon = sunKey();
  keys.update(0);
  assert.deepEqual(shapes, [[0, 768], [0, 768]], "the first two whole");
  assert.deepEqual(lights, [[0, false], [1, false]]);
  chooseTime(15 * 60);
  assert.notEqual(sunKey(), noon);
  keys.update(0);
  assert.equal(shapes.length, 2, "no noise drawn again");
  assert.deepEqual(lights.slice(2), [[0, true], [1, true]]);
  keys.update(1.5);
  assert.equal(shapes.slice(2).reduce((sum, [, rows]) => sum + rows, 0), 384, "half the next one, half way to it");
  assert.equal(lights.length, 4);
  chooseTime(null);
});
