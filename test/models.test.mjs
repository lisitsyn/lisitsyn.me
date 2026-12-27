import assert from "node:assert/strict";
import { test } from "node:test";
import { HELICOPTER, turnOf, zoomOf } from "../assets/js/page/vehiclewindow.js";
import { drawModel } from "../assets/js/render/model.js";
import { AIRCRAFT_VIEW_BOXES, aircraftMethods } from "../assets/js/vehicles/aircraft.js";
import { AIRCRAFT } from "../assets/js/vehicles/aircraftmodels.js";
import { onSprite } from "../assets/js/vehicles/lights.js";
import { ROAD_VEHICLES } from "../assets/js/vehicles/roadmodels.js";
import { SHIPS } from "../assets/js/vehicles/shipmodels.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { shuttleMethods } from "../assets/js/vehicles/shuttle.js";
import { TRAINS } from "../assets/js/vehicles/trainmodels.js";
import { trainMethods } from "../assets/js/vehicles/trains.js";
import { CYCLISTS, truckMethods } from "../assets/js/vehicles/trucks.js";

const MAP_TILT = Math.PI / 6;
const KINDS = [
  { kind: "train", set: TRAINS, w: 80, h: 60, tilts: [0, MAP_TILT, 1, Math.PI / 2] },
  { kind: "road", set: ROAD_VEHICLES, w: 80, h: 60, tilts: [0, MAP_TILT, 1, Math.PI / 2] },
  { kind: "ship", set: SHIPS, w: 160, h: 120, tilts: [0, MAP_TILT, 1, Math.PI / 2] },
  { kind: "aircraft", set: AIRCRAFT, w: 160, h: 120, tilts: [-Math.PI / 2, -0.6, 0, MAP_TILT, Math.PI / 2] },
];

function draw(set, type, turn, tilt, zoom, w, h) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  drawModel(out, set, type, turn, tilt, zoom);
  return out.data;
}

/* The drawn pixels' [left, top, right, bottom], exclusive. */
function bounds(data, w, h) {
  const box = [w, h, 0, 0];
  for (let i = 0; i < w * h; i++) {
    if (!data[i * 4 + 3]) continue;
    const x = i % w, y = (i - x) / w;
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x + 1);
    box[3] = Math.max(box[3], y + 1);
  }
  return box;
}

test("there is a low-poly model of every type of vehicle, its faces convex and flat", () => {
  assert.equal(TRAINS.models.length, 5);
  assert.equal(ROAD_VEHICLES.models.length, 6);
  assert.equal(SHIPS.models.length, 3);
  assert.equal(AIRCRAFT.models.length, AIRCRAFT_VIEW_BOXES.length + 1);
  assert.equal(HELICOPTER, AIRCRAFT_VIEW_BOXES.length);
  for (const { set, kind } of KINDS) {
    set.models.forEach((model, type) => {
      const triangles = model.reduce((n, f) => n + (f.length - 1) / 3 - 2, 0);
      assert.ok(triangles > 100 && triangles < 800, `${kind} ${type}: ${triangles} triangles`);
      for (const f of model) {
        assert.ok(set.materials[f[0]]);
        const p = [];
        for (let i = 1; i < f.length; i += 3) p.push(f.slice(i, i + 3));
        const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const n = cross(sub(p[1], p[0]), sub(p[2], p[0])), size = Math.hypot(...n);
        assert.ok(size > 0, `${kind} ${type}: ${f}`);
        p.forEach((q, i) => {
          const next = p[(i + 1) % p.length], after = p[(i + 2) % p.length];
          assert.ok(Math.abs(dot(n, sub(q, p[0]))) / size < 0.2, `${kind} ${type}: flat ${f}`);
          assert.ok(dot(n, cross(sub(next, q), sub(after, next))) / size > -0.02, `${kind} ${type}: convex ${f}`);
        });
      }
    });
  }
});

