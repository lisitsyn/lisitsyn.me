import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { earlyWorld, worldData } from "../assets/js/world/early.js";
import { routesOf } from "../assets/js/world/lanes.js";
import { tileSprites } from "../assets/js/world/tiles.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const SEED = 3;
const never = new Promise(() => {}), ready = Promise.resolve();

afterEach(() => { delete globalThis.self; });

test("the worker answers a seed with the world the page would generate itself", async () => {
  const answers = [];
  globalThis.self = { postMessage: (data) => { answers.push(structuredClone(data)); } };
  await import("../assets/js/world/worker.js");
  for (const seed of [0, SEED]) {
    globalThis.self.onmessage({ data: seed });
    const { world, software } = await earlyWorld(Promise.resolve(answers.pop()), seed, TOWN_DATA, ready);
    assert.equal(software, null, "no WebGL to ask");
    assert.ok(world instanceof World);
    assert.equal(world.town, TOWN_DATA, "with the page's own tables");
    const { tiles, routes, ...rest } = world, own = new World(seed, TOWN_DATA);
    assert.deepEqual(rest, { ...own });
    assert.deepEqual(tiles, tileSprites(own), "with its sprites listed as the page would");
    assert.deepEqual(routes, routesOf(own), "and its sea routes");
  }
});

test("without a worker, or where it fails or never answers, the page generates the world", async () => {
  const height = new World(SEED, TOWN_DATA).height;
  for (const made of [null, Promise.resolve(null), never]) {
    const { world, software } = await earlyWorld(made, SEED, TOWN_DATA, ready, 0);
    assert.ok(world instanceof World);
    assert.deepEqual(world.height, height);
    assert.equal(software, null);
  }
});

test("the worker is not given up on before the rest of the page is ready", async () => {
  let answer;
  const made = new Promise((resolve) => { answer = resolve; });
  const pending = earlyWorld(made, SEED, TOWN_DATA, never, 0), sent = worldData(new World(SEED, TOWN_DATA));
  sent.fromWorker = true;
  answer({ world: sent, software: true });
  const { world, software } = await pending;
  assert.equal(world.fromWorker, true);
  assert.equal(software, true);
});
