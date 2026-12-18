import assert from "node:assert/strict";
import { test } from "node:test";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";
import { trainMethods } from "../assets/js/vehicles/trains.js";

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
  const view = Object.assign(Object.create(trainMethods), { world: new World(seed, TOWN_DATA), updateMode() {} });
  view.attachTrains(null);
  return view;
}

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
  for (let f = 0; f < 60 * 120 && departures < 3; f++) {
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
