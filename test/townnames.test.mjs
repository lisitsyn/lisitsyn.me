import assert from "node:assert/strict";
import { test } from "node:test";
import { townNameMethods } from "../assets/js/extras/townnames.js";

test("the town names in view go over everything and glow, so they are bright white by night too", () => {
  const view = {
    scale: 2, canvas: { width: 800, height: 600 }, world: { towns: [{ x: 1, y: 1 }, { x: 90, y: 1 }], tileHeight: () => 0 },
    townLabels: [{ width: 60, height: 15 }, { width: 60, height: 15 }], originAtScreen: () => [400, 300],
  };
  const labels = townNameMethods.townLabelSprites.call(view);
  assert.equal(labels.length, 1, "only the one in view");
  assert.ok(labels[0].over && labels[0].glow);
});
