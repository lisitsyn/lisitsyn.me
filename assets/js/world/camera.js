/*
 * How the map is seen: where a point of the world is on screen, and back.
 * Nothing else works that out itself; render/shaders/camera.js has the same
 * for the shaders.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* How far the map is turned to the left under the viewer, in radians: at 0 it
 * is seen as OpenTTD shows it, and is made so (world.js). How big it is, `zoom`,
 * 1 being OpenTTD's size; and how high the viewer looks from, `tilt`, in radians,
 * `sin` and `cos` being its. `redrawn` is whether that is not how OpenTTD shows
 * it, so that the pictures of what stands there are not it either
 * (render/turned.js). `values` is what the shaders have of it: every program is
 * given it (render/gl.js, render/gpu.js); uView is [zoom, how much longer the
 * ground looks down the screen, and a height up it, than OpenTTD's, redrawn],
 * and uLooks [zoom, sin, cos], for the models. */
export const camera = { turn: 0, zoom: 1, tilt: Math.PI / 6, sin: 0.5, cos: Math.sqrt(3) / 2, redrawn: false, values: { uTurn: [1, 0], uView: [1, 1, 1, 0], uLooks: [1, 0.5, Math.sqrt(3) / 2] } };
export function turnCamera(turn) {
  const quarter = Math.round(turn / (Math.PI / 2)), whole = Math.abs(turn - quarter * Math.PI / 2) < 1e-9;
  camera.turn = whole ? (quarter & 3) * Math.PI / 2 : turn;
  /* Exact at the quarters, so that whole world units stay whole pixels. */
  camera.values.uTurn = whole ? [[1, 0], [0, 1], [-1, 0], [0, -1]][quarter & 3] : [Math.cos(turn), Math.sin(turn)];
  redraw();
}
export function zoomCamera(zoom, tilt) {
  const usual = tilt === MAP_TILT, down = tilt === Math.PI / 2;
  Object.assign(camera, { zoom, tilt, sin: usual ? SIN_VIEW : Math.sin(tilt), cos: usual ? COS_VIEW : down ? 0 : Math.cos(tilt) });
  redraw();
}
function redraw() {
  camera.redrawn = camera.turn !== 0 || camera.zoom !== 1 || camera.tilt !== MAP_TILT;
  camera.values.uView = [camera.zoom, camera.sin / SIN_VIEW, camera.cos / COS_VIEW, camera.redrawn ? 1 : 0];
  camera.values.uLooks = [camera.zoom, camera.sin, camera.cos];
}

/* What make() returns with the map seen as OpenTTD shows it, as its pictures are made. */
const MADE = { turn: 0, zoom: 1, tilt: Math.PI / 6, sin: 0.5, cos: Math.sqrt(3) / 2, redrawn: false, values: { ...camera.values } };
export function asMade(make) {
  const now = { ...camera };
  Object.assign(camera, MADE);
  try { return make(); } finally { Object.assign(camera, now); }
}

/* The world's way (x, y) along the ground as it is on the map before it is
 * turned; and back. */
export function seenWay(x, y) {
  const [c, s] = camera.values.uTurn;
  return [c * x - s * y, s * x + c * y];
}
export function worldWay(x, y) {
  const [c, s] = camera.values.uTurn;
  return [c * x + s * y, c * y - s * x];
}

/* On the unturned map x runs down to the left, y down to the right and z up,
 * as OpenTTD's RemapCoords() has it: two sprite pixels across and one down a
 * unit along the ground, and one up a unit of height. The pictures and the
 * small map stay so. The point (x, y, z) of it in sprite pixels, [u, v], v
 * down; and the point [x, y], z up, that is at (u, v). */
export function isoOf(x, y, z = 0) { return [(y - x) * 2, x + y - z]; }
export function isoUnder(u, v, z = 0) { return [(v + z - u / 2) / 2, (v + z + u / 2) / 2]; }

/* World point (x, y, z) in sprite pixels from the map's origin, [u, v],
 * v down. A direction goes the same way. */
export function screenOf(x, y, z = 0) {
  const [c, s] = camera.values.uTurn, a = c * x - s * y, b = s * x + c * y;
  const [zoom, flat, rise] = camera.values.uView;
  return [(b - a) * 2 * zoom, ((a + b) * flat - z * rise) * zoom];
}

/* The world point [x, y], z up, that is seen at (u, v): screenOf()'s inverse. */
export function groundUnder(u, v, z = 0) {
  const [zoom, flat, rise] = camera.values.uView, across = u / zoom / 2, down = (v / zoom + z * rise) / flat;
  return worldWay((down - across) / 2, (down + across) / 2);
}

/* How near the viewer world point (x, y) is, in world units: how far down the
 * screen its ground is. What is nearer covers what is not. */
export function nearness(x, y) {
  const [a, b] = seenWay(x, y);
  return a + b;
}

/* How near tile (x, y) is, in whole world units, by the corner furthest from
 * the viewer in its picture (farPoint() in map.js): what stands on it is
 * drawn in that order. */
export function tileOrder(x, y) { return Math.round(nearness(x * 16 + 8, y * 16 + 8)) - 16; }

/* The n by n tiles from the furthest from the viewer to the nearest:
 * each(x, y) for every one. */
export function eachTileBackToFront(n, each) {
  /* Of two tiles one covers, the nearer is no further along either axis, the
   * way the viewer is along it: any order that goes by that will do. */
  const m = n - 1, [backX, backY] = [[1, 0], [0, 1]].map((axis) => nearness(...axis) < 0);
  for (let sum = 0; sum <= 2 * m; sum++) {
    for (let x = Math.max(0, sum - m); x <= Math.min(sum, m); x++) each(backX ? m - x : x, backY ? m - sum + x : sum - x);
  }
}

/* A Direction (DIR_DELTA in map.js) as it is seen. */
export function seenDir(dir) { return (dir - Math.round(camera.turn / (Math.PI / 4))) & 7; }

/* How far a model turned `turn` on the map (turnOf() in vehicles/poses.js) is
 * turned as it is seen. */
export function seenTurn(turn) { return turn + camera.turn; }

/* The 3D models are made as OpenTTD's map is seen: 30 degrees from above, right
 * and away from the viewer along the ground, in sprite pixels. So a model's
 * height shows as COS_VIEW of it, and its depth on the ground as SIN_VIEW. */
export const MAP_TILT = Math.PI / 6, SIN_VIEW = 0.5, COS_VIEW = Math.sqrt(3) / 2;

/* A sprite pixel up, against a world unit along the ground (GROUND in vehicles/poses.js). */
export const STEEP = 0.408;

/* Point (x, y) of the unturned map's ground as a model has it, [right, away],
 * and back. */
export function onModel(x, y) { return [2 * (y - x), -2 * (x + y)]; }
export function groundOf(right, away) { return [(-away - right) / 4, (right - away) / 4]; }
