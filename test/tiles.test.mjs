import assert from "node:assert/strict";
import { test } from "node:test";
import { ON_GROUND, SPRITE_FIELDS, tileSprites } from "../assets/js/world/tiles.js";
import { worldOf } from "./helpers.mjs";

const world = worldOf(3), tiles = tileSprites(world);
/* What lies on the ground, a standing crop, a quay's top or the airport's
 * fences, is drawn with its tile's own, in the ground's order. */
function lies(x, y) {
  const [slope, z] = world.slope(x, y);
  return [...world.quaySprites(x, y, z), ...world.airportFlatSprites(x, y, z), ...world.cropSprites(x, y, slope, z)].map((e) => e.slice(0, 7).join());
}

test("ground sprites come first, then each tile's own, all within the bounds", () => {
  const { sprites, groundEnd, bounds, parentStart, parentEnd } = tiles;
  for (let i = 0; i < sprites.length; i += SPRITE_FIELDS) {
    if (i < groundEnd) assert.equal(sprites[i + 7], ON_GROUND);
    assert.ok(sprites[i + 5] >= bounds[0] && sprites[i + 5] + sprites[i + 3] <= bounds[0] + bounds[2]);
    assert.ok(sprites[i + 6] >= bounds[1] && sprites[i + 6] + sprites[i + 4] <= bounds[1] + bounds[3]);
  }
  for (let y = 0; y < world.size - 1; y++) {
    for (let x = 0; x < world.size - 1; x++) {
      const t = x + y * world.size, flat = lies(x, y);
      for (let i = parentStart[t]; i < parentEnd[t]; i += SPRITE_FIELDS) assert.equal(sprites[i + 7], flat.includes(sprites.slice(i, i + 7).join()) ? ON_GROUND : (x + y) * 16);
    }
  }
});
