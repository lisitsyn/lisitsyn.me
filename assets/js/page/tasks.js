/*
 * Splits long work up, so the page can answer the visitor in between.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
/* A promise kept in a task of its own, after what the browser has waiting. */
export function nextTask() {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}
