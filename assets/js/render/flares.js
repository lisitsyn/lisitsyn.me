/*
 * The oil refineries' flares: the flames on top of their distillation
 * columns (refineries.js), burning day and night as bright as HDR goes.
 *
 * OpenTTD animates them by turning the seven colours of its palette's
 * refinery fire round (palette.cpp DoPaletteAnimations(), palettes.h
 * oil_refinery); so does this, and it bends the flame in the wind too.
 * Drawn among the vehicles (viewport.js), so what is nearer covers them.
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clock } from "../page/browser.js";
import { ATLAS_FACTORY } from "../world/map.js";
import { REFINERY_FLAME, REFINERY_FLARE_PART, refineryPart } from "../world/refineries.js";

export const flareMethods = {};

/* The flame's colours, in the order they turn: OpenGFX's palette entries
 * 232 to 238. */
export const FLAME_COLOURS = [[252, 60, 0], [252, 84, 0], [252, 104, 0], [252, 124, 0], [252, 148, 0], [252, 172, 0], [252, 196, 0]];
/* A step of the animation every FRAME_SECONDS, as OpenTTD's, and the
 * whole of it FRAMES long, a whole number of turns of the colours. The
 * tip bends BEND sprite pixels either way, the foot not at all, the bend
 * running up the flame, WAVE radians a row. */
export const FRAMES = 28;
const FRAME_SECONDS = 0.062, BEND = 1.8, WAVE = 0.3;

/* Frame `i` of the flame whose pixels are `src` (RGBA, w by h), likewise,
 * BORDER pixels wider either side for its bends. */
export const BORDER = 2;
export function flameFrame(src, w, h, i) {
  const wide = w + 2 * BORDER, out = new Uint8ClampedArray(wide * h * 4), turn = 2 * Math.PI * i / FRAMES;
  for (let y = 0; y < h; y++) {
    const up = 1 - y / (h - 1), bend = Math.round(BEND * up * (0.7 * Math.sin(2 * turn + y * WAVE) + 0.3 * Math.sin(5 * turn + y * WAVE)));
    for (let x = 0; x < w; x++) {
      const a = (y * w + x) * 4;
      if (!src[a + 3]) continue;
      const k = FLAME_COLOURS.findIndex((c) => c[0] === src[a] && c[1] === src[a + 1] && c[2] === src[a + 2]);
      out.set([...FLAME_COLOURS[(Math.max(k, 0) + i) % FLAME_COLOURS.length], 255], (y * wide + x + BORDER + bend) * 4);
    }
  }
  return out;
}

/* All the frames, side by side in a canvas, from the factories' atlas. */
function flameSheet(atlas) {
  const [sx, sy, w, h] = REFINERY_FLAME, wide = w + 2 * BORDER, c = document.createElement("canvas");
  c.width = wide * FRAMES;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(atlas, sx, sy, w, h, 0, 0, w, h);
  const src = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < FRAMES; i++) {
    const img = ctx.createImageData(wide, h);
    img.data.set(flameFrame(src, w, h, i));
    ctx.putImageData(img, i * wide, 0);
  }
  return c;
}

/* Every flame, as { u, v, tx, ty, phase }: its sprite's top left in screen
 * pixels from the map origin at 1x, its tile, and which frame it is on at
 * no time at all, so they do not burn in step. */
export function flares(world) {
  const out = [], size = world.size;
  for (let t = 0; world.factoryTile && t < size * size; t++) {
    if (refineryPart(world.factoryTile[t]) !== REFINERY_FLARE_PART) continue;
    const x = t % size, y = (t - x) / size, [e] = world.factorySprites(x, y, world.tileHeight(x, y));
    out.push({ u: e[5] - BORDER, v: e[6], tx: x, ty: y, phase: (x * 11 + y * 5) % FRAMES });
  }
  return out;
}

/* The flames in view, as lampSprites() has the lamps (citylights.js). */
flareMethods.flareSprites = function () {
  if (!this.flares) this.flares = flares(this.world);
  if (!this.flares.length) return [];
  if (!this.flameSheet) this.flameSheet = flameSheet(this.atlases[ATLAS_FACTORY]);
  const s = this.scale, w = REFINERY_FLAME[2] + 2 * BORDER, h = REFINERY_FLAME[3], step = Math.floor(clock() / 1000 / FRAME_SECONDS) % FRAMES, out = [];
  this.flares.forEach((f) => {
    const o = this.originAtScreen(f.u, f.v), px = o[0] + f.u * s, py = o[1] + f.v * s;
    if (px + w * s < 0 || py + h * s < 0 || px > this.canvas.width || py > this.canvas.height) return;
    const p = this.nearCamera(f.tx * 16 + 8, f.ty * 16 + 8), tx = Math.floor(p[0] / 16), ty = Math.floor(p[1] / 16);
    out.push({ e: [this.flameSheet, (step + f.phase) % FRAMES * w, 0, w, h, px, py, w * s, h * s], lit: true, tx, ty, depth: (tx + ty) * 16 });
  });
  return out;
};
