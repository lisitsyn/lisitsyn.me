/*
 * The towns' lights at night (MODE_NIGHT in settings.js): lit windows in
 * their buildings, the factories, the airport, the railway stations, the
 * oil rigs and the oil refineries, and lamps along their roads, the
 * stations' platforms and the railway lines.
 *
 * Windows are the glass of the OpenGFX buildings, the blue-greys of
 * WINDOW_COLOURS. markWindows() gives those pixels of the buildings'
 * sprites their window's number as their alpha (markPanes()) in the copy
 * of the town atlas the GPU draws the ground from, and markFactoryWindows(), markAirportWindows()
 * and markStationWindows() those in theirs; the sprite and grass shaders keep it, and the
 * composite shader (shaders/land.js) lights some of them at night. The
 * canvas drawn without a GPU has no lit windows.
 *
 * Lamps stand on every other paved road tile, LAMP_HEIGHT above it at
 * LAMP_SPOT in it, on posts (posts.js), drawn among the vehicles (viewport.js) so buildings
 * nearer the viewer cover them, as bright as HDR goes. They light what is
 * round them: groundTexels() puts how much at each tile corner next to
 * its height, for the composite shader.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { clock } from "../page/browser.js";
import { FLAG_LAMPS, MODE_NIGHT, isOn } from "../page/settings.js";
import { NAV_GREEN, blinkOn, lampSprite, lightSprite } from "../vehicles/lights.js";
import { changeCells } from "./cells.js";
import { ATLAS_FACTORY, ATLAS_STOPS } from "../world/map.js";
import { AIRPORT_BUILDINGS } from "../world/airport.js";
import { HELIPORT_LIGHTS, HELIPORT_SPRITE } from "../world/heliport.js";
import { FACTORY_BUILDINGS, FACTORY_CHIMNEYS } from "../world/factories.js";
import { NO_TREE } from "../world/trees.js";
import { CRANE_TIPS, LAMP_INSET, PIER_DECK, docksOf } from "../world/ports.js";
import { STATION_BUILDINGS } from "../world/rails.js";
import { DEPOT_CELLS } from "../world/stops.js";
import { SPRITE_FIELDS } from "../world/tiles.js";
import { partBulbs } from "./stations.js";
import { drawnAt } from "./still.js";
import { RIG_BEACON, RIG_FLARE, RIG_HELIDECK, RIG_SPRITES, rigTiles } from "../world/oilrigs.js";
import { POWER_BEACONS, POWER_TILE, powerBuildingSprite } from "../world/power.js";
import { REFINERY_BEACONS, REFINERY_LAMPS, REFINERY_OFFICES, REFINERY_TILE, refineryPart } from "../world/refineries.js";
import { WINDOW_FIRST, WINDOW_IDS } from "./shaders/citylights.js";
import { copyOf } from "./pen.js";
import { camera, isoOf, nearness, screenOf, tileOrder } from "../world/camera.js";
import { wrap } from "../world/wrap.js";
import { smoothstep } from "../world/clamp.js";
import { spotOn } from "./stillcells.js";

/* OpenGFX palette entries 128-133: window glass. */
export const WINDOW_COLOURS = [[36, 40, 68], [48, 52, 84], [64, 64, 100], [80, 80, 116], [100, 100, 136], [132, 132, 164]];
const LAMP_HEIGHT = 12, PIER_LAMP = 7, LAMP_SPOT = [2, 2];
export const LAMP_COLOURS = [[255, 240, 190], [255, 176, 64]];

