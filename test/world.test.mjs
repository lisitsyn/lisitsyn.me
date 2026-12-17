import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { GROUND_SEA, GROUND_SHORE, MAX_HEIGHT_LEVEL } from "../assets/js/world/map.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { NO_TREE } from "../assets/js/world/trees.js";
import { World } from "../assets/js/world/world.js";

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
