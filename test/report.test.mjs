import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { describeProblem, noteProblem, problems } from "../assets/js/page/problems.js";
import { describeTile, groundAt, linkTo, report, tileOf } from "../assets/js/page/report.js";
import { settingsList } from "../assets/js/page/settings.js";
import { Viewport } from "../assets/js/render/viewport.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const SEED = 3, world = new World(SEED, TOWN_DATA);
const NOTHING_KNOWN = { seed: SEED, view: null, software: null, gpu: null, fps: null, pressed: null };

/* A view of `world` as the page has it, with nothing drawn. */
function viewOf() {
  return Object.assign(Object.create(Viewport.prototype), {
    world, scale: 2, canvas: { width: 1600, height: 1000 }, start: world.startTile(), mode: "animating", gaveUp: ["the GPU: too slow"], water: null, helicopter: null, cat: null,
    trucks: [], ships: [], trains: [], aircraft: [], gulls: [],
  });
}

let navigatorWas;
before(() => {
  navigatorWas = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Test Browser 1.0", maxTouchPoints: 0 } });
  globalThis.window = { location: { origin: "https://example.test", pathname: "/", search: "?profile=frames&seed=3" }, innerWidth: 800, innerHeight: 500, devicePixelRatio: 2 };
  globalThis.document = { hidden: false };
});
after(() => {
  Object.defineProperty(globalThis, "navigator", navigatorWas);
  delete globalThis.window;
  delete globalThis.document;
});

test("the point under a pixel is the one drawn there, whatever its height", () => {
  const view = viewOf();
  for (const [x, y] of [view.start, [world.towns[1].x, world.towns[1].y], [world.towns[2].x, world.towns[2].y]]) {
    view.centreOn([x, y]);
    const o = view.origin();
    for (const [i, j] of [[8, 8], [-40, 25], [60, -30]]) {
      const wx = x * 16 + i, wy = y * 16 + j;
      const px = o[0] + (wy - wx) * 2 * view.scale, py = o[1] + (wx + wy - world.pixelZ(wx, wy)) * view.scale;
      const got = groundAt(view, px, py);
      assert.ok(Math.hypot(got[0] - wx, got[1] - wy) < 1, `${wx},${wy} found at ${got.map((v) => v.toFixed(2))}`);
    }
  }
});

test("the link opens the same map at the same place and time, its other flags kept", () => {
  assert.equal(linkTo("https://lisitsyn.me/", "?profile=frames&seed=1&at=1,1", 42, { x: 7, y: 9 }, "21:05"), "https://lisitsyn.me/?profile=frames&seed=42&at=7,9&time=21:05");
  assert.equal(linkTo("https://lisitsyn.me/", "", 42, null, "21:05"), "https://lisitsyn.me/?seed=42&time=21:05");
});

test("a tile's description says what stands on it", () => {
  const town = world.towns[0], factory = world.factories[0], rig = world.rigs[0];
  assert.match(describeTile(world, town), /road bits \d+, exits [NESW ]+, paved/);
  assert.match(describeTile(world, factory), /factory tile \d+/);
  assert.match(describeTile(world, rig), /sea, height 0, slope 0.*oil rig tile/);
  assert.match(describeTile(world, { x: 0, y: 0 }), /^0,0, sea/);
});

test("the report has the seed, the build, the flags, every setting and what is near the press", () => {
  const view = viewOf(), [x, y] = view.start;
  view.centreOn(view.start);
  view.trucks = [{ type: 0, x: x * 16 + 8, y: y * 16 + 8, tx: x, ty: y, heading: 1, speed: 3, waited: 2 }, { type: 0, x: 0, y: 0, tx: 0, ty: 0, heading: 1, speed: 24 }];
  noteProblem(new Error("the sea has gone"));
  const text = report({ ...NOTHING_KNOWN, view, software: false, gpu: "Test GPU", fps: 59.7, pressed: [x * 16 + 8, y * 16 + 8] });
  for (const has of [/^link: https:\/\/example\.test\/\?profile=frames&seed=3&at=\d+,\d+&time=\d\d:\d\d$/m, /^seed: 3$/m, /^build: working tree/m, /^address flags: \?profile=frames&seed=3$/m,
    /the sea has gone/, /Test GPU, software: no/, /given up: the GPU: too slow/, /60 frames\/s/, /Test Browser 1\.0/, /road vehicles: 2, held up 1/]) assert.match(text, has);
  assert.equal(text.match(/near it now: truck/g).length, 1, "only the truck near the press");
  for (const { name } of settingsList()) assert.ok(text.includes(name), name);
  assert.doesNotMatch(text, /undefined|NaN|\[object/);
  assert.deepEqual(tileOf([33, 15]), { x: 2, y: 0 });
});

test("it reports before the map has started, too", () => {
  const text = report(NOTHING_KNOWN);
  assert.match(text, /the map has not started/);
  assert.match(text, /^link: \S+seed=3&time=/m);
  assert.doesNotMatch(text, /undefined|NaN|\[object/);
});

test("problems are kept in words, the last ten", () => {
  assert.match(describeProblem({ target: { src: "/assets/x.png" } }), /could not load \/assets\/x\.png/);
  assert.equal(describeProblem("plain"), "plain");
  for (let i = 0; i < 15; i++) noteProblem(`problem ${i}`);
  assert.equal(problems().length, 10);
  assert.match(problems()[9], /problem 14$/);
});

test("git archive stamps the build with its commit", () => {
  assert.match(readFileSync(new URL("../.gitattributes", import.meta.url), "utf8"), /^assets\/js\/page\/build\.js export-subst$/m);
  assert.match(readFileSync(new URL("../assets/js/page/build.js", import.meta.url), "utf8"), /const STAMP = "\$Format:%H %cs\$";/);
});
