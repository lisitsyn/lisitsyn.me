#!/usr/bin/env python3
"""Check the WebGPU (HDR) renderer in headless Chrome.

Headless Chrome has WebGPU but no screen, so it never reports one that
shows brighter than white, and the page keeps to WebGL (hdrDevice() in
assets/js/render/hdr.js). This serves the site with that media query
answered yes, loads the map, and reports:

  - whether the WebGPU renderer started: its canvases cover the screen
    and it keeps submitting frames;
  - every shader compile error, validation error, lost device and
    uncaught exception or console error;

then screenshots the map drawn by WebGPU and, for comparison, by WebGL,
on the same seed. Screenshots are standard range: they show what is
drawn, not how bright.

    tools/check_hdr.py [--seed N] [--out DIR] [--size WxH] [--seconds S]

Exits 1 when the renderer did not start or anything went wrong.
"""
import argparse
import functools
import http.server
import os
import re
import subprocess
import sys
import tempfile
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
TAG = "HDRCHECK"

# Runs first in <head>: says the screen shows brighter than white when
# asked to, and logs what WebGPU does and what goes wrong.
PROBE = """<script>(function () {
  var TAG = "%s", log = function () { console.log([TAG].concat([].slice.call(arguments)).join(" ")); };
  var hdr = /[?&]hdr=1/.test(location.search), media = window.matchMedia.bind(window);
  if (hdr) window.matchMedia = function (q) {
    if (/dynamic-range:\\s*high/.test(q)) return { matches: true, media: q, onchange: null, addListener: function () {}, removeListener: function () {}, addEventListener: function () {}, removeEventListener: function () {} };
    return media(q);
  };
  var error = console.error.bind(console);
  console.error = function () { log("ERROR console:", [].slice.call(arguments).map(String).join(" ").slice(0, 400)); error.apply(console, arguments); };
  window.addEventListener("error", function (e) { log("ERROR uncaught:", e.message, (e.filename || "") + ":" + e.lineno); });
  window.addEventListener("unhandledrejection", function (e) { log("ERROR rejection:", String(e.reason).slice(0, 400)); });
  var submits = 0, contexts = 0;
  var getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind) { if (kind === "webgpu") contexts++; this.dataset.checkContext = kind; return getContext.apply(this, arguments); };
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
  var seconds = +((location.search.match(/[?&]wait=([0-9.]+)/) || [])[1] || 6);
  setTimeout(function () {
    var big = [].filter.call(document.querySelectorAll("canvas"), function (c) {
      var r = c.getBoundingClientRect(), st = getComputedStyle(c);
      return r.width >= innerWidth / 2 && r.height >= innerHeight / 2 && st.display !== "none" && st.visibility !== "hidden" && +st.opacity > 0 && !c.closest("[hidden]");
    }).map(function (c) { return c.dataset.checkContext || "2d?"; });
    log("STATUS webgpu-canvases=" + contexts + " submits=" + submits + " screen-canvases=" + (big.join(",") || "none"));
  }, seconds * 1000 - 500);
})();</script>
<style>#holster, #news, #bio { display: none !important; }</style>
""" % TAG


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?")[0] not in ("/", "/index.html"):
            return super().do_GET()
        with open(os.path.join(ROOT, "index.html"), encoding="utf-8") as f:
            page = f.read().replace("<head>", "<head>\n" + PROBE, 1).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(page)))
        self.end_headers()
        self.wfile.write(page)


def run_chrome(url, shot, size, seconds):
    profile = tempfile.mkdtemp(prefix="check-hdr-")
    args = [
        CHROME, "--headless=new", "--enable-unsafe-webgpu", "--hide-scrollbars",
        "--user-data-dir=" + profile, "--enable-logging=stderr", "--v=0",
        "--window-size=" + size.replace("x", ","),
        "--virtual-time-budget=%d" % (seconds * 1000), "--screenshot=" + shot, url,
    ]
    out = subprocess.run(args, capture_output=True, text=True, timeout=300).stderr
    return [m.group(1) for m in re.finditer(r'"%s (.*?)", source:' % TAG, out)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--seed", type=int, default=3)
    ap.add_argument("--out", default=tempfile.gettempdir())
    ap.add_argument("--size", default="1280x800")
    ap.add_argument("--seconds", type=int, default=6)
    a = ap.parse_args()
    if not os.path.exists(CHROME):
        sys.exit("Google Chrome not found at " + CHROME)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=ROOT))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d/index.html?seed=%d&wait=%d" % (server.server_port, a.seed, a.seconds)
    failed = False
    try:
        for name, hdr in (("webgpu", True), ("webgl", False)):
            shot = os.path.join(a.out, "hdr-check-%s.png" % name)
            lines = run_chrome(base + ("&hdr=1" if hdr else ""), shot, a.size, a.seconds)
            errors = [l for l in lines if l.startswith("ERROR")]
            status = next((l for l in lines if l.startswith("STATUS")), "STATUS none (the page did not get that far)")
            submits = re.search(r"submits=(\d+)", status)
            started = hdr and re.search(r"screen-canvases=\S*webgpu", status) and submits and int(submits.group(1)) >= 3
            print("%s: %s" % (name, status[len("STATUS "):]))
            for e in errors:
                print("  " + e)
            print("  screenshot: " + shot)
            if errors or (hdr and not started):
                failed = True
                if hdr and not started:
                    print("  the WebGPU renderer did not start")
    finally:
        server.shutdown()
    print("FAILED" if failed else "OK")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
