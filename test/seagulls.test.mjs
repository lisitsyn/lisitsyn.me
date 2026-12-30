import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { FLOCK_COAST, FLOCK_SHIP, GULL_CELL, GULL_FLAPPING, GULL_GLIDING, GULL_HANGING, GULLS, WINGS, gullCell, gullMethods, gullPicture, gullTurn, shorePlaces } from "../assets/js/extras/seagulls.js";
import { DIR_DELTA, GROUND_SHORE } from "../assets/js/world/map.js";
import { makeRandom } from "../assets/js/world/random.js";
import { GULL_MODEL } from "../assets/js/extras/gullmodel.js";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { checkModels, drawWhole, worldOf } from "./helpers.mjs";

const world = worldOf(7), P = (world.size - 1) * 16, realRandom = Math.random;
beforeEach(() => {
  const rnd = makeRandom(4);
  Math.random = () => rnd.range(1 << 20) / (1 << 20);
  globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) }) };
});
afterEach(() => {
  Math.random = realRandom;
  delete globalThis.document;
});

function flying(ships) {
  const view = { ...gullMethods, world, ships: ships || [], start: world.startTile(), period: () => P, updateMode() {} };
  view.attachSeagulls();
  return view;
}
const apart = (a, b) => Math.hypot(...["x", "y"].map((c) => a[c] - b[c] - Math.round((a[c] - b[c]) / P) * P));

test("flocks start over the shore, one of them on the shore nearest the start", () => {
  const view = flying(), [sx, sy] = view.start.map((t) => t * 16), at = { x: sx, y: sy };
  assert.ok(view.flocks.length > 1 && view.gulls.length >= 3 * view.flocks.length);
  for (const f of view.flocks) assert.equal(world.ground[(f.x >> 4) + (f.y >> 4) * world.size], GROUND_SHORE);
  const nearest = Math.min(...shorePlaces(world).map(([x, y]) => apart({ x, y }, at)));
  assert.equal(apart(view.flocks[0], at), nearest);
});

test("gulls keep on the map and by their flock's place, over the ground, and flap, glide and hang", () => {
  const view = flying(), seen = new Set();
  view.flocks.forEach((f) => { f.left = Infinity; });
  for (let i = 0; i < 60 * 90; i++) {
    const before = view.gulls.map((k) => ({ x: k.x, y: k.y, heading: k.heading }));
    view.updateSeagulls(1 / 60);
    view.gulls.forEach((k, j) => {
      seen.add(k.state);
      assert.ok(k.x >= 0 && k.x < P && k.y >= 0 && k.y < P, "on the map");
      if (k.way === 1) assert.ok(Math.abs(apart(k, before[j]) - k.speed / 60) < 1e-6, "at its own steady speed");
      else assert.ok(apart(k, before[j]) < 48 / 60, "never in a jump");
      assert.ok(apart(k, k.flock) < 110, "by its flock's place");
      assert.ok(k.z > world.pixelZ(k.x, k.y) + 4, "clear of the ground");
    });
  }
  assert.deepEqual([...seen].sort(), [GULL_FLAPPING, GULL_GLIDING, GULL_HANGING]);
});

