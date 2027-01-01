/*
 * What a frame of the map is drawn with: where the camera is, the time, the
 * light and the sky, worked out once and named as the shaders name them.
 * Every program of both renderers (water.js and watergpu.js) is given all
 * of it, by its give(), and takes what it uses.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { EFFECT_SHADOWS, MODE_NIGHT, effectsOn, isOn } from "../page/settings.js";
import { lightNow, roomsLitNow, sunKey, sunNow } from "../page/daylight.js";
import { rigUniform } from "../world/oilrigs.js";
import { wrap } from "../world/wrap.js";
import { cloudDrift, skySeconds } from "./clouds.js";
import { grassWind } from "./grass.js";
import { ORDER_BASE } from "./shaders/sprites.js";
import { LOOP_SECONDS } from "./shaders/waves.js";
import { camera } from "../world/camera.js";

/* The ground's size and grid (see GROUND_GLSL) for a canvas w by h with
 * the map's origin at `origin`, at scale `scale`; its anchor, the sprite
 * pixel from the map's origin that its first pixel is drawn for; and
 * at(o), the origin of a copy of the map whose origin is at canvas pixel
 * o, as ground pixels. The ground reaches GROUND_MARGIN sprite pixels or
 * more beyond the canvas on every side, and its anchor moves in steps of
 * GROUND_MARGIN, so a camera moving less than that draws from the same
 * ground: it is drawn again (the sprites, the coast and the grass) only
 * when the anchor moves, not on every frame of a drag. */
export const GROUND_MARGIN = 128;
function lowGround(w, h, origin, scale) {
  const m = GROUND_MARGIN;
  const ax = Math.floor((-origin[0] / scale - m) / m) * m, ay = Math.floor((-origin[1] / scale - m) / m) * m;
  const gx = origin[0] + ax * scale, gy = origin[1] + ay * scale;
  return {
    w: Math.ceil(w / scale) + 2 * m + 2, h: Math.ceil(h / scale) + 2 * m + 2, grid: [gx, gy, scale, 0], anchor: [ax, ay],
    at (o) { return [(o[0] - gx) / scale + 1, (o[1] - gy) / scale + 1]; },
  };
}

/* When the ground's anchor moves by no more than GROUND_SCROLL either across or
 * down, as in a drag, what is drawn of it is moved along, and only what
 * comes into it is drawn. The passes that draw it look at most GROUND_EDGE
 * sprite pixels round each (the coast's furthest, ROW_REACH in beach.js), so
 * that much inside its old edge, where they could not see beyond it, is drawn again too. */
const GROUND_SCROLL = 2 * GROUND_MARGIN, GROUND_EDGE = 32;

/* What to draw of the ground of `frame`, when that of the frame `was` (or null) is
 * drawn: kept, what to move, as { from, to, size }, or null for nothing; and
 * as [x, y, w, h], what to draw in each pass: `fresh`, for those whose
 * pixels are kept from then on; `around`, wider by GROUND_EDGE, for what those look at; and
 * `beyond`, wider again, for what that is drawn from. */
export function groundToDraw(was, frame) {
  const { w, h, anchor } = frame.low, size = [w, h];
  const moved = anchor.map((a, i) => was ? a - was.low.anchor[i] : 0), axis = moved[0] ? 0 : 1, by = moved[axis];
  const scrolls = was && was.look === frame.look && by !== 0 && !moved[1 - axis] && Math.abs(by) <= GROUND_SCROLL && Math.abs(by) + GROUND_EDGE < size[axis];
  const fresh = [0, 0, w, h];
  let kept = null;
  if (scrolls) {
    kept = { from: [0, 0], to: [0, 0], size: [w, h] };
    kept[by > 0 ? "from" : "to"][axis] = Math.abs(by);
    kept.size[axis] -= Math.abs(by);
    fresh[2 + axis] = Math.abs(by) + GROUND_EDGE;
    if (by > 0) fresh[axis] = size[axis] - fresh[2 + axis];
  }
  const wider = (n) => {
    const at = [0, 1].map((i) => Math.max(fresh[i] - n, 0));
    return [...at, ...at.map((a, i) => Math.min(fresh[i] + fresh[2 + i] + n, size[i]) - a)];
  };
  return { kept, fresh, around: wider(GROUND_EDGE), beyond: wider(2 * GROUND_EDGE) };
}

/* The clouds' shadow's pixels (CLOUD_SHADOW_GLSL) for a canvas `size` sprite
 * pixels wide and high with the map's origin at sprite pixel `at` of it: each SHADOW_CELL
 * sprite pixels across, or, on a smaller map, about as much of the ground. They
 * stay where they are on the map as it is dragged, so the shadow does not
 * shimmer, and go SHADOW_EDGE of them or more beyond the canvas, as the swell
 * lifts the sea. As { size, grid }, grid being uShadowGrid. */
