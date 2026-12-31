/* What several test files share. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { WINDOW_COLOURS } from "../assets/js/render/citylights.js";
import { drawModel } from "../assets/js/render/model.js";
import { Viewport } from "../assets/js/render/viewport.js";
import { FIRST_CAR, newTruck, roadVehicleCounts } from "../assets/js/vehicles/trucks.js";
import { makeRandom } from "../assets/js/world/random.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

/* The numbers from `from` to `to`, both included. */
export const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/* What a made-up view needs, beside its originAt(), to place points on its canvas. */
const { canvasPoint, canvasPixel, everywhere } = Viewport.prototype;
export const PLACING = { canvasPoint, canvasPixel, everywhere };

/* A new map of `seed`, for a test that changes it or sails ships on it. */
export const newWorld = (seed) => new World(seed, TOWN_DATA);

/* The map of `seed`, made once a file: tests only look at it. */
const worlds = new Map();
export function worldOf(seed) {
  if (!worlds.has(seed)) worlds.set(seed, newWorld(seed));
  return worlds.get(seed);
}

/* A test of check(world, seed) on the map of each of `seeds`; a failure names its seed. */
export function testMaps(seeds, name, check) {
  test(name, () => {
    for (const seed of seeds) {
      try {
        check(worldOf(seed), seed);
      } catch (e) {
        e.stack = `on the map of seed ${seed}: ${e.stack}`;
        e.message = `on the map of seed ${seed}: ${e.message}`;
        throw e;
      }
    }
  });
}

/* The same random numbers in every run of each of the file's tests. */
export function seedRandom(seed) {
  let real;
  beforeEach(() => {
    const rnd = makeRandom(seed);
    real = Math.random;
    Math.random = () => rnd.next() / 4294967296;
  });
  afterEach(() => { Math.random = real; });
}

/* A document whose canvases can be drawn on, for each of the file's tests: a
 * light's image is one (lightSprite() in lights.js). */
export function fakeCanvases() {
  let real;
  beforeEach(() => {
    real = Object.getOwnPropertyDescriptor(globalThis, "document");
    globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, fillRect() {}, drawImage() {} }) }) };
  });
  afterEach(() => {
    delete globalThis.document;
    if (real) Object.defineProperty(globalThis, "document", real);
  });
}

/* The road tiles of map w that vehicles can drive on. */
export function roadTiles(w) {
  return [...w.road.keys()].filter((t) => w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length);
}

/* As many trucks, buses and cars as the page has on map w, of every type,
 * but no mail van, whose sign needs a canvas. */
export function roadUsers(w) {
  const tiles = roadTiles(w), { trucks, buses, cars } = roadVehicleCounts(tiles.length);
  const put = (count, first, types) => Array.from({ length: count }, (_, i) => newTruck(w, tiles[Math.floor(Math.random() * tiles.length)], first + i % types));
  return [...put(trucks, 0, 4), ...put(buses, 4, 2), ...put(cars, FIRST_CAR, 12)];
}

const minus = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

/* Each of a set's models has more than `least` and fewer than `most` triangles, in faces that are
 * convex and flat and of materials there are. */
export function checkModels({ models, materials }, least, most, name) {
  models.forEach((model, k) => {
    const triangles = model.reduce((n, face) => n + (face.length - 1) / 3 - 2, 0);
    assert.ok(triangles > least && triangles < most, `${name} ${k}: ${triangles} triangles`);
    for (const face of model) {
      const p = Array.from({ length: (face.length - 1) / 3 }, (_, i) => face.slice(1 + i * 3, 4 + i * 3));
      const n = p.map((q, i) => cross(minus(p[(i + 1) % p.length], q), minus(p[(i + 2) % p.length], p[(i + 1) % p.length])));
      const whole = n.reduce((a, b) => a.map((v, i) => v + b[i])), size = Math.hypot(...whole);
      assert.ok(materials[face[0]], `${name} ${k}: material ${face[0]}`);
      assert.ok(size > 0, `${name} ${k}: ${face}`);
      n.forEach((v) => { assert.ok(dot(v, whole) / size >= -0.02 * size, `${name} ${k} is convex: ${face}`); });
      p.forEach((q) => { assert.ok(Math.abs(dot(minus(q, p[0]), whole) / size) < 0.2, `${name} ${k} is flat: ${face}`); });
    }
  });
}

/* How many of a picture's pixels are drawn on. */
export function countDrawn({ data }) {
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i]) n++;
  return n;
}

/* Model `type` of `set` as a window of w by h pixels shows it, whole: none
 * of it at the window's edges. */
export function drawWhole(set, type, turn, tilt, zoom, w, h) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }, at = (x, y) => out.data[(y * w + x) * 4 + 3];
  drawModel(out, set, type, turn, tilt, zoom);
  assert.ok(countDrawn(out) > 0, `type ${type}, turn ${turn}, tilt ${tilt}: drawn`);
  for (let x = 0; x < w; x++) assert.ok(!at(x, 0) && !at(x, h - 1), `type ${type}, turn ${turn}, tilt ${tilt}: whole`);
  for (let y = 0; y < h; y++) assert.ok(!at(0, y) && !at(w - 1, y), `type ${type}, turn ${turn}, tilt ${tilt}: whole`);
  return out;
}

/* How many of a picture's pixels are glass, which lights at night. */
const glass = new Set(WINDOW_COLOURS.map((c) => c.join()));
export function countPanes({ data }) {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] && glass.has([data[i], data[i + 1], data[i + 2]].join())) n++;
  return n;
}
