import assert from "node:assert/strict";
import { test } from "node:test";
import { LIVE_SIZE, MESH_FIELDS, MESH_INSTANCE_FIELDS, layOutPoses, meshVertices } from "../assets/js/render/meshes.js";
import { picturedPose } from "../assets/js/render/posepictures.js";
import { RAMP_COLOURS } from "../assets/js/render/shaders/meshes.js";
import { aircraftMethods, buffet, lean } from "../assets/js/vehicles/aircraft.js";
import { helicopterMethods, leanHelicopter } from "../assets/js/vehicles/helicopter.js";
import { FIRST, HELICOPTER, MODELS, MOST_REACH, REFLECTION, SHADOW, easeTurn, mayShow, placer, poseOf, seat, spun, steepness, turnBetween, turnOfDir } from "../assets/js/vehicles/poses.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { trainMethods } from "../assets/js/vehicles/trains.js";
import { truckMethods } from "../assets/js/vehicles/trucks.js";
import { PLACING } from "./helpers.mjs";

const COUNTS = { train: 5, road: 6, car: 12, ship: 3, aircraft: 7, cyclist: 4 };
const screen = { ...PLACING, scale: 2, canvas: { width: 4000, height: 4000 }, world: { pixelZ: () => 0 }, originAt: () => [2000, 2000] };

/* What is drawn of a pose, as [left, top, right, bottom] from its origin. */
function drawn(pose) {
  const pic = picturedPose(pose), box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let y = 0; y < pic.height; y++) {
    for (let x = 0; x < pic.width; x++) {
      if (!pic.data[(y * pic.width + x) * 4 + 3]) continue;
      const px = x + pose.box[0], py = y + pose.box[1];
      box[0] = Math.min(box[0], px);
      box[1] = Math.min(box[1], py);
      box[2] = Math.max(box[2], px + 1);
      box[3] = Math.max(box[3], py + 1);
    }
  }
  return box;
}

test("however it is turned, pitched and banked, a model stays in its box, its rotor too", () => {
  for (const kind in COUNTS) {
    for (let type = 0; type < COUNTS[kind]; type++) {
      for (let i = 0; i < 24; i++) {
        for (const more of [{}, { pitch: 0.3, roll: 0.5, spin: i }, { pitch: -0.25, roll: -0.5, spin: 2 * i }, { part: SHADOW }, { part: REFLECTION }]) {
          const pose = poseOf(kind, type, i * Math.PI / 12 + 0.1, more), place = placer(pose), [left, top, w, h] = pose.box;
          assert.ok(pose.box.every(Number.isInteger));
          for (const face of MODELS[FIRST[kind] + type].faces) {
            for (const p of face.points) {
              const [x, y] = place(spun(face, p, pose.spin));
              assert.ok(x >= left && x <= left + w && -y >= top && -y <= top + h, `${kind} ${type}, turn ${i}: ${x}, ${-y} in ${pose.box}`);
            }
          }
        }
      }
    }
  }
});

test("a model turns smoothly and sits where its sprite was", () => {
  const box = [20, 10, -12, -9], at = seat("train", 0, [[box]]);
  for (let dir = 0; dir < 8; dir++) {
    const turn = turnOfDir(dir), off = at(0, turn), b = drawn(poseOf("train", 0, turn));
    assert.ok(Math.abs((b[0] + b[2]) / 2 + off[0] + 2) <= 1 && Math.abs((b[1] + b[3]) / 2 + off[1] + 4) <= 1, `Direction ${dir}: middle ${b} moved ${off}`);
  }
  for (let t = 0; t < 2 * Math.PI; t += 0.01) {
    const a = at(0, t), b = at(0, t + 0.01);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.2, `no jump at ${t}`);
  }
});

test("a turn is eased the short way round, and done at once with nothing to turn from", () => {
  assert.equal(easeTurn(undefined, 2, 0.1), 2);
  assert.ok(Math.abs(easeTurn(3, -3, 0.1) - 3.1) < 1e-9, "past half a turn, on round");
  assert.ok(Math.abs(easeTurn(-3, 3, 0.1) + 3.1) < 1e-9);
  assert.equal(easeTurn(1, 1.05, 0.1), 1.05);
  assert.ok(Math.abs(turnBetween(0.1, 2 * Math.PI - 0.1) + 0.2) < 1e-9);
});

