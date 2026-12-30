/*
 * Changing many small pictures of an atlas at once. Reading and writing a
 * canvas cell by cell is slow, as browsers may copy all of it each time.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
/* An empty atlas, a canvas, with room for `cells`, [x, y, w, h] each. */
export function sheetFor(cells) {
  const c = document.createElement("canvas");
  [c.width, c.height] = cells.reduce(([wide, high], [x, y, w, h]) => [Math.max(wide, x + w), Math.max(high, y + h)], [1, 1]);
  return c;
}

/* The pixels of cell [x, y, w, h] of image, { data, width }, RGBA. */
export function cellOf({ data, width }, [x, y, w, h]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) d.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return d;
}

/* The pixels d of a cell into image. */
export function putCell({ data, width }, d, [x, y, w, h]) {
  for (let row = 0; row < h; row++) data.set(d.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * width + x) * 4);
}

/* Do change(pixels, w, h) to each of the cells of canvas c, in place. */
export function changeCells(c, cells, change) {
  if (!cells.length) return;
  const ctx = c.getContext("2d", { willReadFrequently: true }), image = ctx.getImageData(0, 0, c.width, c.height);
  cells.forEach((cell) => {
    const d = cellOf(image, cell);
    change(d, cell[2], cell[3]);
    putCell(image, d, cell);
  });
  ctx.putImageData(image, 0, 0);
}
