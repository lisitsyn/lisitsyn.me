/*
 * Google Analytics: this queues its start, as Google's snippet does, and
 * loads Google's script, a good part of the page's weight, only once the
 * map shows, so the two do not compete; or after TAG_PATIENCE_MS, so a
 * visit is counted however slow the map is, or if it never shows. main.js
 * calls startAnalytics() first.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { today } from "./browser.js";

const TAG_URL = "https://www.googletagmanager.com/gtm.js?id=G-4FCENJ2Q6L";
const TAG_PATIENCE_MS = 3000;

/* Queue the start, dated now; returns what loads Google's script, for
 * when the map shows: once, however often it is called. */
export function startAnalytics() {
  const layer = window.dataLayer = window.dataLayer || [];
  window.gtag = function () { layer.push(arguments); };
  window.gtag("js", today());
  let loaded = false;
  function load() {
    if (loaded) return;
    loaded = true;
    const tag = document.createElement("script");
    tag.async = true;
    tag.src = TAG_URL;
    document.head.appendChild(tag);
  }
  setTimeout(load, TAG_PATIENCE_MS);
  return load;
}