test("side on, a model is as long as its sprite", () => {
  TRAINS.models.forEach((_, type) => {
    const b = bounds(draw(TRAINS, type, 0, MAP_TILT, 2, 80, 60), 80, 60);
    assert.ok(Math.abs((b[2] - b[0]) / 2 - 29) <= 1 && Math.abs((b[3] - b[1]) / 2 - 12) <= 1, `train ${type}: ${b}`);
  });
  ROAD_VEHICLES.models.forEach((_, type) => {
    const b = bounds(draw(ROAD_VEHICLES, type, 0, MAP_TILT, 2, 80, 60), 80, 60);
    assert.ok(Math.abs((b[2] - b[0]) / 2 - 28) <= 1 && Math.abs((b[3] - b[1]) / 2 - 12) <= 1, `road ${type}: ${b}`);
  });
  [[73, 18], [86, 22], [52, 19]].forEach(([w, h], type) => {
    const b = bounds(draw(SHIPS, type, 0, MAP_TILT, 1, 160, 120), 160, 120);
    assert.ok(Math.abs(b[2] - b[0] - w) <= 2 && Math.abs(b[3] - b[1] - h) <= 2, `ship ${type}: ${b}`);
  });
  AIRCRAFT_VIEW_BOXES.forEach((views, type) => {
    const E = 2, b = bounds(draw(AIRCRAFT, type, 0, MAP_TILT, 1, 160, 120), 160, 120);
    assert.ok(Math.abs(b[2] - b[0] - views[E][0]) <= 4, `aircraft ${type}: ${b[2] - b[0]} for ${views[E][0]}`);
  });
});

for (const { kind, set, w, h, tilts } of KINDS) {
  test(`turned any way, a model of a ${kind} is whole in the window, in the palette's colours`, () => {
    const colours = new Set(set.materials.flatMap((m) => m[0]).map(String));
    set.models.forEach((_, type) => {
      for (let i = 0; i < 16; i++) {
        for (const tilt of tilts) {
          const data = draw(set, type, i * Math.PI / 8, tilt, zoomOf(kind, type), w, h), b = bounds(data, w, h);
          assert.ok(b[0] > 0 && b[1] > 0 && b[2] < w && b[3] < h, `type ${type}, turn ${i}, tilt ${tilt}: ${b}`);
          for (let p = 0; p < w * h; p++) {
            if (data[p * 4 + 3]) assert.ok(colours.has(String([...data.subarray(p * 4, p * 4 + 3)])));
          }
          /* A train is solid, so nothing shows through it; past an engine under a wing, or a rotor's blades, something does. */
          if (kind !== "train") continue;
          for (let p = w; p < w * (h - 1); p++) {
            assert.ok(data[p * 4 + 3] || ![p - 1, p + 1, p - w, p + w].every((q) => data[q * 4 + 3]), `a hole: type ${type}, turn ${i}, tilt ${tilt}`);
          }
        }
      }
    });
  });
}

test("a model faces the way its vehicle goes on the map", () => {
  const near = (a, b) => assert.ok(Math.abs(Math.cos(a) - Math.cos(b)) < 1e-9 && Math.abs(Math.sin(a) - Math.sin(b)) < 1e-9, `${a} is ${b}`);
  near(turnOf([-1, 1]), 0);
  near(turnOf([-1, -1]), Math.PI / 2);
  near(turnOf([1, 1]), -Math.PI / 2);
  near(turnOf([-1, 0]), Math.PI / 4);
  near(turnOf([0, 1]), -Math.PI / 4);
});

const screen = { scale: 2, canvas: { width: 1000, height: 1000 }, world: { pixelZ: () => 0 }, originAt: () => [500, 100] };

test("a press finds the nearest of the cars it is on, and none beside the train", () => {
  const cars = [0, 1].map((i) => ({ type: 2, dir: 2, x: 100 - i * 6, y: 100 + i * 6, way: [-1, 1] }));
  const view = Object.assign(Object.create(trainMethods), screen, { trains: [{ cars }], trainSprites: {} });
  for (const car of cars) {
    const e = view.carSprite(car);
    assert.equal(view.carAt(e[5] + e[7] / 2, e[6] + e[8] / 2), car);
  }
  const e = view.carSprite(cars[0]);
  assert.equal(view.carAt(e[5], e[6] - 20), null);
  view.trainSprites = null;
  assert.equal(view.carAt(e[5] + e[7] / 2, e[6] + e[8] / 2), null);
});

