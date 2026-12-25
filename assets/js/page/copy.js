/*
 * Text to the clipboard, for the buttons that copy.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { writeClipboard } from "./browser.js";

/* Put s on the clipboard; done(ok) after. Falls back to a selected
 * textarea where the Clipboard API is missing or refused. */
export function copyText(s, done) {
  function fallback() {
    const area = document.createElement("textarea");
    area.value = s;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    area.remove();
    done(ok);
  }
  const written = writeClipboard(s);
  if (written) written.then(() => { done(true); }, fallback);
  else fallback();
}

/* Have `button` copy what text() gives, and say for a moment how it went. */
const SAID_MS = 1500;
export function attachCopy(button, text) {
  const name = button.textContent;
  button.addEventListener("click", () => {
    copyText(text(), (ok) => {
      button.textContent = ok ? "Copied" : "Copy failed";
      setTimeout(() => { button.textContent = name; }, SAID_MS);
    });
  });
}
