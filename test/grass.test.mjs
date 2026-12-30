import assert from "node:assert/strict";
import { test } from "node:test";
import { markVerges } from "../assets/js/render/grass.js";
import { MARK_B, MARK_R, PLAIN } from "../assets/js/render/shaders/grass.js";
import { CROSSING_GROUND } from "../assets/js/world/rails.js";
import { trackCells } from "../assets/js/world/track.js";
import { worldOf } from "./helpers.mjs";

test("every track tile's sprite has its grass marked", () => {
  const w = worldOf(3), cells = new Set(CROSSING_GROUND.concat(trackCells(w).map(([, cell]) => cell)).map((c) => c.slice(0, 2).join()));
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
  let after = null;
  const wide = 512, canvas = { width: wide, height: 336, getContext: () => ({
    getImageData: (x, y, width, height) => {
      const data = new Uint8ClampedArray(width * height * 4);
      CROSSING_GROUND.forEach(([left, top]) => { data.set([48, 96, 4, 255, 32, 24, 0, 255, 64, 112, 12, 0], (top * width + left) * 4); });
      return { data, width, height };
    },
    putImageData: (img) => { after = img.data; },
  }) };
  markVerges(canvas, CROSSING_GROUND);
  CROSSING_GROUND.forEach(([x, y]) => {
    const at = (y * wide + x) * 4;
    assert.deepEqual([...after.slice(at, at + 12)], [MARK_R, PLAIN + 3, MARK_B, 255, 32, 24, 0, 255, 64, 112, 12, 0]);
  });
});