const SHADOW_CELL = 4, SHADOW_EDGE = 3;
export function shadowGrid(size, at) {
  const cell = Math.max(1, Math.round(SHADOW_CELL * camera.zoom));
  return {
    size: size.map((n) => Math.ceil(n / cell) + 2 * SHADOW_EDGE + 1),
    grid: [...at.map((o) => (Math.floor(-o / cell) - SHADOW_EDGE) * cell), cell, 0],
  };
}

/* What stays the same in every frame: the map's size, its wind and its
 * oil rigs, and the screen's colours, `hdrBoost` being how much brighter
 * than white it goes, or 0. */
export function mapValues(world, period, p3, hdrBoost) {
  return { uPeriod: period, uGrassWind: grassWind(period, LOOP_SECONDS), uRigs: rigUniform(world), uP3: p3, uHdrBoost: hdrBoost };
}

/* What is in the sky (drawWater() in water.js), as the shaders have it: how
 * many of each, and where, if any. */
function skyValues({ trails, pushes, headlights, cones, wakes }) {
  return {
    uTrailCount: trails?.count ?? 0, uPushCount: pushes?.count ?? 0, uHeadlightCount: headlights?.count ?? 0, uConeCount: cones?.count ?? 0, uWakesOn: !!wakes,
    ...(trails?.count ? { uTrails: trails.data } : null),
    ...(pushes?.count ? { uPushes: pushes.data, uPushGround: pushes.ground } : null),
    ...(headlights ? { uHeadlights: headlights.data } : null),
    ...(cones?.count ? { uCones: cones.data } : null),
  };
}

/* Surf lines reaching the shore per loop, one every 12 seconds or so. */
const SURF_WAVES = 22;

/* The frame for a canvas `width` by `height` with the map's origin at
 * `origin`, at sprite scale `scale`, `seconds` into the sea's motion, with
 * `sky`, the Swiss roll (rollBalls() in swissroll.js) or null, and the approach
 * chart (approachChartPicture() in aircraft.js) and the sea lanes' dots (seaLaneDots() in sealanes.js), or null: its
 * `values` for the shaders, but the blends of the waves and the clouds,
 * which the renderers add as they draw those; its ground, `low`, and
 * what that is drawn anew for, `key`, and all of it, `look` (groundToDraw()); how far through the waves' loop it
 * is, `loop`, and where the sky's clock is, `cloudTime`; the canvas's
 * size in sprite pixels, `seaSize`; the clouds' shadow's, `shadowSize`, and whether
 * there is any, `shadows`; and the land's layer (see
 * COMPOSITE_SHADER), `landSize`, and where its pixels fall, `phase`. */
export function frameOf({ width, height, origin, scale, seconds, sky, roll, chart = null, dots = null }) {
  const low = lowGround(width, height, origin, scale), loop = (seconds % LOOP_SECONDS) / LOOP_SECONDS, cloudTime = skySeconds(seconds);
  const seaSize = [Math.ceil(width / scale), Math.ceil(height / scale)], landSize = seaSize.map((n) => n + 2), phase = origin.map((o) => wrap(o, scale));
  const effects = effectsOn(), rooms = roomsLitNow(), shadow = shadowGrid(seaSize, origin.map((o) => o / scale));
  const shadows = isOn(EFFECT_SHADOWS) && !isOn(MODE_NIGHT) && sunNow()[3] > 0;
  const look = [width, height, scale, effects, sunKey(), camera.values.uTurn, camera.values.uView].join();
  return {
    width, height, origin, scale, sky, roll, chart, dots, low, loop, cloudTime, seaSize, landSize, phase, rooms, shadows, shadowSize: shadow.size,
    look, key: `${look},${low.anchor}`,
    values: {
      uSize: [width, height], uOrigin: origin, uScale: scale, uSeaScale: scale, uSeaSize: seaSize, uLowGrid: phase, uGroundGrid: low.grid, uGroundSize: [low.w, low.h],
      uEffects: effects, uLight: lightNow(), uSun: sunNow(), uRoomsLit: rooms, uShadowGrid: shadow.grid, uShadowsOn: shadows,
      uLoop: loop, uSurf: SURF_WAVES * 2 * Math.PI * loop, uCloudDrift: cloudDrift(cloudTime),
      uRollOrder: roll ? roll.tile + ORDER_BASE : -1,
      ...skyValues(sky),
    },
  };
}
