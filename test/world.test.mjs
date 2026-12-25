import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { GROUND_SEA, GROUND_SHORE, MAX_HEIGHT_LEVEL, tileHash, tileHashPick } from "../assets/js/world/map.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { NO_TREE } from "../assets/js/world/trees.js";
import { World } from "../assets/js/world/world.js";
import { ROAD_DIRS } from "../assets/js/world/towns.js";

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const worlds = new Map(SEEDS.map((seed) => [seed, new World(seed, TOWN_DATA)]));

function eachTile(world, visit) {
  const size = world.size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) visit(x, y, x + y * size);
  }
}

function isWater(world, t) {
  return world.ground[t] === GROUND_SEA || world.ground[t] === GROUND_SHORE;
}

function tileUses(world, t) {
  const uses = {
    house: world.house[t] >= 0,
    airport: world.airportTile[t] >= 0,
    factory: world.factoryTile[t] >= 0,
    roll: world.rollTile[t] > 0,
    road: world.road[t] > 0,
    rail: world.rail[t] > 0,
    stop: world.stopTile[t] >= 0,
  };
  return Object.keys(uses).filter((use) => uses[use]);
}

const SHARED_TILES = new Set(["road+stop", "road+rail"]);

describe("World generation", () => {
  test("the same seed builds the same world", () => {
    const again = new World(7, TOWN_DATA);
    const first = new World(7, TOWN_DATA);
    for (const layer of ["height", "ground", "road", "house", "rail", "airportTile", "factoryTile", "treeType"]) {
      assert.deepEqual(again[layer], first[layer], layer);
    }
    assert.deepEqual(again.towns, first.towns);
  });

  test("different seeds build different maps", () => {
    assert.notDeepEqual(worlds.get(1).height, worlds.get(2).height);
  });

  for (const [seed, world] of worlds) {
    describe(`seed ${seed}`, () => {
      test("the map is an island with sea at height 0 on every border", () => {
        const last = world.size - 2;
        eachTile(world, (x, y, t) => {
          if (x > last || y > last) return;
          if (x === 0 || y === 0 || x === last || y === last) {
            assert.equal(world.height[t], 0, `height at ${x},${y}`);
            assert.ok(isWater(world, t), `water at ${x},${y}`);
          }
        });
      });

      test("neighbouring corners differ by at most one height level", () => {
        const size = world.size;
        eachTile(world, (x, y, t) => {
          assert.ok(world.height[t] <= MAX_HEIGHT_LEVEL, `height at ${x},${y}`);
          if (x + 1 < size) assert.ok(Math.abs(world.height[t] - world.height[t + 1]) <= 1, `step east of ${x},${y}`);
          if (y + 1 < size) assert.ok(Math.abs(world.height[t] - world.height[t + size]) <= 1, `step south of ${x},${y}`);
        });
      });

      test("it has at least two towns, each centred on land, and an airport", () => {
        assert.ok(world.towns.length >= 2, `${world.towns.length} towns`);
        for (const town of world.towns) {
          assert.ok(!isWater(world, town.x + town.y * world.size), `town at ${town.x},${town.y}`);
        }
        assert.ok(world.airport, "airport");
      });

      test("the two tiles before the runway are kept clear and no higher than the airport", () => {
        const { x, y, level } = world.airport, size = world.size;
        for (const tx of [x + 6, x + 7]) {
          const t = tx + (y + 5) * size;
          assert.ok(world.isApproach(t), `reserved at ${tx},${y + 5}`);
          assert.equal(world.house[t], -1);
          assert.equal(world.treeType[t], NO_TREE, `no tree at ${tx},${y + 5}`);
          assert.deepEqual(tileUses(world, t), [], `nothing built at ${tx},${y + 5}`);
          for (const [cx, cy] of [[tx, y + 5], [tx + 1, y + 5], [tx, y + 6], [tx + 1, y + 6]]) {
            assert.ok(world.tileHeight(cx, cy) <= level, `corner ${cx},${cy} no higher than the airport`);
          }
        }
      });

      test("tiles share only road with a stop or a level crossing", () => {
        eachTile(world, (x, y, t) => {
          const uses = tileUses(world, t);
          if (uses.length > 1) assert.ok(SHARED_TILES.has(uses.join("+")), `${uses.join("+")} at ${x},${y}`);
          if (uses.includes("stop")) assert.ok(uses.includes("road"), `stop off road at ${x},${y}`);
        });
      });

      test("only the Swiss roll sits on the sea and no tree grows on a built tile", () => {
        eachTile(world, (x, y, t) => {
          const uses = tileUses(world, t);
          if (world.ground[t] === GROUND_SEA) assert.deepEqual(uses.filter((use) => use !== "roll"), [], `built on sea at ${x},${y}`);
          if (world.treeCount[t] > 0) assert.deepEqual(uses, [], `tree on ${uses.join("+")} at ${x},${y}`);
        });
      });

      test("houses stand alone in the country, out of the towns, and mansions on a lawn without trees, with parks behind them where flat", () => {
        const lone = [], mansions = [], hamlets = new Set(world.ports.flatMap((p) => p.houses || []));
        eachTile(world, (x, y, t) => {
          const house = TOWN_DATA.houses[world.house[t]];
          /* But for the harbours' cottages, which stand together (ports.js). */
          if (house?.country && !hamlets.has(t)) lone.push([x, y]);
          if (house?.mansion) mansions.push([x, y]);
        });
        assert.ok(lone.length >= 10, `${lone.length} country houses`);
        assert.ok(mansions.length >= 1 && mansions.length <= 4, `${mansions.length} mansions`);
        for (const [x, y] of lone.concat(mansions)) {
          for (const town of world.towns) assert.ok(Math.hypot(x - town.x, y - town.y) >= Math.sqrt(town.radii[0]) + 3, `house at ${x},${y} out of town`);
          assert.equal(world.slope(x, y)[0], 0, `flat at ${x},${y}`);
          const near = lone.concat(mansions).filter(([u, v]) => Math.max(Math.abs(u - x), Math.abs(v - y)) < 4);
          assert.equal(near.length, 1, `house at ${x},${y} stands alone`);
        }
        for (const [x, y] of mansions) {
          for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
              const t = x + i + (y + j) * world.size;
              if (i || j) assert.ok(world.lawn[t] && world.treeCount[t] === 0 && !world.road[t], `lawn at ${x + i},${y + j}`);
            }
          }
        }
        for (const [x, y] of mansions) {
          for (const [i, j] of [[-1, 0], [0, -1]]) {
            const flat = world.slope(x + i, y + j)[0] === 0, house = TOWN_DATA.houses[world.house[x + i + (y + j) * world.size]];
            assert.equal(house ? house.name : "lawn", flat ? "PARK_1" : "lawn", `park behind ${x},${y} where flat`);
          }
        }
        assert.ok(lone.some(([x, y]) => world.besideRoad(x, y)), "some along the roads");
      });

      test("a ring road goes round each town outside its edge, broken only where the land is", () => {
        let covered = 0, land = 0;
        for (const town of world.towns) {
          assert.ok(town.ring, `${town.x},${town.y} has a ring road`);
          const edge = Math.sqrt(town.radii[0]);
          assert.ok(town.ring.radius >= edge + 2, "outside the town");
          for (const p of town.ring.points) {
            assert.ok(world.road[p.x + p.y * world.size], `road at ${p.x},${p.y}`);
            assert.ok(Math.hypot(p.x - town.x, p.y - town.y) > edge, "its points out of town");
          }
          /* Round the town, in each of 72 directions over land, a road near the ring's circle. */
          for (let k = 0; k < 72; k++) {
            const a = k / 72 * 2 * Math.PI, R = town.ring.radius;
            const lx = Math.round(town.x + R * Math.cos(a)), ly = Math.round(town.y + R * Math.sin(a));
            let road = false;
            for (let r = R - 2; r <= R + 4 && !road; r += 0.5) {
              const x = Math.round(town.x + r * Math.cos(a)), y = Math.round(town.y + r * Math.sin(a));
              road = world.isInner(x, y) && world.road[x + y * world.size] > 0;
            }
            if (!road && !(world.isInner(lx, ly) && world.ground[lx + ly * world.size] !== GROUND_SEA && world.ground[lx + ly * world.size] !== GROUND_SHORE)) continue;
            land++;
            if (road) covered++;
          }
        }
        assert.ok(covered >= land * 0.75, `round the towns over land ${covered} of ${land} directions`);
      });

      test("few road braids: hardly any two by two squares of road, where roads run side by side", () => {
        let squares = 0;
        eachTile(world, (x, y, t) => {
          if (x >= world.size - 2 || y >= world.size - 2) return;
          if (world.road[t] && world.road[t + 1] && world.road[t + world.size] && world.road[t + world.size + 1]) squares++;
        });
        assert.ok(squares <= 8, `${squares} squares`);
      });

      test("few roads end, and only where a house has no other road", () => {
        let dead = 0;
        eachTile(world, (x, y, t) => {
          if (!world.road[t] || world.roadExits(x, y).length !== 1 || (world.isStop(t) && world.stopTile[t] < 8) || world.isAirport(t)) return;
          dead++;
          /* Or the heliport, which took a house's place (heliport.js). */
          const towers = (tiles) => tiles.some((u) => [1, -1, world.size, -world.size].some((d) => world.isHeliport(u + d)));
          const stub = world.stubFrom(x, y);
          if (stub && !towers(stub)) assert.ok(!world.housesKeepRoad(stub), `stub at ${x},${y} kept for a house beside it`);
          const centre = world.towns.some((town) => town.x === x && town.y === y);
          if (!centre && !towers([t])) assert.ok(!world.housesKeepRoad([t]), `the road ending at ${x},${y} leads to a house`);
        });
        assert.ok(dead <= 40, `${dead} dead ends`);
      });

      test("every truck station stands beside the factory or power station it serves, and every factory is on the map", () => {
        const S = world.size;
        eachTile(world, (x, y, t) => {
          const k = world.stopTile ? world.stopTile[t] : -1;
          if (k < 4 || k >= 8) return;
          const beside = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => world.factoryTile[x + dx + (y + dy) * S] >= 0);
          assert.ok(beside, `truck station at ${x},${y} beside an industry`);
        });
        for (const f of world.factories) assert.ok(world.isFactory(f.x + 1 + (f.y + 1) * S), `factory at ${f.x},${f.y} has its tiles`);
      });

      test("towns by the sea build up their shore: a house on every quay, quays on the shore by them, not steep", () => {
        let quays = 0;
        eachTile(world, (x, y, t) => {
          if (!world.quay[t]) return;
          quays++;
          assert.equal(world.ground[t], GROUND_SHORE, `quay on the shore at ${x},${y}`);
          const slope = world.slope(x, y)[0];
          assert.ok(slope !== 0 && !(slope & 0x10), `on a slope a foundation levels at ${x},${y}`);
          assert.ok(world.house[t] >= 0 && !world.road[t], `a house on the quay at ${x},${y}`);
          assert.ok(world.towns.some((town) => Math.hypot(x - town.x, y - town.y) < Math.sqrt(town.radii[0]) + 1), `by a town at ${x},${y}`);
        });
        const coastal = world.towns.some((town) => {
          for (let y = town.y - 8; y <= town.y + 8; y++) {
            for (let x = town.x - 8; x <= town.x + 8; x++) if (world.isInner(x, y) && world.ground[x + y * world.size] === GROUND_SHORE) return true;
          }
          return false;
        });
        if (coastal) assert.ok(quays > 0, "a town right by the sea has a waterfront");
      });

      test("every road can be driven to from a town's centre", () => {
        const n = world.size, seen = new Uint8Array(n * n), queue = [];
        for (const town of world.towns) {
          const t = town.x + town.y * n;
          if (world.road[t] && !seen[t]) { seen[t] = 1; queue.push(t); }
        }
        while (queue.length) {
          const t = queue.pop(), x = t % n, y = (t - x) / n;
          for (const d of world.roadExits(x, y)) {
            const u = x + ROAD_DIRS[d][1] + (y + ROAD_DIRS[d][2]) * n;
            if (!seen[u]) { seen[u] = 1; queue.push(u); }
          }
        }
        eachTile(world, (x, y, t) => {
          if (world.road[t]) assert.ok(seen[t], `road at ${x},${y} cut off`);
        });
      });

      test("every rail station tile is rail marked as a station", () => {
        for (const station of world.railStations) {
          for (const [x, y] of station.tiles) {
            const t = x + y * world.size;
            assert.ok(world.rail[t] > 0, `rail at ${x},${y}`);
            assert.ok(world.station[t] >= 0, `station at ${x},${y}`);
          }
        }
      });
    });
  }
});

test("a tile hash picks one of n, never a negative index, though the hash can be negative", () => {
  let negative = 0;
  for (let x = 0; x < 128; x++) {
    for (let y = 0; y < 128; y++) {
      if (tileHash(x * 16, y * 16) < 0) negative++;
      const k = tileHashPick(x * 16, y * 16, 4);
      assert.ok(Number.isInteger(k) && k >= 0 && k < 4, `pick at ${x},${y}`);
    }
  }
  assert.ok(negative > 0, "some hashes are negative");
});
