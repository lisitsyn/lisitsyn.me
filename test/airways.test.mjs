import assert from "node:assert/strict";
import { test } from "node:test";
import { DOT_FIELDS } from "../assets/js/render/shaders/dots.js";
import { Viewport } from "../assets/js/render/viewport.js";
import { airwaysOf } from "../assets/js/vehicles/aircraft.js";
import { screenOf } from "../assets/js/world/camera.js";
import { worldOf } from "./helpers.mjs";

/* A view of map w, looking at its airport, that draws nothing. */
function viewOf(w) {
  const view = Object.assign(Object.create(Viewport.prototype), { world: w, scale: 1, canvas: { width: 1600, height: 1000 }, requestFrame() {}, townLabels: [] });
  [view.cu, view.cv] = screenOf(w.airport.x * 16 + 48, w.airport.y * 16 + 48);
  return view;
}

test("a click on the airport shows its airways with the approach chart, and another hides both", () => {
  const w = worldOf(1), view = viewOf(w);
  view.toggleAirways();
  assert.ok(view.approachChart);
  assert.equal(view.seaLanes.lanes.length, 4);
  const { data, at } = view.seaLaneDots();
  assert.ok(at.length >= 1 && data.length / DOT_FIELDS > 1000 && data.every(Number.isFinite), `${data.length / DOT_FIELDS} dots`);
  const names = view.seaLanes.lanes.map(({ name }) => name);
  assert.equal(names.length, 4, "one each way");
  assert.ok(names.every((name) => / Airport$/.test(name)), names.join());
  view.toggleAirways();
  assert.ok(!view.approachChart && view.seaLanes === null && view.seaLaneDots() === null);
});

test("the dots are as high as the aircraft fly", () => {
  const w = worldOf(1), view = viewOf(w), [corner, airway] = [view.homeCorner(), airwaysOf(view.approachFor(view.homeCorner()))[0]];
  view.toggleAirways();
  const { points, seen } = (view.seaLaneDots(), view.seaLanes.lanes[0]), [x, y, z] = points.at(-1);
  assert.equal(points[0][2], corner[2], "from the runway");
  assert.ok(Math.abs(z - airway.joins) < 1e-6 && Math.max(...points.map((p) => p[2])) === airway.z, `up to ${airway.z}, and down to the stack, ${z}`);
  assert.ok(screenOf(x, y, 0)[1] - screenOf(x, y, z)[1] > 100 && Math.abs(seen.at(-1)[1] - seen[0][1] - (screenOf(x, y, z)[1] - screenOf(...points[0])[1])) < 2);
});

test("the airways give way to a dock's sea lanes, and the chart goes alone then", () => {
  const w = worldOf(1), view = viewOf(w);
  view.toggleAirways();
  assert.ok(view.showSeaLanes(w.ports[0]));
  view.toggleAirways();
  assert.ok(!view.approachChart);
  assert.equal(view.seaLanes.dock, w.ports[0], "the lanes stay");
});

test("the airways are named where they leave the view, once where they do so together", () => {
  const was = globalThis.document, pen = { measureText: () => ({ width: 5 }), fillText() {}, fillRect() {}, strokeRect() {}, drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
  globalThis.document = { createElement: () => ({ getContext: () => pen }) };
  try {
    const view = viewOf(worldOf(1));
    view.toggleAirways();
    const all = view.laneNameSprites(), signs = all.filter(({ lane }) => lane).map(({ e }) => e.slice(5)), entries = all.filter(({ lane }) => !lane);
    assert.ok(signs.length >= 2 && signs.length <= 4, `${signs.length} names`);
    assert.deepEqual(view.seaLanes.entries.map(({ name }) => name), ["TABBY", "MOGGY"]);
    assert.ok(entries.length <= 2);
    for (const [x, y, w, h] of signs) {
      assert.ok(x >= 0 && y >= 0 && x + w <= 1600 && y + h <= 1000, `in view: ${[x, y, w, h]}`);
      assert.ok(Math.min(x, y, 1600 - x - w, 1000 - y - h) < 90, `by an edge: ${x}, ${y}`);
    }
    signs.forEach(([x, y, w, h], i) => signs.slice(i + 1).forEach(([p, q, r, s]) => assert.ok(x >= p + r || p >= x + w || y >= q + s || q >= y + h, "clear of each other")));
    /* The airport at the top of the view, where they all leave it. */
    for (const up of [380, 420, 440]) {
      const low = viewOf(worldOf(1));
      low.cv += up;
      low.toggleAirways();
      const names = low.laneNameSprites().filter(({ lane }) => lane).map(({ e }) => e.slice(5));
      names.forEach(([x, y, w, h], i) => names.slice(i + 1).forEach(([p, q, r, s]) => assert.ok(x >= p + r + 60 || p >= x + w + 60 || y >= q + s + 60 || q >= y + h + 60, `no pile: ${names.join(" | ")}`)));
    }
  } finally { globalThis.document = was; }
});
