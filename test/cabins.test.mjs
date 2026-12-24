import assert from "node:assert/strict";
import { test } from "node:test";
import { aircraftMethods, cabinLit, flyArrival, landingRoute, newArrival, approachGeometry } from "../assets/js/vehicles/aircraft.js";
import { cabinWindows } from "../assets/js/vehicles/cabins.js";
import { setNight } from "../assets/js/page/settings.js";
import { trainMethods } from "../assets/js/vehicles/trains.js";

const E = 2, SE = 3, S = 4, GREEN = [84, 132, 20], DARK = [32, 32, 32], GREY = [64, 64, 64];

/* A sheet of one w by h cell of `fill`, with `pixels` [x, y, colour] on it. */
function sheet(w, h, fill, pixels) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...fill, 255], i * 4);
  pixels.forEach(([x, y, c]) => { data.set(c, (y * w + x) * 4); });
  return { data, width: w };
}
const row = (n, x, y, dx, dy, c) => Array.from({ length: n }, (_, k) => [x + k * dx, y + k * dy, c]);

test("the windows are the rows of dark dots along the fuselage", () => {
  const across = row(6, 3, 4, 2, 0, DARK), down = row(6, 3, 2, 2, 1, DARK);
  const places = (list) => list.map((p) => p.slice(0, 2));
  assert.deepEqual(cabinWindows(sheet(20, 10, GREEN, across), 0, 0, 20, 10, 1, E), places(across));
  assert.deepEqual(cabinWindows(sheet(20, 10, GREEN, down), 0, 0, 20, 10, 1, SE), places(down));
  assert.deepEqual(cabinWindows(sheet(20, 10, GREEN, across), 0, 0, 20, 10, 1, S), [], "none from ahead");
  assert.deepEqual(cabinWindows(sheet(20, 10, GREY, across), 0, 0, 20, 10, 1, E), [], "nor the shading of the grey belly");
  assert.deepEqual(cabinWindows(sheet(20, 10, GREEN, across.slice(0, 3)), 0, 0, 20, 10, 1, E), [], "nor a few odd dots");
});

/* Fly one aircraft in, down, to the terminal and out again, noting where
 * its cabin lights are on. */
test("the cabin lights go off to land and to take off, and are on in between", () => {
  const geo = approachGeometry([400, 400, 8], null);
  const a = Object.assign(newArrival(geo, 1, geo.ax + 600, geo.ay + 100, 200, 1, null), { departs: true });
  const other = { gate: 1, route: [] }, seen = [], steps = 60 * 600; // only terminal 1 is free, whence it departs
  let last = null;
  for (let i = 0; i < steps && flyArrival(a, 1 / 60, [a, other]); i++) {
    const rolling = a.route && a.route[0]?.takeoff;
    const place = a.phase === "climb" ? (a.z - geo.ground < 60 ? "climbing" : a.z - geo.ground > 90 ? "away" : null)
      : a.phase === "merge" ? "final" : a.phase === "arc" || a.phase === "inbound" ? "arriving"
      : a.route && a.hold > 0 && a.v === 0 && a.gate !== null && a.gate !== undefined ? "stand" : rolling ? "takeoff"
      : a.route && a.x > geo.ax + 40 && a.route[0].node === landingRoute(geo, 0)[0].node ? "touchdown" : null;
    if (!place) continue;
    const key = `${place} ${cabinLit(a) ? "on" : "off"}`;
    if (key !== last) seen.push(last = key);
  }
  assert.deepEqual([...new Set(seen)], ["arriving on", "final off", "touchdown off", "stand on", "takeoff off", "climbing off", "away on"]);
});

test("at night before the trains' sprites are in, no windows are drawn", () => {
  setNight(true);
  assert.deepEqual(trainMethods.trainWindows.call({ trains: [] }), []);
  setNight(false);
});

test("a cabin's windows are drawn as one sprite over the aircraft's, at night only", () => {
  const cabins = {}, a = { type: 1, dir: 2, z: 1000, ground: 8, phase: "inbound" };
  const view = Object.assign(Object.create(aircraftMethods), { planes: {}, planePixels: {}, planeTips: [[], [[], [], []]], cabins, aircraft: [a], aircraftSprite: () => [view.planes, 1, 2, 3, 4, 5, 6, 7, 8] });
  setNight(true);
  const lit = view.aircraftLights(true);
  assert.equal(lit.length, 1);
  assert.deepEqual([...lit[0]], [cabins, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(lit[0].glow, true);
  setNight(false);
  assert.deepEqual(view.aircraftLights(true), []);
});
