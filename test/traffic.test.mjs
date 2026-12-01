import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { CYCLISTS, lanePoint, newTruck, roadVehicleCounts, truckMethods } from "../assets/js/vehicles/trucks.js";
import { makeRandom } from "../assets/js/world/random.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const FRAME = 1 / 60;
const TRUCK = 1;
const SW = 1, NE = 3;

let realRandom;
beforeEach(() => {
  const rnd = makeRandom(7919);
  realRandom = Math.random;
  Math.random = () => rnd.next() / 4294967296;
});
afterEach(() => {
  Math.random = realRandom;
});

function vehicleOn(type, tile, heading) {
  const [x, y] = lanePoint(tile, 50, heading, 0);
  return { type, x, y, dir: 0, tx: tile, ty: 50, heading, route: [lanePoint(tile, 50, heading, 8)] };
}

function drive(view, seconds, each) {
  for (let f = 0; f < seconds / FRAME; f++) {
    truckMethods.updateTrucks.call(view, FRAME);
    if (each) each();
  }
}

const straightRoad = { size: 1000, roadExits: () => [SW, NE] };

describe("Road vehicles", () => {
  test("there are four times as many trucks and buses as there were", () => {
    for (const tiles of [48, 120, 240, 395, 923]) {
      const before = { trucks: Math.min(24, Math.round(tiles / 12)), buses: Math.min(12, Math.round(tiles / 24)) };
      assert.deepEqual(roadVehicleCounts(tiles), { trucks: 4 * before.trucks, buses: 4 * before.buses }, `${tiles} road tiles`);
    }
  });

  test("a truck that catches up with slower cyclists queues behind them", () => {
    const cyclists = vehicleOn(CYCLISTS, 12, SW), truck = vehicleOn(TRUCK, 10, SW);
    const view = { world: straightRoad, trucks: [cyclists, truck] };
    let closest = Infinity;
    drive(view, 30, () => { closest = Math.min(closest, cyclists.x - truck.x); });
    assert.ok(closest > 8.9, `closest ${closest.toFixed(2)} world units behind`);
    assert.ok(cyclists.x - truck.x < 16, "it keeps up with them");
  });

  test("trucks heading at each other on the same road pass without stopping", () => {
    const east = vehicleOn(TRUCK, 10, SW), west = vehicleOn(TRUCK, 14, NE);
    const view = { world: straightRoad, trucks: [east, west] };
    drive(view, 5);
    assert.ok(east.x - west.x > 100, "each is far past the other");
  });

  test("at four times the traffic on a real map, every vehicle keeps moving and few drive through another", () => {
    const w = new World(3, TOWN_DATA), tiles = [];
    for (let t = 0; t < w.road.length; t++) if (w.road[t] && w.roadExits(t % w.size, Math.floor(t / w.size)).length) tiles.push(t);
    const counts = roadVehicleCounts(tiles.length), view = { world: w, trucks: [] };
    for (let i = 0; i < counts.trucks + counts.buses; i++) view.trucks.push(newTruck(w, tiles[Math.floor(Math.random() * tiles.length)], i < counts.trucks ? TRUCK : 4));
    const travelled = view.trucks.map(() => 0);
    let close = 0, samples = 0, frame = 0, last = view.trucks.map((k) => [k.x, k.y]);
    drive(view, 60, () => {
      view.trucks.forEach((k, i) => { travelled[i] += Math.hypot(k.x - last[i][0], k.y - last[i][1]); });
      last = view.trucks.map((k) => [k.x, k.y]);
      if (frame++ % 60) return;
      samples++;
      const ks = view.trucks;
      for (let i = 0; i < ks.length; i++) {
        for (let j = i + 1; j < ks.length; j++) {
          if (ks[i].heading === ks[j].heading && Math.hypot(ks[i].x - ks[j].x, ks[i].y - ks[j].y) < 4) close++;
        }
      }
    });
    assert.equal(view.trucks.length, 144);
    assert.ok(Math.min(...travelled) > 0.5 * 24 * 60, `the slowest covers ${Math.min(...travelled).toFixed(0)} of 1440 world units`);
    assert.ok(close / samples < 1, `${(close / samples).toFixed(2)} pairs a second drive through one another`);
  });
});