/* A number from 0 to 1 for room (x, y). */
function roomPick(x, y) {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/* A copy of the town atlas with the window pixels of the buildings'
 * sprites (town.sprites of town.houses) marked (markPanes()). */
export function markWindows(atlas, town) {
  const buildings = {};
  town.houses.forEach((h) => { h.tiles.forEach((t) => { if (t[1] >= 0) buildings[t[1]] = true; }); });
  return markCells(atlas, Object.keys(buildings).map((i) => town.sprites[i]), markPanes);
}

/* A copy of the factories' atlas with their buildings' marked so
 * (FACTORY_BUILDINGS in factories.js), but not the odd dot of glass
 * colour along their feet, which is no window; and the oil rigs'
 * (oilrigs.js) and the refineries' offices (refineries.js). */
export function markFactoryWindows(atlas) {
  const marked = markCells(atlas, FACTORY_BUILDINGS, (d, w) => { markPanes(d, w, true); });
  return markCells(marked, Object.values(RIG_SPRITES).concat(REFINERY_OFFICES), markPanes);
}

/* A copy of the airport's atlas with its buildings' marked so
 * (AIRPORT_BUILDINGS in airport.js), and the heliport's (heliport.js). */
export function markAirportWindows(atlas) {
  return markCells(atlas, [...AIRPORT_BUILDINGS, HELIPORT_SPRITE.slice(0, 4)], markPanes);
}

/* A copy of the railway's atlas with its stations' buildings' marked so
 * (STATION_BUILDINGS in rails.js); not the signals' posts, as blue. */
export function markStationWindows(atlas) {
  return markCells(atlas, STATION_BUILDINGS, markPanes);
}

/* A copy of the stops' atlas with the truck stations' offices' marked so. */
export function markDepotWindows(atlas) {
  return markCells(atlas, DEPOT_CELLS, markPanes);
}

/* A copy of `atlas` with mark(pixels, width) done to each cell [x, y, w, h]. */
function markCells(atlas, cells, mark) {
  const c = copyOf(atlas);
  changeCells(c, cells, (d, w) => { mark(d, w); });
  return c;
}

/* Give the opaque pixels of WINDOW_COLOURS in d, RGBA, w wide, their
 * window's number, from WINDOW_FIRST, as alpha; with `joined`, only those
 * with another beside, above or below them. Glass that touches is one
 * window, or, where it is larger than PANE_MOST, one to each PANE_ROOM. */
const WINDOW_KEYS = new Set(WINDOW_COLOURS.map((c) => (c[0] << 16) | (c[1] << 8) | c[2]));
const PANE_MOST = [6, 8], PANE_ROOM = [4, 5];
export function markPanes(d, w, joined = false) {
  const seen = new Uint8Array(d.length / 4), glass = new Uint8Array(d.length / 4);
  let count = 0;
  for (let p = 0, q = 0; p < glass.length; p++, q += 4) glass[p] = d[q + 3] === 255 && WINDOW_KEYS.has((d[q] << 16) | (d[q + 1] << 8) | d[q + 2]) ? 1 : 0;
  for (let start = 0; start < glass.length; start++) {
    if (!glass[start] || seen[start]) continue;
    const panes = [start];
    seen[start] = 1;
    for (let i = 0; i < panes.length; i++) {
      const p = panes[i], x = p % w;
      [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w].forEach((q) => {
        if (!glass[q] || seen[q]) return;
        seen[q] = 1;
        panes.push(q);
      });
    }
    if (joined && panes.length === 1) continue;
    const xs = panes.map((p) => p % w), left = Math.min(...xs), top = Math.floor(start / w), low = Math.floor(Math.max(...panes) / w);
    const whole = Math.max(...xs) - left < PANE_MOST[0] && low - top < PANE_MOST[1], rooms = new Map();
    panes.forEach((p, i) => {
      const room = whole ? 0 : Math.floor((xs[i] - left) / PANE_ROOM[0]) * 1000 + Math.floor((Math.floor(p / w) - top) / PANE_ROOM[1]);
      if (!rooms.has(room)) rooms.set(room, count++);
      d[p * 4 + 3] = WINDOW_FIRST + rooms.get(room) % WINDOW_IDS;
    });
  }
}

/* The railway stations' lamps, as townLamps(): one on each tile of the
 * platforms, STATION_LAMP along it and PLATFORM_LAMP high, on both sides
 * of the track, but not where the building is. The one in front is at the
 * edge of the next tile, with which its platform is drawn
 * (stationFrontSprites() in rails.js), so that does not cover it. */
const STATION_LAMP = 4, PLATFORM_LAMP = 10, REAR_EDGE = 2, FRONT_EDGE = 16;
function stationLamps(world) {
  const out = [], size = world.size;
  for (let t = 0; world.station && t < size * size; t++) {
    const gfx = world.station[t];
    if (gfx < 0) continue;
    const x = t % size, y = (t - x) / size, z = world.tileHeight(x, y) * 8 + PLATFORM_LAMP;
    (gfx >= 2 ? [FRONT_EDGE] : [REAR_EDGE, FRONT_EDGE]).forEach((edge) => {
      const at = gfx % 2 ? [x * 16 + edge, y * 16 + STATION_LAMP] : [x * 16 + STATION_LAMP, y * 16 + edge];
      out.push({ x: at[0], y: at[1], z, tx: Math.floor(at[0] / 16), ty: Math.floor(at[1] / 16), station: true });
    });
  }
  return out;
}

/* The railway lines' lamps, as townLamps(), with the point of the track
 * they stand by, `by`: one about every TRACK_LAMP_EVERY tiles of track,
 * counted from the stations, TRACK_LAMP_ASIDE world units from the middle
 * of the track, on the same side all along a line; none on level
 * crossings and where tracks meet, where the next tile gets it. */
const TRACK_LAMP_EVERY = 3, TRACK_LAMP_ASIDE = 5.5;
export function trackLamps(world) {
  const out = [], size = world.size, lit = new Set();
  if (!world.railStations?.length) return out;
  /* Is there a lamp, or a station, fewer than TRACK_LAMP_EVERY tiles away?
   * Track crosses edges only, so tiles apart are |dx| + |dy|. */
  function near(tx, ty) {
    const r = TRACK_LAMP_EVERY - 1;
    for (let j = -r; j <= r; j++) {
      for (let i = Math.abs(j) - r; i <= r - Math.abs(j); i++) {
        const t = tx + i + (ty + j) * size;
        if (lit.has(t) || world.station[t] >= 0) return true;
      }
    }
    return false;
  }
  const walk = world.railWalk(), pieces = new Map();
  walk.forEach(({ t }) => { pieces.set(t, (pieces.get(t) || 0) + 1); });
  walk.forEach(({ t, from, to }) => {
    const tx = t % size, ty = (t - tx) / size;
    if (pieces.get(t) > 1 || world.road[t] || near(tx, ty)) return;
    lit.add(t);
    const curve = world.trackCurve(t, from, to), half = curve.length >> 1, by = curve[half], a = curve[half - 1], b = curve[half + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], aside = TRACK_LAMP_ASIDE / Math.hypot(dx, dy), x = by[0] + dy * aside, y = by[1] - dx * aside;
    out.push({ x, y, z: world.pixelZ(x, y) + LAMP_HEIGHT, tx, ty, by });
  });
  return out;
}

/* The lamps along the towns' streets, as { x, y, z, tx, ty }: world point
 * and tile. posts.js has the posts under them and trackLamps(). */
export function streetLamps(world) {
  const out = [], size = world.size;
  for (let t = 0; t < size * size; t++) {
    const tx = t % size, ty = (t - tx) / size;
    if (!world.road[t] || !world.paved[t] || (tx + ty) % 2) continue;
    const x = tx * 16 + LAMP_SPOT[0], y = ty * 16 + LAMP_SPOT[1];
    out.push({ x, y, z: world.pixelZ(x, y) + LAMP_HEIGHT, tx, ty });
  }
  return out;
}

/* The truck stations', as townLamps(): their posts' bulbs (partBulbs() in
 * stations.js); and `on`, the corner furthest from the viewer of the tile their
 * post is drawn with. */
export function truckStationLamps(world) {
  const out = [], size = world.size;
  for (let t = 0; world.stopTile && t < size * size; t++) {
    const tx = t % size, ty = (t - tx) / size;
    world.truckStationParts(t).forEach(({ id, edge }) => {
      const on = [tx + (edge ? edge[0] : 0), ty + (edge ? edge[1] : 0)];
      partBulbs(id).forEach(([x, y, z]) => {
        out.push({ x: tx * 16 + x, y: ty * 16 + y, z: world.tileHeight(tx, ty) * 8 + z, tx, ty, on: on.map((c) => c * 16) });
      });
    });
  }
  return out;
}

/* Whether lamp `l` of them is covered on `view`'s map as it is made by what
 * stands as near as the tile its post is drawn with, and is drawn after that: on
 * the tiles beside it, up to SITE_REACH, as the works' are. What is on nearer tiles
 * the shaders tell; and on a turned or smaller map each pixel is as near as it
 * is (turned.js). */
const SITE_REACH = 4;
function lampCovered(view, l) {
  const { sprites, parentStart, parentEnd } = view.unturned, size = view.world.size, [u, v] = isoOf(l.x, l.y, l.z).map(Math.round), [x, y] = l.on.map((c) => c / 16);
  const covers = (i) => {
    const col = u - sprites[i + 5], row = v - sprites[i + 6];
    return col >= 0 && row >= 0 && col < sprites[i + 3] && row < sprites[i + 4] && drawnAt(view.atlases[sprites[i]], sprites[i + 1] + col, sprites[i + 2] + row);
  };
  let post = parentStart[x + y * size];
  for (let i = post; i < parentEnd[x + y * size]; i += SPRITE_FIELDS) if (sprites[i] === ATLAS_STOPS) post = i;
  for (let k = -SITE_REACH; k <= SITE_REACH; k++) {
    const t = x + k + (y - k) * size;
    for (let i = Math.max(parentStart[t], post + SPRITE_FIELDS); i < parentEnd[t]; i += SPRITE_FIELDS) if (covers(i)) return true;
  }
  return false;
}

/* Those, the docks' at each corner of their piers (ports.js) and the railway
 * and truck stations'. */
export function townLamps(world) {
  const out = streetLamps(world);
  docksOf(world).forEach(({ pier: [tx, ty] }) => {
    [[LAMP_INSET, LAMP_INSET], [16 - LAMP_INSET, LAMP_INSET], [LAMP_INSET, 16 - LAMP_INSET], [16 - LAMP_INSET, 16 - LAMP_INSET]].forEach(([i, j]) => {
      out.push({ x: tx * 16 + i, y: ty * 16 + j, z: PIER_DECK + PIER_LAMP, tx, ty });
    });
  });
  return out.concat(stationLamps(world), truckStationLamps(world));
}

/* How far a lamp's light reaches, in world units, and how it falls off.
 * The airport's ground is floodlit: AIRPORT_FLOOD at each corner of its
 * tiles (AIRPORT_TILES across, from its north corner); so are the power
 * stations' (power.js) and the refineries' (refineries.js), POWER_FLOOD. */
const LAMP_REACH = 18, LAMP_FALLOFF = 1.5, AIRPORT_FLOOD = 0.45, AIRPORT_TILES = 6, POWER_FLOOD = 0.35;
/* How far a railway line's lamp reaches along the track: less than half
 * way to the next (TRACK_LAMP_EVERY), so it is dark between them. */
const TRACK_REACH = 22;

/* The ground texture of the shaders (uHeight): per tile corner, the
 * corners of the map's tiles but its last row and column (which are its
 * first again), its height in levels, how much the lamps light it, how
 * deep in forest it is (forestDepth()) and how much the railway lines'
 * lamps light the track there (the shader has them light little but it),
 * each 0 to 255: RGBA, n by n. Made once a world: the WebGL and WebGPU renderers and
 * cityGlow() share it. */
export const GROUND_TEXEL = 4;
const texelsMade = new WeakMap();
export function groundTexels(world) {
  if (!texelsMade.has(world)) texelsMade.set(world, makeGroundTexels(world));
  return texelsMade.get(world);
}
function makeGroundTexels(world) {
  const track = lampLight(world, trackLamps(world).map((l) => ({ x: l.by[0], y: l.by[1] })), TRACK_REACH);
  const n = world.size - 1, out = new Uint8Array(n * n * GROUND_TEXEL), light = groundLight(world, townLamps(world)), forest = forestDepth(world);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const k = (x + y * n) * GROUND_TEXEL;
      out[k] = world.tileHeight(x, y);
      out[k + 2] = Math.round(forest[x + y * n] * 255);
      out[k + 1] = Math.round(light[x + y * n] * 255);
      out[k + 3] = Math.round(Math.min(track[x + y * n], 1) * 255);
    }
  }
  return out;
}