test("a truck and a train's car lean back up a slope and forward down it", () => {
  const world = { pixelZ: (x) => x / 2 };
  for (const [methods, sprite, k] of [
    [truckMethods, "truckSprite", { type: 0, x: 50, y: 50 }], [trainMethods, "carSprite", { type: 0, x: 50, y: 50 }],
  ]) {
    const view = Object.assign(Object.create(methods), screen, { world });
    const up = view[sprite]({ ...k, dir: 5, way: [1, 0] }), down = view[sprite]({ ...k, dir: 1, way: [-1, 0] });
    assert.ok(Math.abs(up.pose.pitch - steepness(8, 16)) < 1e-9, `${sprite}: ${up.pose.pitch}`);
    assert.ok(Math.abs(down.pose.pitch + steepness(8, 16)) < 1e-9);
    const place = placer(up.pose), nose = place([10, 0, 0]), flat = placer({ ...up.pose, pitch: 0 })([10, 0, 0]);
    assert.ok(nose[1] > flat[1], "its nose higher");
  }
});

test("an aircraft banks into its turns, its nose up as it climbs, and is level on the ground", () => {
  const a = { type: 1, dir: 2, x: 0, y: 0, z: 200, heading: 0 }, dt = 1 / 60;
  function fly(turning, climbing, seconds) {
    for (let t = 0; t < seconds; t += dt) {
      const from = [a.x, a.y, a.z];
      a.heading += turning * dt;
      a.x += Math.cos(a.heading) * 70 * dt;
      a.y += Math.sin(a.heading) * 70 * dt;
      a.z += climbing * dt;
      lean(a, from, dt);
    }
  }
  fly(0, 10, 3);
  assert.ok(a.pitch > 0.03 && Math.abs(a.bank) < 1e-6, `climbing: ${a.pitch}`);
  const before = a.facing;
  fly(0.4, 0, 2);
  assert.ok(Math.abs(a.pitch) < 0.01 && Math.abs(a.bank) > 0.1, `turning: ${a.bank}`);
  /* The wing on the inside of the turn is the lower one: roll is the left wing up. */
  assert.ok(Math.sign(a.bank) === -Math.sign(turnBetween(before, a.facing)), "into the turn");
  a.ground = a.z - 200;
  for (let i = 0; i < 9; i++) {
    fly(0, -20, 1);
    assert.ok(a.pitch > -0.001 && a.pitch < 0.1, `sinking without diving: ${a.pitch}`);
  }
  fly(0, -10, 1.5);
  assert.ok(a.pitch > 0.08, `its nose up to touch down: ${a.pitch}`);
  a.route = [{}];
  fly(0, 0, 3);
  assert.ok(Math.abs(a.bank) < 0.001 && Math.abs(a.pitch) < 0.001);
});

test("a helicopter turns to the way it flies, nose down, and hovers level", () => {
  const h = { dir: 2, x: 0, y: 0 };
  for (let i = 0; i < 120; i++) {
    h.x += 1;
    leanHelicopter(h, h.x - 1, h.y, 1 / 60);
  }
  assert.ok(Math.abs(turnBetween(h.facing, turnOfDir(5))) < 1e-6 && h.pitch < -0.1, `${h.facing}, ${h.pitch}`);
  for (let i = 0; i < 180; i++) leanHelicopter(h, h.x, h.y, 1 / 60);
  assert.ok(Math.abs(h.pitch) < 0.001);
  assert.ok(Math.abs(turnBetween(h.facing, turnOfDir(5))) < 1e-6, "still facing that way");
});

test("no ship as drawn turns faster than it can swing, but one that leaves its berth backwards", () => {
  const ship = { type: 0, x: 808, y: 808, tx: 50, ty: 50, dir: 2 }, dt = 1 / 60;
  const view = { world: { size: 101, isSea: () => true, isRoll: () => false, isRig: () => false }, ships: [ship] };
  let last = null, turned = 0;
  for (let i = 0; i < 120 / dt; i++) {
    shipMethods.updateShips.call(view, dt);
    if (last !== null) {
      const by = Math.abs(turnBetween(last, ship.facing));
      assert.ok(by < 2.3 * dt, `${by} in a frame`);
      turned += by;
    }
    last = ship.facing;
  }
  assert.ok(turned > 1, "it did turn");
});

