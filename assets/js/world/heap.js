/*
 * A priority queue, for the searches that lay roads (towns.js) and
 * railways (rails.js).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* Values with priorities, the lowest out first: a binary heap in two
 * arrays side by side, so nothing is allocated for each entry. */
export class Heap {
  constructor() {
    this.prios = [];
    this.values = [];
  }

  get size() { return this.values.length; }

  clear() { this.prios.length = this.values.length = 0; }

  push(prio, value) {
    const prios = this.prios, values = this.values;
    let i = values.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (prios[parent] <= prio) break;
      prios[i] = prios[parent];
      values[i] = values[parent];
      i = parent;
    }
    prios[i] = prio;
    values[i] = value;
  }

  pop() {
    const prios = this.prios, values = this.values, top = values[0], prio = prios.pop(), value = values.pop(), n = values.length;
    if (!n) return top;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i, least = prio;
      if (l < n && prios[l] < least) { m = l; least = prios[l]; }
      if (r < n && prios[r] < least) m = r;
      if (m === i) break;
      prios[i] = prios[m];
      values[i] = values[m];
      i = m;
    }
    prios[i] = prio;
    values[i] = value;
    return top;
  }
}
