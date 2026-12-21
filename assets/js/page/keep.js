/*
 * What a new map (the toolbar's new map button, main.js) keeps of the
 * page it replaces, as the new map loads the page again: which windows
 * were open, so one closed stays closed and the small map stays open, and
 * that the visitor's news has been seen. Kept in sessionStorage for the
 * one load, and gone after; where storage is refused, nothing is kept.
 * The script in index.html reads it too (KEY), to close the manager
 * window before the page first paints.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
const KEY = "newMapWindows";

/* Keep `state`, { manager, minimap } (whether each is open), for the next load. */
export function keepWindows(state) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    /* Storage refused: the new map opens as a first visit does. */
  }
}

/* What the last page kept for this one, once, or null. */
export function keptWindows() {
  try {
    const kept = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return kept ? JSON.parse(kept) : null;
  } catch (e) {
    return null;
  }
}
