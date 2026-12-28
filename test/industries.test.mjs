import assert from "node:assert/strict";
import { DIAG, GROUND_SEA, GROUND_SHORE } from "../assets/js/world/map.js";
import { docksOf } from "../assets/js/world/ports.js";
import { POWER_TILE } from "../assets/js/world/power.js";
import { REFINERY_TILE } from "../assets/js/world/refineries.js";
import { range, testMaps } from "./helpers.mjs";

const SEEDS = range(1, 8);
/* Per kind: how many a map has, how far apart, how far out of the towns, how
 * many tiles each layout has and which tiles of factoryTile are its. */
const KINDS = [
  { list: "powerStations", least: 2, most: 8, apart: 24, out: 4, tiles: [8, 8, 6], is: (k) => k >= POWER_TILE && k < REFINERY_TILE },
  { list: "refineries", least: 3, most: 3, apart: 32, out: 0, tiles: [15, 15, 15], is: (k) => k >= REFINERY_TILE },
];

testMaps(SEEDS, "power stations and oil refineries stand level, far apart, out of the towns and clear of everything", (w) => {
  for (const { list, least, most, apart, out, tiles, is } of KINDS) {
    const all = w[list];
    assert.ok(all.length >= least && all.length <= most, `${all.length} ${list}`);
    all.forEach((a, i) => { all.slice(i + 1).forEach((b) => { assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= apart, `${list} far apart`); }); });
    let count = 0;
    w.factoryTile.forEach((k, t) => {
      if (!is(k)) return;
      count++;
      const x = t % w.size, y = (t - x) / w.size;
      assert.equal(w.slope(x, y)[0], 0, `flat at ${x},${y}`);
      assert.ok(![GROUND_SEA, GROUND_SHORE].includes(w.ground[t]) && !w.road[t] && !w.rail[t] && w.house[t] < 0 && !w.isAirport(t) && w.treeCount[t] === 0, `nothing else at ${x},${y}`);
      for (const town of w.towns) assert.ok(Math.hypot(town.x - x, town.y - y) > Math.sqrt(town.radii[0]) + out, "outside the towns");
    });
    assert.equal(count, all.reduce((n, a) => n + tiles[a.layout], 0), `every tile of the ${list}`);
  }
});

testMaps(SEEDS, "each power station and refinery has a truck station on a road from its town", (w) => {
  for (const { entrance, town } of [...w.powerStations, ...w.refineries]) {
    const e = entrance.x + entrance.y * w.size, seen = new Set([e]);
    assert.ok(w.road[e] && w.stopTile[e] >= 0, `a truck station at ${entrance.x},${entrance.y}`);
    /* A set goes on over what is added to it. */
    for (const t of seen) for (const n of [t - 1, t + 1, t - w.size, t + w.size]) if (w.road[n]) seen.add(n);
    assert.ok([...seen].some((t) => Math.hypot(t % w.size - town.x, Math.floor(t / w.size) - town.y) < Math.sqrt(town.radii[0])), `the road from ${entrance.x},${entrance.y} reaches its town`);
  }
});

testMaps(SEEDS, "each refinery has its own dock on the shore right beside it, clear of the other docks", (w) => {
  for (const { dock } of w.refineries) {
    const [dx, dy] = DIAG[dock.d], t = dock.x + dock.y * w.size;
    assert.ok(w.factoryTile[dock.x - dx + (dock.y - dy) * w.size] >= REFINERY_TILE, `the refinery behind its dock at ${dock.x},${dock.y}`);
    assert.equal(w.ground[t], GROUND_SHORE);
    assert.equal(w.dockTile[t], dock.d);
    assert.deepEqual(dock.pier, [dock.x + dx, dock.y + dy]);
    assert.ok(w.isPier(dock.pier[0] + dock.pier[1] * w.size) && w.isSea(...dock.berth) && !w.isRoll(...dock.berth));
    assert.ok(w.house[t] < 0 && !w.road[t] && w.treeCount[t] === 0, "nothing else there");
    assert.equal(w.dockSprites(dock.x, dock.y, 0).length, 1);
    for (const p of docksOf(w)) if (p !== dock) assert.ok(Math.hypot(p.x - dock.x, p.y - dock.y) >= 8, "clear of the other docks");
  }
  assert.ok(w.ports.every((p) => w.refineries.every((r) => r.dock !== p)), "no ferries call there");
});

testMaps(SEEDS, "the land and the water by a refinery are still what their heights make them", (w) => {
  for (const r of w.refineries) {
    assert.equal(w.slope(r.x, r.y)[1], 1, "a level above the sea");
    for (let y = r.y - 2; y < r.y + 7; y++) {
      for (let x = r.x - 2; x < r.x + 6; x++) {
        const [slope, z] = w.slope(x, y), g = w.ground[x + y * w.size];
        assert.equal(g === GROUND_SEA, slope === 0 && z === 0, `sea where it is flat at sea level, ${x},${y}`);
        if (g === GROUND_SHORE) assert.equal(z, 0, `shore at sea level, ${x},${y}`);
      }
    }
  }
});
