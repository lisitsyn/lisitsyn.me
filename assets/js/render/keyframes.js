/*
 * A slow change drawn from pictures of it at its steps, blended between
 * two at a time: the waves and the clouds.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* Two slots for the pictures at steps of a loop of `count`, which
 * make(step, slot, ...more) draws. at(share, ...more) has them hold the
 * step at or before `share` of the way through the loop, and the one
 * after, drawing at most the one that is new when time has moved on by a
 * step, and returns which slot has each, `now` and `next`, and how far
 * between them it is, `blend`. */
export function twoSteps(count, make) {
  const held = [-1, -1];
  function hold(step, other, more) {
    if (held.includes(step)) return;
    const slot = held[0] === other ? 1 : 0;
    make(step, slot, ...more);
    held[slot] = step;
  }
  return {
    at(share, ...more) {
      const t = share * count, step = Math.floor(t), after = (step + 1) % count;
      hold(step, after, more);
      hold(after, step, more);
      return { now: held.indexOf(step), next: held.indexOf(after), blend: t - step };
    },
  };
}

/* As twoSteps(), for steps that take long to draw: the step after the next
 * is drawn ahead in `bands` parts as the time for it comes, so no frame has
 * to draw a whole one. draw(step, from, to, ...more) draws parts `from` up
 * to `to` of a step, over what has been drawn of it, and keep(slot, ...more)
 * puts it in a slot once all of it is. Only where time jumps is a step drawn at once.
 * each(use) calls use(slot) for every slot that has a step. */
export function stepsAhead(count, bands, draw, keep) {
  let ahead = -1, done = 0;
  function drawTo(step, to, more) {
    if (ahead !== step) {
      ahead = step;
      done = 0;
    }
    if (done >= to) return;
    draw(step, done, to, ...more);
    done = to;
  }
  const held = new Set(), steps = twoSteps(count, (step, slot, ...more) => {
    drawTo(step, bands, more);
    keep(slot, ...more);
    held.add(slot);
  });
  return {
    at(share, ...more) {
      const at = steps.at(share, ...more);
      drawTo((Math.floor(share * count) + 2) % count, Math.ceil(at.blend * bands), more);
      return at;
    },
    each(use) { held.forEach((slot) => { use(slot); }); },
  };
}
