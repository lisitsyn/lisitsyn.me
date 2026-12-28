import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUP_LENGTH } from "../assets/js/vehicles/cyclists.js";
import { CYCLISTS, lanePoint, roadVehicleCounts, truckMethods } from "../assets/js/vehicles/trucks.js";
import { roadUsers, seedRandom, worldOf } from "./helpers.mjs";

const FRAME = 1 / 60;
const TRUCK = 1;
const SW = 1, NE = 3;

seedRandom(7919);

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

/* Straight along x on row 50 up to x = 20, where it turns onto column 20. */
const NW = 0, SE = 2;
const cornerRoad = {
  size: 1000,
  roadExits: (x, y) => (y === 50 && x < 20 ? [SW, NE] : x === 20 && y === 50 ? [NE, SE] : x === 20 && y > 50 ? [NW, SE] : []),
};

/* The truck's speed each frame, in world units a second, with the tile it is on. */
function speeds(truck, seconds) {
  const view = { world: cornerRoad, trucks: [truck] }, out = [];
  let last = [truck.x, truck.y];
  drive(view, seconds, () => {
    out.push({ v: Math.hypot(truck.x - last[0], truck.y - last[1]) / FRAME, tx: truck.tx, ty: truck.ty });
    last = [truck.x, truck.y];
  });
  return out;
}

test("a truck speeds up on a long straight and slows down before the turn", () => {
  const run = speeds(vehicleOn(TRUCK, 5, SW), 10);
  const straight = run.filter((s) => s.ty === 50 && s.tx < 20), turn = run.find((s) => s.tx === 20 && s.ty === 50);
  const top = Math.max(...straight.map((s) => s.v));
  assert.ok(top > 1.4 * 24, `top speed ${top.toFixed(1)} on the straight`);
  assert.ok(turn.v < 0.7 * 24, `${turn.v.toFixed(1)} entering the turn`);
  const lastTiles = straight.filter((s) => s.tx >= 17).map((s) => s.v);
  assert.ok(lastTiles.every((v, i) => i === 0 || v <= lastTiles[i - 1] + 1e-9), "it never speeds up over the last three tiles");
  assert.ok(lastTiles[0] > 1.4 * 24, "it holds its top speed until three tiles before the turn");
});

test("a truck with a turn two tiles ahead does not speed up", () => {
  const run = speeds(vehicleOn(TRUCK, 18, SW), 1).filter((s) => s.tx < 20);
  assert.ok(Math.max(...run.map((s) => s.v)) <= 24 + 1e-9);
});

test("a truck speeds up again after the turn, and no speed changes by a jolt", () => {
  const run = speeds(vehicleOn(TRUCK, 15, SW), 8);
  assert.ok(run.some((s) => s.ty > 55 && s.v > 1.4 * 24), "it is back up to speed on the long road after the turn");
  for (let i = 1; i < run.length; i++) {
    assert.ok(Math.abs(run[i].v - run[i - 1].v) < 2 * 24 * FRAME + 1e-6, `speed jumps from ${run[i - 1].v.toFixed(2)} to ${run[i].v.toFixed(2)} at frame ${i}`);
  }
});

test("the longer a map's roads, the more vehicles, up to 96 trucks, 48 buses and as many cars", () => {
  for (const [tiles, trucks, buses] of [[48, 16, 8], [120, 40, 20], [240, 80, 40], [395, 96, 48], [923, 96, 48]]) {
    assert.deepEqual(roadVehicleCounts(tiles), { trucks, buses, cars: buses }, `${tiles} road tiles`);
  }
});

test("a truck that catches up with slower cyclists queues behind them", () => {
  const cyclists = vehicleOn(CYCLISTS, 12, SW), truck = vehicleOn(TRUCK, 10, SW);
  const view = { world: straightRoad, trucks: [cyclists, truck] };
  let closest = Infinity;
  /* From the last one's back wheel to the truck's middle. */
  const behind = () => cyclists.x - GROUP_LENGTH - truck.x;
  drive(view, 30, () => { closest = Math.min(closest, behind()); });
  assert.ok(closest > 3, `closest ${closest.toFixed(2)} world units behind`);
  assert.ok(behind() < 12, `it keeps up with them: ${behind().toFixed(2)}`);
});

test("trucks heading at each other on the same road pass without stopping", () => {
  const east = vehicleOn(TRUCK, 10, SW), west = vehicleOn(TRUCK, 14, NE);
  const view = { world: straightRoad, trucks: [east, west] };
  drive(view, 5);
  assert.ok(east.x - west.x > 100, "each is far past the other");
});

test("at four times the traffic on a real map, every vehicle keeps moving and few drive through another", () => {
  const w = worldOf(3), view = { world: w, trucks: roadUsers(w) };
  const travelled = view.trucks.map(() => 0), driving = view.trucks.map(() => 0);
  let close = 0, samples = 0, frame = 0, last = view.trucks.map((k) => [k.x, k.y]);
  drive(view, 60, () => {
    view.trucks.forEach((k, i) => { travelled[i] += Math.hypot(k.x - last[i][0], k.y - last[i][1]); if (!k.park && !(k.halt > 0 && k.speed < 1)) driving[i] += FRAME; });
    last = view.trucks.map((k) => [k.x, k.y]);
    if (frame++ % 60) return;
    samples++;
    const ks = view.trucks;
    for (let i = 0; i < ks.length; i++) {
      for (let j = i + 1; j < ks.length; j++) {
        if (!ks[i].park && !ks[j].park && ks[i].heading === ks[j].heading && Math.hypot(ks[i].x - ks[j].x, ks[i].y - ks[j].y) < 4) close++;
      }
    }
  });
  assert.equal(view.trucks.length, 192);
  /* But for its time in stations and at bus stops. */
  const pace = Math.min(...travelled.map((d, i) => d / driving[i] / 24));
  assert.ok(pace > 0.4, `the slowest drives at ${pace.toFixed(2)} of its own speed`);
  assert.ok(close / samples < 1, `${(close / samples).toFixed(2)} pairs a second drive through one another`);
});
