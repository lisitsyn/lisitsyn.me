import assert from "node:assert/strict";
import { test } from "node:test";
import { DragTrail, glideStep, wheelPan } from "../assets/js/page/glide.js";

test("a fast drag let go of while moving is a flick, at the speed of its last 100 ms", () => {
  const trail = new DragTrail();
  /* Slow at first, then 20 px every 10 ms to the right: 2000 px/s. */
  for (let t = 0; t <= 200; t += 10) trail.add(t, t < 100 ? t / 10 : 10 + (t - 100) * 2, 0);
  const v = trail.flick(200);
  assert.ok(Math.abs(v[0] - 2000) < 1 && v[1] === 0, `${v}`);
});

test("no flick for a slow drag, one held still before letting go, or a tap", () => {
  const slow = new DragTrail();
  for (let t = 0; t <= 200; t += 10) slow.add(t, t / 10, 0);
  assert.equal(slow.flick(200), null, "100 px/s is a drag, not a flick");
  const held = new DragTrail();
  for (let t = 0; t <= 100; t += 10) held.add(t, t * 2, 0);
  assert.equal(held.flick(400), null, "held still for 300 ms");
  const tap = new DragTrail();
  tap.add(0, 5, 5);
  assert.equal(tap.flick(50), null);
});

test("a very fast flick glides no faster than the limit, the same way", () => {
  const trail = new DragTrail();
  for (let t = 0; t <= 50; t += 10) trail.add(t, 0, -t * 100);
  const v = trail.flick(50);
  assert.ok(v[0] === 0 && Math.abs(v[1] + 4000) < 1e-6, `${v}`);
});

test("a glide slows smoothly to a stop, going speed / 4 in all, whatever the frame rate", () => {
  for (const fps of [30, 60, 120]) {
    let v = [1000, -500], x = 0, y = 0, frames = 0, last = Infinity;
    while (v) {
      const s = glideStep(v, 1 / fps);
      x += s.move[0];
      y += s.move[1];
      const speed = s.v ? Math.hypot(...s.v) : 0;
      assert.ok(speed < last, "only slows down");
      last = speed;
      v = s.v;
      assert.ok(++frames < fps * 5, "stops within seconds");
    }
    assert.ok(Math.abs(x - 250) < 6 && Math.abs(y + 125) < 3, `${fps} fps: went ${x}, ${y}`);
  }
});

test("two fingers scrolling a trackpad pan the map as a page scrolls, in pixels, lines or pages", () => {
  assert.deepEqual(wheelPan(0, 30, 0, 800), [-0, -30], "scrolling down moves the map up");
  assert.deepEqual(wheelPan(-12, 0, 0, 800), [12, -0], "scrolling left moves it right");
  assert.deepEqual(wheelPan(0, 3, 1, 800), [-0, -48], "three lines");
  assert.deepEqual(wheelPan(0, 1, 2, 800), [-0, -800], "a page");
});