test("a gull hanging faces the wind and stays put but for slipping across it, whichever way it blows, then flies on", () => {
  for (let d = 0; d < 8; d++) {
    const view = flying(), k = view.gulls[0], n = Math.hypot(...DIR_DELTA[d]), [ux, uy] = DIR_DELTA[d].map((v) => v / n);
    view.shipWind = d;
    Object.assign(k, { state: GULL_HANGING, left: 20, heading: Math.atan2(uy, ux), way: 0, hung: 0, lean: 0.4, height: 200, z: 200 + world.pixelZ(k.x, k.y) });
    /* Level ground, so no hill makes it climb. */
    view.world = { pixelZ: () => k.z - 200 };
    const from = { x: k.x, y: k.y };
    let across = 0, along = 0;
    for (let i = 0; i < 60 * 16; i++) {
      view.updateSeagulls(1 / 60);
      const [dx, dy] = ["x", "y"].map((c) => k[c] - from[c] - Math.round((k[c] - from[c]) / P) * P);
      across = Math.max(across, Math.abs(dx * uy - dy * ux));
      along = Math.max(along, Math.abs(dx * ux + dy * uy));
      assert.equal(k.state, GULL_HANGING);
      assert.ok(Math.cos(k.heading) * ux + Math.sin(k.heading) * uy > 0.9, "facing the wind");
    }
    assert.ok(across > 8 && across < 30, `${across} across the wind`);
    assert.ok(along < 16, `${along} along it`);
    /* It may hang again after, so not at the end of the time, but in it. */
    let most = 0;
    for (let i = 0; i < 60 * 8; i++) {
      view.updateSeagulls(1 / 60);
      most = Math.max(most, k.way);
    }
    assert.equal(most, 1);
  }
});

test("gulls hang now and then, not most of the time", () => {
  const view = flying();
  let hanging = 0, all = 0;
  for (let i = 0; i < 20 * 240; i++) {
    view.updateSeagulls(1 / 20);
    hanging += view.gulls.filter((k) => k.state === GULL_HANGING).length;
    all += view.gulls.length;
  }
  assert.ok(hanging / all > 0.08 && hanging / all < 0.4, `${(hanging / all * 100).toFixed(0)}% of the time`);
});

test("a flock trails a ship that passes, and goes back to the coast once it anchors", () => {
  const ship = { x: 0, y: 0, anchored: 0 }, view = flying([ship]), flock = view.flocks[0];
  Object.assign(ship, { x: flock.x, y: flock.y });
  for (let i = 0; i < 200 && flock.state !== FLOCK_SHIP; i++) {
    Object.assign(flock, { left: 0, x: ship.x, y: ship.y });
    view.updateSeagulls(0);
  }
  assert.equal(flock.state, FLOCK_SHIP);
  flock.left = Infinity;
  const mine = view.gulls.filter((k) => k.flock === flock);
  for (let i = 0; i < 60 * 60; i++) {
    ship.x = (ship.x + 12 / 60) % P;
    view.updateSeagulls(1 / 60);
  }
  for (const k of mine) assert.ok(apart(k, ship) < 130, `${apart(k, ship)} from the ship`);
  ship.anchored = 30;
  view.ships = [];
  view.updateSeagulls(1 / 60);
  assert.equal(flock.state, FLOCK_COAST);
  assert.equal(world.ground[(flock.x >> 4) + (flock.y >> 4) * world.size], GROUND_SHORE);
});

test("a gull's model is low-poly, its faces convex and flat, and whole in the window however it is turned", () => {
  checkModels(GULL_MODEL, 100, 300, "gull");
  for (let i = 0; i < 8; i++) drawWhole(GULLS, 0, i * Math.PI / 4, (i % 5 - 2) * Math.PI / 4, zoomOf("gull", 0), 80, 60);
});

test("every view of a gull fits its cell, in one piece", () => {
  for (let h = 0; h < 32; h++) {
    WINGS.forEach((_, row) => {
      const data = gullPicture(h / 16 * Math.PI, row), left = new Set();
      for (let p = 0; p < GULL_CELL * GULL_CELL; p++) if (data[p * 4 + 3]) left.add(p);
      assert.ok(left.size >= 8, `heading ${h}, wings ${row}: ${left.size} pixels`);
      left.forEach((p) => { assert.ok(p % GULL_CELL % (GULL_CELL - 1) && p >= GULL_CELL && p < GULL_CELL * (GULL_CELL - 1), `heading ${h}, wings ${row}`); });
      const next = [[...left][0]];
      while (next.length) {
        const p = next.pop();
        if (left.delete(p)) for (const d of [-GULL_CELL - 1, -GULL_CELL, -GULL_CELL + 1, -1, 1, GULL_CELL - 1, GULL_CELL, GULL_CELL + 1]) next.push(p + d);
      }
      assert.equal(left.size, 0, `in one piece, heading ${h}, wings ${row}`);
    });
  }
});

