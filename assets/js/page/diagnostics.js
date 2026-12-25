/*
 * The diagnostics window, opened from the toolbar's help menu, as
 * OpenTTD's own debugging tools are: the report in report.js, kept up to
 * date while it is open, and a button that copies it, to paste where a
 * problem is described. It goes nowhere by itself.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clock, pixelRatio } from "./browser.js";
import { attachCopy } from "./copy.js";
import { groundAt, report } from "./report.js";

const REFRESH_MS = 1000;

/* The name of the GPU WebGL canvas `canvas` draws with, or null. */
function gpuName(canvas) {
  const gl = canvas.getContext("webgl2");
  if (!gl || gl.isContextLost()) return null;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/* The window `win` (#diagnostics), opened by `button` in the help menu;
 * open from the start if `open` (kept from the last map, keep.js).
 * Returns { know, watch }: know(facts) adds to what the report is told
 * (`about` there), and watch(view) has it report on the map. */
export function attachDiagnostics(win, button, open) {
  const about = { seed: null, view: null, software: null, gpu: null, fps: null, pressed: null };
  let timer = null, last = null;

  function measure() {
    const view = about.view;
    if (!view) return;
    const now = { at: clock(), frames: view.framesDrawn };
    if (last) about.fps = (now.frames - last.frames) / (now.at - last.at) * 1000;
    last = now;
  }

  if (win && button) {
    const text = win.querySelector("pre"), closeBox = win.querySelector(".closebox"), menu = button.closest("details");
    const draw = () => {
      /* Left as it is while some of it is selected. */
      const selection = window.getSelection();
      if (!selection.isCollapsed && text.contains(selection.anchorNode)) return;
      text.textContent = report(about);
    };
    const set = (on) => {
      win.hidden = !on;
      clearInterval(timer);
      timer = null;
      last = null;
      about.fps = null;
      if (!on) return;
      measure();
      draw();
      timer = setInterval(() => {
        measure();
        draw();
      }, REFRESH_MS);
    };
    const close = () => {
      set(false);
      menu.querySelector("summary").focus();
    };
    button.addEventListener("click", () => {
      menu.open = false;
      set(true);
      closeBox.focus();
    });
    closeBox.addEventListener("click", close);
    win.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    attachCopy(win.querySelector(".copy"), () => report(about));
    if (open) set(true);
  }

  return {
    know(facts) { Object.assign(about, facts); },
    watch(view) {
      about.view = view;
      if (view.water) about.gpu = gpuName(view.water.shader.canvas);
      view.canvas.addEventListener("pointerdown", (e) => {
        about.pressed = groundAt(view, e.clientX * pixelRatio(), e.clientY * pixelRatio());
      });
    },
  };
}
