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
 * between them it is, `blend`. forget() has both drawn anew. */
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
    forget() { held.fill(-1); },
  };
}
