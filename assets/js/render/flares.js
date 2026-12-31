/*
 * The oil refineries' flares: the flames on top of their distillation
 * columns (refineries.js), burning day and night as bright as HDR goes.
 *
 * With a GPU each is a turbulent fire leaning with the wind, drawn with the
 * smoke (flame() in shaders/smoke.js). Without one they are OpenGFX's:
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
import { SHOW_FLAMES, isOn } from "../page/settings.js";
import { clock } from "../page/browser.js";
import { FLAME_FOOT, FLAME_LENGTH, FLAME_MARK, PUFF_FIELDS } from "./shaders/smoke.js";
import { speck } from "./texels.js";
import { REFINERY_FLAME, REFINERY_FLARE_PART, REFINERY_PIPE, refineryPart } from "../world/refineries.js";
import { newCanvas, penOf, putPicture } from "./pen.js";
import { camera, screenOf, tileOrder } from "../world/camera.js";
import { clamp } from "../world/clamp.js";
import { spotOn } from "./stillcells.js";

export const flareMethods = {};

/* A flame with a GPU is FLAME_HEIGHT sprite pixels long on average, and its
 * tip leans as far as the wind blows in FLAME_BLOWN seconds, MOST_LEAN of
 * its length at most. Its clock starts again every FLAME_LOOP seconds, to
 * keep the numbers in the shader small. */
const FLAME_HEIGHT = 27, FLAME_BLOWN = 1.6, MOST_LEAN = 0.7, FLAME_LOOP = 600;
/* What it takes to see it: how far its quad reaches from its middle, in
 * sprite pixels. */
const FLAME_REACH = FLAME_HEIGHT / FLAME_LENGTH;

/* How far a flame leans in `wind`, to the right, in its lengths. */
function leanIn(wind) {
  return clamp(screenOf(...wind)[0] / camera.zoom * FLAME_BLOWN / FLAME_HEIGHT, -MOST_LEAN, MOST_LEAN);
}

/* How far right of its foot a flame's smoke starts, in sprite pixels: over most of it. */
export function flameTip(wind) { return leanIn(wind) * FLAME_HEIGHT * 0.65; }

/* Put flame f (flares()) at `seconds` into `data` as instance n, as
 * PUFF_VERTEX_SHADER takes it: its foot at canvas pixel (px, py), sprite
 * scale s, in `wind`, world units a second. */
export function flamePuff(f, seconds, wind, px, py, s, data, n) {
  const r = FLAME_REACH * camera.zoom * s;
  data.set([px, py - FLAME_FOOT * r, r, (seconds + f.phase * 7.3) % FLAME_LOOP, leanIn(wind) - FLAME_MARK, f.phase / FRAMES], n * PUFF_FIELDS);
}

/* The flames in view, as [flame, x, y], the canvas pixel its foot is on. */
flareMethods.flamesInView = function () {
  if (!isOn(SHOW_FLAMES)) return [];
  if (!this.flares) this.flares = flares(this.world);
  const { zoom } = camera, reach = 2 * FLAME_REACH * zoom * this.scale;
  return this.flares.flatMap((f) => this.everywhere(this.canvasPixel(f.u + (BORDER + REFINERY_PIPE[0]) * zoom, f.v + REFINERY_PIPE[1] * zoom)).map((at) => [f, ...at]))
    .filter(([, x, y]) => x > -reach && y > -reach && x < this.canvas.width + reach && y < this.canvas.height + reach);
};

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

/* The flame, w by h, RGBA, in FLAME_COLOURS: narrow at its foot, on the
 * mast, widest FLAME_BELLY of the way up, and leaning over to a ragged tip. */
const FLAME_BELLY = 0.35, FLAME_WIDE = 4.6, FLAME_LEAN = 5, FLAME_RAGGED = 1.8;
export function flamePicture(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = 1 - (y + 0.5) / h, middle = REFINERY_PIPE[0] + FLAME_LEAN * up * up, half = FLAME_WIDE * Math.sin(Math.PI / 2 * Math.min(up / FLAME_BELLY + 0.25, 1)) * Math.sqrt(1 - up);
    for (let x = 0; x < w; x++) {
      const own = speck(x, y), off = Math.abs(x + 0.5 - middle) + own * FLAME_RAGGED * up;
      if (off < half) d.set([...FLAME_COLOURS[Math.min(Math.floor((1 - off / half) * 4 + own * 3), FLAME_COLOURS.length - 1)], 255], (y * w + x) * 4);
    }
  }
  return d;
}

/* All the frames, side by side in a canvas. */
function flameSheet() {
  const [w, h] = REFINERY_FLAME, wide = w + 2 * BORDER, c = newCanvas(wide * FRAMES, h), ctx = penOf(c), src = flamePicture(w, h);
  for (let i = 0; i < FRAMES; i++) putPicture(ctx, { data: flameFrame(src, w, h, i), width: wide, height: h }, i * wide, 0);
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
    const pipe = spotOn(e, REFINERY_PIPE);
    out.push({ u: pipe.u - (REFINERY_PIPE[0] + BORDER) * camera.zoom, v: pipe.v - REFINERY_PIPE[1] * camera.zoom, tx: x, ty: y, phase: (x * 11 + y * 5) % FRAMES });
  }
  return out;
}

/* Without a GPU, the flames in view, as lampSprites() has the lamps (citylights.js). */
flareMethods.flareSprites = function () {
  if (this.water || !isOn(SHOW_FLAMES)) return [];
  if (!this.flares) this.flares = flares(this.world);
  if (!this.flares.length) return [];
  if (!this.flameSheet) this.flameSheet = flameSheet();
  const s = this.scale, w = REFINERY_FLAME[0] + 2 * BORDER, h = REFINERY_FLAME[1], step = Math.floor(clock() / 1000 / FRAME_SECONDS) % FRAMES, out = [];
  this.flares.forEach((f) => {
    const [px, py] = this.canvasPixel(f.u, f.v);
    if (px + w * s < 0 || py + h * s < 0 || px > this.canvas.width || py > this.canvas.height) return;
    const p = this.nearCamera(f.tx * 16 + 8, f.ty * 16 + 8), tx = Math.floor(p[0] / 16), ty = Math.floor(p[1] / 16);
    out.push({ e: [this.flameSheet, (step + f.phase) % FRAMES * w, 0, w, h, px, py, w * s, h * s], lit: true, tx, ty, depth: tileOrder(tx, ty) });
  });
  return out;
};
