import assert from "node:assert/strict";
import { test } from "node:test";
import { refineryLights } from "../assets/js/render/citylights.js";
import { BORDER, FLAME_COLOURS, FRAMES, flameFrame, flares } from "../assets/js/render/flares.js";
import { linerMethods } from "../assets/js/vehicles/liners.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { refineryPart } from "../assets/js/world/refineries.js";
import { newWorld, seedRandom, worldOf } from "./helpers.mjs";

seedRandom(5);

test("each distillation column has a flame and lamps", () => {
  const w = worldOf(3), lights = refineryLights(w), fires = flares(w);
  w.factoryTile.forEach((k, t) => {
    if (refineryPart(k) !== 2) return;
    const own = lights.filter((l) => l.tx + l.ty * w.size === t);
    assert.ok(own.some((l) => l.steady), `at tile ${t}`);
    assert.equal(fires.filter((f) => f.tx + f.ty * w.size === t).length, 1, `one flame at tile ${t}`);
  });
});

test("the flame turns through its colours frame by frame, its foot in place, and loops", () => {
  const w = 6, h = 25, src = new Uint8ClampedArray(w * h * 4), wide = w + 2 * BORDER;
  for (let p = 0; p < w * h; p++) src.set([...FLAME_COLOURS[p % 7], 255], p * 4);
  const frames = Array.from({ length: FRAMES }, (_, i) => flameFrame(src, w, h, i));
  const colour = (f, x, y) => FLAME_COLOURS.findIndex((c) => c[1] === f[(y * wide + x) * 4 + 1]);
  frames.forEach((f, i) => {
    let burning = 0;
    for (let p = 0; p < wide * h; p++) if (f[p * 4 + 3]) burning++;
    assert.equal(burning, w * h, "no pixel bent off the edge or onto another");
    const next = frames[(i + 1) % FRAMES];
    for (let x = 0; x < w; x++) assert.equal(colour(next, x + BORDER, h - 1), (colour(f, x + BORDER, h - 1) + 1) % 7, "the next colour, the foot unmoved");
  });
  assert.ok(frames.some((f) => f[(BORDER - 1) * 4 + 3]) && frames.some((f) => !f[BORDER * 4 + 3]), "the tip bends both ways");
});

test("tankers sail between the oil rigs and the refineries' docks, by the sea", () => {
  const FRAME = 1 / 20;
  for (const seed of [3, 5]) {
    const w = newWorld(seed), view = { ...shipMethods, ...linerMethods, world: w, ships: [] };
    view.placeTankers();
    assert.equal(view.ships.length, 4, "one more than there are refineries");
    const calls = view.ships.map((k) => [k.port]);
    assert.equal(calls.filter(([p]) => !p.rig).length, 3, "one at each dock at first");
    for (let f = 0; f < 900 / FRAME; f++) {
      view.updateShips(FRAME);
      view.ships.forEach((k, i) => {
        const tx = Math.floor(k.x / 16), ty = Math.floor(k.y / 16), t = tx + ty * w.size;
        assert.ok(w.isSea(tx, ty) && !w.isPier(t) && !w.isRig(t) && !w.isRoll(tx, ty), `seed ${seed}: at ${tx},${ty} on the sea`);
        if (k.port?.ship === k && calls[i].at(-1) !== k.port) calls[i].push(k.port);
      });
    }
    calls.forEach((ports, i) => {
      /* The longest routes take some 340 seconds, with the time in the dock. */
      assert.ok(ports.length >= 3, `seed ${seed}: tanker ${i} made ${ports.length - 1} trips in fifteen minutes`);
      ports.forEach((p, j) => { if (j) assert.notEqual(!p.rig, !ports[j - 1].rig, "from a rig to a refinery and back"); });
    });
  }
});
