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

/* A promise of a worker's answer, or of null where it fails or is late.
 * `made` is a promise of the answer, or of null if it failed, or null
 * without a worker; `ready` a promise of the rest the page waits for, from
 * when `patience` ms count. */
export function workerAnswer(made, ready, patience) {
  if (!made) return ready.then(() => null);
  let timer = null;
  const late = ready.then(() => new Promise((resolve) => { timer = setTimeout(() => { resolve(null); }, patience); }));
  return Promise.race([made, late]).then((answer) => {
    /* Not left running if the answer came while it was. */
    ready.then(() => { clearTimeout(timer); }, () => {});
    return answer;
  });
}
