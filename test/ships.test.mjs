import assert from "node:assert/strict";
import { test } from "node:test";
import { SHOW_SHIPS, setOn } from "../assets/js/page/settings.js";
import { linerMethods } from "../assets/js/vehicles/liners.js";
import { blocked, findAnchorages, shipMethods } from "../assets/js/vehicles/ships.js";
import { seedRandom, worldOf } from "./helpers.mjs";

const FRAME = 1 / 60, SHIP_SPEED = 12;

seedRandom(4241);

/* A map that is all open sea. */
const ocean = { size: 101, isSea: () => true, isRoll: () => false, isRig: () => false };

test("a ship speeds up on a long straight course and slows down for every turn", () => {
  const ship = { type: 0, x: 50 * 16 + 8, y: 50 * 16 + 8, tx: 50, ty: 50, dir: 2 };
  const view = { world: ocean, ships: [ship] };
  let top = 0, turns = 0, dir = ship.dir, speed = null;
  for (let f = 0; f < 120 / FRAME; f++) {
    shipMethods.updateShips.call(view, FRAME);
    top = Math.max(top, ship.speed);
    if (ship.dir !== dir) {
      turns++;
      assert.ok(ship.speed < 0.65 * SHIP_SPEED, `turning from ${dir} to ${ship.dir} at ${ship.speed.toFixed(2)}`);
      dir = ship.dir;
    }
    if (speed !== null) assert.ok(Math.abs(ship.speed - speed) <= 2 * SHIP_SPEED * FRAME + 1e-9, `speed jumps from ${speed} to ${ship.speed}`);
    speed = ship.speed;
  }
  assert.ok(top > 1.4 * SHIP_SPEED, `top speed ${top.toFixed(2)}`);
  assert.ok(turns >= 5, `${turns} turns in two minutes`);
});

test("a ship that turns back for another pulls away from a standstill", () => {
  /* Head on along x: SW is +x, NE is -x. */
  const a = { type: 0, x: 50 * 16 + 8, y: 50 * 16 + 8, tx: 50, ty: 50, dir: 5 };
  const b = { type: 0, x: 51 * 16 + 8, y: 50 * 16 + 8, tx: 51, ty: 50, dir: 1 };
  const view = { world: ocean, ships: [a, b] };
  for (let f = 0; f < 3 / FRAME; f++) shipMethods.updateShips.call(view, FRAME);
  assert.ok(a.speed > 0 && a.speed < SHIP_SPEED, `speed ${a.speed.toFixed(2)} a moment after turning back`);
});

test("towns by the sea have an anchorage off them: berths on open sea, two tiles apart, near the town", () => {
  let seen = 0;
  for (const seed of [1, 2, 3, 4]) {
    const w = worldOf(seed), n = w.size - 1;
    for (const a of findAnchorages(w)) {
      seen++;
      assert.ok(a.berths.length >= 8, `${a.berths.length} berths`);
      assert.ok(w.towns.some((t) => Math.hypot(t.x - a.x, t.y - a.y) <= Math.ceil(Math.sqrt(t.radii[0])) + 26), "off a town");
      for (const b of a.berths) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) assert.ok(w.isSea((b.x + dx + n) % n, (b.y + dy + n) % n), `open sea round berth ${b.x},${b.y}`);
        for (const c of a.berths) if (c !== b) assert.ok(Math.hypot(c.x - b.x, c.y - b.y) >= 2, "berths apart");
      }
    }
  }
  assert.ok(seen >= 4, `${seen} anchorages`);
});

/* Two anchorages on the open sea, as tradingPosts() has them, each with berths for a ship or more. */
function posts(...places) {
  const all = places.map(([x, y, count]) => ({ x, y, port: { berth: [x, y], moor: [0, 1, 2, 3, 4, 5, 6, 7] }, berths: Array.from({ length: count }, (_, i) => ({ x: x + 2 * i, y, ship: null })) }));
  all.forEach((a) => {
    a.others = all.filter((b) => b !== a);
    a.berths.forEach((b) => { b.off = a; });
  });
  return all;
}

test("a trader books a berth off another town, sails there, anchors on it, swings to lie near the wind, and sails back", () => {
  const [from, to] = posts([30, 30, 1], [60, 50, 1]), [home] = from.berths, [berth] = to.berths;
  const ship = { type: 1, x: 30 * 16 + 8, y: 30 * 16 + 8, tx: 30, ty: 30, dir: 2, berth: home, anchored: 0.01, swing: 0, yawFor: 9, yaw: 0 };
  home.ship = ship;
  const view = { world: { ...ocean, isPier: () => false, isRock: () => false }, ships: [ship], shipWind: 6 };
  let dir = null, calls = 0, was = true;
  for (let f = 0; f < 40 * 60 / FRAME && calls < 2; f++) {
    shipMethods.updateShips.call(view, FRAME);
    view.shipWind = 6;
    const lies = ship.anchored > 0, at = lies && ship.berth;
    assert.equal(home.ship === ship, !(berth.ship === ship), "holds one berth: where it lies, or is bound");
    if (!lies) assert.ok(ship.goal, "always bound somewhere");
    if (lies && !was) {
      assert.equal(at, calls ? home : berth);
      assert.deepEqual([ship.x, ship.y], [at.x * 16 + 8, at.y * 16 + 8], "stops on the berth");
      calls++;
    } else if (lies && ship.dir !== dir) assert.equal(Math.min((ship.dir - dir + 8) % 8, (dir - ship.dir + 8) % 8), 1, "swings a step at a time");
    else if (!lies && was && calls) assert.ok(Math.min((dir - 6 + 8) % 8, (6 - dir + 8) % 8) <= 2, `lay near the wind (${dir})`);
    dir = ship.dir;
    was = lies;
  }
  assert.equal(calls, 2, "there and back");
});

