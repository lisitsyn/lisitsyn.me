import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { DOCK_MODELS } from "../assets/js/render/dockmodels.js";
import { DOCKS, dockPicture, dockViewMethods, mirroredDockPicture } from "../assets/js/render/docks.js";
import { drawModel } from "../assets/js/render/model.js";
import { stillPicture } from "../assets/js/render/still.js";
import { ATLAS_STOPS, DIAG, atlasSprite } from "../assets/js/world/map.js";
import { CRANE_TIPS, DOCK_CELLS, LAMP_INSET, PIER_DECK, dockWaterline, portMethods } from "../assets/js/world/ports.js";
import { STOP_SPRITES } from "../assets/js/world/stops.js";

const PIERS = [4, 5], PARTS = DOCK_CELLS.map((_, k) => k);
const corners = (face) => Array.from({ length: (face.length - 1) / 3 }, (_, i) => face.slice(1 + i * 3, 4 + i * 3));
const minus = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const opaque = (pic, col, row) => row >= 0 && row < pic.height && col >= 0 && col < pic.width && pic.data[(row * pic.width + col) * 4 + 3] > 0;
const count = (pic) => pic.data.filter((v, i) => i % 4 === 3 && v).length;
const ramp = (name) => new Set(DOCK_MODELS.materials[DOCK_MODELS.names.indexOf(name)][0].map((c) => c.join()));
const colour = (pic, col, row) => [...pic.data.subarray((row * pic.width + col) * 4, (row * pic.width + col) * 4 + 3)].join();

test("the docks' models are low-poly, their faces convex and flat", () => {
  DOCK_MODELS.models.forEach((model, k) => {
    assert.ok(model.length < 500, `${DOCK_MODELS.types[k]}: ${model.length} faces`);
    model.forEach((face) => {
      const p = corners(face), n = p.map((_, i) => cross(minus(p[(i + 1) % p.length], p[i]), minus(p[(i + 2) % p.length], p[(i + 1) % p.length])));
      const whole = n.reduce((a, b) => a.map((v, i) => v + b[i])), size = Math.hypot(...whole);
      assert.ok(size > 0, DOCK_MODELS.types[k]);
      n.forEach((v) => { assert.ok(dot(v, whole) / size >= -0.02 * size, `${DOCK_MODELS.types[k]}: ${face}`); });
      p.forEach((q) => { assert.ok(Math.abs(dot(minus(q, p[0]), whole) / size) < 0.2, `${DOCK_MODELS.types[k]} is flat: ${face}`); });
    });
  });
});

test("each part has a cell of its own in the stops' atlas, with all of its picture", () => {
  const stops = Object.values(STOP_SPRITES), names = ["shore0", "shore1", "shore2", "shore3", "pierX", "pierY"];
  DOCK_CELLS.forEach(([x, y, w, h, left, top], k) => {
    assert.ok(x + w <= 528 && y + h <= 420);
    [...DOCK_CELLS.slice(0, k), ...stops].forEach((c) => { assert.ok(x >= c[0] + c[2] || c[0] >= x + w || y >= c[1] + c[3] || c[1] >= y + h); });
    const all = stillPicture(DOCK_MODELS, DOCK_MODELS.models[DOCK_MODELS.types.indexOf(names[k])], w + 80, h + 80, left - 40, top - 40);
    assert.equal(count(dockPicture(k)), count(all), `none of ${names[k]} is cut off`);
  });
});

test("a pier's lights are on its lamps and its crane's tip", () => {
  const lamp = ramp("Lamp"), red = ramp("Red");
  PIERS.forEach((k) => {
    const pic = dockPicture(k), [, , , , left, top] = DOCK_CELLS[k], [col, row] = CRANE_TIPS[k];
    assert.ok(red.has(colour(pic, col, row)), `the crane's tip: ${col}, ${row}`);
    /* The two at the front hide behind nothing. */
    [[16 - LAMP_INSET, LAMP_INSET], [16 - LAMP_INSET, 16 - LAMP_INSET], [LAMP_INSET, 16 - LAMP_INSET], [LAMP_INSET, LAMP_INSET]].forEach(([x, y]) => {
      const u = (y - x) * 2 - left + 1, v = x + y - PIER_DECK - 7 - top;
      let lit = false;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) lit ||= opaque(pic, u + i, v + j) && lamp.has(colour(pic, u + i, v + j));
      assert.ok(lit, `part ${k}: the lamp at ${x}, ${y}`);
    });
  });
});

