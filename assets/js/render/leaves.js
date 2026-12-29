/*
 * The leaf shader: draws the leaves on the trees' crowns, which are a few
 * rough blobs (treemodels.js), pixel by pixel for painter() in model.js.
 * It cuts the crown up into clumps about points strewn through space, so
 * they stay where they are on the tree whichever way it turns. Each clump
 * has its own light and colour, is darker at its edge, and some are missing
 * and all are round, which gives the crown its gaps and its ragged outline.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* How far clumps reach, in clumps; and how many of a ramp's steps their
 * light differs by, and is lost at their edges. */
const REACH = 0.8, SPREAD = 4.2, EDGE = 1.8;
/* Where the crown turns away from the viewer clumps get sparser, from RIM of
 * the way to its outline, down to RIM_COVER of them at it. */
const RIM = 0.85, RIM_COVER = 0.05;

/* Four numbers from 0 to 255 for a cell of space, always the same ones. */
function hash(x, y, z) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647 - 1640531526);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 668265263);
  return h ^ (h >>> 15);
}

/* The leaves of a crown as a function of a point of it, in the model's
 * pixels: [the material there, or null for the crown's own, how many steps
 * lighter it is], or null in a gap. The clumps are `size` wide and grow on
 * the share `cover` of the crown; `mixed` has the materials some are of,
 * [material, share]. `facing` is 1 where the crown faces the viewer, 0 at its
 * outline. `depth` is how strongly light and shade tell the clumps apart;
 * a `solid` thing has no gaps. */
export function leafShader({ size, cover = 1, mixed, depth = 1, solid = false }) {
  const out = [null, 0];
  return (px, py, pz, facing) => {
    const x = px / size, y = py / size, z = pz / size, i0 = Math.floor(x - 0.5), j0 = Math.floor(y - 0.5), k0 = Math.floor(z - 0.5);
    let least = Infinity, clump = 0;
    for (let k = k0; k < k0 + 2; k++) {
      for (let j = j0; j < j0 + 2; j++) {
        for (let i = i0; i < i0 + 2; i++) {
          const h = hash(i, j, k);
          const dx = i + 0.2 + (h & 255) * 0.6 / 255 - x, dy = j + 0.2 + (h >>> 8 & 255) * 0.6 / 255 - y, dz = k + 0.2 + (h >>> 16 & 255) * 0.6 / 255 - z;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < least) { least = d; clump = h; }
        }
      }
    }
    const more = hash(clump, 1, 2), far = Math.sqrt(least);
    if (!solid && (far > REACH || (more & 1023) >= 1024 * cover * (RIM_COVER + (1 - RIM_COVER) * Math.min(facing / RIM, 1)))) return null;
    out[0] = null;
    let pick = (more >>> 10 & 1023) / 1024;
    for (const [material, share] of mixed) {
      pick -= share;
      if (pick < 0) { out[0] = material; break; }
    }
    out[1] = depth * (SPREAD * ((more >>> 20 & 1023) / 1023 - 0.5) - EDGE * far);
    return out;
  };
}
