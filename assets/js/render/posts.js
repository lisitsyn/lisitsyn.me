/*
 * The posts that stand by the roads and the railways: the towns' and the
 * lines' lamps (citylights.js) and what warns of a train at the level
 * crossings (crossingPosts() in world/rails.js), drawn from their models
 * (stationmodels.js) into free cells of the railway's atlas, and on the map
 * among the vehicles, which pass before and behind them.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_RAIL } from "../world/map.js";
import { CROSSING_CELLS, CROSSING_STUBS, STUB } from "../world/rails.js";
import { TOWN_DATA } from "../world/towndata.js";
import { spriteIn } from "../vehicles/sprites.js";
import { streetLamps, trackLamps } from "./citylights.js";
import { STATION_MODELS } from "./stationmodels.js";
import { houseCovers, stillPicture, withPictures } from "./still.js";

export const postViewMethods = {};

/* Per kind of post, its cell in the atlas, [x, y, w, h, left, top]: a lamp's,
 * and a crossing's with the track along X and along Y. */
const LAMP_POST = 0, CROSSING_POST = 1;
export const POST_CELLS = [[128, 288, 8, 20, -3, -17], [192, 288, 18, 28, -9, -23], [256, 288, 18, 28, -9, -23]];

/* The faces of a kind of post: a crossing's along Y is the other's mirrored. */
export function postFaces(kind) {
  const { types, models } = STATION_MODELS, faces = models[types.indexOf(kind === LAMP_POST ? "lamp post" : "crossing post")];
  if (kind <= CROSSING_POST) return faces;
  return faces.map(([material, ...at]) => {
    const corners = Array.from({ length: at.length / 3 }, (_, i) => [-at[i * 3], at[i * 3 + 1], at[i * 3 + 2]]);
    return [material, ...corners.reverse().flat()];
  });
}
export const postPicture = (kind) => stillPicture(STATION_MODELS, postFaces(kind), ...POST_CELLS[kind].slice(2));

/* The railway's atlas `rail`, with the posts in it, and the small ones off
 * the crossings' ground, which is a road's there, from the towns' atlas `town`. */
export function withPosts(rail, town) {
  const c = withPictures(rail, POST_CELLS.map((cell, kind) => [cell, postPicture(kind)])), ctx = c.getContext("2d");
  CROSSING_CELLS.forEach((cells, paved) => cells.forEach(([x, y], axis) => {
    const [sx, sy] = TOWN_DATA.sprites[TOWN_DATA.roads[paved ? "paved" : "grass"][axis]];
    CROSSING_STUBS[axis].forEach(([px, py]) => { ctx.drawImage(town, sx + px, sy + py, STUB, STUB, x + px, y + py, STUB, STUB); });
  }));
  return c;
}

/* Every post of world w, as { x, y, z, kind }. */
export function postsOf(w) {
  const lamps = streetLamps(w).concat(trackLamps(w)).map(({ x, y }) => ({ x, y, z: w.pixelZ(x, y), kind: LAMP_POST }));
  const crossings = w.railStations ? w.crossingPosts().map(({ x, y, z, axis }) => ({ x, y, z, kind: CROSSING_POST + axis })) : [];
  return lamps.concat(crossings);
}

/* A post's sprite, as signalSprite() in vehicles/trains.js. */
postViewMethods.postSprite = function (post) {
  const s = this.scale, o = this.originAt(post.x, post.y), [x, y, w, h, left, top] = POST_CELLS[post.kind];
  return spriteIn(this, this.atlases[ATLAS_RAIL], x, y, w, h, [o[0] + (Math.round((post.y - post.x) * 2) + left) * s, o[1] + (Math.round(post.x + post.y - post.z) + top) * s, w * s, h * s]);
};

/* The posts, as drawModel() takes them, and their names. */
export const POSTS = { ...STATION_MODELS, middle: 8, models: POST_CELLS.map((_, kind) => postFaces(kind)) };
export const POST_NAMES = ["Street Lamp", "Level Crossing", "Level Crossing"];

/* The post at canvas pixel (px, py), give or take POST_SLOP sprite pixels, not
 * behind a house, as { kind, type }, or null. */
const POST_SLOP = 1;
postViewMethods.postAt = function (px, py) {
  const pad = POST_SLOP * this.scale;
  for (const post of this.posts || []) {
    const e = this.postSprite(post);
    if (!e || px < e[5] - pad || py < e[6] - pad || px >= e[5] + e[7] + pad || py >= e[6] + e[8] + pad) continue;
    if (!houseCovers(this, px, py, Math.floor(post.x / 16), Math.floor(post.y / 16))) return { kind: "post", type: post.kind };
  }
  return null;
};