test("the sea shows a pier's walls below its edge and its crane upright, but not its deck", () => {
  const squash = 0.7, piles = new Set([...ramp("Pile"), ...ramp("Pile shade"), ...ramp("Rust")]);
  PIERS.forEach((k) => {
    const [, , w, h, left, top] = DOCK_CELLS[k], sea = mirroredDockPicture(k, h * 2, squash);
    for (let col = 2; col < w - 2; col++) assert.ok(piles.has(colour(sea, col, dockWaterline(k, col) + 3)), `column ${col}`);
    const deck = new Set(ramp("Track"));
    let seen = 0;
    for (let row = 0; row < sea.height; row++) for (let col = 0; col < w; col++) if (opaque(sea, col, row) && deck.has(colour(sea, col, row)) && !piles.has(colour(sea, col, row))) seen++;
    assert.ok(seen < 12, `the deck: ${seen}`);
    const [x, y, z] = k === 4 ? [8, -1, 38] : [-1, 8, 38];
    assert.ok(opaque(sea, (y - x) * 2 + 1 - left, Math.round(x + y + (z - 1) * squash) - top), "the crane's tip, right below it");
  });
});

test("a dock stays in its window whichever way it is turned", () => {
  const w = 240, h = 180;
  assert.equal(DOCKS.models.length, DIAG.length);
  DOCKS.models.forEach((_, type) => {
    const zoom = zoomOf("dock", type);
    assert.ok(zoom > 0.9, `zoom ${zoom}`);
    for (const tilt of [0, Math.PI / 6, Math.PI / 2]) {
      for (let i = 0; i < 4; i++) {
        const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        drawModel(out, DOCKS, type, i * Math.PI / 4, tilt, zoom);
        assert.ok(count(out) > 500);
        for (let x = 0; x < w; x++) assert.ok(!opaque(out, x, 0) && !opaque(out, x, h - 1));
        for (let y = 0; y < h; y++) assert.ok(!opaque(out, 0, y) && !opaque(out, w - 1, y));
      }
    }
  });
});

test("a press finds a dock, on its shore or its pier, and which way it faces, but not behind a house", (t) => {
  /* A canvas on which every pixel of a house is drawn. */
  const before = globalThis.document, ctx = { clearRect() {}, drawImage() {}, getImageData: () => ({ data: [0, 0, 0, 255] }) };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  t.after(() => { globalThis.document = before; });
  DIAG.forEach(([dx, dy], d) => {
    let house = false;
    const size = 30, x = 10, y = 12, pier = [x + dx, y + dy], dockTile = new Int8Array(size * size).fill(-1);
    dockTile[x + y * size] = d;
    dockTile[pier[0] + pier[1] * size] = 4 + (d & 1);
    const world = Object.assign(Object.create(portMethods), { size, dockTile, slope: () => [0, 0], isInner: () => true, houseSprites: (i, j) => (house && i === x + 3 && j === y + 3 ? [[2, 0, 0, 400, 400, (y - x) * 32 - 200, (x + y) * 16 - 200]] : []), ports: [{ x, y, d, pier }] });
    const view = Object.assign(Object.create(dockViewMethods), { world, scale: 2, originAtScreen: () => [700, 100], atlases: [] });
    const at = (i, j, z) => [700 + ((j - i) * 2 + 0.5) * 2, 100 + (i + j - z + 0.5) * 2];
    assert.deepEqual(view.dockAt(...at(x * 16 + 8, y * 16 + 8, 8)), { kind: "dock", type: d }, "its shore");
    assert.deepEqual(view.dockAt(...at(pier[0] * 16 + 8, pier[1] * 16 + 8, 8)), { kind: "dock", type: d }, "its pier");
    assert.equal(view.dockAt(...at(x * 16 + 60, y * 16 + 60, 0)), null);
    house = true;
    assert.equal(view.dockAt(...at(x * 16 + 8, y * 16 + 8, 8)), null, "a house in front");
    const [e] = world.dockSprites(...pier, 0);
    assert.deepEqual(e, atlasSprite(ATLAS_STOPS, DOCK_CELLS[4 + (d & 1)], pier[0] * 16, pier[1] * 16, 0));
  });
});
