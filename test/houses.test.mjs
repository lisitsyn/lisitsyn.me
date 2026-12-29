import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { markPanes } from "../assets/js/render/citylights.js";
import { HOUSE_MODELS } from "../assets/js/render/housemodels.js";
import { HOUSES, HOUSE_IDS, HOUSE_NAMES, HOUSE_OF_SPRITE, QUAY_CELLS, houseFaces, housePicture, houseViewMethods, quayPicture, quayWaterline } from "../assets/js/render/houses.js";
import { PARKS, PARK_IDS } from "../assets/js/render/parks.js";
import { HELIPORT, heliportPicture, heliportViewMethods } from "../assets/js/render/heliport.js";
import { WINDOW_FIRST } from "../assets/js/render/shaders/citylights.js";
import { stillPicture } from "../assets/js/render/still.js";
import { HELIPORT_LIGHTS, HELIPORT_PAD, HELIPORT_SPRITE } from "../assets/js/world/heliport.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { checkModels, countDrawn, drawWhole, worldOf } from "./helpers.mjs";

test("the towns' buildings are low-poly, their faces convex and flat", () => { checkModels(HOUSE_MODELS, 0, 1500, "building"); });

test("every building and park has a model, in colours there are", () => {
  const built = TOWN_DATA.houses.flatMap((h) => h.tiles.map((tile) => tile[1]));
  assert.deepEqual([...new Set(built)].sort((a, b) => a - b), [...HOUSE_IDS, ...PARK_IDS].sort((a, b) => a - b));
  Object.values(HOUSE_OF_SPRITE).forEach(([name, colour]) => {
    assert.ok(HOUSE_MODELS.types.includes(name), name);
    if (colour) ["Wall", "Ledge"].forEach((m) => { assert.ok(HOUSE_MODELS.names.includes(`${m} ${colour}`), `${m} ${colour}`); });
  });
});

test("each building is whole in its cell, with windows to light at night", () => {
  HOUSE_IDS.forEach((id) => {
    const [, , w, h, left, top] = TOWN_DATA.sprites[id], name = HOUSE_OF_SPRITE[id][0], picture = housePicture(id);
    const all = stillPicture(HOUSE_MODELS, houseFaces(...HOUSE_OF_SPRITE[id]), w + 80, h + 80, left - 40, top - 40);
    assert.equal(countDrawn(picture), countDrawn(all), `none of the ${name} (${id}) is cut off`);
    const lit = picture.data.slice();
    markPanes(lit, w);
    const panes = lit.filter((v, i) => i % 4 === 3 && v >= WINDOW_FIRST && v < 255).length;
    if (name === "statue" || name === "fountain") assert.equal(panes, 0, name);
    else assert.ok(panes >= 12, `${name}: ${panes}`);
  });
});

test("a building stays in its window whichever way it is turned", () => {
  assert.equal(HOUSES.models.length, HOUSE_NAMES.length);
  assert.equal(HOUSE_NAMES[HOUSE_IDS.indexOf(87)], "Shops and Offices");
  HOUSES.models.forEach((_, type) => {
    const zoom = zoomOf("house", type);
    assert.ok(zoom > 1, `${HOUSE_NAMES[type]}: zoom ${zoom}`);
    for (const tilt of [0, Math.PI / 6, Math.PI / 2]) {
      for (let i = 0; i < 4; i++) assert.ok(countDrawn(drawWhole(HOUSES, type, i * Math.PI / 4, tilt, zoom, 160, 120)) > 500);
    }
  });
});

test("a press finds every kind of building and park, the nearest where they overlap", () => {
  const found = new Set();
  for (const seed of [1, 2, 3]) {
    const world = worldOf(seed), view = Object.assign(Object.create(houseViewMethods), { world, scale: 1, originAtScreen: () => [0, 0] });
    for (let t = 0; t < world.size * world.size; t++) {
      if (world.house[t] < 0) continue;
      const x = t % world.size, y = (t - x) / world.size, id = world.houseTile(x, y)[1];
      /* The lowest pixel of a building, which one in front can hide. */
      const [e] = world.houseSprites(x, y, world.slope(x, y)[1]), { data, width } = housePicture(id);
      const p = data.findLastIndex((v, i) => i % 4 === 3 && v) >> 2, hit = view.houseAt(e[5] + p % width, e[6] + Math.floor(p / width));
      assert.ok(["house", "park"].includes(hit.kind), hit.kind);
      if ((hit.kind === "park" ? PARK_IDS : HOUSE_IDS)[hit.type] === id) found.add(id);
    }
    assert.equal(view.houseAt(-1e5, -1e5), null);
  }
  assert.ok(found.size > 40 && PARK_IDS.every((id) => found.has(id)), `${found.size} of ${HOUSE_IDS.length + PARK_IDS.length}`);
});

