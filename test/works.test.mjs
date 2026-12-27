import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { WINDOW_COLOURS } from "../assets/js/render/citylights.js";
import { INDUSTRY_MODELS } from "../assets/js/render/industrymodels.js";
import { drawModel } from "../assets/js/render/model.js";
import { WORKS, WORKS_CELLS, reflectedWorksPicture, worksPicture, worksViewMethods } from "../assets/js/render/works.js";
import { FACTORY_CHIMNEYS } from "../assets/js/world/factories.js";
import { RIG_BEACON, RIG_FLARE, RIG_HELIDECK, RIG_THIRDS } from "../assets/js/world/oilrigs.js";
import { POWER_BEACONS, POWER_MOUTHS, POWER_TILE } from "../assets/js/world/power.js";
import { REFINERY_BEACONS, REFINERY_FLAME, REFINERY_FLARE_PART, REFINERY_LAMPS, REFINERY_TILE } from "../assets/js/world/refineries.js";

const corners = (face) => Array.from({ length: (face.length - 1) / 3 }, (_, i) => face.slice(1 + i * 3, 4 + i * 3));
const minus = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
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
  const { types, models } = INDUSTRY_MODELS;
  assert.equal(models.length, types.length);
  models.forEach((model, k) => {
    assert.ok(model.length < 1600, `${types[k]}: ${model.length} faces`);
    model.forEach((face) => {
      const p = corners(face), n = p.map((_, i) => cross(minus(p[(i + 1) % p.length], p[i]), minus(p[(i + 2) % p.length], p[(i + 1) % p.length])));
      const whole = n.reduce((a, b) => a.map((v, i) => v + b[i])), size = Math.hypot(...whole);
      assert.ok(size > 0, types[k]);
      n.forEach((v) => { assert.ok(dot(v, whole) / size >= -0.02 * size, `${types[k]}: ${face}`); });
      p.forEach((q) => { assert.ok(Math.abs(dot(minus(q, p[0]), whole) / size) < 0.2, `${types[k]} is flat: ${face}`); });
    });
  });
});

test("each building's picture is whole in its cell, but for the factories', which run on into one another", () => {
  const roomy = 40, count = (d) => d.filter((_, i) => i % 4 === 3 && d[i]).length;
  for (const c of WORKS_CELLS.filter((o) => o.k >= POWER_TILE)) {
    const [, , w, h, left, top] = c.cell;
    const all = count(worksPicture(c.part, c.colour, w + 2 * roomy, h + 2 * roomy, left - roomy, top - roomy).data);
    assert.ok(all > 200, c.part);
    assert.equal(count(picture(c).data), all, `none of ${c.part} is cut off`);
  }
  const rig = RIG_THIRDS.reduce((sum, [, , w, h, left, top]) => sum + count(worksPicture("rig", null, w, h, left, top).data), 0);
  assert.equal(rig, count(worksPicture("rig", null, 260, 260, -130, -130).data), "the rig's thirds make up the rig");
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
  assert.ok(Math.abs(Math.floor(top / column.width) - REFINERY_FLAME[3]) <= 1, `the mast's top: ${Math.floor(top / column.width)}`);
  const thirds = WORKS_CELLS.filter((c) => c.part === "rig").map(picture);
  [RIG_BEACON, ...RIG_HELIDECK, ...RIG_FLARE].forEach(([id, x, y]) => { assert.ok(near(thirds[id - 2096], [x, y]), `rig ${id}: ${x}, ${y}`); });
});

test("the buildings with windows have glass that lights at night", () => {
  const glass = new Set(WINDOW_COLOURS.map((c) => c.join()));
  const panes = (c) => {
    const { data } = picture(c);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] && glass.has([data[i], data[i + 1], data[i + 2]].join())) n++;
    return n;
  };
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
        const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        drawModel(out, WORKS[kind], type, turn, tilt, zoom);
        const at = (x, y) => out.data[(y * w + x) * 4 + 3];
        assert.ok(out.data.some((v, i) => i % 4 === 3 && v), kind);
        for (let x = 0; x < w; x++) assert.ok(!at(x, 0) && !at(x, h - 1), kind);
        for (let y = 0; y < h; y++) assert.ok(!at(0, y) && !at(w - 1, y), kind);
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
