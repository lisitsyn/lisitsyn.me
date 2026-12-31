import assert from "node:assert/strict";
import { test } from "node:test";
import { CAMERA_GLSL } from "../assets/js/render/shaders/camera.js";
import { COS_VIEW, MAP_TILT, SIN_VIEW, camera, eachTileBackToFront, groundOf, groundUnder, isoOf, isoUnder, nearness, onModel, screenOf, seenDir, seenTurn, tileOrder, turnCamera, zoomCamera } from "../assets/js/world/camera.js";
import { DIR_DELTA, farPoint } from "../assets/js/world/map.js";
import { ON_GROUND, SPRITE_FIELDS, tileSprites } from "../assets/js/world/tiles.js";
import { turnOf } from "../assets/js/vehicles/poses.js";
import { worldOf } from "./helpers.mjs";

const POINTS = [[0, 0, 0], [16, 0, 0], [0, 16, 8], [812.5, 97.25, 24], [-40, 1300, 3.5]];

test("a point of the world is seen where OpenTTD's RemapCoords() puts it, and found again there", () => {
  assert.deepEqual(screenOf(16, 0), [-32, 16], "x down to the left");
  assert.deepEqual(screenOf(0, 16), [32, 16], "y down to the right");
  assert.deepEqual(screenOf(16, 16, 8), [0, 24], "z up");
  POINTS.forEach(([x, y, z]) => assert.deepEqual(groundUnder(...screenOf(x, y, z), z), [x, y]));
});

test("the models' right and away are the screen's, seen from 30 degrees up", () => {
  POINTS.forEach(([x, y]) => {
    const [right, away] = onModel(x, y), [u, v] = screenOf(x, y);
    assert.deepEqual(groundOf(right, away), [x, y]);
    assert.ok(right === u && away * SIN_VIEW === -v);
  });
  assert.ok(Math.abs(Math.sin(MAP_TILT) - SIN_VIEW) < 1e-12 && Math.abs(Math.cos(MAP_TILT) - COS_VIEW) < 1e-12);
});

/* Run `check` with the map turned each of `turns`, and leave it unturned. */
function zoomed(looks, check) {
  looks.forEach(([zoom, tilt]) => {
    zoomCamera(zoom, tilt);
    try { check(zoom, tilt); } finally { zoomCamera(1, MAP_TILT); }
  });
}
const QUARTERS = [0, 1, 2, 3].map((q) => q * Math.PI / 2);
function turned(turns, check) {
  try {
    turns.forEach((turn) => {
      turnCamera(turn);
      check(turn);
    });
  } finally {
    turnCamera(0);
  }
}
const near = (a, b, message) => a.forEach((v, i) => { assert.ok(Math.abs(v - b[i]) < 1e-3, `${message}: ${a} for ${b}`); });

test("turned, the map goes round to the left, whole pixels staying whole at each quarter", () => {
  turned([Math.PI / 2], () => {
    assert.deepEqual(screenOf(16, 0), [32, 16], "x, which ran down to the left, down to the right");
    assert.deepEqual(screenOf(0, 16), [32, -16], "y up to the right");
  });
  turned([...QUARTERS, 0.3, -2.5, 7], (turn) => POINTS.forEach(([x, y, z]) => {
    const at = screenOf(x, y, z);
    near(groundUnder(...at, z), [x, y], `turned ${turn}`);
    near([at[1] + z], [nearness(x, y)], "nearer is further down");
  }));
  turned(QUARTERS, () => assert.ok(screenOf(7, 3, 2).every(Number.isInteger)));
  POINTS.forEach(([x, y, z]) => {
    assert.deepEqual(isoOf(x, y, z), screenOf(x, y, z));
    assert.deepEqual(isoUnder(...isoOf(x, y, z), z), [x, y]);
  });
});

test("a tile's picture hangs about its middle, and is drawn after those further", () => {
  turned([...QUARTERS, 0.94], () => {
    const seen = [], [u, v] = screenOf(5.5 * 16, 9.5 * 16, 8);
    assert.deepEqual(farPoint(5, 9, 8), [Math.round(u), Math.round(v - 16)]);
    eachTileBackToFront(6, (x, y) => { seen.push([x, y]); });
    assert.equal(new Set(seen.map(String)).size, 36);
    assert.ok(seen.every(([x, y]) => x >= 0 && y >= 0 && x < 6 && y < 6));
    /* One further away along both axes, or one of them, is never drawn later. */
    seen.forEach(([x, y], i) => { seen.slice(i + 1).forEach(([x2, y2]) => { assert.ok(nearness(x2 - x, 0) > -1e-9 && x2 !== x || nearness(0, y2 - y) > -1e-9 && y2 !== y, `${x},${y} before ${x2},${y2}`); }); });
  });
  turned(QUARTERS, () => {
    assert.equal(tileOrder(5, 9), 16 * Math.min(...[[5, 9], [6, 9], [5, 10], [6, 10]].map((c) => nearness(...c))));
  });
  assert.deepEqual(farPoint(5, 9, 8), screenOf(5 * 16, 9 * 16, 8), "the north corner, unturned");
});

