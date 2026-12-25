/*
 * What the browser knows or keeps: storage, cookies, the page's address,
 * the visitor's browser, the screen, their preferences, the clock. The
 * only module that reads or writes any of it: the others call these
 * (test/browser.test.mjs checks). Each answers for a browser without the
 * feature, or that refuses it, too. The one exception is the script in
 * index.html that runs before any module (keep.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* The string stored under `key` over visits, or null. */
export function readStored(key) {
  try { return window.localStorage.getItem(key); } catch (e) { return null; }
}

/* Store string `value` under `key` over visits; whether it was. */
export function store(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (e) {
    return false;
  }
}

/* The string stored under `key` for this tab, which is then removed; or null. */
export function takeFromTab(key) {
  try {
    const value = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    return value;
  } catch (e) {
    return null;
  }
}

/* Store string `value` under `key` for this tab, if storage allows. */
export function storeInTab(key, value) {
  try { window.sessionStorage.setItem(key, value); } catch (e) { /* not kept */ }
}

/* The cookies, as "name=value; name=value"; "" where they are refused. */
export function readCookies() {
  try { return document.cookie; } catch (e) { return ""; }
}

/* Set one cookie, as "name=value; attributes", if cookies are allowed. */
export function writeCookie(cookie) {
  try { document.cookie = cookie; } catch (e) { /* not kept */ }
}

/* The page's address: its query with the "?", "" if none (or in the
 * tests, without a page), all before that, its host name, and whether it
 * came over HTTPS. */
export function pageQuery() { return typeof window !== "undefined" && window.location ? window.location.search : ""; }
export function pageAddress() { return window.location.origin + window.location.pathname; }
export function pageHost() { return window.location.hostname; }
export function isSecurePage() { return window.location.protocol === "https:"; }

/* Leave for `url`. */
export function goTo(url) { window.location.assign(url); }

/* The address of the page that linked here, or "". */
export function referrer() { return document.referrer; }

/* The visitor's browser: its user agent, its language ("en-GB"), either
 * "" if unknown, and how many touches it takes at once. */
export function userAgent() { return navigator.userAgent || ""; }
export function language() { return navigator.language || ""; }
export function touchPoints() { return navigator.maxTouchPoints || 0; }

/* WebGPU's navigator.gpu, or null. */
export function webGpu() { return navigator.gpu || null; }

/* Put `text` on the clipboard: a promise, or null without the Clipboard API. */
export function writeClipboard(text) {
  return navigator.clipboard?.writeText ? navigator.clipboard.writeText(text) : null;
}

function matches(query) { return !!(window.matchMedia && window.matchMedia(query).matches); }

/* Whether the visitor asks for less motion, and whether the screen shows
 * Display P3's colours, and brighter than white. */
export function prefersReducedMotion() { return matches("(prefers-reduced-motion: reduce)"); }
export function showsP3() { return matches("(color-gamut: p3)"); }
export function showsHdr() { return matches("(dynamic-range: high)"); }

/* Device pixels to a CSS pixel, and the window's size in CSS pixels. */
export function pixelRatio() { return window.devicePixelRatio || 1; }
export function windowWidth() { return window.innerWidth; }
export function windowHeight() { return window.innerHeight; }

/* Whether the page is out of sight, as in a tab behind another. */
export function isPageHidden() { return document.hidden; }

/* Milliseconds on a clock that only goes forward, and the date and time now. */
export function clock() { return performance.now(); }
export function today() { return new Date(); }

/* A promise of the JSON this site answers at `path`, not from the cache;
 * of null if it answers with an error or the browser cannot ask. */
export function fetchFresh(path) {
  if (!window.fetch) return Promise.resolve(null);
  return window.fetch(path, { cache: "no-store" }).then((r) => r.ok ? r.json() : null);
}