/* How much `lamps`, reaching `reach`, light each tile corner. */
function lampLight(world, lamps, reach) {
  const n = world.size - 1, light = new Float32Array(n * n), r = Math.ceil(reach / 16);
  lamps.forEach((l) => {
    const cx = Math.round(l.x / 16), cy = Math.round(l.y / 16);
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) {
        const d = Math.hypot((cx + i) * 16 - l.x, (cy + j) * 16 - l.y);
        if (d >= reach) continue;
        const k = wrap(cx + i, n) + wrap(cy + j, n) * n;
        light[k] += (1 - d / reach)**LAMP_FALLOFF;
      }
    }
  });
  return light;
}

/* How much `lamps` and the floodlights light each tile corner, 0 to 1. */
function groundLight(world, lamps) {
  const n = world.size - 1, light = lampLight(world, lamps, LAMP_REACH);
  const site = world.airport;
  if (site) {
    for (let ay = 0; ay <= AIRPORT_TILES; ay++) {
      for (let ax = 0; ax <= AIRPORT_TILES; ax++) light[(site.x + ax) % n + ((site.y + ay) % n) * n] += AIRPORT_FLOOD;
    }
  }
  for (let t = 0; t < world.size * world.size; t++) {
    if (!world.factoryTile || world.factoryTile[t] < POWER_TILE) continue;
    const px = t % world.size, py = (t - px) / world.size;
    for (let cy = 0; cy <= 1; cy++) for (let cx = 0; cx <= 1; cx++) light[(px + cx) % n + ((py + cy) % n) * n] += POWER_FLOOD;
  }
  return light.map((v) => Math.min(v, 1));
}

