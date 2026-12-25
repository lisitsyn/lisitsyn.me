/*
 * A grid of where the road vehicles are, so each looks only at those near
 * it for the one ahead (trucks.js), not at all of them.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* Cells are CELL world units across, two tiles. The grid is CELLS by CELLS
 * of them and repeats beyond that, so it fits a map of any size: vehicles
 * CELL * CELLS apart share a cell, which only costs looking at them. */
const CELL = 32, CELLS = 32;

function cellAt(cx, cy) { return (cx & (CELLS - 1)) + (cy & (CELLS - 1)) * CELLS; }

export class Nearby {
  /* For `count` vehicles, 0 to count - 1, none of them placed yet. */
  constructor(count) {
    /* The first vehicle in each cell, and the one after each; -1 for none. */
    this.first = new Int32Array(CELLS * CELLS).fill(-1);
    this.next = new Int32Array(count).fill(-1);
    this.cell = new Int32Array(count).fill(-1);
  }

  /* Put vehicle i at (x, y), from wherever it was. */
  place(i, x, y) {
    const to = cellAt(Math.floor(x / CELL), Math.floor(y / CELL)), from = this.cell[i];
    if (to === from) return;
    if (from >= 0) this.remove(i, from);
    this.next[i] = this.first[to];
    this.first[to] = i;
    this.cell[i] = to;
  }

  remove(i, cell) {
    const next = this.next;
    if (this.first[cell] === i) {
      this.first[cell] = next[i];
      return;
    }
    let j = this.first[cell];
    while (next[j] !== i) j = next[j];
    next[j] = next[i];
  }

  /* Call each(i) for every vehicle in the rectangle from (x0, y0) to
   * (x1, y1), under CELL * (CELLS - 1) across, and some outside it, in no
   * particular order. */
  within(x0, y0, x1, y1, each) {
    const left = Math.floor(x0 / CELL), right = Math.floor(x1 / CELL), bottom = Math.floor(y1 / CELL);
    for (let cy = Math.floor(y0 / CELL); cy <= bottom; cy++) {
      for (let cx = left; cx <= right; cx++) {
        for (let i = this.first[cellAt(cx, cy)]; i >= 0; i = this.next[i]) each(i);
      }
    }
  }
}
