/*
 * The 2D context of a canvas that the map's pictures are made or drawn on.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* `canvas`'s 2D context, kept on the processor, which willReadFrequently asks
 * for. Without WebGL a frame is hundreds of small pictures and several new
 * ones, on which Safari's canvases on the GPU come down to 5 frames a second;
 * Chrome's are no faster. All of them must be, as one drawn on the other kind
 * is as slow. */
export function penOf(canvas) { return canvas.getContext("2d", { willReadFrequently: true }); }
