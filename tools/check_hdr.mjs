#!/usr/bin/env node
/*
 * Check the WebGPU (HDR) renderer in headless Chrome.
 *
 * Headless Chrome has WebGPU but no screen, so it never reports one that
 * shows brighter than white, and the page keeps to WebGL (hdrDevice() in
 * assets/js/render/hdr.js). This serves the site with that media query
 * answered yes, loads the map, and reports:
 *
 *   - whether each renderer started: WebGPU's canvases cover the screen
 *     and it keeps submitting frames; WebGL's, and it keeps drawing;
 *   - every shader compile error, validation error, lost device and
 *     uncaught exception or console error;
 *
 * then screenshots the map drawn by WebGPU and, for comparison, by WebGL,
 * on the same seed. Screenshots are standard range: they show what is
 * drawn, not how bright. It drives Chrome over the DevTools protocol and
 * waits in real time, as the GPU builds its pipelines, not on a
 * fast-forwarded clock.
 *
 *   tools/check_hdr.mjs [--seed N] [--out DIR] [--size WxH] [--seconds S] [--after S] [--night] [--time HH:MM] [--at X,Y] [--query Q]
 *
 * --after waits that many seconds more before each screenshot; --query
 * adds its URL parameters (a=1&b=2) to the page's.
 *
 * Exits 1 when the renderer did not start or anything went wrong.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const TAG = "HDRCHECK";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".ico": "image/x-icon", ".webp": "image/webp", ".jpg": "image/jpeg" };

/* Runs first in <head>: says the screen shows brighter than white when
 * asked to (?hdr=1), presses the night button (?night=1), logs what
 * WebGPU does and what goes wrong, and once WebGPU draws, or at the
 * deadline, a STATUS line. */
const PROBE = `<script>(function () {
  var TAG = "${TAG}", log = function () { console.log([TAG].concat([].slice.call(arguments)).join(" ")); };
  var hdr = /[?&]hdr=1/.test(location.search), media = window.matchMedia.bind(window);
  if (hdr) window.matchMedia = function (q) {
    if (/dynamic-range:\\s*high/.test(q)) return { matches: true, media: q, onchange: null, addListener: function () {}, removeListener: function () {}, addEventListener: function () {}, removeEventListener: function () {} };
    return media(q);
  };
  var error = console.error.bind(console);
  console.error = function () { log("ERROR console:", [].slice.call(arguments).map(String).join(" ").slice(0, 400)); error.apply(console, arguments); };
  window.addEventListener("error", function (e) { log("ERROR uncaught:", e.message, (e.filename || "") + ":" + e.lineno); });
  window.addEventListener("unhandledrejection", function (e) { log("ERROR rejection:", String(e.reason).slice(0, 400)); });
  var submits = 0, draws = 0;
  ["drawArrays", "drawArraysInstanced", "drawElements", "drawElementsInstanced"].forEach(function (name) {
    var proto = window.WebGL2RenderingContext && WebGL2RenderingContext.prototype, real = proto && proto[name];
    if (real) proto[name] = function () { draws++; return real.apply(this, arguments); };
  });
  var getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind) { this.dataset.checkContext = kind; return getContext.apply(this, arguments); };
  if (navigator.gpu) {
    var requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
    navigator.gpu.requestAdapter = function (o) {
      return requestAdapter(o).then(function (adapter) {
        if (!adapter) { log("ERROR no WebGPU adapter"); return adapter; }
        var requestDevice = adapter.requestDevice.bind(adapter);
        adapter.requestDevice = function (d) {
          return requestDevice(d).then(function (device) {
            device.addEventListener("uncapturederror", function (e) { log("ERROR webgpu:", e.error.message.slice(0, 600)); });
            device.lost.then(function (info) { if (info.reason !== "destroyed") log("ERROR device lost:", info.message); });
            var createShaderModule = device.createShaderModule.bind(device);
            device.createShaderModule = function (desc) {
              var module = createShaderModule(desc);
              module.getCompilationInfo().then(function (info) {
                info.messages.forEach(function (m) {
                  if (m.type === "error") log("ERROR shader " + m.lineNum + ":" + m.linePos + ":", m.message, "in:", (desc.code.split("\\n")[m.lineNum - 1] || "").trim().slice(0, 300));
                });
              });
              return module;
            };
            var submit = device.queue.submit.bind(device.queue);
            device.queue.submit = function (b) { submits++; return submit(b); };
            return device;
          });
        };
        return adapter;
      });
    };
  }
  if (/[?&]night=1/.test(location.search)) window.addEventListener("load", function () {
    setTimeout(function () { var b = document.getElementById("night-button"); if (b) b.click(); }, 500);
  });
  var seconds = +((location.search.match(/[?&]wait=([0-9.]+)/) || [])[1] || 8), deadline = Date.now() + seconds * 1000;
  function status() {
    var big = [].filter.call(document.querySelectorAll("canvas"), function (c) {
      var r = c.getBoundingClientRect(), st = getComputedStyle(c);
      return r.width >= innerWidth / 2 && r.height >= innerHeight / 2 && st.display !== "none" && st.visibility !== "hidden" && +st.opacity > 0 && !c.closest("[hidden]");
    }).map(function (c) { return c.dataset.checkContext || "2d?"; });
    /* Drawing: with ?hdr=1, WebGPU's canvases on screen and frames
     * submitted; else WebGL's, drawing. */
    var up = hdr ? big.indexOf("webgpu") >= 0 && submits >= 3 : big.indexOf("webgl2") >= 0 && draws >= 100;
    if (!up && Date.now() < deadline) return setTimeout(status, 250);
    log("STATUS " + (up ? "drawing" : "waited") + " submits=" + submits + " webgl-draws=" + draws + " screen-canvases=" + (big.join(",") || "none"));
  }
  setTimeout(status, 1500);
})();</script>
<style>#holster, #news, #bio { display: none !important; }</style>
`;

