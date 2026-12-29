/*
 * The world the page starts with: generated in a worker (worker.js) since
 * before this script arrived, or here, on the page's own thread, where
 * there is no worker, it fails or it does not answer.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { workerAnswer } from "../page/tasks.js";
import { World } from "./world.js";

/* Once everything else is ready, how long to go on waiting for the
 * worker before generating the world here. */
export const WORKER_PATIENCE_MS = 4000;

/* World `world` as data to post between threads: all but the sprite and
 * house tables, which both sides have. */
export function worldData(world) {
  return { ...world, town: null };
}

/* The World that worldData() took apart, with its tables. */
export function worldFrom(data, town) {
  return Object.assign(Object.create(World.prototype), data, { town });
}

/* A promise of { world, software }: the World of `seed`, and whether WebGL
 * draws in software here, null if unknown. `made` is a promise of the
 * worker's answer, or of null if it failed, or null without a worker; `ready` a
 * promise of the rest the page waits for, from when `patience` ms count. */
export async function earlyWorld(made, seed, town, ready, patience = WORKER_PATIENCE_MS) {
  const answer = await workerAnswer(made, ready, patience);
  return answer ? { world: worldFrom(answer.world, town), software: answer.software } : { world: new World(seed, town), software: null };
}
