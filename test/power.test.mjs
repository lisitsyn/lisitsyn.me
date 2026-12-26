import assert from "node:assert/strict";
import { test } from "node:test";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";
import { POWER_TILE } from "../assets/js/world/power.js";
import { REFINERY_TILE } from "../assets/js/world/refineries.js";
import { GROUND_SEA, GROUND_SHORE } from "../assets/js/world/map.js";

test("power stations are scattered over the open country, level, apart and clear of everything", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const w = new World(seed, TOWN_DATA), size = w.size, stations = w.powerStations;
    assert.ok(stations.length >= 2 && stations.length <= 8, `${stations.length} power stations on map ${seed}`);
    for (let i = 0; i < stations.length; i++) {
      for (let j = i + 1; j < stations.length; j++) assert.ok(Math.hypot(stations[i].x - stations[j].x, stations[i].y - stations[j].y) >= 24, "far apart");
    }
    let tiles = 0;
    for (let t = 0; t < size * size; t++) {
      if (w.factoryTile[t] < POWER_TILE || w.factoryTile[t] >= REFINERY_TILE) continue;
      tiles++;
      const x = t % size, y = (t - x) / size;
      assert.ok(w.slope(x, y)[0] === 0, `flat at ${x},${y}`);
      assert.ok(![GROUND_SEA, GROUND_SHORE].includes(w.ground[t]) && !w.road[t] && !w.rail[t] && w.house[t] < 0 && !w.isAirport(t), `nothing else at ${x},${y}`);
      for (const town of w.towns) assert.ok(Math.hypot(town.x - x, town.y - y) > Math.sqrt(town.radii[0]) + 4, "away from the towns");
    }
    assert.equal(tiles, stations.reduce((n, s) => n + [8, 8, 6][s.layout], 0), "every tile of every station");
  }
});

test("each power station has a truck station on a road from its town", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const w = new World(seed, TOWN_DATA), size = w.size;
    for (const s of w.powerStations) {
      const e = s.entrance.x + s.entrance.y * size;
      assert.ok(w.road[e] && w.stopTile[e] >= 0, `a truck station at ${s.entrance.x},${s.entrance.y}`);
      /* Along the roads from it, into its town's zone. */
      const seen = new Set([e]), queue = [e];
      let reached = false;
      while (queue.length && !reached) {
        const t = queue.shift(), x = t % size, y = (t - x) / size;
        if ((x - s.town.x) ** 2 + (y - s.town.y) ** 2 < s.town.radii[0]) reached = true;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const n = t + dx + dy * size;
          if (w.road[n] && !seen.has(n)) { seen.add(n); queue.push(n); }
        }
      }
      assert.ok(reached, `the road from ${s.x},${s.y} reaches its town`);
    }
  }
});
