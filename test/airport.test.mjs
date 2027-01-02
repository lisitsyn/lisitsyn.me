import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { AIRPORT, airportViewMethods, partPicture } from "../assets/js/render/airport.js";
import { drawModel } from "../assets/js/render/model.js";
import { AIRPORT_BUILDINGS, ATLAS_HEIGHT, PART_CELLS, airportPlan } from "../assets/js/world/airport.js";
import { AIRPORT_MODELS } from "../assets/js/world/airportmodels.js";
import { checkModels, countDrawn, countPanes, drawWhole } from "./helpers.mjs";

test("the airport's models are low-poly, their faces convex and flat", () => {
  assert.equal(AIRPORT_MODELS.models.length, AIRPORT_MODELS.types.length);
  checkModels(AIRPORT_MODELS, 0, 1000, "airport");
});

test("every part has a cell of its own in the atlas, below the ground sprites, with all of its picture", () => {
  const cells = Object.values(PART_CELLS);
  cells.forEach(([x, y, w, h], i) => {
    assert.ok(x >= 0 && x + w <= 528 && y >= 360 && y + h <= ATLAS_HEIGHT);
    cells.slice(0, i).forEach((c) => { assert.ok(x >= c[0] + c[2] || c[0] >= x + w || y >= c[1] + c[3] || c[1] >= y + h); });
  });
  const roomy = 40;
  for (const part in PART_CELLS) {
    const [, , w, h, left, top] = PART_CELLS[part];
    const out = { width: w + 2 * roomy, height: h + 2 * roomy, data: new Uint8ClampedArray((w + 2 * roomy) * (h + 2 * roomy) * 4) };
    drawModel(out, AIRPORT_MODELS, AIRPORT_MODELS.types.indexOf(part), 0, Math.PI / 6, 1, 1 - left + roomy, -top + roomy);
    assert.ok(countDrawn(partPicture(part)) > 0, part);
    assert.equal(countDrawn(partPicture(part)), countDrawn(out), `none of ${part} is cut off`);
  }
});

test("every building has glass in the windows' colours, to light at night", () => {
  for (const part in PART_CELLS) {
    const panes = countPanes(partPicture(part));
    const building = AIRPORT_BUILDINGS.some((c) => c.join() === PART_CELLS[part].slice(0, 4).join());
    assert.equal(panes > 10, building, `${part}: ${panes}`);
  }
});

test("the whole airport stays in its window whichever way it is turned", () => {
  const zoom = zoomOf("airport", 0), w = 480, h = 360;
  assert.ok(zoom > 0.8, `zoom ${zoom}`);
  for (const tilt of [0, Math.PI / 6, Math.PI / 2]) for (let i = 0; i < 4; i++) assert.ok(countDrawn(drawWhole(AIRPORT, 0, i * Math.PI / 4, tilt, zoom, w, h)) > 4500);
});

test("a press finds the airport's buildings, but not its ground or fences", () => {
  const view = Object.assign(Object.create(airportViewMethods), { scale: 2, airportCorner: () => [320, 160, 8], originAtScreen: () => [700, 100] });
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
