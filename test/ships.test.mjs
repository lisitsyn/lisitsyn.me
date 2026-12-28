import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { findAnchorages, shipMethods } from "../assets/js/vehicles/ships.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";
import { makeRandom } from "../assets/js/world/random.js";

const FRAME = 1 / 60, SHIP_SPEED = 12;

let realRandom;
beforeEach(() => {
  const rnd = makeRandom(4241);
  realRandom = Math.random;
  Math.random = () => rnd.next() / 4294967296;
});
afterEach(() => {
  Math.random = realRandom;
});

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
    const w = new World(seed, TOWN_DATA), n = w.size - 1;
    for (const a of findAnchorages(w)) {
      seen++;
      assert.ok(a.berths.length >= 4, `${a.berths.length} berths`);
      assert.ok(w.towns.some((t) => Math.hypot(t.x - a.x, t.y - a.y) <= Math.ceil(Math.sqrt(t.radii[0])) + 14), "off a town");
      for (const b of a.berths) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) assert.ok(w.isSea((b.x + dx + n) % n, (b.y + dy + n) % n), `open sea round berth ${b.x},${b.y}`);
        for (const c of a.berths) if (c !== b) assert.ok(Math.hypot(c.x - b.x, c.y - b.y) >= 2, "berths apart");
      }
    }
  }
  assert.ok(seen >= 4, `${seen} anchorages`);
});

test("a cargo ship bound for a berth anchors on it, swings to lie near the wind, and sails on again", () => {
  const berth = { x: 56, y: 50, ship: null };
  const ship = { type: 1, x: 50 * 16 + 8, y: 50 * 16 + 8, tx: 50, ty: 50, dir: 2, berth, tries: 0 };
  berth.ship = ship;
  const view = { world: ocean, ships: [ship], anchorages: [{ x: 56, y: 50, berths: [berth] }], shipWind: 6 };
  let anchoredAt = null, swings = [], dir = null, sailedOn = false;
  for (let f = 0; f < 20 * 60 / FRAME && !sailedOn; f++) {
    shipMethods.updateShips.call(view, FRAME);
    view.shipWind = 6;
    if (ship.anchored > 0) {
      if (!anchoredAt) {
        anchoredAt = [ship.x, ship.y];
        assert.deepEqual(anchoredAt, [56 * 16 + 8, 50 * 16 + 8], "stops on the berth");
        assert.equal(berth.ship, ship, "holding it");
        dir = ship.dir;
      }
      assert.deepEqual([ship.x, ship.y], anchoredAt, "lies still");
      if (ship.dir !== dir) {
        assert.equal(Math.min((ship.dir - dir + 8) % 8, (dir - ship.dir + 8) % 8), 1, "swings a step at a time");
        swings.push(ship.dir);
        dir = ship.dir;
      }
    } else if (anchoredAt) sailedOn = true;
  }
  assert.ok(anchoredAt, "anchors");
  assert.ok(Math.min((dir - 6 + 8) % 8, (6 - dir + 8) % 8) <= 2, `lying near the wind (${dir})`);
  assert.ok(sailedOn, "sails on in the end");
  assert.equal(berth.ship, null, "the berth free again");
});

test("cargo ships near an anchorage with free berths now and then head for one; ferries never do", () => {
  const berths = [];
  for (let y = 46; y <= 54; y += 2) for (let x = 46; x <= 54; x += 2) berths.push({ x, y, ship: null });
  const ships = [];
  for (let i = 0; i < 30; i++) {
    const tx = 40 + ((i * 7) % 21), ty = 40 + ((i * 11) % 21);
    ships.push({ type: i % 3, x: tx * 16 + 8, y: ty * 16 + 8, tx, ty, dir: i % 8 });
  }
  const view = { world: ocean, ships, anchorages: [{ x: 50, y: 50, berths }] };
  const bound = new Set();
  for (let f = 0; f < 60 / FRAME; f++) {
    shipMethods.updateShips.call(view, FRAME);
    for (const k of ships) if (k.berth || k.anchored > 0) bound.add(k);
  }
  const kinds = [...bound].map((k) => k.type);
  assert.ok(kinds.length >= 3 && kinds.length < 20, `${kinds.length} of 20 tankers and cargo ships`);
  assert.ok(!kinds.includes(2), "no ferry");
  for (const b of berths) assert.ok(!b.ship || b.ship.berth === b, "a berth held by the ship bound for it");
});

test("ferries never anchor", () => {
  const berth = { x: 56, y: 50, ship: null };
  const ferry = { type: 2, x: 50 * 16 + 8, y: 50 * 16 + 8, tx: 50, ty: 50, dir: 2 };
  const view = { world: ocean, ships: [ferry], anchorages: [{ x: 56, y: 50, berths: [berth] }] };
  for (let f = 0; f < 10 * 60 / FRAME; f++) {
    shipMethods.updateShips.call(view, FRAME);
    assert.ok(!(ferry.anchored > 0) && !ferry.berth);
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

test("a toot rises from the ship as text, and none with the ships hidden", async () => {
  const { SHOW_SHIPS, setOn } = await import("../assets/js/page/settings.js");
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
