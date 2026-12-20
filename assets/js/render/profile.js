/*
 * Profiling mode, on with ?profile=1 (or ?profile=sync, see FORCE_SYNC)
 * in the page's address: how long each GPU pass and each part of a
 * frame's JavaScript takes, averaged over a second, in a panel over the
 * map, with a button that copies the last report as text.
 *
 * GPU passes are timed with EXT_disjoint_timer_query_webgl2 where the
 * browser has it (Chrome on desktop), which costs nothing. Elsewhere
 * (Safari) each pass is timed by waiting for the GPU to finish it, by
 * reading a pixel back (sync()), before and after: the frame gets
 * slower, but how the passes compare holds. Only the WebGL renderer is
 * timed: while profiling, the WebGPU one (HDR) is left out (see main.js).
 *
 * A pass begins with mark(gl, name) and ends at the next mark() on the
 * same context, or mark(gl, null). Everything here does nothing when
 * not profiling.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

export var PROFILING = typeof window !== "undefined" && !!window.location && /[?&]profile=(1|sync|frames)(&|$)/.test(window.location.search);
/* ?profile=frames times only the frames and their JavaScript, waiting
 * for nothing and leaving the GPU passes untimed, so the frames come as
 * they do without profiling, WebGPU and all (PROFILE_GPU): how evenly,
 * and what the slowest ones spent their time on. */
var FRAMES_ONLY = PROFILING && /[?&]profile=frames(&|$)/.test(window.location.search);
export var PROFILE_GPU = PROFILING && !FRAMES_ONLY;
/* ?profile=sync waits for the GPU as without timer queries, even where
 * the browser has them, to compare the two. */
var FORCE_SYNC = PROFILING && /[?&]profile=sync(&|$)/.test(window.location.search);

/* The panel is redrawn every REPORT_MS, from what was timed since. */
var REPORT_MS = 1000;

var stats = {}, frames = [], contexts = [], panel = null, text = null, lastReport = 0, lastFrame = null, pixel = new Uint8Array(4);
/* The JavaScript since the last frame began, by part, and the frames of
 * the last report: { ms, parts } each, ms since the frame before. */
var parts = {}, timeline = [];
/* The slowest frames a report lists, and the gaps between frames it
 * counts, in ms. */
var SLOWEST = 5, GAPS = [20, 30, 50];

function add(name, ms) {
  var s = stats[name] || (stats[name] = { ms: 0, n: 0 });
  s.ms += ms;
  s.n += 1;
  if (name.indexOf("js") === 0) parts[name] = (parts[name] || 0) + ms;
}

/* What is kept per WebGL context: its timer extension or null, the pass
 * being timed, and the queries waiting for their results. */
function state(gl) {
  for (var i = 0; i < contexts.length; i++) {
    if (contexts[i].gl === gl) return contexts[i];
  }
  var ext = FORCE_SYNC ? null : gl.getExtension("EXT_disjoint_timer_query_webgl2");
  var c = { gl: gl, ext: ext, open: null, pending: [] };
  contexts.push(c);
  return c;
}

/* Wait for everything gl has been asked to draw, by reading back a
 * pixel of a 1 by 1 target of our own: reading the page's canvas instead
 * made Safari copy all of a large one first, which counted as the pass
 * that drew into it. */
function sync(gl) {
  var c = state(gl);
  if (!c.probe) {
    var texture = gl.createTexture(), active = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
    gl.bindTexture(gl.TEXTURE_2D, active);
    c.probe = gl.createFramebuffer();
    var bound = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.probe);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
  }
  var fb = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  gl.bindFramebuffer(gl.FRAMEBUFFER, c.probe);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
}

/* End the pass being timed on gl, and begin `name`, if not null. */
export function mark(gl, name) {
  if (!PROFILE_GPU || !gl) return;
  var c = state(gl);
  if (c.ext) {
    /* And the JavaScript that set the pass up, as "js in" it: with timer
     * queries nothing waits for the GPU, so this is the CPU's own time. */
    var t = performance.now();
    if (c.open) {
      gl.endQuery(c.ext.TIME_ELAPSED_EXT);
      c.pending.push(c.open);
      add("js in " + c.open.name, t - c.open.start);
      c.open = null;
    }
    if (name) {
      var q = gl.createQuery();
      gl.beginQuery(c.ext.TIME_ELAPSED_EXT, q);
      c.open = { name: name, query: q, start: performance.now() };
    }
    return;
  }
  sync(gl);
  var now = performance.now();
  if (c.open) add(c.open.name, now - c.open.start);
  c.open = name ? { name: name, start: now } : null;
}

