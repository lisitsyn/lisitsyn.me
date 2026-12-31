import assert from "node:assert/strict";
import { test } from "node:test";
import { picturedPose } from "../assets/js/render/posepictures.js";
import { wayOf } from "../assets/js/vehicles/poses.js";
import { trainMethods } from "../assets/js/vehicles/trains.js";
import { PLACING, worldOf } from "./helpers.mjs";

const ENGINES = [0, 1];

/* The point distance d along route (as routeOf() in trains.js). */
function pointAt(route, d) {
  const a = route.along, p = route.points;
  let i = 1;
  while (i < a.length - 1 && a[i] < d) i++;
  const f = a[i] > a[i - 1] ? (d - a[i - 1]) / (a[i] - a[i - 1]) : 0;
  return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f];
}

/* Trains on a generated map, run without drawing them. */
function railway(seed) {
  const view = Object.assign(Object.create(trainMethods), { world: worldOf(seed), updateMode() {} });
  view.attachTrains();
  return view;
}

test("each train stands on its platform, its last car short of the buffers", () => {
  for (const seed of [0, 1, 2]) {
    const { world: w, trains } = railway(seed);
    assert.ok(trains.length >= 2, `seed ${seed}: ${trains.length} trains`);
    for (const train of trains) {
      assert.equal(train.cars.length, 7, "seven vehicles");
      const platform = new Set(w.railStations[train.station].tiles.map(([x, y]) => x + y * w.size));
      for (const c of train.cars) assert.ok(platform.has(Math.floor(c.x / 16) + Math.floor(c.y / 16) * w.size), `seed ${seed}: car on the platform`);
    }
  }
});

test("trains always run with their engine leading, turning round at each terminus", () => {
  let checked = 0, trips = 0;
  for (const seed of [1, 2, 3, 4, 5]) {
    const view = railway(seed);
    if (!view.trains.length) continue;
    const before = new Map(view.trains.map((t) => [t, t.moving]));
    for (let f = 0; f < 60 * 120; f++) {
      view.updateTrains(1 / 60);
      for (const train of view.trains) {
        assert.ok(ENGINES.includes(train.cars[0].type), "the engine is first");
        if (train.moving) {
          /* At the train's leading point on its route. */
          const p = pointAt(train.trip.route, train.head), e = train.cars[0];
          assert.ok(Math.hypot(e.x - p[0], e.y - p[1]) < 1e-6, "the engine leads");
          checked++;
        }
        if (before.get(train) && !train.moving) trips++;
        before.set(train, train.moving);
      }
    }
  }
  assert.ok(checked > 1000 && trips > 5, `${trips} trips done`);
});

test("a train turning round leaves from where it stopped, its cars closed up to the buffers", () => {
  const view = railway(3);
  const train = view.trains.find((t) => t.trip);
  let departures = 0;
  for (let f = 0; f < 60 * 300 && departures < 3; f++) {
    const was = train.moving, at = train.cars.map((c) => [c.x, c.y]);
    view.updateTrains(1 / 60);
    if (!was && train.moving) {
      departures++;
      /* The first frame of a trip: every car only a frame's move from where it waited. */
      train.cars.forEach((c, i) => assert.ok(Math.hypot(c.x - at[i][0], c.y - at[i][1]) < 1, `car ${i} does not jump as it leaves`));
    }
  }
  assert.ok(departures >= 2, `${departures} departures`);
});

test("the engine sits as low on the track as the cars behind it, whichever way they go", () => {
  const view = Object.assign(Object.create(trainMethods), { ...PLACING, scale: 1, canvas: { width: 1000, height: 1000 }, originAt: () => [500, 500], world: { pixelZ: () => 0 } });
  const bottom = (type, turn) => {
    const e = view.carSprite({ type, x: 0, y: 0, way: wayOf(turn) }), pic = picturedPose(e.pose);
    let low = 0;
    for (let i = 3; i < pic.data.length; i += 4) if (pic.data[i]) low = Math.floor(i / 4 / pic.width);
    return e[6] + low;
  };
  for (let i = 0; i < 32; i++) {
    const turn = i * Math.PI / 16, car = bottom(2, turn);
    for (const engine of [0, 1]) assert.ok(Math.abs(bottom(engine, turn) - car) <= 1, `engine ${engine}, turn ${i}: ${bottom(engine, turn)}, the car ${car}`);
  }
});
