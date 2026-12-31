/*
 * Unpacks the 3D models' faces, which the build packs into short texts
 * (tools/pack_models.mjs): only the built site has them so, and there this
 * is called with them.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* The texts are of whole numbers, each written in base RADIX, the lowest
 * digits first, those with more to come after them RADIX higher. A digit
 * is a character from FIRST on, without the backslash. */
export const RADIX = 45, FIRST = 35, BACKSLASH = 92;

/* A function giving the numbers of `text` one by one. */
function reader(text) {
  let at = 0;
  return () => {
    for (let n = 0, place = 1; ; place *= RADIX) {
      const code = text.charCodeAt(at++), digit = code - FIRST - (code > BACKSLASH ? 1 : 0);
      if (digit < RADIX) return n + digit * place;
      n += (digit - RADIX) * place;
    }
  };
}

/* A function whose every call returns the next `count` faces, as the model
 * files have them: [material, x, y, z, x, y, z, ...]. `heads` has each face's
 * material and how many corners it has; `corners`, for each corner, how many
 * new ones ago the same was first met among those `count` faces, or 0 for a
 * new one; and xs, ys and zs, how far each new one is from the one before, in
 * hundredths, doubled, and one less for those back. */
export function facesFrom(heads, corners, xs, ys, zs) {
  const head = reader(heads), corner = reader(corners), steps = [xs, ys, zs].map(reader);
  return (count) => {
    const met = [], last = [0, 0, 0];
    return Array.from({ length: count }, () => {
      const face = [head()];
      for (let left = head(); left > 0; left--) {
        const ago = corner();
        if (!ago) {
          met.push(steps.map((step, k) => {
            const n = step();
            last[k] += n % 2 ? -(n + 1) / 2 : n / 2;
            return last[k] / 100;
          }));
        }
        const p = met[met.length - (ago || 1)];
        face.push(p[0], p[1], p[2]);
      }
      return face;
    });
  };
}
