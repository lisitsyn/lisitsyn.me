import assert from "node:assert/strict";
import { test } from "node:test";
import { picturedPose } from "../assets/js/render/model.js";
import { RIDERS, RIDER_GAP, layTracks, ridersOf } from "../assets/js/vehicles/cyclists.js";
import { LEFT_LEG, MODELS, FIRST, RIGHT_LEG, poseOf, spun, turnBetween, turnOf } from "../assets/js/vehicles/poses.js";
import { CYCLISTS, newTruck, truckMethods } from "../assets/js/vehicles/trucks.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const DT = 1 / 60;

test("cyclists follow each other in line, each in the tracks of the first, round every corner", () => {
  const w = new World(3, TOWN_DATA), tiles = [...w.road.keys()].filter((t) => w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length);
  const groups = Array.from({ length: 8 }, (_, i) => newTruck(w, tiles[Math.floor(i * tiles.length / 8)], CYCLISTS));
  const view = Object.assign(Object.create(truckMethods), { world: w, trucks: groups }), last = new Map(), been = groups.map((k) => [[k.x, k.y]]);
  let bends = 0;
  for (let t = 0; t < 40; t += DT) {
    view.updateTrucks(DT);
    groups.forEach((k, i) => { been[i].push([k.x, k.y]); });
    if (t < 3) continue;
    view.riders().forEach((r, i) => {
      const before = last.get(i), k = Math.floor(i / RIDERS);
      last.set(i, r);
      if (before && Math.hypot(r.x - before.x, r.y - before.y) < 8) {
        assert.ok(Math.hypot(r.x - before.x, r.y - before.y) < 1, "never jumps");
        assert.ok(Math.abs(turnBetween(before.facing, r.facing)) < 0.6, `turns ${turnBetween(before.facing, r.facing)} in a frame`);
      }
      assert.ok(been[k].slice(-400).some((p) => Math.hypot(p[0] - r.front[0], p[1] - r.front[1]) < 0.5), "where the first has been");
      if (i % RIDERS) {
        const ahead = last.get(i - 1);
        assert.ok(Math.hypot(ahead.front[0] - r.front[0], ahead.front[1] - r.front[1]) <= RIDER_GAP + 1e-6, "no further behind");
        if (Math.abs(turnBetween(ahead.facing, r.facing)) > 0.3) bends++;
      }
    });
  }
  assert.ok(bends > 50, "the line bends");
});

test("their pedals turn as they ride and rest as they stand, and no two are in step", () => {
  const k = { x: 100, y: 100 }, pedals = () => ridersOf(k, [1, 0]).map((r) => r.pedals);
  layTracks(k);
  const at = pedals();
  assert.equal(new Set(at.map((p) => p.toFixed(2))).size, RIDERS);
  layTracks(k);
  assert.deepEqual(pedals(), at, "standing");
  let before = at[0];
  for (let i = 0; i < 100; i++) {
    k.x += 0.23;
    layTracks(k);
    const now = pedals()[0], by = (now - before + 2 * Math.PI) % (2 * Math.PI);
    assert.ok(by > 0.05 && by < 0.2, `evenly: ${by}`);
    before = now;
  }
});

test("before it has been anywhere, a group stands in line behind its first", () => {
  const riders = ridersOf({ x: 50, y: 60 }, [0, 1]);
  riders.forEach((r, i) => {
    assert.ok(Math.hypot(r.front[0] - 50, r.front[1] - (60 - i * RIDER_GAP)) < 1e-9);
    assert.ok(Math.abs(turnBetween(r.facing, turnOf([0, 1]))) < 1e-9);
  });
});

test("a cyclist's feet go round opposite each other, forwards at the top, and the hips stay put", () => {
  for (const face of MODELS[FIRST.cyclist].faces) {
    if (face.spin !== LEFT_LEG && face.spin !== RIGHT_LEG) continue;
    for (const p of face.points) {
      const up = spun(face, p, face.spin === LEFT_LEG ? -Math.PI / 2 : Math.PI / 2), on = spun(face, p, face.spin === LEFT_LEG ? -Math.PI / 2 + 0.1 : Math.PI / 2 + 0.1);
      assert.ok(up[2] >= p[2] - 1e-9 && on[0] >= up[0] - 1e-9, "forwards at the top");
      if (p[2] < 1.9) assert.ok(up[2] - p[2] > 0.85, "a foot goes round");
      if (p[2] > 5.3) assert.deepEqual(spun(face, p, 1).map((v) => v.toFixed(9)), p.map((v) => v.toFixed(9)), "a hip does not");
      assert.ok(spun(face, p, 0.5 * Math.PI)[2] > 0 && spun(face, p, -0.5 * Math.PI)[2] > 0, "above the road");
    }
  }
});

test("the four wear red, yellow, blue and white, from the front", () => {
  const liked = [(r, g, b) => r > 150 && g < 60 && b < 60, (r, g, b) => r > 200 && g > 150 && b < 130, (r, g, b) => b > 150 && r < 100, (r, g, b) => b > 190 && r > 120 && r < 230 && b > r];
  liked.forEach((is, type) => {
    const { data } = picturedPose(poseOf("cyclist", type, 0.6));
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] && is(data[i], data[i + 1], data[i + 2])) n++;
    assert.ok(n >= 4, `rider ${type}: ${n} pixels`);
  });
});