test("a trader waits at anchor while no berth is free elsewhere", () => {
  const [from, to] = posts([30, 30, 1], [60, 50, 1]), ship = { type: 0, x: 488, y: 488, tx: 30, ty: 30, dir: 2, berth: from.berths[0], anchored: 0.01, swing: 0, yawFor: 9, yaw: 0 };
  from.berths[0].ship = ship;
  to.berths[0].ship = {};
  const view = { world: { ...ocean, isPier: () => false }, ships: [ship], shipWind: 2 };
  for (let t = 0; t < 30; t += FRAME) shipMethods.updateShips.call(view, FRAME);
  assert.ok(ship.anchored > 0 && !ship.goal);
  to.berths[0].ship = null;
  for (let t = 0; t < 11; t += FRAME) shipMethods.updateShips.call(view, FRAME);
  assert.equal(ship.goal, to.berths[0], "off once one is");
});

test("every ship has work, always: a lane, a dock or a berth to sail for or lie at, and the traders keep calling", () => {
  for (const seed of [1, 4, 5]) {
    const view = Object.assign(Object.create(shipMethods), linerMethods, { world: worldOf(seed), updateMode() {}, toot() {} });
    view.attachShips();
    view.attachLiners();
    const traders = view.ships.filter((k) => k.berth || k.goal), lay = new Map();
    assert.ok(traders.length >= 10, `seed ${seed}: ${traders.length} traders`);
    let calls = 0;
    for (let t = 0; t < 600; t += 0.1) {
      view.updateShips(0.1);
      for (const k of view.ships) assert.ok(k.lane || k.port || k.goal || k.berth, `seed ${seed}: a ship of type ${k.type} with nothing to do`);
      for (const k of traders) {
        if (k.anchored > 0 && lay.get(k) === false) calls++;
        lay.set(k, k.anchored > 0);
      }
    }
    assert.ok(calls >= traders.length / 2, `seed ${seed}: ${calls} calls by ${traders.length}`);
  }
});

/* Two ships `apart` tiles from each other along x, a sailing `dirA` and b `dirB`, for
 * `seconds`; returns who tooted when, and whether either ever stopped. */
function meet(dirA, dirB, { apart = 8, seconds = 10, more = {} } = {}) {
  const a = { type: 0, x: 50 * 16 + 8, y: 50 * 16 + 8, tx: 50, ty: 50, dir: dirA };
  const b = { type: 1, x: (50 + apart) * 16 + 8, y: 50 * 16 + 8, tx: 50 + apart, ty: 50, dir: dirB, ...more };
  const toots = [], view = { ...shipMethods, world: ocean, ships: [a, b], texts: [], toot(k) { toots.push([k === a ? "a" : "b", this.shipTime]); } };
  let stopped = false;
  for (let f = 0; f < seconds / FRAME; f++) {
    /* Straight on, but for what they do for each other. */
    [a, b].forEach((k) => {
      k.plan = k.plan || [];
      while (k.plan.length < 5) k.plan.push(k.plan[k.plan.length - 1] ?? k.dir);
    });
    view.updateShips(FRAME);
    stopped = stopped || a.stopped > 0 || b.stopped > 0;
  }
  return { a, b, toots, stopped };
}

test("two ships meeting head on toot once each, one answering the other, and pass on the right", () => {
  const { a, b, toots, stopped } = meet(5, 1);
  assert.deepEqual(toots.map((t) => t[0]), ["a", "b"]);
  assert.ok(toots[1][1] - toots[0][1] > 1 && toots[1][1] - toots[0][1] < 2, "the answer comes a moment later");
  assert.ok(!stopped, "neither stops or turns back");
  /* +x is down to the left on the screen, so starboard is -y for a and +y for b. */
  assert.ok(a.y < 50 * 16 + 8 && b.y > 50 * 16 + 8, `a at y ${a.y.toFixed(0)}, b at ${b.y.toFixed(0)}`);
});

test("ships sailing the same way, away from each other, at anchor or far apart do not toot", () => {
  assert.equal(meet(5, 5).toots.length, 0, "the same way");
  assert.equal(meet(1, 5, { apart: 3 }).toots.length, 0, "away from each other");
  assert.equal(meet(5, 1, { more: { anchored: 1000, swing: 0, yaw: 0, yawFor: 1000 } }).toots.length, 0, "one at anchor");
  assert.equal(meet(5, 1, { apart: 30, seconds: 3 }).toots.length, 0, "far apart");
});

test("a toot rises from the ship as text, and none with the ships hidden", () => {
  const said = [], view = { ...shipMethods, textPointShows: () => true, addTextAt: (p, text) => { said.push([...p, text]); } };
  const ship = { type: 1, x: 100, y: 300, dir: 5 };
  view.toot(ship);
  assert.equal(said.length, 1);
  const [u, v, text] = said[0];
  assert.equal(text, "TOOT");
  assert.ok(Math.abs(u - 400) < 50 && v < 400 && v > 330, `at ${u}, ${v}`);
  setOn(SHOW_SHIPS, false);
  try {
    view.toot(ship);
  } finally {
    setOn(SHOW_SHIPS, true);
  }
  assert.equal(said.length, 1);
});

test("a ship stops for one that comes straight at it, but not for one that passes clear of it", () => {
  const ship = (x, y, dir, more) => ({ type: 0, x, y, dir, ...more }), stops = (side, more) => blocked([ship(820, 800 + side, 1, more)], ship(800, 800, 5), 3056);
  assert.ok(stops(0) && stops(5) && stops(-5), "straight at it");
  assert.ok(!stops(10) && !stops(-10), "clear to either side");
  assert.ok(stops(10, { anchored: 5 }), "one at anchor is in the way");
});
