import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { shipMethods } from "../assets/js/vehicles/ships.js";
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
const ocean = { size: 101, isSea: () => true, isRoll: () => false };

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
