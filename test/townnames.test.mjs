import assert from "node:assert/strict";
import { test } from "node:test";
import { TOWN_NAMES, nameTowns, townNameMethods } from "../assets/js/extras/townnames.js";
import { PLACING } from "./helpers.mjs";

test("a map's towns get different names, the same ones every time for its seed", () => {
  assert.equal(new Set(TOWN_NAMES).size, TOWN_NAMES.length, "none twice in the list");
  const names = nameTowns(6, 1234);
  assert.equal(new Set(names).size, 6);
  assert.deepEqual(nameTowns(6, 1234), names);
  assert.ok(names.every((n) => TOWN_NAMES.includes(n)));
});

test("the town names in view go over everything and glow, so they are bright white by night too", () => {
  const view = {
    scale: 2, canvas: { width: 800, height: 600 }, world: { towns: [{ x: 1, y: 1 }, { x: 90, y: 1 }], tileHeight: () => 0 },
    townLabels: [{ width: 60, height: 15 }, { width: 60, height: 15 }], ...PLACING, originAt: () => [400, 300],
  };
  const labels = townNameMethods.townLabelSprites.call(view);
  assert.equal(labels.length, 1, "only the one in view");
  assert.ok(labels[0].over && labels[0].glow);
});