/* How deep in forest each tile corner is, 0 to 1, for the woodland
 * floor under the trees (shaders/cover.js): each tile's
 * trees (up to TREES_FULL) shared among its four corners, spread
 * FOREST_SPREAD tiles each way by two box blurs, so it has no
 * detail of its own, and eased in, so a lone tree or two hardly counts
 * and a wood thickening into forest counts the more; FOREST_FULL of
 * the tiles round full of trees is 1, as deep as the forests
 * grow (about two trees a tile; trees.js). */
const TREES_FULL = 4, FOREST_SPREAD = 3, FOREST_FULL = 0.57;
export function forestDepth(world) {
  let n = world.size - 1, field = new Float32Array(n * n);
  if (!world.treeType) return field;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const t = x + y * world.size;
      if (world.treeType[t] === NO_TREE) continue;
      const v = Math.min(world.treeCount[t], TREES_FULL) / TREES_FULL / 4;
      for (let j = 0; j <= 1; j++) for (let i = 0; i <= 1; i++) field[(x + i) % n + ((y + j) % n) * n] += v;
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    field = boxBlur(field, n, 1, 0, FOREST_SPREAD);
    field = boxBlur(field, n, 0, 1, FOREST_SPREAD);
  }
  for (let k = 0; k < n * n; k++) {
    field[k] = smoothstep(0, FOREST_FULL, field[k]);
  }
  return field;
}

