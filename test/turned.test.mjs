/* What stands on the map, drawn as it is seen when the map is turned (render/turned.js). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { flares } from "../assets/js/render/flares.js";
import { craneBeacons, factoryBeacons, powerBeacons, rigLights } from "../assets/js/render/citylights.js";
import { QUAY_CELLS } from "../assets/js/render/houses.js";
import { NEAR_STEP, TURNED } from "../assets/js/render/shaders/sprites.js";
import { awayOf, stillCells } from "../assets/js/render/stillcells.js";
import { turnedScenery } from "../assets/js/render/turned.js";
import { camera, nearness, screenOf, turnCamera, worldWay } from "../assets/js/world/camera.js";
import { ATLAS_TOWN } from "../assets/js/world/map.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { ON_GROUND, SPRITE_FIELDS, tileSprites } from "../assets/js/world/tiles.js";
import { World } from "../assets/js/world/world.js";

const world = new World(1, TOWN_DATA), SHEETS = Array.from({ length: 8 }, () => ({ width: 512, height: 4096 }));
/* do(scenery) with the map turned by each of these. */
function turned(each) {
  [0.94, Math.PI / 2, 3.5, -0.5].forEach((turn) => {
    turnCamera(turn);
    try { each(turnedScenery(SHEETS), turn); } finally { turnCamera(0); }
  });
}

test("a turned building is on its own tile, each pixel of it as near as it is", () => {
  const houses = [];
  for (let t = 0; t < world.size * world.size && houses.length < 40; t++) {
    const x = t % world.size, y = (t - x) / world.size;
    if (x < world.size - 1 && y < world.size - 1) world.houseSprites(x, y, world.slope(x, y)[1]).forEach((e) => { houses.push([x, y, e]); });
  }
  assert.equal(houses.length >= 40, true);
  turned((scenery, turn) => houses.forEach(([x, y, e]) => {
    const { e: [atlas, , , w, h, left, top, order], picture } = scenery.seen(e);
    assert.equal(atlas, e[0] | TURNED);
    let shown = 0;
    const [, v0] = screenOf(...e.stands);
    picture.near.forEach((near, k) => {
      if (near === -Infinity) return;
      shown++;
      const u = left + k % w - 0.5, v = top + Math.floor(k / w) + 0.5, n = order - awayOf(Math.round(v0) - v, near) / 2;
      const [wx, wy] = worldWay((n - u / 2) / 2, (n + u / 2) / 2), z = n - v - e.stands[2];
      assert.ok(wx > x * 16 - 3 && wx < x * 16 + 19 && wy > y * 16 - 3 && wy < y * 16 + 19 && z > -3 && z < 130, `turned ${turn}: ${[wx - x * 16, wy - y * 16, z]}`);
    });
    assert.ok(shown > 50 && picture.width === w && picture.height === h);
  }));
});

test("every model is seen whole from every side, its depths within a byte", () => {
  const quays = Object.values(QUAY_CELLS).map(([x, y]) => `${ATLAS_TOWN} ${x} ${y}`);
  turned((scenery) => stillCells().forEach((cell, key) => {
    if (cell.small) return;
    const [atlas, x, y] = key.split(" ").map(Number), e = Object.defineProperty([atlas, x, y, cell.box[0], cell.box[1], 0, 0], "stands", { value: [160, 160, 0] });
    if (cell.spare) {
      assert.equal(scenery.seen(e), null, "the rig's other thirds");
      return;
    }
    const { picture, e: seen } = scenery.seen(e);
    let any = 0;
    picture.near.forEach((near, k) => {
      if (near === -Infinity) return;
      any++;
      const up = -(seen[6] - Math.round(screenOf(160 + cell.from[0], 160 + cell.from[1], 0)[1]) + Math.floor(k / seen[3]) + 0.5);
      assert.ok(Math.abs(awayOf(up, near) / 2 / NEAR_STEP) < 127, key);
    });
    /* A quay has only the side the sea is on. */
    assert.ok(any > 0 || quays.includes(key), key);
  }));
});

test("the lights and flames stay on what they are on", () => {
  const plain = [powerBeacons, factoryBeacons, craneBeacons, rigLights, flares].map((of) => of(world));
  assert.ok(plain.every((list) => list.length));
  turned((scenery) => [powerBeacons, factoryBeacons, craneBeacons, rigLights].forEach((of, i) => {
    of(world).forEach((b, k) => {
      /* As far from its tile's middle, up the map or along it, as on the map unturned, by its depth. */
      const [x, y] = worldWay((b.near - b.u / 2) / 2, (b.near + b.u / 2) / 2);
      assert.ok(Math.hypot(x - b.tx * 16 - 8, y - b.ty * 16 - 8) < 40, of.name);
      assert.ok(b.near - b.v > 0 && b.near - b.v < 150, "up from the ground");
      assert.equal(b.tx, plain[i][k].tx);
    });
  }));
});

test("a turned map draws each tile's own back to front, over its ground", () => {
  turned((scenery) => {
    const { sprites, groundEnd, parentStart, parentEnd } = tileSprites(world, (e) => scenery.seen(e));
    let own = 0;
    for (let t = 0; t < parentStart.length; t++) {
      for (let i = parentStart[t]; i < parentEnd[t]; i += SPRITE_FIELDS) {
        if (sprites[i + 7] < ON_GROUND) continue;
        const near = nearness(t % world.size * 16 + 8, Math.floor(t / world.size) * 16 + 8);
        /* The rig's three tiles are one picture, from its middle. */
        assert.ok(Math.abs(sprites[i + 7] - near) < 60, `${sprites.slice(i, i + 8)} on ${t}`);
        own += sprites[i] >= TURNED;
      }
    }
    for (let i = 0; i < groundEnd; i += SPRITE_FIELDS) assert.ok(sprites[i + 7] <= ON_GROUND);
    assert.ok(own > 1000);
  });
  assert.equal(camera.turn, 0);
});
