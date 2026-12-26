/*
 * The railway track as smooth curves. OpenTTD lays track (rails.js) as
 * straight pieces between the middles of tiles' edges, so its lines bend
 * by 45 degrees at an edge. Here a line runs through each edge it crosses
 * a little to one side of its middle and at a slant, both chosen so that
 * a bend is spread over the tiles round it (bendTrack()), as a curve from
 * edge to edge in each tile (trackCurve()). The trains run along those
 * (trains.js), and withTrack() draws them: a ground sprite of its own for
 * each tile of track, in OpenGFX's colours, below the railway's atlas.
 * Stations and level crossings, which are drawn as OpenGFX has them, keep
 * the track straight in the middle.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_RAIL, CELL_H, CELL_W, ROW_GRASS, SLOPE_TO_SPRITE, SPRITE_H, SPRITE_Y } from "./map.js";
import { tilePoint } from "./drape.js";
import { ALL_PIECES, EDGES_OF_PIECE } from "./rails.js";

export const trackMethods = {};

/* Each edge the track may cross is a node, numbered by the tile south of
 * it: 2 t for tile t's north-west edge, along x, and 2 t + 1 for its
 * north-east one, along y; those of the tile's edges in ROAD_DIRS order
 * (NW, SW, SE, NE). */
function nodeOf(t, edge, size) {
  return edge === 0 ? 2 * t : edge === 1 ? 2 * (t + 1) + 1 : edge === 2 ? 2 * (t + size) : 2 * t + 1;
}

/* How the bends are spread: every node slides along its edge, BEND_MOST
 * world units from the middle at most so the track keeps to its own
 * tiles, and the line's heading there turns, to where the track bends least (bending()): by each of BEND_STEPS world units, and BEND_TURN radians to
 * a unit, in turn, over and over, as long as that helps, BEND_ROUNDS times
 * at most. */
const BEND_STEPS = [2, 1, 0.5, 0.25, 0.1], BEND_TURN = 0.1, BEND_ROUNDS = 60, BEND_MOST = 3;

/* this.trackBend: three numbers a node, how far along its edge from the
 * middle the track crosses it, and which way, a unit vector towards the
 * tile south of the edge; and this.trackCell: by tile, the number of its
 * sprite, from 1 (withTrack()), or 0. Once the lines are laid. */
