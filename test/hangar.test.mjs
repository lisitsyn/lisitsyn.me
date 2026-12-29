import assert from "node:assert/strict";
import { test } from "node:test";
import { picturedPose } from "../assets/js/render/posepictures.js";
import { aircraftMethods, placePlane } from "../assets/js/vehicles/aircraft.js";
import { BACK, DOOR, INNER, OPEN_SIDE, OPEN_TOP, OUTER, SHOULDERS, WALL_TOP, inSight, onHangar, touchesWalls } from "../assets/js/vehicles/hangar.js";
import { turnOf } from "../assets/js/vehicles/poses.js";
import { AIRPORT_MODELS } from "../assets/js/world/airportmodels.js";

const TYPES = [0, 1, 2, 3, 4, 5];
const view = { ...aircraftMethods, scale: 1, canvas: { width: 9000, height: 9000 }, originAt: () => [4000, 4000] };

/* An aircraft rolling straight into the hangar at the map's corner, y from it. */
function entering(type, y, facing = turnOf([0, -1])) {
  return { type, x: 5, y, z: 0, ground: 0, hangar: [0, 0], next: 0, dir: 7, facing };
}

/* Whether sprite pixel (u, v) from the hangar's corner is on it, and not by
 * its edges: where an aircraft is drawn is rounded. */
function wellOn(u, v) {
  return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([i, j]) => onHangar(u + i, v + j));
}

/* Its opaque sprite pixels, as [u, v] from the hangar's corner. */
function pixels(e) {
  const pic = picturedPose(e.pose), out = [];
  for (let y = 0; y < pic.height; y++) for (let x = 0; x < pic.width; x++) if (pic.data[(y * pic.width + x) * 4 + 3]) out.push([e[5] + x + 0.5 - 4000, e[6] + y + 0.5 - 4000]);
  return out;
}

test("the hangar's door is where its model has it", () => {
  const corners = AIRPORT_MODELS.models[AIRPORT_MODELS.types.indexOf("hangar")].flatMap((face) => {
    const out = [];
    for (let i = 1; i < face.length; i += 3) out.push([-(face[i] + face[i + 1]) / 4, (face[i] - face[i + 1]) / 4, face[i + 2] * Math.sqrt(3) / 2]);
    return out;
  });
  const door = [[INNER[0], OPEN_SIDE], [INNER[1], OPEN_SIDE], [SHOULDERS[0], OPEN_TOP], [SHOULDERS[1], OPEN_TOP]].map(([x, z]) => [x, DOOR, z]);
  for (const p of door.concat([[OUTER[0], BACK, WALL_TOP], [OUTER[1], DOOR, WALL_TOP], [OUTER[1], BACK, 0]])) {
    assert.ok(corners.some((q) => q.every((v, i) => Math.abs(v - p[i]) < 0.12)), `a corner at ${p}`);
  }
});

test("past the door only the opening shows what is there", () => {
  assert.ok(inSight(8, 20, 5) && inSight(-10, 20, 5), "before the door");
  assert.ok(inSight(5, 12, 3), "inside, seen through the door");
  assert.ok(!inSight(12, 5, 3), "inside, behind the near wall");
  assert.ok(!inSight(8, 12, 22), "inside, behind the arch");
  assert.ok(!inSight(8, -2, 3) && !inSight(0.6, 14, 3), "behind the back wall, or in a wall");
  assert.ok(inSight(20, 5, 3), "in front of the near wall");
  assert.ok(!inSight(-3, 5, 3) && inSight(-3, 5, 40), "beyond the far wall, but not high above it");
});

test("rolling in, no aircraft shows on the hangar's walls or roof, and its nose shows in the door", () => {
  for (const type of TYPES) {
    let hidden = 0;
    for (let y = 30; y > 14; y -= 0.5) {
      const a = entering(type, y), e = view.aircraftSprite(a, a.x, a.y, a.z, true);
      if (touchesWalls(e.pose)) break;
      const on = pixels(e).filter(([u, v]) => wellOn(u, v));
      assert.equal(on.length, 0, `type ${type} at ${y}: ${on.length} pixels on the hangar`);
      hidden = Math.max(hidden, pixels(view.aircraftSprite({ ...a, next: null }, a.x, a.y, a.z, true)).length - pixels(e).length);
    }
    /* The shortest one's wings are at the door before its nose is behind the wall. */
    assert.ok(hidden > 0 || type === 0, `type ${type}'s nose goes behind the wall`);
  }
});

test("wings wider than the door touch its posts as they get there, and an aircraft clear of it does not", () => {
  for (const type of TYPES) {
    assert.ok(!touchesWalls(placePlane(entering(type, 32), 5, 32, 0).pose), `type ${type} clear of the door`);
  }
  for (const type of [2, 3, 4]) assert.ok(touchesWalls(placePlane(entering(type, 6), 5, 6, 0).pose), `type ${type}'s wings in the walls`);
});

test("the points an aircraft breaks up into at the door never fly over the hangar", () => {
  for (const type of TYPES) {
    const a = { ...entering(type, 19), route: [] }, v = { ...view, dissolves: [] };
    v.dissolve(a);
    const start = v.dissolvePixels(false).length;
    const over = (e) => wellOn(e[5] + 0.5 - 4000, e[6] + 0.5 - 4000);
    const from = new Set(v.dissolvePixels(false).filter(over).map((e) => e.pixel.join()));
    assert.ok(start > 100);
    for (const t of [0.1, 0.25, 0.5, 0.8]) {
      v.dissolves[0].t = t;
      const strays = v.dissolvePixels(false).filter((e) => over(e) && !from.has(e.pixel.join()));
      assert.equal(strays.length, 0, `type ${type} after ${t} s`);
    }
  }
});