/* The towns' glow on the clouds over them at night (the cloud shader in
 * clouds.js): from the lamps' light (but the
 * railway lines', out in the country) and HOUSE_GLOW for each building's
 * lit windows at each tile corner (not the lone ones out in the
 * country and the mansions' parks, generateCountryHouses() in towns.js),
 * spread GLOW_SPREAD tiles each way by
 * two box blurs, and scaled so GLOW_FULL of it is the brightest. As
 * { data, n }: n by n, R8, per tile corner as groundTexels(), and made
 * once a world as they are. */
const HOUSE_GLOW = 0.5, GLOW_SPREAD = 3, GLOW_FULL = 2.5;
const glowMade = new WeakMap();
export function cityGlow(world) {
  if (!glowMade.has(world)) glowMade.set(world, makeCityGlow(world));
  return glowMade.get(world);
}
function makeCityGlow(world) {
  let n = world.size - 1, field = groundLight(world, townLamps(world));
  const houses = world.town ? world.town.houses : [];
  for (let t = 0; t < world.size * world.size; t++) {
    const x = t % world.size, y = (t - x) / world.size, h = houses[world.house[t]];
    if (h?.zones && !world.lawn?.[t] && x < n && y < n) field[x + y * n] += HOUSE_GLOW;
  }
  for (let pass = 0; pass < 2; pass++) {
    field = boxBlur(field, n, 1, 0, GLOW_SPREAD);
    field = boxBlur(field, n, 0, 1, GLOW_SPREAD);
  }
  const data = new Uint8Array(n * n);
  for (let k = 0; k < n * n; k++) data[k] = Math.round(Math.min(field[k] / GLOW_FULL * (2 * GLOW_SPREAD + 1), 1) * 255);
  return { data, n };
}

/* field averaged over r either way along (dx, dy), wrapping. */
function boxBlur(field, n, dx, dy, r) {
  const out = new Float32Array(n * n);
  /* Coordinate c, from -r to n + r - 1, wrapped, is wrap[c + r]. */
  const wrap = Int32Array.from({ length: n + 2 * r }, (_, c) => (c - r + n) % n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += field[wrap[x + i * dx + r] + wrap[y + i * dy + r] * n];
      out[x + y * n] = sum / (2 * r + 1);
    }
  }
  return out;
}