trackMethods.bendTrack = function () {
  const size = this.size, n = size * size, nodes = new Map();
  this.trackBend = new Float32Array(6 * n);
  this.trackCell = new Uint16Array(n);
  let cells = 0;
  const node = (id) => {
    /* `way` is its heading, an angle; `pieces` the track at it. */
    if (!nodes.has(id)) nodes.set(id, { id, move: 0, way: id & 1 ? 0 : Math.PI / 2, most: BEND_MOST, pieces: [] });
    return nodes.get(id);
  };
  for (let t = 0; t < n; t++) {
    if (!this.rail[t]) continue;
    if (!this.road[t]) this.trackCell[t] = ++cells;
    ALL_PIECES.filter((p) => this.rail[t] & p).forEach((p) => {
      const ends = edgesOf(p), [a, b] = ends.map((e) => node(nodeOf(t, e, size)));
      /* Gone over from a to b, which way each heading counts. */
      const piece = { a, b, turnA: southOf(ends[0]) ? 0 : Math.PI, turnB: southOf(ends[1]) ? Math.PI : 0 };
      [a, b].forEach((k) => {
        k.pieces.push(piece);
        if (this.road[t] || this.station[t] >= 0) k.most = 0;
      });
    });
  }
  /* Where the pieces either side of a node make one straight line, it stays
   * in the middle, heading along it, so only the corners are rounded; but
   * not next to a corner that a station or a crossing holds, whose bend
   * needs the room. */
  const lines = new Map();
  nodes.forEach((k) => {
    if (k.pieces.length !== 2) return;
    const [[ax, ay], [bx, by]] = k.pieces.map(({ a, b }) => nodeAt((a === k ? b : a).id, 0, size)), [x, y] = nodeAt(k.id, 0, size);
    if (ax + bx !== 2 * x || ay + by !== 2 * y) return;
    const south = k.id & 1 ? bx > ax : by > ay;
    lines.set(k, south ? Math.atan2(by - ay, bx - ax) : Math.atan2(ay - by, ax - bx));
  });
  const held = new Set([...nodes.values()].filter((k) => !k.most && !lines.has(k) && k.pieces.length > 1));
  lines.forEach((way, k) => {
    if (!k.most || k.pieces.some(({ a, b }) => held.has(a) || held.has(b))) return;
    k.most = 0;
    k.way = way;
  });
  /* How much a piece bends, as a springy rod held at both ends: by the
   * angles of its headings there to the straight line between them. */
  const bending = ({ a, b, turnA, turnB }) => {
    const [ax, ay] = nodeAt(a.id, a.move, size), [bx, by] = nodeAt(b.id, b.move, size), dx = bx - ax, dy = by - ay, line = Math.atan2(dy, dx);
    const u = angle(a.way + turnA - line), v = angle(b.way + turnB - line);
    return (u * u + u * v + v * v) / Math.sqrt(dx * dx + dy * dy);
  };
  const cost = (k) => k.pieces.reduce((sum, p) => sum + bending(p), 0);
  const loose = [...nodes.values()].filter((k) => k.most && k.pieces.length > 1);
  /* Try `by` more and less of k's `what`; whether either is better. */
  const nudge = (k, what, by, most) => {
    const was = k[what];
    let least = cost(k) - 1e-9, best = was;
    [was - by, was + by].forEach((to) => {
      if (Math.abs(to) > most) return;
      k[what] = to;
      const c = cost(k);
      if (c < least) {
        least = c;
        best = to;
      }
    });
    k[what] = best;
    return best !== was;
  };
  BEND_STEPS.forEach((step) => {
    for (let i = 0, moved = true; moved && i < BEND_ROUNDS; i++) {
      moved = false;
      loose.forEach((k) => {
        const slid = nudge(k, "move", step, k.most), turned = nudge(k, "way", step * BEND_TURN, Infinity);
        moved = moved || slid || turned;
      });
    }
  });
  nodes.forEach((k) => { this.trackBend.set([k.move, Math.cos(k.way), Math.sin(k.way)], 3 * k.id); });
};

/* Angle a as -PI to PI. */
function angle(a) { return a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI; }

/* The world point `move` along node `id`'s edge from its middle. */
function nodeAt(id, move, size) {
  const t = id >> 1, x = t % size * 16, y = Math.floor(t / size) * 16;
  return id & 1 ? [x, y + 8 + move] : [x + 8 + move, y];
}

/* Piece p's two edges. */
function edgesOf(p) { return [0, 1, 2, 3].filter((e) => EDGES_OF_PIECE[p] & (1 << e)); }
/* Whether tile t is on the north (0) or south (1) side of its edge e. */
function southOf(e) { return e === 0 || e === 3 ? 1 : 0; }

/* The track through tile t from edge `from` to edge `to`, as CURVE_STEPS
 * steps along a cubic from the one to the other: [x, y] world points, the
 * first and last on the edges. */
export const CURVE_STEPS = 8;
trackMethods.trackCurve = function (t, from, to) {
  const size = this.size, out = [];
  const [a, b] = [from, to].map((e) => {
    const id = nodeOf(t, e, size), k = 3 * id, south = southOf(e) ? 1 : -1;
    /* Where, and the way into the tile there. */
    return { at: nodeAt(id, this.trackBend[k], size), way: [south * this.trackBend[k + 1], south * this.trackBend[k + 2]] };
  });
  const long = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
  for (let i = 0; i <= CURVE_STEPS; i++) {
    const s = i / CURVE_STEPS, r = 1 - s, h1 = r * r * (1 + 2 * s), h2 = s * r * r * long, h3 = s * s * (3 - 2 * s), h4 = s * s * r * long;
    out.push([0, 1].map((k) => h1 * a.at[k] + h2 * a.way[k] + h3 * b.at[k] + h4 * b.way[k]));
  }
  return out;
};

