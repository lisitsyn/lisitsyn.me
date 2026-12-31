import { test } from "node:test";
import assert from "node:assert/strict";
import { eachInTurn, nextTask } from "../assets/js/page/tasks.js";

test("steps are run in order, each in a task of its own, letting others run in between", async () => {
  const seen = [], step = (name) => () => { seen.push(name); Promise.resolve().then(() => { seen.push(`${name} done`); }); return name; };
  const all = eachInTurn([step("a"), step("b")]);
  seen.push("page");
  assert.deepEqual(await all, ["a", "b"]);
  await nextTask();
  assert.deepEqual(seen, ["page", "a", "a done", "b", "b done"]);
});

test("a step that fails stops those after it", async () => {
  let ran = false;
  await assert.rejects(eachInTurn([() => { throw new Error("no"); }, () => { ran = true; }]), /no/);
  assert.equal(ran, false);
});
