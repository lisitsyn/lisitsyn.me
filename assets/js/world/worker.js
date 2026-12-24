/*
 * Generates the world in a worker, off the page's thread: sent a seed, it
 * answers with the World's data (worldData() in early.js). The script at
 * the top of index.html starts it, while the rest of the page is still
 * arriving. The build bundles it into one file (tools/build_site.py).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { worldData } from "./early.js";
import { TOWN_DATA } from "./towndata.js";
import { World } from "./world.js";

self.onmessage = (e) => { self.postMessage(worldData(new World(e.data, TOWN_DATA))); };
