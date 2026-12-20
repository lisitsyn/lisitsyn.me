import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { keepWindows, keptWindows } from "../assets/js/page/keep.js";

let store;
beforeEach(() => {
  store = new Map();
  globalThis.window = { sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
});
afterEach(() => {
  delete globalThis.window;
});

test("a new map keeps which windows were open, for the next load only", () => {
  assert.equal(keptWindows(), null, "nothing on a first visit");
  keepWindows({ manager: false, minimap: true });
  assert.deepEqual(keptWindows(), { manager: false, minimap: true });
  assert.equal(keptWindows(), null, "and gone after");
});

test("where storage is refused, nothing is kept and nothing breaks", () => {
  globalThis.window = { sessionStorage: { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() {} } };
  keepWindows({ manager: false, minimap: false });
  assert.equal(keptWindows(), null);
});