/* The runway's lights, from the airport's north corner in world units
 * (see TOUCHDOWN in aircraft.js: aircraft land towards -x, along y 87),
 * day and night, each white-hot in the middle, so drawn as bright as the
 * screen goes (MAX_LIGHT in land.js), its colour round it: RUNWAY_EDGE
 * lights every RUNWAY_STEP along both edges, RUNWAY_THRESHOLD across the
 * end they land over, RUNWAY_END across the far one; and over the two
 * cleared tiles before it (APPROACH in airport.js), APPROACH_LIGHT every
 * APPROACH_STEP along the centreline from APPROACH_FROM to APPROACH_TO,
 * a crossbar of them APPROACH_BAR out, and strobes along the centreline
 * halfway between them, so a flash is seen, flashing one after another
 * towards the runway, APPROACH_FLASH seconds each, then a pause of
 * APPROACH_REST flashes. As [x, y, colours, strobe]. */
const WHITE_HOT = [255, 255, 255];
const RUNWAY_EDGE = [WHITE_HOT, [214, 190, 120]], RUNWAY_THRESHOLD = [WHITE_HOT, [40, 200, 70]];
const RUNWAY_END = [WHITE_HOT, [220, 40, 40]], APPROACH_LIGHT = [WHITE_HOT, [190, 210, 255]];
const RUNWAY_SIDES = [81.5, 92.5], RUNWAY_STEP = 8, RUNWAY_X = [1, 95], RUNWAY_MIDDLE = 87;
const APPROACH_FROM = 99, APPROACH_TO = 127, APPROACH_STEP = 4, APPROACH_BAR = 111, APPROACH_BAR_HALF = 5;
const APPROACH_COUNT = (APPROACH_TO - APPROACH_FROM) / APPROACH_STEP, APPROACH_FLASH = 0.06, APPROACH_REST = 6;
export function runwayLights(seconds) {
  let out = [], x, y;
  for (x = 4; x < 94; x += RUNWAY_STEP) RUNWAY_SIDES.forEach((y) => { out.push([x, y, RUNWAY_EDGE]); });
  for (y = RUNWAY_SIDES[0]; y <= RUNWAY_SIDES[1] + 0.01; y += (RUNWAY_SIDES[1] - RUNWAY_SIDES[0]) / 4) {
    out.push([RUNWAY_X[1], y, RUNWAY_THRESHOLD], [RUNWAY_X[0], y, RUNWAY_END]);
  }
  for (x = APPROACH_FROM; x <= APPROACH_TO; x += APPROACH_STEP) out.push([x, RUNWAY_MIDDLE, APPROACH_LIGHT]);
  for (y = -APPROACH_BAR_HALF; y <= APPROACH_BAR_HALF; y += 2.5) if (y) out.push([APPROACH_BAR, RUNWAY_MIDDLE + y, APPROACH_LIGHT]);
  const step = Math.floor(seconds / APPROACH_FLASH) % (APPROACH_COUNT + APPROACH_REST);
  if (step < APPROACH_COUNT) out.push([APPROACH_TO - (step + 0.5) * APPROACH_STEP, RUNWAY_MIDDLE, APPROACH_LIGHT, true]);
  return out;
}

export const cityLightMethods = {};

/* A level crossing's lamp `l` (crossingLamps() in rails.js): green while
 * the road is open; red while it is closed for a train, each post's two
 * by turns, null for the one that is out. */
const CROSSING_GREEN = [40, 230, 80], CROSSING_RED = [255, 40, 30], CROSSING_FLASH = 0.5;
export function crossingColour(l, closed, seconds) {
  if (!closed.has(l.t)) return CROSSING_GREEN;
  return (Math.floor(seconds / CROSSING_FLASH) % 2 === 1) === l.second ? CROSSING_RED : null;
}

/* The runway's lights, the level crossings', and at night the lamps and the power stations',
 * the factories' and the docks' cranes' beacons, on screen as entries like vehicleSprites()' in viewport.js,
 * lit (drawn as bright as HDR goes, among the vehicles by depth); the
 * runway's, set in the ground, flush: under every vehicle, so aircraft
 * on the runway cover them. */