/* Collect the timer queries whose results are in. */
function collect() {
  contexts.forEach(function (c) {
    if (!c.ext) return;
    var gl = c.gl, disjoint = gl.getParameter(c.ext.GPU_DISJOINT_EXT);
    c.pending = c.pending.filter(function (p) {
      if (!gl.getQueryParameter(p.query, gl.QUERY_RESULT_AVAILABLE)) return true;
      if (!disjoint) add(p.name, gl.getQueryParameter(p.query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(p.query);
      return false;
    });
  });
}

/* A start time for cpu(). */
export function now() {
  return PROFILING ? performance.now() : 0;
}

/* JavaScript part `name` took from `start` (from now()) till now. */
export function cpu(name, start) {
  if (PROFILING) add("js: " + name, performance.now() - start);
}

/* A frame is being drawn at time t (as requestAnimationFrame gives it). */
export function frame(t) {
  if (!PROFILING) return;
  if (lastFrame !== null) {
    frames.push(t - lastFrame);
    timeline.push({ ms: t - lastFrame, parts: parts });
  }
  parts = {};
  lastFrame = t;
  collect();
  if (t - lastReport < REPORT_MS) return;
  lastReport = t;
  report();
}

/* The panel: the report, and a button over it that copies it. Only the
 * button takes the pointer; the map under the rest still pans. */
function makePanel() {
  var box = document.createElement("div");
  box.style.cssText = "position:fixed;left:8px;top:8px;z-index:9999;pointer-events:none;" +
    "background:rgba(0,0,0,.78);color:#e8e8e8;font:12px/1.35 ui-monospace,Menlo,monospace;padding:8px 10px";
  var button = document.createElement("button");
  button.type = "button";
  button.textContent = "Copy";
  button.style.cssText = "pointer-events:auto;float:right;margin:0 0 4px 12px;font:inherit;padding:2px 8px;cursor:pointer";
  button.addEventListener("click", function () {
    copy(text.textContent, function (ok) {
      button.textContent = ok ? "Copied" : "Copy failed";
      setTimeout(function () { button.textContent = "Copy"; }, 1500);
    });
  });
  text = document.createElement("pre");
  text.style.cssText = "margin:0;white-space:pre;font:inherit";
  box.appendChild(button);
  box.appendChild(text);
  document.body.appendChild(box);
  return box;
}

/* Put s on the clipboard; done(ok) after. Falls back to a selected
 * textarea where the Clipboard API is missing or refused. */
function copy(s, done) {
  function fallback() {
    var area = document.createElement("textarea");
    area.value = s;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    area.remove();
    done(ok);
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(s).then(function () { done(true); }, fallback);
  } else {
    fallback();
  }
}

function report() {
  if (!panel) panel = makePanel();
  var dpr = window.devicePixelRatio || 1;
  var n = frames.length, sorted = frames.slice().sort(function (a, b) { return a - b; });
  var avg = n ? frames.reduce(function (a, b) { return a + b; }, 0) / n : 0;
  var timed = FRAMES_ONLY ? "frames only (GPU passes not timed)" : contexts.some(function (c) { return c.ext; }) ? "GPU timer queries" : "waiting for the GPU (slows frames)";
  var lines = [
    "profile: " + timed,
    "frames " + n + "/s, interval avg " + avg.toFixed(1) + " ms, p95 " + (n ? sorted[Math.floor(n * 0.95)] : 0).toFixed(1) + " ms",
    "screen " + Math.round(window.innerWidth * dpr) + "x" + Math.round(window.innerHeight * dpr) + " device px, dpr " + dpr,
    "browser " + navigator.userAgent,
  ];
  /* How evenly the frames came, and the slowest ones' JavaScript. */
  var counts = GAPS.map(function (g) { return frames.filter(function (f) { return f > g; }).length; });
  lines.push("gaps over " + GAPS.map(function (g, i) { return g + " ms: " + counts[i]; }).join(", "));
  timeline.slice().sort(function (a, b) { return b.ms - a.ms; }).slice(0, SLOWEST).forEach(function (f) {
    var js = Object.keys(f.parts).reduce(function (sum, k) { return sum + f.parts[k]; }, 0);
    var top = Object.keys(f.parts).sort(function (a, b) { return f.parts[b] - f.parts[a]; }).slice(0, 3)
      .map(function (k) { return k.replace(/^js:? ?/, "") + " " + f.parts[k].toFixed(1); }).join(", ");
    lines.push("  slow " + f.ms.toFixed(1) + " ms: js " + js.toFixed(1) + (top ? " (" + top + ")" : ""));
  });
  lines.push("", pad("pass", 18) + pad("ms/frame", 10) + pad("ms/call", 9) + "calls");
  Object.keys(stats).map(function (k) { return [k, stats[k]]; })
    .sort(function (a, b) { return b[1].ms - a[1].ms; })
    .forEach(function (e) {
      var s = e[1];
      lines.push(pad(e[0], 18) + pad((s.ms / Math.max(n, 1)).toFixed(2), 10) + pad((s.ms / s.n).toFixed(2), 9) + s.n);
    });
  text.textContent = lines.join("\n");
  console.log(lines.join("\n"));
  stats = {};
  frames = [];
  timeline = [];
}

function pad(s, w) {
  s = String(s);
  while (s.length < w) s += " ";
  return s;
}
