/*
 * The heliport (world/heliport.js) as a 3D model (housemodels.js): drawn
 * once, as the map is seen, into its cell of the airport's atlas, and
 * whole for the vehicle window.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { HELIPORT_PAD, HELIPORT_SPRITE } from "../world/heliport.js";
import { HOUSE_MODELS } from "./housemodels.js";
import { houseFaces } from "./houses.js";
import { houseCovers, movedFaces, pixelOn, stillPicture, withPictures } from "./still.js";

export const heliportViewMethods = {};

/* Its picture, drawn once. */
let picture = null;
export function heliportPicture() {
  return picture || (picture = stillPicture(HOUSE_MODELS, houseFaces("heliport"), ...HELIPORT_SPRITE.slice(2)));
}

/* The airport's atlas `image`, with the heliport in its cell. */
export const withHeliportModel = (image) => withPictures(image, [[HELIPORT_SPRITE, heliportPicture()]]);

/* All of it, as drawModel() takes it, about its middle. */
export const HELIPORT = {
  ...HOUSE_MODELS, middle: HELIPORT_PAD[2] / 2,
  models: [movedFaces(houseFaces("heliport"), 0, 32)],
};

/* The heliport at canvas pixel (px, py), not behind a house, as { kind,
 * type }, or null. */
heliportViewMethods.heliportAt = function (px, py) {
  const w = this.world, h = w.heliport;
  if (!h) return null;
  const [e] = w.heliportSprites(h.x, h.y, w.slope(h.x, h.y)[1]), [i, j] = pixelOn(this, e, px, py);
  if (i < 0 || j < 0 || i >= e[3] || j >= e[4] || !heliportPicture().data[(j * e[3] + i) * 4 + 3]) return null;
  return houseCovers(this, px, py, h.x, h.y) ? null : { kind: "heliport", type: 0 };
};