/* The sprites of the track, SPRITES_ACROSS a row, below the railway's
 * atlas as OpenGFX has it, TRACK_TOP high. */
const SPRITES_ACROSS = 16, TRACK_TOP = 336;
function cellAt(i) { return [(i - 1) % SPRITES_ACROSS * CELL_W, TRACK_TOP + Math.floor((i - 1) / SPRITES_ACROSS) * CELL_H]; }

/* The ground sprite of tile (x, y)'s track (see World.groundSprite). */
trackMethods.trackGroundSprite = function (x, y, slope, u, v) {
  const [cx, cy] = cellAt(this.trackCell[x + y * this.size]), col = SLOPE_TO_SPRITE[slope];
  return [ATLAS_RAIL, cx, cy, CELL_W, SPRITE_H[col], u - 31, v + SPRITE_Y[col]];
};

/* The cells of all of them, as [x, y, w, h]. */
export function trackCells(world) {
  return [...world.trackCell].filter(Boolean).map((i) => [...cellAt(i), CELL_W, CELL_H]);
}

/* Across the track, in world units from its middle, as OpenGFX's: the
 * rails, RAIL_WIDE wide, RAIL_AT either side; sleepers out to SLEEPER_END,
 * SLEEPER_WIDE of every SLEEPER_EVERY or so along it; ballast, ragged, to
 * BED_END; and grass in its shade to SHADE_END. */
const RAIL_AT = 1.35, RAIL_WIDE = 0.62, SLEEPER_END = 2.3, SLEEPER_EVERY = 2.2, SLEEPER_WIDE = 0.45, BED_END = 3, BED_RAGGED = 0.6, SHADE_END = 4.2;
const RAIL = [124, 124, 124], SLEEPER = [88, 56, 32], GAP = [26, 16, 8];
const BALLAST = [[76, 40, 16], [56, 28, 0], [32, 24, 0], [64, 20, 8], [48, 32, 20]], SHADED = [[32, 80, 4], [44, 68, 32], [16, 64, 0]];
const GRASS = [48, 96, 4];
/* Points looked at a pixel, each way, so the rails run evenly. */
const SAMPLES = 3;

/* The railway's atlas with the track of `world` below it, on the grass of
 * the terrain's. */
export function withTrack(rail, terrain, world) {
  const c = document.createElement("canvas"), count = world.trackCell.reduce((m, i) => Math.max(m, i), 0);
  c.width = Math.max(rail.width, SPRITES_ACROSS * CELL_W);
  c.height = TRACK_TOP + Math.ceil(count / SPRITES_ACROSS) * CELL_H;
  const ctx = c.getContext("2d", { willReadFrequently: true }), size = world.size, grass = {};
  ctx.drawImage(rail, 0, 0);
  const g = document.createElement("canvas");
  g.width = terrain.width;
  g.height = CELL_H;
  const gtx = g.getContext("2d", { willReadFrequently: true });
  gtx.drawImage(terrain, 0, -ROW_GRASS * CELL_H);
  world.trackCell.forEach((i, t) => {
    if (!i) return;
    const slope = world.slope(t % size, Math.floor(t / size))[0], col = SLOPE_TO_SPRITE[slope];
    if (!grass[slope]) grass[slope] = gtx.getImageData(col * CELL_W, 0, CELL_W, CELL_H);
    const img = ctx.createImageData(CELL_W, CELL_H);
    img.data.set(grass[slope].data);
    drawTrack(img.data, world, t, slope);
    ctx.putImageData(img, ...cellAt(i));
  });
  return c;
}

/* Draw the track of tile t, on `slope`, over the grass in d, a cell's
 * RGBA. The curves of the tiles round it count too, where they come to its
 * edges at a slant. */
