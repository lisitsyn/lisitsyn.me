import assert from "node:assert/strict";
import { test } from "node:test";
import { SLOPE_TO_SPRITE, SPRITE_H } from "../assets/js/world/map.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { drawTrack } from "../assets/js/world/track.js";
import { World } from "../assets/js/world/world.js";

const worlds = [1, 2, 3, 4, 5, 6].map((seed) => new World(seed, TOWN_DATA));
/* Every trip's track, as [world, points, pieces]. */
const trips = worlds.flatMap((w) => w.railStations.flatMap((_, i) => w.railTrips(i).map(({ pieces }) => [w, w.tripPoints(pieces), pieces])));

test("no line turns sharply anywhere: nothing like the 45 degrees between two pieces", () => {
  assert.ok(trips.length > 10, `${trips.length} trips`);
  let sharpest = 0;
  trips.forEach(([, p]) => {
    for (let i = 2; i < p.length; i++) {
      const a = Math.atan2(p[i - 1][1] - p[i - 2][1], p[i - 1][0] - p[i - 2][0]), b = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]);
      sharpest = Math.max(sharpest, Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) * 180 / Math.PI);
    }
  });
  assert.ok(sharpest < 18, `${sharpest.toFixed(1)} degrees from one step to the next`);
});

test("each tile's track starts where the last one's ends", () => {
  trips.forEach(([w, , pieces]) => {
    for (let i = 1; i < pieces.length; i++) {
      const [[s, , a, b], [t, , c, d]] = [pieces[i - 1], pieces[i]], end = w.trackCurve(s, a, b).at(-1), start = w.trackCurve(t, c, d)[0];
      assert.ok(Math.hypot(end[0] - start[0], end[1] - start[1]) < 1e-3, "at the same point");
    }
  });
});

test("the track keeps to its own tiles, and runs straight through stations and level crossings", () => {
  trips.forEach(([w, , pieces]) => {
    pieces.forEach(([t, , from, to]) => {
      const x = t % w.size * 16, y = Math.floor(t / w.size) * 16, curve = w.trackCurve(t, from, to);
      curve.forEach(([u, v]) => { assert.ok(u > x - 0.01 && v > y - 0.01 && u < x + 16.01 && v < y + 16.01, `${u},${v} on ${x},${y}`); });
      if (!w.road[t] && w.station[t] < 0) return;
      const k = from % 2 ? 1 : 0, middle = (k ? y : x) + 8;
      curve.forEach((p) => { assert.ok(Math.abs(p[k] - middle) < 1e-3, "in the middle"); });
    });
  });
});

test("a line's track is the same whichever way it is gone over", () => {
  const [w, , pieces] = trips[0];
  pieces.forEach(([t, , from, to]) => {
    const there = w.trackCurve(t, from, to), back = w.trackCurve(t, to, from).reverse();
    there.forEach((p, i) => { assert.ok(Math.hypot(p[0] - back[i][0], p[1] - back[i][1]) < 1e-3); });
  });
});

test("every tile of track is drawn with rails and ballast on its grass", () => {
  const w = worlds[2];
  w.trackCell.forEach((cell, t) => {
    if (!cell) return;
    const slope = w.slope(t % w.size, Math.floor(t / w.size))[0], d = new Uint8ClampedArray(64 * 48 * 4);
    const h = SPRITE_H[SLOPE_TO_SPRITE[slope]];
    for (let q = 0; q < 64 * h * 4; q += 4) d.set([48, 96, 4, 255], q);
    drawTrack(d, w, t, slope);
    let rail = 0, ballast = 0;
    for (let q = 0; q < 64 * h * 4; q += 4) {
      if (d[q] > 90 && Math.abs(d[q] - d[q + 2]) < 25) rail++;
      else if (d[q] > d[q + 1]) ballast++;
    }
    assert.ok(rail > 15 && ballast > 40, `tile ${t}: ${rail} of rail, ${ballast} of ballast`);
  });
});

test("a straight stretch is dead straight, right up to the pieces by its corners", () => {
  let straight = 0;
  const middle = (w, t, e) => [t % w.size * 16 + [8, 16, 8, 0][e], Math.floor(t / w.size) * 16 + [0, 8, 16, 8][e]];
  trips.forEach(([w, , pieces]) => {
    const way = ([t, , from, to]) => {
      const a = middle(w, t, from), b = middle(w, t, to);
      return Math.atan2(b[1] - a[1], b[0] - a[0]);
    };
    for (let i = 1; i < pieces.length - 1; i++) {
      const [t, , from, to] = pieces[i], [last, here, next] = [i - 1, i, i + 1].map((j) => way(pieces[j]));
      /* Other lines may bend it where they join, and corners held by a
       * station or a crossing up to two pieces off. */
      const joined = [i - 1, i, i + 1].some((j) => w.rail[pieces[j][0]] !== pieces[j][1]);
      const held = [i - 2, i - 1, i + 1, i + 2].some((j) => pieces[j] && way(pieces[j]) !== here && [j - 1, j, j + 1].some((n) => pieces[n] && (w.road[pieces[n][0]] || w.station[pieces[n][0]] >= 0)))
        || [i - 2, i + 2].some((j) => pieces[j] && (w.road[pieces[j][0]] || w.station[pieces[j][0]] >= 0));
      if (last !== here || here !== next || joined || held) continue;
      const a = middle(w, t, from), b = middle(w, t, to), d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      w.trackCurve(t, from, to).forEach(([x, y]) => {
        assert.ok(Math.abs((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])) / d < 1e-3, `tile ${t} is straight`);
      });
      straight++;
    }
  });
  assert.ok(straight > 100, `${straight} straight pieces`);
});
