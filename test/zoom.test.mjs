/* The map's zoom: its steps, its pictures, and what asks for them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PinchTrail, attachZoom } from "../assets/js/page/zoomtools.js";
import { TURNED } from "../assets/js/render/shaders/sprites.js";
import { smaller, turnedScenery } from "../assets/js/render/turned.js";
import { Viewport } from "../assets/js/render/viewport.js";
import { landSeen, zoomSteps } from "../assets/js/render/zoom.js";
import { MAP_TILT, camera, screenOf, zoomCamera } from "../assets/js/world/camera.js";
import { GROUND_SEA } from "../assets/js/world/map.js";
import { SPRITE_FIELDS, tileSprites } from "../assets/js/world/tiles.js";
import { worldOf } from "./helpers.mjs";

const world = worldOf(1);

test("the steps go from OpenTTD's view to all of the land from straight above", () => {
  for (const fit of [0.05, 0.12, 0.3, 2]) {
    const steps = zoomSteps(fit), last = steps[steps.length - 1];
    assert.deepEqual(steps[0], { zoom: 1, tilt: MAP_TILT });
    assert.equal(last.tilt, Math.PI / 2);
    assert.ok(last.zoom <= fit);
    steps.slice(1).forEach(({ zoom, tilt }, i) => assert.ok(zoom <= steps[i].zoom / 1.39 && tilt > steps[i].tilt));
  }
});

test("all of the land is as wide and high as it is seen", () => {
  const land = landSeen(world);
  zoomCamera(1, Math.PI / 2);
  try {
    const [mu, mv] = screenOf(...land.middle);
    for (let t = 0; t < world.size * world.size; t++) {
      const x = t % world.size, y = (t - x) / world.size;
      if (x === world.size - 1 || y === world.size - 1 || world.ground[t] === GROUND_SEA) continue;
      const [u, v] = screenOf(x * 16 + 8, y * 16 + 8);
      assert.ok(Math.abs(u - mu) <= land.width / 2 + 1e-6 && Math.abs(v - mv) <= land.height / 2 + 1e-6);
    }
  } finally { zoomCamera(1, MAP_TILT); }
});

test("a smaller picture has the mean of what is shown, and a lit window's own mark", () => {
  const picture = { width: 4, height: 2, data: new Uint8ClampedArray(32), near: new Float32Array(8).fill(-Infinity) };
  const put = (k, rgba, near) => { picture.data.set(rgba, k * 4); picture.near[k] = near; };
  put(0, [100, 0, 0, 255], 1);
  put(1, [200, 0, 0, 255], 5);
  put(2, [9, 9, 9, 130], 2);
  put(3, [9, 9, 9, 130], 3);
  const { width, height, data, near } = smaller(picture, 2);
  assert.deepEqual([width, height, [...data], [...near]], [2, 1, [150, 0, 0, 255, 9, 9, 9, 130], [5, 3]]);
});

test("a smaller map has all that stands on it, its pictures drawn beforehand", async () => {
  const plain = tileSprites(world);
  zoomCamera(0.25, Math.PI / 3);
  try {
    const scenery = turnedScenery(Array.from({ length: 8 }, () => ({ width: 512, height: 512 })));
    await scenery.prepare(plain.sprites);
    const { sprites } = tileSprites(world, (e) => scenery.seen(e));
    assert.ok(sprites.length > plain.sprites.length * 0.95 && sprites.length <= plain.sprites.length);
    let own = 0;
    for (let i = 0; i < sprites.length; i += SPRITE_FIELDS) {
      if (sprites[i] < TURNED) continue;
      own++;
      assert.ok(sprites[i + 3] <= 64 && sprites[i + 4] <= 64, "small");
    }
    assert.ok(own > 1000);
  } finally { zoomCamera(1, MAP_TILT); }
});

test("on a smaller map, a press on any copy of it is found on the one things are on", () => {
  zoomCamera(0.07, Math.PI / 2);
  try {
    const view = Object.assign(Object.create(Viewport.prototype), { world, canvas: { width: 1280, height: 800 }, scale: 1, cu: 0, cv: 400 });
    const at = view.canvasPoint(1000, 1500, 0), copies = view.everywhere(at);
    assert.ok(copies.length > 1);
    copies.forEach(([x, y]) => view.onNearestCopy(x, y).forEach((c, i) => assert.ok(Math.abs(c - at[i]) < 1e-6)));
  } finally { zoomCamera(1, MAP_TILT); }
  assert.equal(camera.redrawn, false);
});

test("fingers and wheels zoom a step at a time, about where they are", () => {
  const steps = [], pinch = new PinchTrail((...step) => { steps.push(step); });
  const finger = (pointerId, clientX) => ({ pointerId, clientX, clientY: 10, pointerType: "touch" });
  pinch.down(finger(1, 0));
  assert.equal(pinch.move(finger(1, 0)), false, "one finger drags");
  pinch.down(finger(2, 100));
  assert.equal(pinch.move(finger(2, 140)), true);
  assert.deepEqual(steps, []);
  pinch.move(finger(2, 160));
  pinch.move(finger(2, 100));
  assert.deepEqual(steps, [[-1, 80, 10], [1, 50, 10]]);
  pinch.up(finger(1, 0));
  assert.equal(pinch.move(finger(2, 400)), false);
  steps.length = 0;
  const wheel = (deltaY, timeStamp) => { pinch.wheel({ deltaY, timeStamp, clientX: 1, clientY: 2 }); };
  wheel(30, 0);
  wheel(30, 1000);
  assert.deepEqual(steps, [], "a rest starts it again");
  wheel(30, 1010);
  wheel(-120, 1020);
  assert.deepEqual(steps, [[1, 1, 2], [-1, 1, 2]]);
});

test("the buttons are disabled at the ends, and hidden where the map cannot be zoomed", () => {
  const button = () => ({ addEventListener(type, does) { this.press = does; } }), zoomIn = button(), zoomOut = button();
  let step = 0;
  const view = { water: {}, touched() {}, canZoom: (by) => step + by >= 0 && step + by <= 2, zoomBy(by) { step += by; this.zoomed(); } };
  const were = globalThis.document;
  globalThis.document = { addEventListener() {} };
  try { attachZoom(zoomIn, zoomOut, view); } finally { globalThis.document = were; }
  assert.deepEqual([zoomIn.disabled, zoomOut.disabled, zoomIn.hidden], [true, false, false]);
  zoomOut.press();
  assert.deepEqual([zoomIn.disabled, zoomOut.disabled], [false, false]);
  zoomOut.press();
  assert.deepEqual([zoomIn.disabled, zoomOut.disabled], [false, true]);
  view.water = null;
  view.zoomed();
  assert.ok(zoomIn.hidden && zoomOut.hidden);
});