function args() {
  const a = { seed: 3, out: tmpdir(), size: "1280x800", seconds: 8, after: 0, night: false, time: "12:00", at: null, query: "" };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    const k = v[i].replace(/^--/, "");
    if (k === "night") a.night = true;
    else if (k === "help" || k === "h") { console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0]); process.exit(0); }
    else if (k in a) a[k] = typeof a[k] === "number" ? +v[++i] : v[++i];
    else { console.error(`unknown option ${v[i]}`); process.exit(2); }
  }
  return a;
}

function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(req.url.split("?")[0]);
    const file = normalize(join(ROOT, path === "/" ? "index.html" : path));
    if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    let body = readFileSync(file);
    if (file === join(ROOT, "index.html")) body = Buffer.from(body.toString("utf8").replace("<head>", `<head>\n${PROBE}`));
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

/* Chrome headless with WebGPU, and a DevTools session on its page. */
async function chrome(size) {
  const profile = mkdtempSync(join(tmpdir(), "check-hdr-"));
  const proc = spawn(CHROME, ["--headless=new", "--enable-unsafe-webgpu", "--hide-scrollbars", "--remote-debugging-port=0",
    "--disable-crash-reporter", "--disable-breakpad", "--no-first-run",
    `--user-data-dir=${profile}`, `--window-size=${size.replace("x", ",")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const ws = await new Promise((ok, fail) => {
    let err = "";
    proc.stderr.on("data", (d) => { err += d; const m = /DevTools listening on (ws:\S+)/.exec(err); if (m) ok(m[1]); });
    proc.on("exit", () => fail(new Error(`Chrome exited: ${err.slice(-400)}`)));
  });
  const port = new URL(ws).port;
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const sock = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok) => sock.addEventListener("open", ok));
  let id = 0;
  const waiting = new Map(), listeners = [];
  sock.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.result); waiting.delete(m.id); }
    else listeners.forEach((f) => f(m));
  });
  const send = (method, params = {}) => new Promise((ok) => { waiting.set(++id, ok); sock.send(JSON.stringify({ id, method, params })); });
  const exited = new Promise((ok) => proc.on("exit", ok));
  /* Shut Chrome down as it shuts itself down, so no helper of its is left
   * writing to the profile, then remove the profile. */
  const close = async () => {
    send("Browser.close");
    await exited;
    sock.close();
    rmSync(profile, { recursive: true, force: true });
  };
  return { send, on: (f) => listeners.push(f), close };
}

async function run(url, shot, a) {
  const c = await chrome(a.size);
  try {
    const lines = [];
    let done;
    const statusSeen = new Promise((ok) => { done = ok; });
    c.on((m) => {
      if (m.method !== "Runtime.consoleAPICalled") return;
      const text = m.params.args.map((x) => x.value).join(" ");
      if (!text.startsWith(`${TAG} `)) return;
      lines.push(text.slice(TAG.length + 1));
      if (text.startsWith(`${TAG} STATUS`)) done();
    });
    await c.send("Runtime.enable");
    await c.send("Page.enable");
    const [width, height] = a.size.split("x").map(Number);
    await c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await c.send("Page.navigate", { url });
    const late = setTimeout(done, (a.seconds + 20) * 1000);
    await statusSeen;
    clearTimeout(late);
    /* Then as long again as asked, to see what has moved on. */
    await new Promise((ok) => setTimeout(ok, a.after * 1000));
    const png = await c.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(shot, Buffer.from(png.data, "base64"));
    return lines;
  } finally {
    await c.close();
  }
}

const a = args();
if (!existsSync(CHROME)) { console.error(`Google Chrome not found at ${CHROME}`); process.exit(2); }
mkdirSync(a.out, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}/index.html?seed=${a.seed}&wait=${a.seconds}&time=${a.time}${a.night ? "&night=1" : ""}${a.at ? `&at=${a.at}` : ""}${a.query ? `&${a.query}` : ""}`;
let failed = false;
for (const [name, hdr] of [["webgpu", true], ["webgl", false]]) {
  const shot = join(a.out, `hdr-check-${name}.png`);
  const lines = await run(base + (hdr ? "&hdr=1" : ""), shot, a);
  const errors = lines.filter((l) => l.startsWith("ERROR"));
  const status = lines.find((l) => l.startsWith("STATUS")) || "STATUS none (the page did not get that far)";
  const started = status.startsWith("STATUS drawing");
  console.log(`${name}: ${status.slice(7)}`);
  errors.forEach((e) => console.log(`  ${e}`));
  console.log(`  screenshot: ${shot}`);
  if (errors.length || !started) {
    failed = true;
    if (!started) console.log(`  the ${hdr ? "WebGPU" : "WebGL"} renderer did not start drawing within ${a.seconds} seconds`);
  }
}
server.close();
console.log(failed ? "FAILED" : "OK");
process.exit(failed ? 1 : 0);
