import assert from "node:assert/strict";
import { test } from "node:test";
import { markVerges } from "../assets/js/render/grass.js";
import { MARK_B, MARK_R, PLAIN } from "../assets/js/render/shaders/grass.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { CROSSING_GROUND } from "../assets/js/world/rails.js";
import { trackCells } from "../assets/js/world/track.js";
import { World } from "../assets/js/world/world.js";

test("every track tile's sprite has its grass marked", () => {
  const w = new World(3, TOWN_DATA), cells = new Set(CROSSING_GROUND.concat(trackCells(w)).map((c) => c.slice(0, 2).join()));
  let tiles = 0;
  for (let y = 0; y < w.size - 1; y++) {
    for (let x = 0; x < w.size - 1; x++) {
      const s = w.railGroundSprite(x, y, w.slope(x, y)[0], 0, 0);
      if (!s || (w.road[x + y * w.size] && w.paved[x + y * w.size])) continue;
      assert.ok(cells.has(s.slice(1, 3).join()), `the sprite at ${x},${y}`);
      tiles++;
    }
  }
  assert.ok(tiles > 100, `${tiles} track tiles`);
});

test("the green beside the track is marked as grass, the ballast's browns are not", () => {
  const seen = new Map();
  const canvas = { getContext: () => ({
    getImageData: (x, y, w, h) => {
      const data = new Uint8ClampedArray(w * h * 4);
      data.set([48, 96, 4, 255, 32, 24, 0, 255, 64, 112, 12, 0]);
      return { data };
    },
    putImageData: (img, x, y) => { seen.set(`${x},${y}`, [...img.data.slice(0, 12)]); },
  }) };
  markVerges(canvas, CROSSING_GROUND);
  assert.equal(seen.size, CROSSING_GROUND.length);
  assert.deepEqual([...seen.values()][0], [MARK_R, PLAIN + 3, MARK_B, 255, 32, 24, 0, 255, 64, 112, 12, 0]);
});
