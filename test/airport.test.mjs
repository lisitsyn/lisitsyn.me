import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { AIRPORT, airportViewMethods, partPicture } from "../assets/js/render/airport.js";
import { WINDOW_COLOURS } from "../assets/js/render/citylights.js";
import { drawModel } from "../assets/js/render/model.js";
import { AIRPORT_BUILDINGS, ATLAS_HEIGHT, PART_CELLS, airportPlan } from "../assets/js/world/airport.js";
import { AIRPORT_MODELS } from "../assets/js/world/airportmodels.js";

const corners = (face) => Array.from({ length: (face.length - 1) / 3 }, (_, i) => face.slice(1 + i * 3, 4 + i * 3));
const minus = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

test("the airport's models are low-poly, their faces convex and flat", () => {
  assert.equal(AIRPORT_MODELS.models.length, AIRPORT_MODELS.types.length);
  AIRPORT_MODELS.models.forEach((model, k) => {
    assert.ok(model.length < 500, `${AIRPORT_MODELS.types[k]}: ${model.length} faces`);
    model.forEach((face) => {
      const p = corners(face), n = p.map((_, i) => cross(minus(p[(i + 1) % p.length], p[i]), minus(p[(i + 2) % p.length], p[(i + 1) % p.length])));
      const whole = n.reduce((a, b) => a.map((v, i) => v + b[i])), size = Math.hypot(...whole);
      assert.ok(size > 0, AIRPORT_MODELS.types[k]);
      n.forEach((v) => { assert.ok(dot(v, whole) >= -1e-6 * size - 0.02 * size, `${AIRPORT_MODELS.types[k]}: ${face}`); });
      p.forEach((q) => { assert.ok(Math.abs(dot(minus(q, p[0]), whole) / size) < 0.2, `${AIRPORT_MODELS.types[k]} is flat: ${face}`); });
    });
  });
});

test("every part has a cell of its own in the atlas, below the ground sprites, with all of its picture", () => {
  const cells = Object.values(PART_CELLS);
  cells.forEach(([x, y, w, h], i) => {
    assert.ok(x >= 0 && x + w <= 528 && y >= 360 && y + h <= ATLAS_HEIGHT);
    cells.slice(0, i).forEach((c) => { assert.ok(x >= c[0] + c[2] || c[0] >= x + w || y >= c[1] + c[3] || c[1] >= y + h); });
  });
  const roomy = 40;
  for (const part in PART_CELLS) {
    const [, , w, h, left, top] = PART_CELLS[part], count = (d) => d.filter((_, i) => i % 4 === 3 && d[i]).length;
    const out = { width: w + 2 * roomy, height: h + 2 * roomy, data: new Uint8ClampedArray((w + 2 * roomy) * (h + 2 * roomy) * 4) };
    drawModel(out, AIRPORT_MODELS, AIRPORT_MODELS.types.indexOf(part), 0, Math.PI / 6, 1, 1 - left + roomy, -top + roomy);
    assert.ok(count(partPicture(part).data) > 0, part);
    assert.equal(count(partPicture(part).data), count(out.data), `none of ${part} is cut off`);
  }
});

test("every building has glass in the windows' colours, to light at night", () => {
  const glass = new Set(WINDOW_COLOURS.map((c) => c.join()));
  for (const part in PART_CELLS) {
    const { data } = partPicture(part);
    let panes = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] && glass.has([data[i], data[i + 1], data[i + 2]].join())) panes++;
    const building = AIRPORT_BUILDINGS.some((c) => c.join() === PART_CELLS[part].slice(0, 4).join());
    assert.equal(panes > 10, building, `${part}: ${panes}`);
  }
});

test("the whole airport stays in its window whichever way it is turned", () => {
  const zoom = zoomOf("airport", 0), w = 480, h = 360;
  assert.ok(zoom > 0.8, `zoom ${zoom}`);
  for (const tilt of [0, Math.PI / 6, Math.PI / 2]) {
    for (let i = 0; i < 4; i++) {
      const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      drawModel(out, AIRPORT, 0, i * Math.PI / 4, tilt, zoom);
      const at = (x, y) => out.data[(y * w + x) * 4 + 3];
      let drawn = 0;
      for (let k = 3; k < out.data.length; k += 4) if (out.data[k]) drawn++;
      assert.ok(drawn > 5000);
      for (let x = 0; x < w; x++) assert.ok(!at(x, 0) && !at(x, h - 1));
      for (let y = 0; y < h; y++) assert.ok(!at(0, y) && !at(w - 1, y));
    }
  }
});

test("a press finds the airport's buildings, but not its ground or fences", () => {
  const view = Object.assign(Object.create(airportViewMethods), { scale: 2, airportCorner: () => [320, 160, 8], originAt: () => [700, 100] });
  const at = (x, y, z) => [700 + ((160 + y - 320 - x) * 2) * 2, 100 + (320 + x + 160 + y - 8 - z) * 2];
  assert.ok(view.hitsAirportBuilding(...at(87, 55.8, 25)), "the tower's shaft");
  assert.ok(view.hitsAirportBuilding(...at(91.6, 55, 9)), "the tower's foot");
  assert.ok(!view.hitsAirportBuilding(...at(48, 88, 0)), "the runway");
  assert.ok(!view.hitsAirportBuilding(...at(70, 95.5, 2)), "its fence");
  assert.ok(!view.hitsAirportBuilding(...at(300, 300, 0)), "off the airport");
  view.airportCorner = () => null;
  assert.ok(!view.hitsAirportBuilding(...at(87, 55.8, 25)), "with no airport");
});

test("the plan has each building once, and fences all round", () => {
  const parts = airportPlan().map((p) => p[0]);
  for (const part in PART_CELLS) {
    const n = parts.filter((p) => p === part).length;
    if (part.startsWith("fence")) assert.ok(n >= 6, part);
    else assert.equal(n, 1, part);
  }
});