export function drawTrack(d, world, t, slope) {
  const size = world.size, x0 = t % size * 16, y0 = Math.floor(t / size) * 16, curves = [];
  [t, t - 1, t + 1, t - size, t + size].forEach((u) => {
    ALL_PIECES.filter((p) => world.rail[u] & p).forEach((p) => {
      const ends = edgesOf(p);
      /* Only what joins on to this tile's. */
      if (u !== t && !ends.some((e) => [0, 1, 2, 3].some((f) => nodeOf(u, e, size) === nodeOf(t, f, size) && ALL_PIECES.some((q) => world.rail[t] & q && edgesOf(q).includes(f))))) return;
      curves.push(measured(world.trackCurve(u, ...ends).map(([x, y]) => [x - x0, y - y0])));
    });
  });
  for (let py = 0; py < CELL_H; py++) {
    for (let px = 0; px < CELL_W; px++) {
      const q = (py * CELL_W + px) * 4;
      if (!d[q + 3]) continue;
      const noise = speck(x0 * 2 + px, y0 * 3 + py), [fx, fy] = tilePoint(slope, px, py + 0.5);
      const off = curves.map((k) => nearest(k, fx * 16, fy * 16)[0]), near = Math.min(...off);
      const ragged = BED_END + BED_RAGGED * (noise - 0.5);
      if (near > ragged) {
        if (near < SHADE_END && noise < 0.7) d.set(SHADED[Math.floor(noise / 0.7 * SHADED.length)], q);
        else if (d[q + 1] <= d[q] || d[q + 1] <= d[q + 2]) d.set(GRASS, q);
        continue;
      }
      /* A pixel is under two world units across. */
      const here = curves.filter((_, i) => off[i] < SLEEPER_END + 2);
      let railed = 0, slept = 0;
      for (let j = 0; j < SAMPLES; j++) {
        for (let i = 0; i < SAMPLES; i++) {
          const [sx, sy] = tilePoint(slope, px + (i + 0.5) / SAMPLES - 0.5, py + (j + 0.5) / SAMPLES);
          let rail = false, sleeper = false;
          here.forEach((k) => {
            const [aside, along] = nearest(k, sx * 16, sy * 16);
            if (Math.abs(aside - RAIL_AT) < RAIL_WIDE / 2) rail = true;
            if (aside < SLEEPER_END && along % 1 < SLEEPER_WIDE) sleeper = true;
          });
          if (rail) railed++;
          if (sleeper) slept++;
        }
      }
      const most = SAMPLES * SAMPLES, r = Math.min(railed / most * 1.5, 1), s = slept / most;
      const bed = near > SLEEPER_END ? BALLAST[Math.floor(noise * BALLAST.length)] : GAP.map((v, k) => v + (SLEEPER[k] - v) * s);
      d.set(bed.map((v, k) => Math.round(v + (RAIL[k] - v) * r)), q);
    }
  }
}

/* A curve's points with how many sleepers in each is: whole ones from
 * edge to edge, so they run on into the next tile's. */
function measured(points) {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const long = along[along.length - 1], sleepers = Math.round(long / SLEEPER_EVERY);
  return { points, along: along.map((a) => a / long * sleepers) };
}

/* How far (x, y) is from curve k, and how many sleepers along it that is;
 * endlessly far beyond its ends, bar END_SLACK world units, where the next
 * tile's curve is the one to look at. */
const END_SLACK = 0.15;
function nearest({ points, along }, x, y) {
  let best = Infinity, at = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], dx = points[i][0] - ax, dy = points[i][1] - ay;
    const long = dx * dx + dy * dy, g = ((x - ax) * dx + (y - ay) * dy) / long, slack = END_SLACK / Math.sqrt(long);
    if ((i === 1 && g < -slack) || (i === points.length - 1 && g > 1 + slack)) continue;
    const f = Math.min(Math.max(g, 0), 1), ox = x - ax - dx * f, oy = y - ay - dy * f, off = ox * ox + oy * oy;
    if (off < best) {
      best = off;
      at = along[i - 1] + (along[i] - along[i - 1]) * f;
    }
  }
  return [Math.sqrt(best), at];
}

/* A random number, 0 to 1, for a pixel. */
function speck(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
