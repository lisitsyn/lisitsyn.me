/*
 * Cut the sprites the page no longer draws out of its OpenGFX sheets.
 *
 * The page draws its buildings, stations, docks, signals, rocks and works from 3D
 * models, over the cells their sprites had, so those cells may as well come
 * empty. Which they are is asked of the page's own code. The cells stay
 * where they are, and so do the grounds, track, roads and fences, still
 * sprites. A sheet already cut stays as it is.
 *
 * Run it after any tools/build_opengfx_*.py that writes one of SHEETS.
 *
 * Usage: node tools/trim_sheets.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { HOUSE_IDS, QUAY_CELLS } from "../assets/js/render/houses.js";
import { PARK_IDS } from "../assets/js/render/parks.js";
import { WORKS_CELLS } from "../assets/js/render/works.js";
import { DOCK_CELLS } from "../assets/js/world/ports.js";
import { POWER_ROW } from "../assets/js/world/power.js";
import { CELL_H, ROW_ROCKS } from "../assets/js/world/map.js";
import { SIGNAL_CELLS, STATION_CELLS } from "../assets/js/world/rails.js";
import { REFINERY_ROW } from "../assets/js/world/refineries.js";
import { STOP_CELLS } from "../assets/js/world/stops.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";

/* The works' cells between two rows of the factories' atlas, from the first. */
const works = (from, to) => WORKS_CELLS.map(({ cell }) => cell).filter(([, y]) => y >= from && y < to).map(([x, y, w, h]) => [x, y - from, w, h]);
/* The airport's buildings, all below its grounds, have cells of their own
 * under the sheet (PART_CELLS in world/airport.js). */
const AIRPORT_BUILDINGS = [0, 180, 528, 180];
export const SHEETS = {
  terrain: [[0, ROW_ROCKS * CELL_H, 1472, CELL_H]],
  town: [...HOUSE_IDS, ...PARK_IDS].map((id) => TOWN_DATA.sprites[id]).concat(Object.values(QUAY_CELLS)),
  rail: [...Object.values(STATION_CELLS), ...Object.values(SIGNAL_CELLS)],
  airport: [AIRPORT_BUILDINGS],
  factory: works(0, POWER_ROW),
  power: works(POWER_ROW, POWER_ROW + 58),
  refinery: works(REFINERY_ROW, Infinity),
  stops: [...Object.values(STOP_CELLS), ...DOCK_CELLS],
};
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
