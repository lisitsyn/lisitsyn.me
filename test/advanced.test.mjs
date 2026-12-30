import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { sameMapQuery } from "../assets/js/page/advanced.js";

let kept, tries = 0;
before(() => {
  globalThis.window = { location: { search: "" }, localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } } };
});
after(() => { delete globalThis.window; });

/* The settings as a page at `query` loads them, over what earlier ones stored. */
function load(query = "") {
  window.location.search = query;
  return import(`../assets/js/page/settings.js?load=${tries++}`);
}

test("every advanced flag has a bit of its own, on at first but for the wireframe", async () => {
  kept = new Map();
  const s = await load(), bits = s.ADVANCED.flatMap(([, flags]) => flags.map(([bit]) => bit));
  assert.equal(new Set(bits).size, bits.length);
  for (const bit of bits) {
    assert.ok(bit > 0 && (bit & (bit - 1)) === 0, `${bit} is one bit`);
    assert.equal(s.isOn(bit), bit !== s.MODE_WIREFRAME);
  }
  const names = s.settingsList().map((e) => e.name);
  assert.equal(new Set(names).size, names.length);
});

test("one who had settings before the flags came keeps them, with the flags as at first", async () => {
  kept = new Map([["effects", "1"], ["effects-known", "131071"]]);
  const s = await load();
  assert.ok(s.isOn(s.EFFECT_CLOUDS) && !s.isOn(s.EFFECT_WAVES) && s.isOn(s.FLAG_SWELL) && s.isOn(s.DRAW_GPU) && !s.isOn(s.MODE_WIREFRAME));
});

test("a flag takes effect at once, but the wireframe and the GPU on the next load", async () => {
  kept = new Map();
  const s = await load();
  s.setOn(s.FLAG_FOAM, false);
  assert.ok(!s.isOn(s.FLAG_FOAM) && !s.waitsForLoad());
  s.setOn(s.MODE_WIREFRAME, true);
  assert.ok(!s.isOn(s.MODE_WIREFRAME) && s.willBeOn(s.MODE_WIREFRAME) && s.waitsForLoad());
  const next = await load();
  assert.ok(next.isOn(next.MODE_WIREFRAME) && !next.isOn(next.FLAG_FOAM) && !next.waitsForLoad());
  next.resetAdvanced();
  assert.ok(next.isOn(next.FLAG_FOAM) && next.waitsForLoad() && !next.willBeOn(next.MODE_WIREFRAME));
});

test("the address's flags count for its page only, unless changed there", async () => {
  kept = new Map();
  const s = await load("?wireframe=1&gpu=0");
  assert.ok(s.isOn(s.MODE_WIREFRAME) && !s.isOn(s.DRAW_GPU));
  s.setOn(s.FLAG_FOAM, false);
  const plain = await load();
  assert.ok(!plain.isOn(plain.MODE_WIREFRAME) && plain.isOn(plain.DRAW_GPU) && !plain.isOn(plain.FLAG_FOAM));
  s.setOn(s.MODE_WIREFRAME, false);
  assert.ok(s.waitsForLoad() && !s.willBeOn(s.MODE_WIREFRAME));
});

test("loading again keeps the map, the place and other parameters, and drops the address's flags", () => {
  assert.equal(sameMapQuery("?gpu=0&time=23:00&wireframe=1&at=1,2", 7, { x: 30, y: 40 }), "?time=23:00&at=30,40&seed=7");
  assert.equal(sameMapQuery("", 7, null), "?seed=7");
});
