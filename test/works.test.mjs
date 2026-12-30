import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { INDUSTRY_MODELS } from "../assets/js/render/industrymodels.js";
import { drawModel } from "../assets/js/render/model.js";
import { WORKS, WORKS_CELLS, reflectedWorksPicture, worksPicture, worksViewMethods } from "../assets/js/render/works.js";
import { FACTORY_CHIMNEYS } from "../assets/js/world/factories.js";
import { RIG_BEACON, RIG_FLARE, RIG_HELIDECK, RIG_THIRDS } from "../assets/js/world/oilrigs.js";
import { POWER_BEACONS, POWER_MOUTHS, POWER_TILE } from "../assets/js/world/power.js";
import { REFINERY_BEACONS, REFINERY_FLAME, REFINERY_FLARE_PART, REFINERY_LAMPS, REFINERY_TILE } from "../assets/js/world/refineries.js";
import { checkModels, countDrawn, countPanes, drawWhole } from "./helpers.mjs";

const picture = (c) => worksPicture(c.part, c.colour, ...c.cell.slice(2));
const cellOf = (k) => WORKS_CELLS.find((c) => c.k === k);

/* Whether `pic` has anything within a pixel of (x, y). */
function near(pic, [x, y]) {
  for (let j = Math.max(0, y - 1); j <= Math.min(pic.height - 1, y + 1); j++) {
    for (let i = Math.max(0, x - 1); i <= Math.min(pic.width - 1, x + 1); i++) if (pic.data[(j * pic.width + i) * 4 + 3]) return true;
  }
  return false;
}

test("the industries' models are low-poly, their faces convex and flat", () => {
  assert.equal(INDUSTRY_MODELS.models.length, INDUSTRY_MODELS.types.length);
  checkModels(INDUSTRY_MODELS, 0, 3000, "industry");
});

test("each building's picture is whole in its cell, but for the factories', which run on into one another", () => {
  const roomy = 40;
  for (const c of WORKS_CELLS.filter((o) => o.k >= POWER_TILE)) {
    const [, , w, h, left, top] = c.cell;
    const all = countDrawn(worksPicture(c.part, c.colour, w + 2 * roomy, h + 2 * roomy, left - roomy, top - roomy));
    assert.ok(all > 200, c.part);
    assert.equal(countDrawn(picture(c)), all, `none of ${c.part} is cut off`);
  }
  const rig = RIG_THIRDS.reduce((sum, [, , w, h, left, top]) => sum + countDrawn(worksPicture("rig", null, w, h, left, top)), 0);
  assert.equal(rig, countDrawn(worksPicture("rig", null, 260, 260, -130, -130)), "the rig's thirds make up the rig");
});

test("the industries come in their own colours", () => {
  const paints = (k) => new Set(Array.from({ length: 4 }, (_, i) => cellOf(k + 4 * i)).map((c) => picture(c).data.join()));
  assert.equal(paints(0).size, 4);
  const tanks = [0, 1, 2].map((i) => picture(cellOf(REFINERY_TILE + 6 * i)).data.join());
  assert.equal(new Set(tanks).size, 3);
});

test("the smoke and the lights are on the models", () => {
  FACTORY_CHIMNEYS.forEach((spot) => { assert.ok(near(picture(cellOf(0)), spot), `chimney ${spot}`); });
  for (const spots of [POWER_BEACONS, POWER_MOUTHS]) {
    for (const k in spots) assert.ok(near(picture(cellOf(POWER_TILE + +k)), spots[k]), `power station ${k}: ${spots[k]}`);
  }
  for (const spots of [REFINERY_BEACONS, REFINERY_LAMPS]) {
    for (const k in spots) spots[k].forEach((spot) => { assert.ok(near(picture(cellOf(REFINERY_TILE + +k)), spot), `refinery ${k}: ${spot}`); });
  }
  /* The flame burns on top of the column's mast, in the same cell. */
  const column = picture(cellOf(REFINERY_TILE + REFINERY_FLARE_PART)), top = column.data.findIndex((v, i) => i % 4 === 3 && v) >> 2;
  assert.ok(Math.abs(Math.floor(top / column.width) - REFINERY_FLAME[1]) <= 1, `the mast's top: ${Math.floor(top / column.width)}`);
  const thirds = WORKS_CELLS.filter((c) => c.part === "rig").map(picture);
  [RIG_BEACON, ...RIG_HELIDECK, ...RIG_FLARE].forEach(([id, x, y]) => { assert.ok(near(thirds[id - 2096], [x, y]), `rig ${id}: ${x}, ${y}`); });
});

test("the buildings with windows have glass that lights at night", () => {
  const panes = (c) => countPanes(picture(c));
  WORKS_CELLS.filter((c) => ["mill", "millTower", "millHall", "office"].includes(c.part)).forEach((c) => { assert.ok(panes(c) > 10, c.part); });
  assert.ok(WORKS_CELLS.filter((c) => c.part === "rig").reduce((n, c) => n + panes(c), 0) > 30, "rig");
});

