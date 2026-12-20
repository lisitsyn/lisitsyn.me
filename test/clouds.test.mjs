import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudDrift, cloudWindAt } from "../assets/js/render/clouds.js";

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
