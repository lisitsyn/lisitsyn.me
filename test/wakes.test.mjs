import assert from "node:assert/strict";
import { test } from "node:test";
import { DIR_DELTA } from "../assets/js/world/map.js";
import { VEHICLE_FIELDS } from "../assets/js/render/shaders/vehicles.js";
import { WAKE_SPREAD, wakeReach } from "../assets/js/render/shaders/wakes.js";
import { turnOf } from "../assets/js/vehicles/poses.js";
import { CHURN_SECONDS, WAKE_SECONDS, followWake, wakeInstances, wakeSpans } from "../assets/js/vehicles/wakes.js";

const DT = 1 / 60, PERIOD = 1600, SPEED = 12, HALF = 13;

/* Sail ship k for `seconds` its way, wrapping at the map's edge as ships do. */
function sail(k, seconds, speed = SPEED) {
  const way = DIR_DELTA[k.dir], l = Math.hypot(...way);
  k.facing = turnOf(way);
  for (let t = 0; t < seconds; t += DT) {
    k.x = (k.x + way[0] / l * speed * DT + PERIOD) % PERIOD;
    k.y = (k.y + way[1] / l * speed * DT + PERIOD) % PERIOD;
    followWake(k, DT, PERIOD);
  }
}

test("a wake opens at Kelvin's angle, and is drawn a little beyond it", () => {
  assert.ok(Math.abs(Math.atan(WAKE_SPREAD) * 180 / Math.PI - 19.47) < 0.01);
  for (const behind of [0, 10, 100]) assert.ok(wakeReach(behind) > WAKE_SPREAD * behind);
});

test("a wake's V runs back from the ship's bow, and its churned water from its stern, whichever way it sails and however fast", () => {
  for (let dir = 0; dir < 8; dir++) {
    const k = { x: 800, y: 800, dir };
    sail(k, 15);
    sail(k, 2, SPEED / 3);
    sail(k, 3);
    const way = DIR_DELTA[dir].map((d) => d / Math.hypot(...DIR_DELTA[dir])), firsts = wakeSpans(k, HALF).filter(([a]) => a.behind === 0);
    const from = (p) => (p[0] - k.x) * way[0] + (p[1] - k.y) * way[1];
    assert.deepEqual(firsts.map(([a, , churned]) => [Math.round(from(a.at)), churned]), [[HALF, false], [-HALF, true]]);
    for (const span of wakeSpans(k, HALF)) {
      for (const end of span.slice(0, 2)) {
        const start = from(end.at) + end.behind;
        assert.ok(Math.min(Math.abs(start - HALF), Math.abs(start + HALF)) < 1e-6, "as far behind as it says");
      }
    }
  }
});

test("a wake fades away with distance, and all of it once the ship has lain still for a while", () => {
  const k = { x: 800, y: 800, dir: 5 };
  sail(k, 20);
  const strong = wakeSpans(k, HALF).filter(([, , churned]) => churned).map(([a]) => a.strong);
  assert.ok(strong.length > 20);
  for (let i = 1; i < strong.length; i++) assert.ok(strong[i] <= strong[i - 1] + 1e-9, "weaker further back");
  assert.ok(k.wake.length < 60, `${k.wake.length} places kept`);
  sail(k, CHURN_SECONDS + 1, 0);
  assert.deepEqual(wakeSpans(k, HALF), []);
});

test("the churned water reaches further back than the V", () => {
  const k = { x: 800, y: 800, dir: 5 };
  sail(k, 20);
  const furthest = (churned) => Math.max(...wakeSpans(k, HALF).filter((s) => s[2] === churned).map(([a]) => a.behind));
  /* The ship's place is kept every 3 world units or a little more, so the
   * last span starts up to two of those short of where the wake ends. */
  for (const [churned, seconds] of [[false, WAKE_SECONDS], [true, CHURN_SECONDS]]) {
    const short = seconds * SPEED - furthest(churned);
    assert.ok(short >= 0 && short < 7, `${short} short of ${seconds} seconds back`);
  }
});

test("a slow ship leaves less of a wake", () => {
  const strongest = (speed) => {
    const k = { x: 800, y: 800, dir: 5 };
    sail(k, 20, speed);
    return Math.max(...wakeSpans(k, HALF).map(([a]) => a.strong));
  };
  assert.ok(strongest(SPEED / 3) < 0.5 * strongest(SPEED));
});

test("a wake bends where the ship turned", () => {
  const k = { x: 800, y: 800, dir: 5 };
  sail(k, 10);
  const corner = [k.x, k.y];
  k.dir = 7;
  sail(k, 3);
  assert.equal(new Set(k.wake.map((p) => p.way.map((v) => v.toFixed(3)).join())).size, 2, "both courses in it");
  assert.ok(k.wake.some((p) => Math.hypot(p.x - corner[0], p.y - corner[1]) < 3), "through where it turned");
});

test("a wake goes on across the map's edge", () => {
  const k = { x: PERIOD - 30, y: 800, dir: 5 };
  sail(k, 5);
  assert.ok(k.x < 100, "over the edge");
  for (const span of wakeSpans(k, HALF)) for (const end of span.slice(0, 2)) assert.ok(Math.hypot(end.at[0] - k.x, end.at[1] - k.y) < 150, "all near the ship");
});

test("only the spans in view are drawn, churned water marked by a strength below 0", () => {
  const k = { x: 800, y: 800, dir: 5 };
  sail(k, 20);
  const spans = wakeSpans(k, HALF), data = new Float32Array(spans.length * VEHICLE_FIELDS);
  const place = (x, y) => (p) => [x + (p[1] - p[0]) * 2, y + p[0] + p[1]];
  assert.equal(wakeInstances(spans, place(9000, 9000), 400, 300, data, 0), 0, "none out of view");
  assert.equal(wakeInstances(spans, place(500 - (k.y - k.x) * 2, 500 - k.x - k.y), 1000, 1000, data, 0), spans.length);
  spans.forEach(([, , churned], i) => {
    const near = data[i * VEHICLE_FIELDS + 8];
    assert.ok(churned ? near < 0 : near > 0);
  });
});

test("where a ship turns, its wake bends without folding over itself", () => {
  /* Half a right angle at a time, from tile to tile. */
  for (const turned of [[6], [4], [6, 7], [4, 3], [6, 5], [4, 5]]) {
    const k = { x: 800, y: 800, dir: 5 };
    sail(k, 10);
    turned.forEach((dir, i) => {
      if (i) sail(k, 16 / SPEED);
      k.dir = dir;
    });
    for (let s = 0; s < 8; s++) {
      sail(k, 1);
      for (const [a, b, churned] of wakeSpans(k, HALF)) {
        if (churned || a.behind < 2 * HALF || b.strong <= 0) continue;
        for (const side of [-1, 1]) {
          const edge = ({ at, way, behind }) => [at[0] - way[1] * side * WAKE_SPREAD * behind, at[1] + way[0] * side * WAKE_SPREAD * behind];
          const p = edge(a), q = edge(b), way = [a.way[0] + b.way[0], a.way[1] + b.way[1]];
          assert.ok((p[0] - q[0]) * way[0] + (p[1] - q[1]) * way[1] > -1, `turned to ${turned}, ${s + 1} seconds on, ${a.behind.toFixed(0)} behind`);
        }
      }
    }
  }
});
