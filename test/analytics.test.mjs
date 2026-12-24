import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { readFileSync } from "node:fs";
import { startAnalytics } from "../assets/js/page/analytics.js";

let tags;
beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  tags = [];
  globalThis.window = {};
  globalThis.document = { createElement: () => ({}), head: { appendChild: (tag) => { tags.push(tag); } } };
});
afterEach(() => {
  mock.timers.reset();
  delete globalThis.window;
  delete globalThis.document;
});

test("the visit is queued at once, and Google's script loads when the map shows, once", () => {
  const load = startAnalytics();
  assert.equal(window.dataLayer.length, 1);
  assert.equal(window.dataLayer[0][0], "js");
  assert.equal(tags.length, 0);
  load();
  load();
  mock.timers.tick(60000);
  assert.equal(tags.length, 1);
  assert.match(tags[0].src, /^https:\/\/www\.googletagmanager\.com\//);
});

test("where the map does not show, Google's script loads after three seconds", () => {
  startAnalytics();
  mock.timers.tick(2999);
  assert.equal(tags.length, 0);
  mock.timers.tick(1);
  assert.equal(tags.length, 1);
});

test("the page itself does not load Google's script", () => {
  assert.doesNotMatch(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /googletagmanager/);
});
