import assert from "node:assert/strict";
import { test } from "node:test";
import { aircraftMethods, cabinLit, flyArrival, landingRoute, newArrival, approachGeometry } from "../assets/js/vehicles/aircraft.js";
import { WINDOWS, poseOf } from "../assets/js/vehicles/poses.js";
import { picturedPose } from "../assets/js/render/model.js";
import { setNight } from "../assets/js/page/settings.js";
import { trainMethods } from "../assets/js/vehicles/trains.js";

test("only the windows of a carriage, a ferry and a jet show when they are lit, warm, and only where they are not hidden", () => {
  for (const [kind, type] of [["train", 2], ["ship", 2], ["aircraft", 1]]) {
    const across = picturedPose(poseOf(kind, type, 0, { part: WINDOWS })), body = picturedPose(poseOf(kind, type, 0));
    let lit = 0, solid = 0;
    for (let i = 0; i < across.data.length; i += 4) {
      if (body.data[i + 3]) solid++;
      if (!across.data[i + 3]) continue;
      lit++;
      assert.ok(body.data[i + 3], `${kind}: on it`);
      assert.ok(across.data[i] > across.data[i + 2], `${kind}: warm`);
    }
    assert.ok(lit > 5 && lit < solid / 2, `${kind}: ${lit} of ${solid} pixels lit`);
  }
  const ahead = picturedPose(poseOf("aircraft", 1, -Math.PI / 2, { part: WINDOWS }));
  let shown = 0;
  for (let i = 3; i < ahead.data.length; i += 4) if (ahead.data[i]) shown++;
  assert.ok(shown <= 4, `hardly any from ahead: ${shown}`);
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

test("at night before there are trains, no windows are drawn", () => {
  setNight(true);
  assert.deepEqual(trainMethods.trainWindows.call({ trains: [] }), []);
  setNight(false);
});

test("a cabin's windows are drawn as one sprite over the aircraft's, at night only", () => {
  const a = { type: 1, dir: 2, x: 0, y: 0, z: 1000, ground: 8, phase: "inbound" };
  const view = Object.assign(Object.create(aircraftMethods), { scale: 1, canvas: { width: 2000, height: 2000 }, originAt: () => [500, 1500], aircraft: [a], wingtipLights: () => [] });
  setNight(true);
  const lit = view.aircraftLights(true), body = view.aircraftSprites()[0];
  assert.equal(lit.length, 1);
  assert.deepEqual(lit[0].slice(), body.slice(), "where it is");
  assert.deepEqual(lit[0].pose, { ...body.pose, part: WINDOWS });
  assert.equal(lit[0].glow, true);
  setNight(false);
  assert.deepEqual(view.aircraftLights(true), []);
});
