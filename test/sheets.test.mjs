import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { SHEETS, readSheet } from "../tools/trim_sheets.mjs";

const count = (rows, [x, y, w, h]) => rows.slice(y, y + h).reduce((n, row) => n + row.subarray(x, x + w).reduce((m, v) => m + (v > 0), 0), 0);

test("the sheets have nothing where the page draws a model, and still have the grounds and roads", () => {
  for (const [name, cells] of Object.entries(SHEETS)) {
    const { w, h, rows } = readSheet(name);
    assert.ok(cells.length > 0);
    cells.forEach((cell) => { assert.equal(count(rows, cell), 0, `${name}: ${cell.slice(0, 4)} (run tools/trim_sheets.mjs)`); });
    assert.ok(count(rows, [0, 0, w, h]) > 1000, `${name} is not empty`);
  }
  const { rows } = readSheet("town");
  Object.values(TOWN_DATA.roads).flat(Infinity).forEach((id) => { assert.ok(count(rows, TOWN_DATA.sprites[id].slice(0, 4)) > 500, `road ${id}`); });
});

test("the page has every image it asks for", () => {
  const images = new URL("../assets/images/", import.meta.url), there = new Set(readdirSync(images, { recursive: true }));
  const asked = ["../index.html", "../assets/js/main.js"].flatMap((file) => [...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(/\/assets\/images\/([\w/-]+\.png)/g)].map((m) => m[1]));
  assert.ok(asked.length > 10);
  asked.forEach((name) => { assert.ok(there.has(name), name); });
});
