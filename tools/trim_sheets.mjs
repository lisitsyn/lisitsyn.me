/*
 * Cut the sprites the page no longer draws out of its OpenGFX sheets.
 *
 * The page draws all but the open land itself: of the terrain's sheet it
 * has the grass, the rough land and the shore, and the rocks are 3D models,
 * so their cells may as well come empty. The cells stay where they are. A
 * sheet already cut stays as it is.
 *
 * Run it after any tools/build_opengfx_*.py that writes one of SHEETS.
 *
 * Usage: node tools/trim_sheets.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { CELL_H, ROW_ROCKS } from "../assets/js/world/map.js";

export const SHEETS = { terrain: [[0, ROW_ROCKS * CELL_H, 1472, CELL_H]] };
const urlOf = (name) => new URL(`../assets/images/opengfx/${name}.png`, import.meta.url);

/* An 8-bit palette PNG as { w, h, rows, chunks }, its rows unfiltered as
 * write_png() in build_opengfx_atlas.py leaves them. */
export function readSheet(name) {
  const file = readFileSync(urlOf(name)), chunks = {};
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    const type = file.toString("latin1", at + 4, at + 8), body = file.subarray(at + 8, at + 8 + file.readUInt32BE(at));
    chunks[type] = chunks[type] ? Buffer.concat([chunks[type], body]) : body;
  }
  const w = chunks.IHDR.readUInt32BE(0), h = chunks.IHDR.readUInt32BE(4), raw = inflateSync(chunks.IDAT);
  const rows = Array.from({ length: h }, (_, y) => {
    if (raw[y * (w + 1)] !== 0) throw new Error(`${name}: row ${y} is filtered`);
    return raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1));
  });
  if (chunks.IHDR[8] !== 8 || chunks.IHDR[9] !== 3 || raw.length !== h * (w + 1)) throw new Error(`${name}: not an 8-bit palette PNG`);
  return { w, h, rows, raw, chunks };
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  for (const [name, cells] of Object.entries(SHEETS)) {
    const { w, rows, raw, chunks } = readSheet(name), before = readFileSync(urlOf(name)).length;
    let cut = 0;
    cells.forEach(([x, y, cw, ch]) => {
      for (let j = y; j < Math.min(rows.length, y + ch); j++) for (let i = x; i < Math.min(w, x + cw); i++) if (rows[j][i]) { rows[j][i] = 0; cut++; }
    });
    if (!cut) continue;
    const used = rows.reduce((m, row) => row.reduce((a, v) => Math.max(a, v), m), 0) + 1;
    const file = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", chunks.IHDR), chunk("PLTE", chunks.PLTE.subarray(0, used * 3)),
      chunk("tRNS", Buffer.from([0])), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
    writeFileSync(urlOf(name), file);
    console.log(`${name}: ${cut} pixels cut, ${before} -> ${file.length} bytes`);
  }
}