test("each quay's walls run from its lawn down to the ground, and past it no further than a pixel or two", () => {
  const drawn = (picture, col, row) => row >= 0 && row < picture.height && picture.data[(row * picture.width + col) * 4 + 3] > 0;
  for (const [slope, id] of Object.entries(TOWN_DATA.foundations)) {
    const [, , w, h, , top] = QUAY_CELLS[id], picture = quayPicture(id), raised = (bit) => (slope & bit ? 8 : 0);
    for (let col = 0; col < w; col++) {
      /* The ground's height under the edge nearest the viewer, from the west or the east corner to the south one. */
      const along = Math.abs(col + 0.5 - 32) / 32, corner = raised(col < 32 ? 1 : 4), ground = raised(2) + (corner - raised(2)) * along;
      const sea = quayWaterline(id, col), lawn = Math.round(32 - along * 16) - 8 - top;
      for (let row = lawn + 1; row < Math.min(h, sea - ground - 1); row++) assert.ok(drawn(picture, col, row), `slope ${slope}: a hole at ${col},${row}`);
      for (let row = Math.ceil(sea - ground) + 2; row < h; row++) assert.ok(!drawn(picture, col, row), `slope ${slope}: too low at ${col},${row}`);
    }
  }
});

test("the heliport is whole in its cell, its lights on the helipad, its windows lit at night", () => {
  const [, , w, h, left, top] = HELIPORT_SPRITE, picture = heliportPicture();
  assert.equal(countDrawn(picture), countDrawn(stillPicture(HOUSE_MODELS, houseFaces("heliport"), w + 40, h + 40, left - 20, top - 20)), "none of it is cut off");
  const [x, y, z] = HELIPORT_PAD;
  for (const [col, row] of [...HELIPORT_LIGHTS, [2 * (y - x) - left, x + y - z - top].map(Math.round)]) assert.ok(picture.data[(row * w + col) * 4 + 3], `the helipad is at ${col},${row}`);
  const lit = picture.data.slice();
  markPanes(lit, w);
  assert.ok(lit.filter((v, i) => i % 4 === 3 && v >= WINDOW_FIRST && v < 255).length > 500);
  for (let i = 0; i < 4; i++) assert.ok(countDrawn(drawWhole(HELIPORT, 0, i * Math.PI / 4, Math.PI / 6, zoomOf("heliport", 0), 160, 120)) > 500);
});

test("a press finds the heliport, but not beside it or in a map without one", () => {
  for (const seed of [1, 2, 3]) {
    const world = worldOf(seed), view = Object.assign(Object.create(heliportViewMethods), { world, scale: 1, originAtScreen: () => [0, 0] });
    const { x, y } = world.heliport, [e] = world.heliportSprites(x, y, world.slope(x, y)[1]);
    /* Nothing covers its helipad (heliportSite()). */
    assert.deepEqual(view.heliportAt(e[5] + 36, e[6] + 9), { kind: "heliport", type: 0 });
    assert.equal(view.heliportAt(e[5] + 1, e[6] + 1), null);
    assert.equal(Object.assign(Object.create(view), { world: { heliport: null } }).heliportAt(0, 0), null);
  }
});

test("each park has its lawn, its water or its hill, and trees with leaves, and none of it is lit at night", () => {
  PARK_IDS.forEach((id, type) => {
    const [, , w, h] = TOWN_DATA.sprites[id], { data } = housePicture(id), shades = new Set();
    for (let k = 0; k < w * h; k++) assert.ok(!data[k * 4 + 3] || (k % w && k % w < w - 1 && k >= w && k < w * (h - 1)), `${id}: not cut off`);
    for (let i = 0; i < data.length; i += 4) if (data[i + 3]) shades.add(data.slice(i, i + 3).join());
    assert.ok(shades.size > 15, `${id}: ${shades.size} colours`);
    const lit = data.slice();
    markPanes(lit, w);
    assert.ok(!lit.some((v, i) => i % 4 === 3 && v >= WINDOW_FIRST && v < 255), `${id}: no windows`);
    for (let i = 0; i < 8; i++) drawWhole(PARKS, type, i * Math.PI / 4, i % 3 * Math.PI / 4, zoomOf("park", type), 160, 120);
  });
});
