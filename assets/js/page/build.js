/*
 * Which commit the page was built from. git archive (make build) puts the
 * commit's hash and date in STAMP, as .gitattributes has it do; served
 * from the working tree, it is still as written here.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
const STAMP = "$Format:%H %cs$";

export const BUILD = STAMP.startsWith("$") ? "working tree, not a build" : STAMP;