test("every pose in view has a cell of its own in the models' texture, and its sprites are taken from there", () => {
  const sprites = [], held = {};
  for (const kind in COUNTS) for (let i = 0; i < 40; i++) sprites.push(Object.assign([null, 0, 0, 9, 9, 0, 0, 18, 18], { pose: poseOf(kind, i % COUNTS[kind], i / 5) }));
  const point = Object.assign([null, 0, 0, 1, 1, 0, 0, 2, 2], { pose: sprites[0].pose, pixel: [3, 4] }), plain = [{}, 5, 6, 7, 8, 0, 0, 7, 8];
  layOutPoses(held, [...sprites, point, plain]);
  assert.equal(held.count, sprites.length);
  assert.equal(held.draws.reduce((n, d) => n + d[2], 0), sprites.length);
  assert.ok(held.height <= LIVE_SIZE);
  assert.deepEqual(plain, [{}, 5, 6, 7, 8, 0, 0, 7, 8]);
  assert.deepEqual([point[1] - sprites[0][1], point[2] - sprites[0][2]], [3, 4]);
  const cells = sprites.map((e) => [e[1], e[2], e[1] + e.pose.box[2], e[2] + e.pose.box[3]]);
  cells.forEach((a, i) => {
    assert.ok(a[0] >= 0 && a[1] >= 0 && a[2] <= LIVE_SIZE && a[3] <= held.height);
    for (const b of cells.slice(i + 1)) assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${a} and ${b}`);
  });
  held.draws.forEach(([model, first, count]) => {
    for (let i = first; i < first + count; i++) {
      const [x, y, turn] = held.data.subarray(i * MESH_INSTANCE_FIELDS), e = sprites.find((s) => s.pose.model === model && Math.fround(s.pose.turn) === turn);
      assert.deepEqual([x, y], [e[1] - e.pose.box[0], e[2] - e.pose.box[1]], "its origin");
    }
  });
});

test("with more in view than the texture holds, those left out are not drawn at all", () => {
  const sprites = Array.from({ length: 400 }, (_, i) => Object.assign([null, 0, 0, 9, 9, 0, 0, 18, 18], { pose: poseOf("ship", 1, i / 60) }));
  const held = layOutPoses({}, sprites), out = sprites.filter((e) => !e[7]);
  assert.ok(out.length > 0 && held.count === sprites.length - out.length);
  assert.ok(out.every((e) => !e[3] && !e[4] && !e[8]));
});

test("the models' corners are whole triangles, their colours few enough for any phone's shaders", () => {
  const { data, ranges } = meshVertices();
  assert.equal(ranges.length, MODELS.length);
  assert.ok(data.every(Number.isFinite));
  let next = 0;
  for (const [first, count] of ranges) {
    assert.equal(first, next);
    assert.equal(count % 3, 0);
    next += count;
  }
  assert.equal(data.length, next * MESH_FIELDS);
  assert.ok(RAMP_COLOURS.length <= 200, `${RAMP_COLOURS.length} of the 224 uniform vectors every device has`);
});

test("an aircraft's shadow lies flat under it, all black", () => {
  const view = Object.assign(Object.create(aircraftMethods), screen, { aircraft: [{ type: 4, dir: 2, x: 0, y: 0, z: 90, ground: 0, bank: 0.4 }] });
  const [{ e, shadow }] = view.aircraftShadowSprites(), pic = picturedPose(e.pose);
  assert.ok(shadow);
  let dark = 0;
  for (let i = 0; i < pic.data.length; i += 4) {
    if (!pic.data[i + 3]) continue;
    dark++;
    assert.equal(pic.data[i] + pic.data[i + 1] + pic.data[i + 2], 0);
  }
  assert.ok(dark > 300, `${dark} pixels`);
  assert.equal(HELICOPTER, COUNTS.aircraft - 1);
});

test("the helicopter comes for the cat as soon as there is a cat, waiting for no image, and is drawn whole", () => {
  const view = Object.assign(Object.create(helicopterMethods), screen, {
    cat: { x: 0, y: 0, z: null }, helicopter: null, nearCamera: (x, y) => [x, y], catSpots: () => [[900, 0]], offScreenReach: () => 800, hookZ: () => 30, updateMode() {},
  });
  assert.equal(view.launchHelicopter(true), true);
  const h = view.helicopter, e = view.helicopterSprite(h, h.x, h.y, h.z);
  assert.ok(picturedPose(e.pose).data.some((v) => v), "drawn");
  assert.equal(view.launchHelicopter(true), false, "busy with this visit");
});

test("the wind rocks an aircraft on its way in, a little, its nose into the wind, and it touches down straight and level", () => {
  for (const [from, side] of [[80, -1], [20, 1], [50, 0]]) {
    const a = { phase: "approach", heading: Math.PI, ground: 0, z: 72, wind: { from, knots: 14, seed: 7 } }, dt = 1 / 60;
    let last = null, rolled = 0;
    for (let t = 0; t < 8; t += dt) {
      a.z = Math.max(0, 72 - Math.max(0, t - 4) * 20);
      buffet(a, dt);
      const w = a.sway || { turn: 0, roll: 0, pitch: 0, across: 0, up: 0 };
      assert.ok(Math.abs(w.turn) <= 0.181 && Math.abs(w.roll) < 0.2 && Math.abs(w.across) <= 2.5 && Math.abs(w.up) <= 1.5);
      assert.ok(a.z + w.up >= 0, "never into the ground");
      if (last) for (const k in w) assert.ok(Math.abs(w[k] - last[k]) < 0.3, `${k} without a jump`);
      if (t > 2 && t < 4) assert.equal(Math.sign(Math.round(w.turn * 1000)) + 0, side, `wind ${from}: ${w.turn}`);
      rolled = Math.max(rolled, Math.abs(w.roll));
      last = w;
    }
    assert.ok(rolled > 0.05, `rocked: ${rolled}`);
    assert.equal(a.sway, null, "down");
  }
});

test("an aircraft that goes around leaves the wind behind smoothly", () => {
  const a = { phase: "approach", heading: Math.PI, ground: 0, z: 60, wind: { from: 80, knots: 14, seed: 3 } };
  for (let i = 0; i < 180; i++) buffet(a, 1 / 60);
  const before = a.sway.turn;
  a.phase = "goaround";
  a.wind = null;
  buffet(a, 1 / 60);
  assert.ok(Math.abs(a.sway.turn - before) < 0.01);
  for (let i = 0; i < 120; i++) buffet(a, 1 / 60);
  assert.equal(a.sway, null);
});

test("what is left out before its pose is worked out would not have shown", () => {
  const point = { x: 0, y: 0 }, sizes = { truckSprite: [truckMethods, "road"], riderSprite: [truckMethods, "cyclist"], shipSprite: [shipMethods, "ship"], carSprite: [trainMethods, "train"] };
  let furthest = 0;
  for (const [sprite, [methods, kind]] of Object.entries(sizes)) {
    const view = Object.assign(Object.create(methods), screen);
    for (let type = 0; type < COUNTS[kind]; type++) {
      for (let i = 0; i < 48; i++) {
        const facing = i * Math.PI / 24, way = [Math.cos(facing), Math.sin(facing)];
        const e = view[sprite]({ ...point, type, facing, way, dir: 0, front: [0, 0], back: [-way[0], -way[1]], pedals: 0 });
        if (!e) continue;
        const [x, y, w, h] = e.slice(5).map((v) => v / screen.scale), from = 2000 / screen.scale;
        furthest = Math.max(furthest, from - x, from - y, x + w - from, y + h - from);
      }
    }
  }
  assert.ok(furthest > 20 && furthest < MOST_REACH - 8, `${furthest} sprite pixels, with room for the swell and the slopes`);
  const far = Object.assign({}, screen, { originAt: () => [-MOST_REACH * 2 - 1, 2000] }), near = Object.assign({}, screen, { originAt: () => [-MOST_REACH * 2 + 1, 2000] });
  assert.ok(!mayShow(far, 0, 0, 0) && mayShow(near, 0, 0, 0));
});