test("a gull's beak points the way it flies", () => {
  for (let h = 0; h < 8; h++) {
    const heading = h * Math.PI / 4, turn = gullTurn(heading), dx = Math.cos(heading), dy = Math.sin(heading);
    /* On screen: right is y - x, and away from the viewer is -(x + y). */
    assert.ok(Math.abs(Math.cos(turn) - (dy - dx) / Math.SQRT2) < 1e-9 && Math.abs(Math.sin(turn) + (dx + dy) / Math.SQRT2) < 1e-9, `${h}`);
  }
});

test("a gull leans into its turns, its lower wing on the inside, and beats its wings right through", () => {
  const lean = (turning) => WINGS[gullCell({ heading: 1, state: GULL_GLIDING, time: 0, turning })[1]][2];
  /* Its heading grows to its left. */
  assert.ok(lean(1) > 0 && lean(-1) < 0 && lean(0) === 0);
  const view = flying(), seen = new Set(), leaning = new Set();
  for (let i = 0; i < 60 * 60; i++) {
    view.updateSeagulls(1 / 60);
    view.gulls.forEach((k) => {
      const [col, row] = gullCell(k);
      assert.ok(col >= 0 && col < 32 && row >= 0 && row < WINGS.length);
      seen.add(row);
      if (WINGS[row][2]) leaning.add(Math.sign(WINGS[row][2]) === Math.sign(k.turning));
    });
  }
  assert.equal(seen.size, WINGS.length);
  assert.deepEqual([...leaning], [true]);
});

test("a press finds a gull where it is drawn", () => {
  const view = flying(), k = view.gulls[0];
  Object.assign(view, { scale: 2, canvas: { width: 400, height: 400 }, originAt: () => [200 - (k.y - k.x) * 4, 200 - (k.x + k.y - k.z) * 2] });
  view.gulls = [k];
  assert.deepEqual(view.gullAt(201, 199), { kind: "gull", type: 0, turn: gullTurn(k.heading) });
  assert.equal(view.gullAt(230, 200), null);
});

test("now and then a gull in view calls, over it, in a gull's voice, once the font is in", () => {
  const view = flying(), calls = [], shows = () => true;
  const fromGull = (p) => view.gulls.some((k) => p[0] === (k.y - k.x) * 2 && p[1] < k.x + k.y - k.z);
  Object.assign(view, { textPointShows: (p) => shows(p), addTextAt: (p, text, colour, tile) => { calls.push({ text, colour, tile, over: fromGull(p) }); } });
  for (let i = 0; i < 60 * 30; i++) view.updateSeagulls(1 / 60);
  assert.equal(calls.length, 0, "silent before the font has loaded");
  view.gullsCall = true;
  for (let i = 0; i < 60 * 120; i++) view.updateSeagulls(1 / 60);
  /* A flock calls every 6 to 20 seconds. */
  assert.ok(calls.length >= view.flocks.length * 5 && calls.length <= view.flocks.length * 21, `${calls.length} calls`);
  const voices = new Set(calls.map((c) => c.text));
  assert.ok(voices.has("MEW") && voices.has("KEE-OW"), [...voices].join());
  assert.ok(![...voices].some((v) => /MEOW/.test(v)), "seagulls are not cats");
  for (const c of calls) {
    assert.equal(c.tile, -1);
    assert.ok(c.over, "rising from just over a gull");
  }
});

test("a gull out of view, or behind a window, does not call", () => {
  const view = flying(), calls = [];
  Object.assign(view, { gullsCall: true, textPointShows: () => false, addTextAt: () => { calls.push(1); } });
  for (let i = 0; i < 60 * 60; i++) view.updateSeagulls(1 / 60);
  assert.equal(calls.length, 0);
});
