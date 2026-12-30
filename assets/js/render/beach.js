/*
 * Beaches: sand along every shore, dry and pale up the beach, wet and
 * dark at the water's edge, with a line of washed-up weed, giving way to
 * dune grass; and the swash, the sheet of water each wave sends running
 * up the sand, foaming at its edge, and the wet shine it leaves draining
 * back. The shaders are in shaders/beach.js; here are the sprites'
 * beaches marked for them.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CELL_H, ROW_WATER } from "../world/map.js";
import { MARK_B, MARK_G, MARK_R, SAND_COLOURS } from "./shaders/beach.js";
import { penOf } from "./pen.js";

/* Mark the beach in the shore row of terrain atlas canvas c, in place. */
export function markBeach(c) {
  const key = {};
  SAND_COLOURS.forEach((s, i) => { key[(s[0] << 16) | (s[1] << 8) | s[2]] = i; });
  const ctx = penOf(c), top = ROW_WATER * CELL_H;
  const img = ctx.getImageData(0, top, c.width, CELL_H), d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    const i = key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]];
    if (i === undefined || d[p + 3] === 0) continue;
    d[p] = MARK_R;
    d[p + 1] = MARK_G + i;
    d[p + 2] = MARK_B;
  }
  ctx.putImageData(img, 0, top);
}
