import assert from "node:assert/strict";
import { test } from "node:test";
import { CHARACTERS, TEMPERS, dockNameMethods, shipStops, stopName } from "../assets/js/extras/docknames.js";
import { seaLaneMethods } from "../assets/js/extras/sealanes.js";
import { rigDock } from "../assets/js/world/oilrigs.js";
import { docksOf } from "../assets/js/world/ports.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";
import { PLACING } from "./helpers.mjs";

const worlds = [1, 2, 3, 7, 12345, 4294967290].map((seed) => new World(seed, TOWN_DATA));

test("every dock and rig has a name that shares no word but its kind with another's, the same for the map's seed", () => {
  for (const words of [TEMPERS, CHARACTERS]) assert.equal(new Set(words).size, words.length, "none twice in the list");
  for (const w of worlds) {
    const stops = docksOf(w).concat(w.rigs.map(rigDock)), names = stops.map((stop) => stopName(w, stop)), words = names.map((n) => n.split(" "));
    assert.ok(stops.length > 1 && words.every((n) => n.length === 3 && ["Dock", "Refinery", "Rig"].includes(n[2])), names.join());
    for (const k of [0, 1]) assert.equal(new Set(words.map((n) => n[k])).size, names.length, names.join());
    assert.deepEqual(shipStops({ ...w, shipStops: null, seed: w.seed, ports: w.ports, refineries: w.refineries, rigs: w.rigs }).map((s) => s.name), names);
  }
});

test("a sea lane ends at the name of the dock it goes to, as its sign has it", () => {
  for (const w of worlds) {
    for (const dock of docksOf(w)) {
      const view = { ...seaLaneMethods, world: w, requestFrame() {} };
      if (!view.showSeaLanes(dock)) continue;
      view.seaLanes.lanes.forEach(({ name, to }) => { assert.equal(name.split(",")[0], stopName(w, to)); });
    }
  }
});

test("the signs in view go over everything, but not under a sea lane's name", () => {
  const sign = { width: 60, height: 15 }, stops = [{ middle: [1, 1], sign }, { middle: [90, 1], sign }];
  const view = { scale: 2, canvas: { width: 800, height: 600 }, world: { shipStops: stops }, townLabels: [], ...PLACING, originAt: () => [400, 300], laneNameSprites: () => [] };
  const signs = dockNameMethods.dockSignSprites.call(view);
  assert.equal(signs.length, 1, "only the one in view");
  assert.ok(signs[0].over && signs[0].glow);
  view.laneNameSprites = () => signs;
  assert.equal(dockNameMethods.dockSignSprites.call(view).length, 0);
});