test("a direction is seen as the ground goes", () => {
  const ways = DIR_DELTA.map((d) => screenOf(...d).map(Math.sign).join());
  turned(QUARTERS, () => {
    DIR_DELTA.forEach((d, dir) => assert.equal(ways[seenDir(dir)], screenOf(...d).map(Math.sign).join()));
  });
});

test("a model turned as it is seen points where it goes", () => {
  turned([...QUARTERS, 0.7], () => {
    [[1, 0], [0, 1], [-1, 1]].forEach((way) => {
      const [u, v] = screenOf(...way), turn = seenTurn(turnOf(way)), long = Math.hypot(u, v / SIN_VIEW);
      near([Math.cos(turn), Math.sin(turn)], [u / long, -v / SIN_VIEW / long], String(way));
    });
  });
});

test("the turned map has the unturned one's pictures, the ground's laid on their tiles", () => {
  const world = worldOf(3), plain = tileSprites(world), of = (list, i) => [...list.slice(i, i + SPRITE_FIELDS)];
  const pictures = (list, end) => Array.from({ length: end / SPRITE_FIELDS }, (_, i) => of(list, i * SPRITE_FIELDS).slice(0, 7).join()).sort();
  turned([...QUARTERS.slice(1), 0.94], () => {
    const { sprites, groundEnd, parentStart, parentEnd } = tileSprites(world);
    assert.equal(sprites.length, plain.sprites.length);
    assert.equal(groundEnd, plain.groundEnd);
    assert.deepEqual(parentEnd.map((end, t) => end - parentStart[t]), plain.parentEnd.map((end, t) => end - plain.parentStart[t]));
    /* The pictures of the ground are where they were, but for the quays' walls. */
    const were = new Set(pictures(plain.sprites, groundEnd));
    let moved = 0;
    for (let i = 0; i < groundEnd; i += SPRITE_FIELDS) {
      const e = of(sprites, i), k = ON_GROUND - 1 - e[7];
      if (e[7] === ON_GROUND) { moved++; continue; }
      assert.ok(were.has(e.slice(0, 7).join()));
      const x = k & 255, y = k >> 8 & 255, over = k >> 23, low = k >> 16 & 15;
      assert.deepEqual([0, 1, 2, 3].map((c) => low + Math.floor(over / 3 ** c) % 3), [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => world.tileHeight(x + a, y + b)));
    }
    let walls = 0;
    for (let y = 0; y < world.size - 1; y++) for (let x = 0; x < world.size - 1; x++) walls += world.isQuay(x, y);
    assert.equal(moved, walls);
  });
});

test("the shaders see the map the same way, however it is turned", () => {
  /* The GLSL as JS: its functions of one line or more, their vectors as objects. */
  const uTurn = { x: 1, y: 0 }, uView = {}, vec2 = (x, y = x) => ({ x, y, times: (k) => vec2(x * k, y * k) });
  const js = CAMERA_GLSL.replace(/^const float (\w+)/m, "const $1").replace(/^uniform.*$/gm, "").replace(/^(?:vec2|vec3|float|bool) (\w+)\((.*?)\) \{/gm, (_, name, args) => `function ${name}(${args.replace(/(vec2|vec3|float) /g, "")}) {`)
    .replace(/^ {2}(vec2|float) /gm, "  const ").replace(/\(w\.xy\)/g, "(w)").replace(/\) \* 0\.5\)/g, ").times(0.5))").replace(/\) \* uView\.x;/g, ").times(uView.x));").replace(/return vec2\((.*)\.times/g, "return (vec2($1.times");
  const glsl = new Function("uTurn", "uView", "vec2", "vec3", "sqrt", "normalize", `${js} return { screenOf, groundUnder, nearness, toViewer, viewerUp };`)(uTurn, uView, vec2, (xy, z) => [xy.x, xy.y, z], Math.sqrt, (v) => v.map((c) => c / Math.hypot(...v)));
  const seen = (check) => { turned([...QUARTERS, 0.7], () => { zoomed([[1, MAP_TILT], [0.5, 0.8], [0.1, Math.PI / 2]], check); }); };
  seen(() => {
    [uTurn.x, uTurn.y] = camera.values.uTurn;
    [uView.x, uView.y, uView.z, uView.w] = camera.values.uView;
    POINTS.forEach(([x, y, z]) => {
      const [u, v] = screenOf(x, y, z), at = glsl.screenOf({ x, y, z }), back = glsl.groundUnder({ x: u, y: v }, z);
      near([at.x, at.y, back.x, back.y, glsl.nearness({ x, y })], [u, v, x, y, nearness(x, y)], "in GLSL");
    });
    const viewer = glsl.toViewer();
    assert.ok(Math.abs(viewer[2] - glsl.viewerUp()) < 1e-6);
    if (camera.tilt === Math.PI / 2) assert.ok(Math.abs(viewer[2] - 1) < 1e-6, "straight up");
    assert.ok(screenOf(...viewer).every((c) => Math.abs(c) < 1e-6) && Math.abs(Math.hypot(...viewer) - 1) < 1e-6);
  });
});