test("every works stays in its window whichever way it is turned", () => {
  const w = 480, h = 360;
  for (const kind in WORKS) {
    WORKS[kind].models.forEach((model, type) => {
      const zoom = zoomOf(kind, type);
      assert.ok(zoom > 0.8, `${kind} ${type}: zoom ${zoom}`);
      if (type >= 3) return;
      for (const [turn, tilt] of [[0, 0], [Math.PI / 4, Math.PI / 6], [Math.PI / 2, Math.PI / 2]]) {
        drawWhole(WORKS[kind], type, turn, tilt, zoom, w, h);
      }
    });
  }
});

test("a press finds the works' buildings, but not the ground round them", () => {
  const world = {
    tileHeight: () => 1, factories: [{ x: 10, y: 10, layout: 0, colour: 2 }], powerStations: [{ x: 30, y: 10, layout: 1 }],
    refineries: [{ x: 10, y: 40, layout: 1, colour: 1 }], rigs: [{ x: 60, y: 60 }],
  };
  const view = Object.assign(Object.create(worksViewMethods), { world, scale: 2, originAtScreen: () => [700, 100] });
  const at = (x, y, z) => [700 + (y - x) * 2 * 2 + 1, 100 + (x + y - z) * 2 + 1];
  const chimney = [160 + 5.25, 160 + 3.5, 8 + 36];
  assert.deepEqual(view.worksAt(...at(...chimney)), { kind: "factory", type: 2 * (WORKS.factory.models.length / 4) }, "the first layout, in yellow");
  assert.equal(view.worksAt(...at(960 + 21, 960 + 16, 40)).kind, "rig");
  assert.equal(view.worksAt(...at(160 - 20, 160 - 20, 8)), null);
  assert.equal(view.worksAt(...at(160 + 6, 640 + 6, 8 + 10)).kind, "refinery");
  let power = 0;
  for (let y = 0; y < 64; y += 4) for (let x = 0; x < 64; x += 4) power += view.worksAt(...at(480 + x, 160 + y, 18))?.kind === "power";
  assert.ok(power > 10);
});

test("the water shows the rig's legs and the underside of its deck, not its roofs", () => {
  const box = [260, 300, -130, -130], at = (pic, x, y, z) => {
    const i = Math.round(2 * (y - x) + 1 + 130), j = Math.round(x + y - z + 130), a = (j * 260 + i) * 4;
    return pic.data[a + 3] ? [...pic.data.subarray(a, a + 3)].join() : null;
  };
  const squash = 0.7, rig = worksPicture("rig", null, ...box), sea = reflectedWorksPicture("rig", null, ...box, squash);
  const ramp = (name) => new Set(INDUSTRY_MODELS.materials[INDUSTRY_MODELS.names.indexOf(name)][0].map((c) => c.join()));
  const under = new Set([...ramp("Under"), ...ramp("Girder")]), stone = ramp("Stone");
  let deck = 0;
  for (let s = 12; s < 23; s++) for (let t = 12; t < 23; t++) deck += under.has(at(sea, s, t, -squash * 14.5));
  assert.ok(deck > 60, `the deck's underside: ${deck} of 121`);
  assert.ok(stone.has(at(sea, 23.8, 23.8, -squash * 5)), "the front leg");
  const roofs = (pic) => { let n = 0; for (let k = 0; k < pic.data.length; k += 4) if (pic.data[k + 3] && [...pic.data.subarray(k, k + 3)].join() === [252, 252, 0].join()) n++; return n; };
  assert.ok(rig.data.some((v, k) => k % 4 === 3 && v) && roofs(sea) < roofs(rig), "no ring on the helideck");
});

test("a refinery's round tanks are shaded as round, in steps too small to see their sides, and the rest side by side", () => {
  /* A drum of 16 sides, seen from the side, and the most the light jumps from pixel to pixel along it. */
  const { smooth, light } = INDUSTRY_MODELS, drum = INDUSTRY_MODELS.names.indexOf("Drum"), sides = 16, r = 100;
  assert.ok(smooth.includes(drum) && !smooth.includes(INDUSTRY_MODELS.names.indexOf("Brick")));
  const at = (i, z) => [r * Math.cos(2 * Math.PI * i / sides), r * Math.sin(2 * Math.PI * i / sides), z];
  const faces = Array.from({ length: sides }, (_, i) => [0, ...at(i, -20), ...at(i + 1, -20), ...at(i + 1, 20), ...at(i, 20)]);
  /* A ramp of 200 steps, undithered but for the least a round one has. */
  const ramp = Array.from({ length: 200 }, (_, i) => [i, i, i]);
  const steps = (set) => {
    const out = { width: 240, height: 60, data: new Uint8ClampedArray(240 * 60 * 4) };
    drawModel(out, { light, middle: 0, materials: [[ramp, 20, 150, 0, 0]], models: [faces], ...set }, 0, 0.1, 0, 1);
    const row = Array.from({ length: 180 }, (_, i) => out.data[(30 * 240 + 30 + i) * 4]);
    return Math.max(...row.slice(1).map((v, i) => Math.abs(v - row[i])));
  };
  assert.ok(steps({}) > 15, `flat: ${steps({})}`);
  assert.ok(steps({ smooth: [0] }) < 9, `round: ${steps({ smooth: [0] })}`);
});
