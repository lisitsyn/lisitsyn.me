/*
 * Draws the trees' atlas (treepictures.js) in a worker, off the page's
 * thread, beside the one that generates the world, and answers with it. The
 * script at the top of index.html starts it. The build bundles it into one
 * file (tools/build_site.py).
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { treeAtlas } from "./treepictures.js";

treeAtlas().then((atlas) => { self.postMessage(atlas, [atlas.data.buffer]); });