const TRACK_LAMP_COLOUR = [255, 200, 110];
const ON_POST = 0.01;  // so much nearer than the post it is on, a light covers it
cityLightMethods.lampSprites = function () {
  const night = isOn(MODE_NIGHT);
  if (night && !this.lamps) this.lamps = townLamps(this.world).concat(trackLamps(this.world).map((l) => ({ ...l, narrow: true }))).map((l) => (l.on ? { ...l, covered: lampCovered(this, l) } : l));
  const out = [], s = this.scale, W = this.canvas.width, H = this.canvas.height, o0 = this.origin();
  /* At world point (x, y, z) at the copy of the map nearest the camera. */
  function place(x, y, z) {
    const [u, v] = screenOf(x, y, z), px = o0[0] + Math.round(u) * s, py = o0[1] + Math.round(v) * s;
    return px < -4 * s || py < -4 * s || px > W + 4 * s || py > H + 4 * s ? null : [px, py];
  }
  /* `on` is a point of the tile that what it is on is drawn with. */
  function light(x, y, z, colours, flush, on = [x, y]) {
    const at = place(x, y, z);
    if (!at) return;
    out.push({ e: lightSprite([0, 0], at[0], at[1], s, colours), lit: true, flush: !!flush, tx: Math.floor(on[0] / 16), ty: Math.floor(on[1] / 16), depth: nearness(x, y) + ON_POST });
  }
  const corner = this.airportCorner && this.airportCorner();
  if (corner) {
    runwayLights(this.skyTime || 0).forEach((r) => { light(corner[0] + r[0], corner[1] + r[1], corner[2] + 1, r[2], true); });
  }
  if (!this.crossings) this.crossings = this.world.railStations ? this.world.crossingLamps() : [];
  const closed = this.closedCrossings ? this.closedCrossings() : new Set(), seconds = clock() / 1000;
  this.crossings.forEach((l) => {
    const colour = crossingColour(l, closed, seconds);
    if (!colour) return;
    const p = this.nearCamera(l.x, l.y), at = place(p[0], p[1], l.z);
    if (at) out.push({ e: lampSprite(at[0], at[1], s, colour), lit: true, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: nearness(...p) + ON_POST });
  });
  if (!night) return out;
  if (isOn(FLAG_LAMPS)) this.lamps.forEach((l) => {
    if (l.covered && !camera.redrawn) return;
    const p = this.nearCamera(l.x, l.y);
    if (!l.narrow) {
      light(p[0], p[1], l.z, LAMP_COLOURS, false, l.on ? [p[0] - l.x + l.on[0] + 8, p[1] - l.y + l.on[1] + 8] : p);
      return;
    }
    /* A railway line's, just the middle of its lantern (POST_CELLS in posts.js). */
    const at = place(p[0], p[1], l.z);
    if (at) out.push({ e: lampSprite(at[0] + camera.zoom * s, at[1], s, TRACK_LAMP_COLOUR, 1), lit: true, tx: Math.floor(p[0] / 16), ty: Math.floor(p[1] / 16), depth: nearness(...p) + ON_POST });
  });
  /* The power stations', the factories' and the refineries' beacons, in
   * screen pixels from the map origin at 1x, high on their chimneys, the cranes' and the oil
   * rigs' lights: over every vehicle; but the lights set in the helipads,
   * `steady`, under a helicopter on them. */
  if (!this.beacons) this.beacons = powerBeacons(this.world).concat(factoryBeacons(this.world), craneBeacons(this.world), rigLights(this.world), refineryLights(this.world), heliportLights(this.world));
  this.beacons.forEach((b) => {
    if (b.flame !== undefined ? !flameOn(b.flame, seconds) : !b.steady && !blinkOn(b.phase)) return;
    const [px, py] = this.canvasPixel(b.u, b.v);
    if (px < -4 * s || py < -4 * s || px > W + 4 * s || py > H + 4 * s) return;
    const p = this.nearCamera(b.tx * 16 + 8, b.ty * 16 + 8), tx = Math.floor(p[0] / 16), ty = Math.floor(p[1] / 16);
    out.push({ e: lightSprite([0, 0], px, py, s, b.colours), lit: true, tx, ty, depth: camera.redrawn ? nearness(...p) + b.near - nearness(b.tx * 16 + 8, b.ty * 16 + 8) : b.steady ? tileOrder(tx, ty) : Infinity });
  });
  return out;
};

/* Where the docks' cranes' beacons are (CRANE_TIPS in ports.js), as
 * powerBeacons() has the power stations'. */
export function craneBeacons(world) {
  return docksOf(world).map(({ pier: [x, y] }) => {
    const e = world.dockSprites(x, y, 0)[0], spot = CRANE_TIPS[world.dockPart(x, y)];
    return { ...spotOn(e, spot), tx: x, ty: y, phase: ((x * 11 + y * 5) % 10) / 10 };
  });
}

