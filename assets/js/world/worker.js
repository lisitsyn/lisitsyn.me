/*
 * Generates the world in a worker, off the page's thread: sent a seed, it
 * answers with { world, software }: the World's data (worldData() in
 * early.js), with the list of its sprites (tiles.js) as `tiles` and its sea routes (lanes.js) as `routes`, and whether WebGL draws in software here (software.js). The
 * script at the top of index.html starts it, while the rest of the page
 * is still arriving. The build bundles it into one file (tools/build_site.py).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { workerDrawsInSoftware } from "../render/software.js";
import { worldData } from "./early.js";
import { routesOf } from "./lanes.js";
import { tileSprites } from "./tiles.js";
import { TOWN_DATA } from "./towndata.js";
import { World } from "./world.js";

self.onmessage = (e) => {
  const software = workerDrawsInSoftware();
  const world = new World(e.data, TOWN_DATA);
  world.tiles = tileSprites(world);
  routesOf(world);
  self.postMessage({ world: worldData(world), software });
};
