import assert from "node:assert/strict";
import { test } from "node:test";
import { railMethods } from "../assets/js/world/rails.js";
import { ROAD_DIRS } from "../assets/js/world/towns.js";
import { World } from "../assets/js/world/world.js";
import { newWorld } from "./helpers.mjs";

/* Generate worlds with the search back from the goal (mayReach()) only
 * watched: the forward search always runs, and says whether it was right. */
function watchedWorlds(seeds) {
  const mayReach = railMethods.mayReach, findRailPath = railMethods.findRailPath, seen = { no: 0, wrong: 0, flooded: 0, floodWrong: 0 };
  World.prototype.findRailPath = function (a, b, join) {
    let said = true;
    this.mayReach = function (...args) { said = mayReach.apply(this, args); return true; };
    const path = findRailPath.call(this, a, b, join);
    delete this.mayReach;
    if (!said) {
      seen.no++;
      if (path) seen.wrong++;
      /* What the search got to, against the flood that stands in for it. */
      const searched = this.searchedTiles(), search = this.railSearch, aEnd = a.tiles[a.tiles.length - 1];
      search.seen.fill(0);
      const sx = aEnd[0] + ROAD_DIRS[a.out][1], sy = aEnd[1] + ROAD_DIRS[a.out][2], goal = b ? b.tiles[b.tiles.length - 1] : null;
      this.floodRailStates(((sx + sy * this.size) * 4 + a.out) * 3 + 1, goal ? goal[0] + goal[1] * this.size : -1);
      seen.flooded++;
      if (!this.searchedTiles().every((v, i) => v === searched[i])) seen.floodWrong++;
    }
    return path;
  };
  try {
    seeds.forEach(newWorld);
  } finally {
    World.prototype.findRailPath = findRailPath;
  }
  return seen;
}

/* The maps, of the first 40, on which it rules a line out: the others have nothing to check. */
const RULED_OUT = [3, 8, 10, 20, 21, 22, 28, 29, 36, 39];

test("a line the search back from the goal rules out is never found, and the flood reaches what the search did", () => {
  const seen = watchedWorlds(RULED_OUT);
  assert.ok(seen.no > 10, `ruled out ${seen.no} searches`);
  assert.equal(seen.wrong, 0);
  assert.equal(seen.floodWrong, 0);
});
