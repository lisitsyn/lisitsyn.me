/*
 * The railway track as smooth curves. OpenTTD lays track (rails.js) as
 * straight pieces between the middles of tiles' edges, so its lines bend
 * by 45 degrees at an edge. Here a line runs through each edge it crosses
 * a little to one side of its middle and at a slant, both chosen so that
 * a bend is spread over the tiles round it (bendTrack()), as a curve from
 * edge to edge in each tile (trackCurve()). The trains run along those
 * (trains.js), and render/ways.js draws them, for each tile of track by
 * itself. Stations and level crossings keep the track straight in the
 * middle.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_RAIL, CELL_H, CELL_W, SLOPE_TO_SPRITE, SPRITE_H, SPRITE_Y } from "./map.js";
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

/* The cells of all of them, as [tile, [x, y, w, h]]. */
export function trackCells(world) {
  return [...world.trackCell].map((i, t) => [t, i]).filter(([, i]) => i).map(([t, i]) => [t, [...cellAt(i), CELL_W, CELL_H]]);
}

/* The curves of the track on tile t, and of those on the tiles round it
 * that join on to them, which come to its edges at a slant; for
 * render/ways.js, which draws them. */
trackMethods.trackCurvesBy = function (t) {
  const size = this.size, curves = [];
  [t, t - 1, t + 1, t - size, t + size].forEach((u) => {
    ALL_PIECES.filter((p) => this.rail[u] & p).forEach((p) => {
      const ends = edgesOf(p);
      if (u !== t && !ends.some((e) => [0, 1, 2, 3].some((f) => nodeOf(u, e, size) === nodeOf(t, f, size) && ALL_PIECES.some((q) => this.rail[t] & q && edgesOf(q).includes(f))))) return;
      curves.push(this.trackCurve(u, ...ends));
    });
  });
  return curves;
};
