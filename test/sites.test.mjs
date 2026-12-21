import assert from "node:assert/strict";
import { test } from "node:test";
import { Heap } from "../assets/js/world/heap.js";
import { GROUND_SEA, GROUND_SHORE } from "../assets/js/world/map.js";
import { Survey } from "../assets/js/world/sites.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";
import { makeRandom } from "../assets/js/world/random.js";

test("a heap gives its values back lowest priority first, pushed and popped in any order", () => {
  const rnd = makeRandom(5), heap = new Heap();
  let held = [];
  for (let i = 0; i < 3000; i++) {
    if (held.length && rnd.range(3) === 0) {
      const prio = heap.pop();
      assert.equal(prio, Math.min(...held));
      held.splice(held.indexOf(prio), 1);
    } else {
      const prio = rnd.range(200);
      heap.push(prio, prio);
      held.push(prio);
    }
    assert.equal(heap.size, held.length);
  }
  held = held.sort((a, b) => a - b);
  assert.deepEqual(held.map(() => heap.pop()), held);
});

test("a survey tells whether any tile of a rectangle is taken, as looking at each would", () => {
  const w = new World(3, TOWN_DATA), survey = new Survey(w), rnd = makeRandom(9);
  const taken = (t) => w.ground[t] === GROUND_SEA || w.ground[t] === GROUND_SHORE || w.road[t] > 0 || w.house[t] >= 0 || w.airportTile[t] !== -1;
  let clear = 0;
  for (let i = 0; i < 4000; i++) {
    const x0 = 40 + rnd.range(100), y0 = 40 + rnd.range(100), x1 = x0 + rnd.range(9), y1 = y0 + rnd.range(9);
    let land = false, works = false;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        land ||= taken(x + y * w.size);
        works ||= w.factoryTile[x + y * w.size] >= 0;
      }
    }
    if (!land) clear++;
    assert.equal(survey.taken.any(x0, y0, x1, y1), land);
    assert.equal(survey.works.any(x0, y0, x1, y1), works);
  }
  assert.ok(clear > 100, "some of them clear");
});

test("a site is passed over only when a road from it could not reach the town", () => {
  /* Seed 27 has a town cut off from most of the land round it. */
  const passed = [], built = World.prototype.buildFactory, ask = Survey.prototype.mayReach;
  let searches = 0;
  World.prototype.buildFactory = function (site, town) { searches++; return built.call(this, site, town); };
  Survey.prototype.mayReach = function (site, layout, town) {
    const may = ask.call(this, site, layout, town);
    if (!may && site.colour !== undefined && passed.length < 40) {
      passed.push(site);
      assert.equal(built.call(this.w, site, town), false, `the site at ${site.x},${site.y}`);
    }
    return may;
  };
  try {
    new World(27, TOWN_DATA);
  } finally {
    World.prototype.buildFactory = built;
    Survey.prototype.mayReach = ask;
  }
  assert.equal(passed.length, 40);
  assert.ok(searches < 40, `${searches} searches`);
});