/* A sheet whose only opaque pixels are those `opaque` names. */
function sheet(width, height, opaque) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y] of opaque) data[(y * width + x) * 4 + 3] = 255;
  return { data, width };
}

test("a press is on a sprite only at its opaque pixels, give or take the slop", () => {
  const pix = sheet(40, 20, [[25, 12]]), e = [null, 20, 10, 10, 8, 300, 200, 20, 16];
  assert.ok(onSprite(pix, e, 311, 205, 0));
  assert.ok(!onSprite(pix, e, 315, 205, 0));
  assert.ok(onSprite(pix, e, 315, 205, 2));
  assert.ok(!onSprite(pix, e, 200, 205, 2));
});

test("a press finds the highest of the aircraft it is on, but not one gone into the hangar", () => {
  const all = [];
  for (let y = 0; y < 288; y++) for (let x = 0; x < 640; x++) all.push([x, y]);
  const plane = (z, more) => ({ type: 1, dir: 2, x: 100 + z / 2, y: 100 + z / 2, z, ...more });
  const low = plane(0), high = plane(40), gone = plane(80, { gone: true });
  const view = Object.assign(Object.create(aircraftMethods), screen, { planes: {}, planePixels: sheet(640, 288, all), aircraft: [low, high, gone] });
  const e = view.aircraftSprite(view.planes, low, low.x, low.y, low.z, true), at = [e[5] + e[7] / 2, e[6] + e[8] / 2];
  assert.equal(view.aircraftAt(...at), high);
  view.aircraft = [gone, low];
  assert.equal(view.aircraftAt(...at), low);
  assert.equal(view.aircraftAt(at[0], at[1] + 200), null);
});

test("a press finds the truck, bus or ship in front, but no cyclists", () => {
  const all = [];
  for (let y = 0; y < 192; y++) for (let x = 0; x < 768; x++) all.push([x, y]);
  const kinds = [
    [truckMethods, "truckAt", "truckSprite", "trucks", { truckSprites: {}, cyclistSprites: {}, truckPixels: sheet(768, 192, all) }],
    [shipMethods, "shipOn", "shipSprite", "ships", { shipSprites: {}, shipPixels: sheet(768, 192, all) }],
  ];
  for (const [methods, find, sprite, list, more] of kinds) {
    const back = { type: 1, dir: 2, x: 100, y: 100 }, front = { type: 2, dir: 2, x: 101, y: 101 };
    const view = Object.assign(Object.create(methods), screen, more, { [list]: [front, back] });
    const e = view[sprite](back), at = [e[5] + e[7] / 2, e[6] + e[8] / 2];
    assert.equal(view[find](...at), front);
    view[list] = [back];
    assert.equal(view[find](...at), back);
    assert.equal(view[find](at[0], at[1] + 100), null);
  }
  const riders = { type: CYCLISTS, dir: 2, x: 100, y: 100 };
  const view = Object.assign(Object.create(truckMethods), screen, kinds[0][4], { trucks: [riders] });
  const e = view.truckSprite(riders);
  assert.equal(view.truckAt(e[5] + e[7] / 2, e[6] + e[8] / 2), null);
});

test("a press finds the helicopter to the oil rigs, once there is one", () => {
  const view = Object.assign(Object.create(shuttleMethods), screen, {
    helicopterSprites: {}, helicopterPixels: sheet(40, 20, [[5, 5]]), helicopterSprite: () => [null, 0, 0, 10, 10, 100, 100, 20, 20], shuttle: null,
  });
  assert.equal(view.hitsShuttle(110, 110), false);
  view.shuttle = { dir: 0, x: 0, y: 0, z: 0 };
  assert.equal(view.hitsShuttle(110, 110), true);
  assert.equal(view.hitsShuttle(160, 110), false);
});