/* The oil rigs' lights, as powerBeacons() has the power stations': the
 * derrick's red beacon; the helideck's green lights, `steady`; and the
 * flare's flame, its lights flickering each in its own time, `flame`. */
const FLAME_COLOURS = [[255, 236, 170], [255, 130, 30]], FLAME_FLICKER = 0.11, FLAME_OUT = 0.3;
export function rigLights(world) {
  const out = [];
  (world.rigs || []).forEach((r) => {
    const cells = {}, phase = ((r.x * 3 + r.y * 7) % 10) / 10;
    rigTiles(r).forEach(([x, y]) => { cells[world.rigSpriteId(x, y)] = { e: world.rigSprites(x, y)[0], tx: x, ty: y }; });
    function add([id, x, y], more) {
      const { e, tx, ty } = cells[id];
      out.push({ ...spotOn(e, [x, y]), tx, ty, ...more });
    }
    add(RIG_BEACON, { phase });
    RIG_HELIDECK.forEach((spot) => { add(spot, { steady: true, colours: NAV_GREEN }); });
    RIG_FLARE.forEach((spot, i) => { add(spot, { flame: r.x + r.y * 7 + i * 13, colours: FLAME_COLOURS }); });
  });
  return out;
}

/* The refineries' lights, as rigLights() has the rigs': the beacons on
 * their tanks and plant, and white lamps up their ladders, `steady`. The
 * flares' flames are flares.js's. */
export function refineryLights(world) {
  const out = [], size = world.size;
  for (let t = 0; world.factoryTile && t < size * size; t++) {
    const k = world.factoryTile[t], part = refineryPart(k);
    if (k < REFINERY_TILE) continue;
    const x = t % size, y = (t - x) / size, [e] = world.factorySprites(x, y, world.tileHeight(x, y));
    function add(spots, more) {
      (spots[part] || []).forEach((spot) => { out.push({ ...spotOn(e, spot), tx: x, ty: y, ...more }); });
    }
    add(REFINERY_BEACONS, { phase: ((x * 7 + y * 13) % 10) / 10 });
    add(REFINERY_LAMPS, { steady: true, colours: LAMP_COLOURS });
  }
  return out;
}

/* The green lights round the heliport's helipad, as rigLights() has the helidecks'. */
export function heliportLights(world) {
  const h = world.heliport;
  if (!h) return [];
  const [e] = world.heliportSprites(h.x, h.y, world.tileHeight(h.x, h.y));
  return HELIPORT_LIGHTS.map(([x, y]) => ({ ...spotOn(e, [x, y]), tx: h.x, ty: h.y, steady: true, colours: NAV_GREEN }));
}

/* Whether light `k` of a flame shows now: out FLAME_OUT of the time, for
 * FLAME_FLICKER seconds at a time. */
function flameOn(k, seconds) {
  return roomPick(k, Math.floor(seconds / FLAME_FLICKER) % 997) >= FLAME_OUT;
}

/* Where the beacons on the factories' chimneys are (FACTORY_CHIMNEYS in
 * factories.js), as powerBeacons() has the power stations'; those of one
 * building blink together. */
export function factoryBeacons(world) {
  const out = [], size = world.size;
  for (let t = 0; world.factoryTile && t < size * size; t++) {
    const k = world.factoryTile[t];
    if (k < 0 || k >= POWER_TILE || k % 4) continue;
    const x = t % size, y = (t - x) / size, [e] = world.factorySprites(x, y, world.tileHeight(x, y)), phase = ((x * 3 + y * 7) % 10) / 10;
    FACTORY_CHIMNEYS.forEach((spot) => { out.push({ ...spotOn(e, spot), tx: x, ty: y, phase }); });
  }
  return out;
}

/* Where the power stations' beacons are (POWER_BEACONS in power.js), as
 * { u, v, tx, ty, phase }: screen pixels from the map origin at 1x, the
 * tile, and when each blinks. */
export function powerBeacons(world) {
  const out = [], size = world.size;
  for (let t = 0; world.factoryTile && t < size * size; t++) {
    const k = world.factoryTile[t] - POWER_TILE, spot = POWER_BEACONS[k];
    if (k < 0 || !spot) continue;
    const x = t % size, y = (t - x) / size, e = powerBuildingSprite(ATLAS_FACTORY, k, x, y, world.tileHeight(x, y));
    out.push({ ...spotOn(e, spot), tx: x, ty: y, phase: ((x * 7 + y * 13) % 10) / 10 });
  }
  return out;
}
