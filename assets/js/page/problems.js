/*
 * What has gone wrong on the page since it loaded, for the diagnostics
 * window (diagnostics.js): what no script caught, and what those that did
 * note here. The last MOST of them, kept in the page only.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clock } from "./browser.js";

const MOST = 10, LONGEST = 600;
const noted = [];

/* `problem`, an Error, an image's error event or anything else, in words. */
export function describeProblem(problem) {
  if (problem?.stack) return String(problem.stack).includes(problem.message) ? String(problem.stack) : `${problem.name}: ${problem.message}\n${problem.stack}`;
  if (problem?.target) return `could not load ${String(problem.target.src || problem.target.nodeName).slice(0, 120)}`;
  return String(problem?.message || problem);
}

export function noteProblem(problem) {
  noted.push(`${(clock() / 1000).toFixed(1)} s: ${describeProblem(problem).slice(0, LONGEST)}`);
  if (noted.length > MOST) noted.shift();
}

export function problems() { return noted.slice(); }

/* Note what no script catches, from now on. */
export function watchForProblems() {
  window.addEventListener("error", (e) => { noteProblem(e.error || e.message); });
  window.addEventListener("unhandledrejection", (e) => { noteProblem(e.reason); });
}
