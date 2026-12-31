/*
 * The railway's signals (world/rails.js) as a 3D model (stationmodels.js):
 * drawn once for each way they face, red and green, as the map is seen,
 * into their cells of the railway's atlas, and for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { SIGNAL_FACING, SIGNAL_CELLS, SIGNAL_PATH_ONEWAY } from "../world/rails.js";
import { STATION_MODELS } from "./stationmodels.js";
import { houseCovers, stillPicture, withPictures } from "./still.js";

export const signalViewMethods = {};

/* The way each SignalOffsets image looks, in eighths of a turn from the
 * right of the screen: down the axes of the tiles, then right, left,
 * towards the viewer and away (SIGNAL_FACING in world/rails.js). */
export const signalTurn = (id) => SIGNAL_FACING[(id - SIGNAL_PATH_ONEWAY) >> 1] * Math.PI / 4;

/* Its faces, with the green lamp lit or the red ones. */
function signalFaces(green) {
  const { names, types, models } = STATION_MODELS, name = green ? "Green lamp" : "Red lamp", off = names.indexOf(name), lit = names.indexOf(`${name} lit`);
  return models[types.indexOf("signal")].map((face) => [face[0] === off ? lit : face[0], ...face.slice(1)]);
}

/* `faces` turned `turn` about their foot. */
function turnedFaces(faces, turn) {
  const c = Math.cos(turn), s = Math.sin(turn);
  return faces.map((face) => face.map((v, i) => i === 0 || i % 3 === 0 ? v : i % 3 === 1 ? v * c - face[i + 1] * s : face[i - 1] * s + v * c));
}

/* The picture of the signal in cell `id` (SIGNAL_CELLS), the even ones red. */
export function signalPicture(id) {
  return stillPicture(STATION_MODELS, turnedFaces(signalFaces(id % 2), signalTurn(id)), ...SIGNAL_CELLS[id].slice(2));
}

/* The railway's atlas `image`, with the signals in their cells. */
export const withSignalModels = (image) => withPictures(image, Object.keys(SIGNAL_CELLS).map((id) => [SIGNAL_CELLS[id], signalPicture(id)]));

/* Red and green, as drawModel() takes them. */
export const SIGNALS = { ...STATION_MODELS, middle: 12, models: [signalFaces(false), signalFaces(true)] };

/* The signal at canvas pixel (px, py), give or take SIGNAL_SLOP sprite
 * pixels, not behind a house, as { kind, type, turn }, or null. */
const SIGNAL_SLOP = 1, SIGNAL_HALF = 3, SIGNAL_TALL = 21;
signalViewMethods.signalAt = function (px, py) {
  for (const signal of this.signals) {
    const e = this.signalSprite(signal);
    if (!e) continue;
    const id = Object.keys(SIGNAL_CELLS).find((k) => SIGNAL_CELLS[k][0] === e[1] && SIGNAL_CELLS[k][1] === e[2]), [, , , , left, top] = SIGNAL_CELLS[id];
    const across = (px - e[5]) * e[3] / e[7] + left, up = -((py - e[6]) * e[4] / e[8] + top);
    if (Math.abs(across) > SIGNAL_HALF + SIGNAL_SLOP || up < -SIGNAL_SLOP || up > SIGNAL_TALL + SIGNAL_SLOP) continue;
    const size = this.world.size, tile = signal.tile;
    if (!houseCovers(this, px, py, tile % size, Math.floor(tile / size))) return { kind: "signal", type: signal.green ? 1 : 0, turn: signalTurn(id) };
  }
  return null;
};
