/*
 * The aircraft's cabin windows, lit at night (cabinLit() in aircraft.js).
 * OpenGFX draws them as rows of dark dots along the fuselage, found here
 * from the sprites' pixels once, when night first falls.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* From one window to the next, in sprite pixels, by Direction N..NW:
 * along the fuselage. None show from ahead or behind. */
const WINDOW_STEP = [null, [-2, 1], [2, 0], [2, 1], null, [-2, 1], [2, 0], [2, 1]];
/* The windows' colours: GLASS on the jumbo; on the others dark, against
 * the company colour on one side at least. A row has at least ROW_LEAST. */
const GLASS = [80, 80, 116], DARK = [[32, 32, 32], [48, 48, 48], [56, 28, 0]], ROW_LEAST = 4;
/* The YAe46 (type 0) is drawn without any: its rows, as [x, y] of the
 * first and how many, for NE, E and SE, mirrored for NW, W and SW; only
 * those on the fuselage, in the company colour, so not under the wing. */
const BARE = 0, BARE_ROWS = { 1: [30, 3, 10], 2: [8, 13, 15], 3: [14, 15, 9] };
/* Warm cabin light. */
const CABIN_LIGHT = [255, 214, 140];

/* The windows of the aircraft of `type` flying in Direction `dir`, in the
 * w by h cell at (sx, sy) of sheet pixels pix (sheetPixels() in
 * lights.js), as [x, y] in it. */
export function cabinWindows(pix, sx, sy, w, h, type, dir) {
  const step = WINDOW_STEP[dir];
  if (!step) return [];
  function at(x, y) {
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    const i = ((sy + y) * pix.width + sx + x) * 4;
    return pix.data[i + 3] > 128 ? [pix.data[i], pix.data[i + 1], pix.data[i + 2]] : null;
  }
  function green(c) { return !!c && c[1] > c[0] && c[1] > c[2]; }
  if (type === BARE) {
    const mirrored = dir > 4, [x, y, count] = BARE_ROWS[mirrored ? 8 - dir : dir], out = [];
    const dx = WINDOW_STEP[mirrored ? 8 - dir : dir][0];
    for (let k = 0; k < count; k++) {
      const px = x + k * dx, p = [mirrored ? w - 1 - px : px, y + k * step[1]];
      if (green(at(...p))) out.push(p);
    }
    return out;
  }
  function same(a, b) { return !!a && !!b && a.every((v, i) => v === b[i]); }
  /* The colour of the window at (x, y), or null. */
  function pane(x, y) {
    const c = at(x, y);
    if (same(c, GLASS)) return c;
    return DARK.some((d) => same(c, d)) && (green(at(x - 1, y)) || green(at(x + 1, y))) ? c : null;
  }
  const out = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = pane(x, y);
      if (!c || same(pane(x - step[0], y - step[1]), c)) continue;
      const row = [];
      for (let p = [x, y]; same(pane(...p), c); p = [p[0] + step[0], p[1] + step[1]]) row.push(p);
      if (row.length >= ROW_LEAST) out.push(...row);
    }
  }
  return out;
}

/* A canvas the size of the aircraft's sheet `pix`, cellW by cellH a cell,
 * views[type][dir] being [w, h, ...], with only their windows, lit. */
export function cabinSheet(pix, views, cellW, cellH) {
  const c = document.createElement("canvas"), ctx = c.getContext("2d");
  c.width = pix.width;
  c.height = views.length * cellH;
  ctx.fillStyle = `rgb(${CABIN_LIGHT.join()})`;
  views.forEach((dirs, type) => dirs.forEach((v, dir) => {
    const sx = dir * cellW, sy = type * cellH;
    cabinWindows(pix, sx, sy, v[0], v[1], type, dir).forEach((p) => { ctx.fillRect(sx + p[0], sy + p[1], 1, 1); });
  }));
  return c;
}
