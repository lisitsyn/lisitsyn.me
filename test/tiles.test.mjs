import assert from "node:assert/strict";
import { test } from "node:test";
import { FENCE_TOP, FIELD_TOP } from "../assets/js/world/fields.js";
import { ATLAS_TERRAIN } from "../assets/js/world/map.js";
import { SPRITE_FIELDS, tileSprites } from "../assets/js/world/tiles.js";
import { worldOf } from "./helpers.mjs";

/* A standing crop is drawn with its tile's own, in the ground's order. */
const isCrop = (s, i) => s[i] === ATLAS_TERRAIN && s[i + 2] >= FIELD_TOP && s[i + 2] < FENCE_TOP;
const world = worldOf(3), tiles = tileSprites(world);

test("ground sprites come first, then each tile's own, all within the bounds", () => {
  const { sprites, groundEnd, bounds, parentStart, parentEnd } = tiles;
  for (let i = 0; i < sprites.length; i += SPRITE_FIELDS) {
    assert.equal(sprites[i + 7] < 0, i < groundEnd || isCrop(sprites, i));
    assert.ok(sprites[i + 5] >= bounds[0] && sprites[i + 5] + sprites[i + 3] <= bounds[0] + bounds[2]);
    assert.ok(sprites[i + 6] >= bounds[1] && sprites[i + 6] + sprites[i + 4] <= bounds[1] + bounds[3]);
  }
  for (let y = 0; y < world.size - 1; y++) {
    for (let x = 0; x < world.size - 1; x++) {
      const t = x + y * world.size;
      for (let i = parentStart[t]; i < parentEnd[t]; i += SPRITE_FIELDS) assert.equal(sprites[i + 7], isCrop(sprites, i) ? -1 : x + y);
    }
  }
});
