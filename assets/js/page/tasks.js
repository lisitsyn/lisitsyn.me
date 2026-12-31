/*
 * Splits long work up, so the page can answer the visitor in between.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
/* A promise kept in a task of its own, after what the browser has waiting.
 * A timer set by a timer, a few deep, waits 4 ms, which adds up over many. */
export function nextTask() {
  if (globalThis.scheduler?.yield) return globalThis.scheduler.yield();
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

/* A promise of what each of the functions `steps` returns, in order, each
 * called in a task of its own. */
export async function eachInTurn(steps) {
  const out = [];
  for (const step of steps) {
    await nextTask();
    out.push(step());
  }
  return out;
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
