/*
 * Smoke from the factories' chimneys and the power stations', and steam
 * from their cooling towers, blown about by the wind that moves the
 * clouds (cloudWindAt() in clouds.js). Drawn by the GPU
 * (shaders/smoke.js); without one there is none.
 *
 * A plume is worked out afresh each frame from the time alone: a puff
 * leaves the mouth every `every` seconds and lives `life`, so where each
 * is follows from its age, and nothing is kept or moved for chimneys out
 * of view.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { EFFECT_SMOKE, isOn } from "../page/settings.js";
import { FACTORY_CHIMNEYS } from "../world/factories.js";
import { ATLAS_FACTORY } from "../world/map.js";
import { POWER_MOUTHS, POWER_TILE, powerBuildingSprite } from "../world/power.js";
import { REFINERY_MOUTHS, REFINERY_TILE, refineryPart } from "../world/refineries.js";
import { flamePuff, flameTip } from "./flares.js";
import { cloudWindAt, skySeconds } from "./clouds.js";
import { PUFF_FIELDS } from "./shaders/smoke.js";
import { camera, screenOf } from "../world/camera.js";
import { spotOn } from "./stillcells.js";

/* The kinds of plume, in seconds and sprite pixels: a puff `every` so
 * often, living `life`; from radius `from` to `to`; rising `rise` in all,
 * fast at first; hiding `thick` of what is behind it at its thickest;
 * `white`, how white. A mouth is `mouth` wide either side of its middle. */
const STEAM = { every: 0.5, life: 13, from: 9, to: 26, rise: 74, thick: 0.6, white: 1, mouth: 8 };
const STACK = { every: 0.35, life: 10, from: 3.2, to: 15, rise: 56, thick: 0.6, white: 0.82, mouth: 1 };
const SMOKE = { every: 0.35, life: 8, from: 2.2, to: 11, rise: 42, thick: 0.62, white: 0.52, mouth: 0 };
const FLARE = { every: 0.3, life: 9, from: 1.8, to: 13, rise: 40, thick: 0.55, white: 0.22, mouth: 0 };
/* The wind down here, as a share of the clouds'; a share of a factory's
 * chimneys, FIRES, smoke; and the most any plume reaches from its mouth,
 * in sprite pixels, for leaving out those out of view. */
const LOW_WIND = 0.6, FIRES = 0.5, PLUME_REACH = 260;

export const smokeMethods = {};

/* A number from 0 to 1 for whole numbers a and b. */
function random(a, b) {
  const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/* Every mouth that smokes, as { u, v, x, y, seed, kind }: its middle in
 * screen pixels from the map origin at 1x, its tile's middle in world
 * units, and its kind of plume. */
export function smokingMouths(world) {
  const out = [], size = world.size;
  for (let t = 0; world.factoryTile && t < size * size; t++) {
    const k = world.factoryTile[t];
    if (k < 0) continue;
    const x = t % size, y = (t - x) / size, z = world.tileHeight(x, y);
    const add = (e, spot, kind, i) => {
      const { u, v } = spotOn(e, [spot[0] + 0.5, spot[1] + 0.5]);
      out.push({ u, v, x: x * 16 + 8, y: y * 16 + 8, seed: t * 3 + i, kind });
    };
    if (k >= REFINERY_TILE) {
      const mouth = REFINERY_MOUTHS[refineryPart(k)];
      if (mouth) add(world.factorySprites(x, y, z)[0], mouth, FLARE, 0);
    } else if (k >= POWER_TILE) {
      const mouth = POWER_MOUTHS[k - POWER_TILE];
      if (mouth) add(powerBuildingSprite(ATLAS_FACTORY, k - POWER_TILE, x, y, z), mouth, k === POWER_TILE ? STEAM : STACK, 0);
    } else if (k % 4 === 0) {
      const [e] = world.factorySprites(x, y, z), always = Math.floor(random(t, 1) * FACTORY_CHIMNEYS.length);
      FACTORY_CHIMNEYS.forEach((spot, i) => { if (i === always || random(t, i + 2) < FIRES) add(e, spot, SMOKE, i); });
    }
  }
  return out;
}

/* Put the puffs of `mouth` at `seconds` into `data` from instance n on,
 * oldest first, as PUFF_VERTEX_SHADER takes them: the mouth at canvas
 * pixel (px, py), sprite scale s, in `wind`, world units a second.
 * Returns how many instances there are then. */
export function plume(mouth, seconds, wind, px, py, s, data, n) {
  const { every, life, from, to, rise, thick, white, mouth: wide } = mouth.kind;
  const beat = seconds / every + random(mouth.seed, 5), newest = Math.floor(beat);
  for (let j = Math.ceil(life / every) - 1; j >= 0; j--) {
    const age = (beat - newest + j) * every, a = age / life;
    if (a >= 1) continue;
    /* Its number, for what is its own; whole and small, for random(). */
    const puff = (newest - j) % 8191, side = random(puff, mouth.seed % 997) * 2 - 1, own = random(mouth.seed % 991, puff);
    /* Up, slowing; the wind takes hold as it leaves the mouth; and
     * wandering a little to its own side. */
    const up = rise * (1 - (1 - a) ** 2) * (0.85 + 0.3 * own), blown = age - 1.2 * (1 - Math.exp(-age / 1.2));
    const [right, down] = screenOf(wind[0] * blown, wind[1] * blown, up), r = (from + (to - from) * Math.sqrt(a)) * (0.85 + 0.3 * own) * camera.zoom;
    const x = side * (wide * camera.zoom + 0.35 * r * a) + right, y = down;
    const seen = thick * Math.min(1, age / 0.5) * (1 - a);
    data.set([px + x * s, py + y * s, r * s, seen, white * (0.94 + 0.12 * own), own], n * PUFF_FIELDS);
    n++;
  }
  return n;
}

/* The puffs in view, and over them the refineries' flames (flares.js), which
 * burn with the smoke turned off too, as { data, count }, or null where
 * there are none. */
smokeMethods.smokePuffs = function () {
  if (!this.water) return null;
  if (!this.mouths) this.mouths = smokingMouths(this.world);
  const s = this.scale, reach = PLUME_REACH * camera.zoom * s, seconds = this.water.ms / 1000, W = this.canvas.width, H = this.canvas.height;
  const seen = [], flames = this.flamesInView();
  let most = flames.length;
  if (isOn(EFFECT_SMOKE)) this.mouths.forEach((m) => {
    this.everywhere(this.canvasPixel(m.u, m.v)).forEach(([px, py]) => {
      if (px < -reach || py < -reach || px > W + reach || py > H + reach) return;
      seen.push([m, px, py]);
      most += Math.ceil(m.kind.life / m.kind.every);
    });
  });
  if (!most) return null;
  if (!this.puffData || this.puffData.length < most * PUFF_FIELDS) this.puffData = new Float32Array(most * PUFF_FIELDS * 2);
  const windAt = (x, y) => cloudWindAt(x, y, skySeconds(seconds), this.period()).map((v) => v * LOW_WIND);
  let count = 0;
  seen.sort((a, b) => a[2] - b[2]).forEach(([m, px, py]) => {
    const wind = windAt(m.x, m.y);
    count = plume(m, seconds, wind, px + (m.kind === FLARE ? flameTip(wind) * camera.zoom * s : 0), py, s, this.puffData, count);
  });
  flames.forEach(([f, px, py]) => { flamePuff(f, seconds, windAt(f.tx * 16 + 8, f.ty * 16 + 8), px, py, s, this.puffData, count++); });
  return { data: this.puffData, count };
};
