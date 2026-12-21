import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, test } from "node:test";
import { fetchFresh, pageQuery, prefersReducedMotion, readCookies, readStored, store, storeInTab, takeFromTab, writeCookie } from "../assets/js/page/browser.js";

const SCRIPTS = new URL("../assets/js/", import.meta.url);
const WRAPPERS = "page/browser.js";
const DIRECT = new RegExp([
  "\\b(?:localStorage|sessionStorage|indexedDB|matchMedia|devicePixelRatio|inner(?:Width|Height)|outer(?:Width|Height))\\b",
  "\\bdocument\\s*\\??\\.\\s*(?:cookie|referrer|hidden|visibilityState|URL|domain|location)\\b",
  "\\b(?:window|document|globalThis|self)\\s*\\??\\.\\s*(?:location|history|screen|navigator|performance|fetch|caches)\\b",
  "(?<![.\\w])(?:navigator|performance|history|screen|location)\\s*\\??\\.(?!js\\b)",
  "(?<![.\\w])fetch\\(",
  "\\bDate\\.now\\b|\\bnew Date\\(\\)",
  "=\\s*(?:window|navigator)\\s*[;,]",
].join("|"));

/* Code without its comments, on the same lines. */
function bare(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, "")).replace(/(^|\s)\/\/.*$/gm, "$1");
}

test("only page/browser.js reads or writes what the browser knows or keeps", () => {
  const files = readdirSync(SCRIPTS, { recursive: true }).filter((f) => f.endsWith(".js") && f !== WRAPPERS), direct = [];
  assert.ok(files.length > 40, "the scripts are found");
  for (const f of files) {
    bare(readFileSync(new URL(f, SCRIPTS), "utf8")).split("\n").forEach((line, i) => {
      if (DIRECT.test(line)) direct.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(direct, []);
});

test("the check knows direct access from the wrappers", () => {
  for (const s of ["window.localStorage.getItem(k)", "document.cookie = c", "navigator.gpu", "navigator?.gpu", "location.href", "window.location.search",
    "performance.now()", "new Date()", "fetch(\"/x\")", "window.matchMedia(q)", "const { userAgent } = navigator;"]) assert.match(s, DIRECT);
  for (const s of ["readStored(k)", "new Date(y, m, d + 1)", "fetchFresh(p)", "v.q.location !== undefined", "import { A } from \"./screen.js\";", "win.hidden"]) assert.doesNotMatch(s, DIRECT);
});

afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
});

test("where the browser refuses storage and cookies, reads are empty and writes do nothing", () => {
  const refuse = () => { throw new Error("denied"); };
  globalThis.window = { get localStorage() { return refuse(); }, get sessionStorage() { return refuse(); } };
  globalThis.document = { get cookie() { return refuse(); }, set cookie(c) { refuse(); } };
  assert.equal(readStored("k"), null);
  assert.equal(store("k", "v"), false);
  assert.equal(takeFromTab("k"), null);
  storeInTab("k", "v");
  assert.equal(readCookies(), "");
  writeCookie("a=1");
});

test("without a page there is no query, and an old browser is asked nothing", async () => {
  assert.equal(pageQuery(), "");
  globalThis.window = {};
  assert.equal(prefersReducedMotion(), false);
  assert.equal(await fetchFresh("/identify"), null);
});
