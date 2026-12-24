import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { earlyWorld, worldData } from "../assets/js/world/early.js";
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
    const world = await earlyWorld(Promise.resolve(answers.pop()), seed, TOWN_DATA, ready);
    assert.ok(world instanceof World);
    assert.equal(world.town, TOWN_DATA, "with the page's own tables");
    assert.deepEqual(world, new World(seed, TOWN_DATA));
  }
});

test("without a worker, or where it fails or never answers, the page generates the world", async () => {
  const height = new World(SEED, TOWN_DATA).height;
  for (const made of [null, Promise.resolve(null), never]) {
    const world = await earlyWorld(made, SEED, TOWN_DATA, ready, 0);
    assert.ok(world instanceof World);
    assert.deepEqual(world.height, height);
  }
});

test("the worker is not given up on before the rest of the page is ready", async () => {
  let answer;
  const made = new Promise((resolve) => { answer = resolve; });
  const pending = earlyWorld(made, SEED, TOWN_DATA, never, 0), sent = worldData(new World(SEED, TOWN_DATA));
  sent.fromWorker = true;
  answer(sent);
  assert.equal((await pending).fromWorker, true);
});
