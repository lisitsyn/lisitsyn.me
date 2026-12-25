import assert from "node:assert/strict";
import { test } from "node:test";
import { heliportLights } from "../assets/js/render/citylights.js";
import { shuttleMethods, shuttlePads } from "../assets/js/vehicles/shuttle.js";
import { tileColours } from "../assets/js/page/minimap.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const worlds = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => new World(seed, TOWN_DATA)), DT = 1 / 30;

test("every map has a heliport on flat land in a town, in the place of a house", () => {
  for (const w of worlds) {
    const { x, y } = w.heliport, t = x + y * w.size;
    assert.ok(w.towns.some((town) => (town.x - x) ** 2 + (town.y - y) ** 2 < town.radii[0]), "in a town");
    assert.equal(w.slope(x, y)[0], 0);
    assert.ok(w.house[t] < 0 && !w.road[t] && !w.rail[t] && !w.isAirport(t) && !w.isFactory(t));
    assert.ok(!w.isClear(x, y), "nothing else is put there");
    assert.equal(w.heliportSprites(x, y, 0).length, 1);
    assert.equal(w.heliportSprites(x + 1, y, 0).length, 0);
    assert.equal(new Set(tileColours(w, x, y)).size, 1, "a station on the small map");
    assert.equal(heliportLights(w).length, 4);
  }
});

test("the helicopter flies from the heliport to each rig in turn and back, landing on their helipads", () => {
  const w = worlds[2], view = { ...shuttleMethods, world: w, updateMode() {} }, pads = shuttlePads(w);
  view.attachShuttle();
  const k = view.shuttle, landed = [];
  assert.deepEqual([k.x, k.y, k.z], pads[0], "starts on the heliport");
  let phase = k.phase, last = { ...k };
  for (let f = 0; f < 1200 / DT && landed.length < 2 * w.rigs.length; f++) {
    view.updateShuttle(DT);
    assert.ok(Math.hypot(k.x - last.x, k.y - last.y) <= 64 * DT + 1e-6, "no faster than it flies");
    assert.ok(Math.abs(k.z - last.z) <= 32 * DT + 1e-6, "no faster than it climbs");
    if (k.x !== last.x || k.y !== last.y) assert.ok(k.z - w.pixelZ(k.x, k.y) > 60, "flies on only once up");
    if (k.phase === "wait" && phase !== "wait") landed.push(pads.findIndex((p) => p[0] === k.x && p[1] === k.y && p[2] === k.z));
    phase = k.phase;
    last = { ...k };
  }
  assert.deepEqual(landed, w.rigs.flatMap((_, i) => [i + 1, 0]));
});

test("without a heliport or a rig there is no helicopter to them", () => {
  assert.deepEqual(shuttlePads({ ...worlds[0], heliport: null }), []);
  assert.deepEqual(shuttlePads({ heliport: { x: 1, y: 1 }, rigs: [] }), []);
});
