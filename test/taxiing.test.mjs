import assert from "node:assert/strict";
import { test } from "node:test";
import { approachGeometry, flyArrival, lean, newArrival } from "../assets/js/vehicles/aircraft.js";
import { turnBetween, turnOf, turnOfDir } from "../assets/js/vehicles/poses.js";

const geo = approachGeometry([1000, 2000, 24]), DT = 1 / 60;
const WAYS = [["terminal 1", [1], false], ["terminal 2", [0], false], ["straight to the hangar", [0, 1], false], ["taking off again", [1], true]];

test("an aircraft on the ground is drawn rolling smoothly in curves, never sideways, near its way, wherever it goes", () => {
  for (const [name, held, departs] of WAYS) {
    const a = newArrival(geo, 0, 1600, 1600, 200), all = [a, ...held.map((gate) => ({ gate, route: [] }))];
    a.departs = departs;
    let last = null, faced = false, ended = false;
    for (let t = 0; t < 300; t += DT) {
      const from = [a.x, a.y, a.z], on = flyArrival(a, DT, all);
      lean(a, from, DT);
      if (!on || (last && !a.route)) { ended = true; break; }
      if (!a.route) continue;
      const now = { x: a.x + a.off[0], y: a.y + a.off[1], facing: a.facing, spin: 0, speed: null };
      assert.ok(Math.hypot(...a.off) < 6, `${name}: ${Math.hypot(...a.off).toFixed(1)} off its way at ${a.x - geo.ax}, ${a.y - geo.ay}`);
      if (last) {
        const dx = now.x - last.x, dy = now.y - last.y, moved = Math.hypot(dx, dy);
        now.spin = turnBetween(last.facing, now.facing) / DT;
        assert.ok(Math.abs(now.spin) < 2.6, `turning ${now.spin} a second`);
        assert.ok(Math.abs(now.spin - last.spin) <= 12 * DT + 1e-6, "no jerk");
        assert.ok(moved < 1, "no jump");
        now.speed = moved / DT;
        if (last.speed !== null) assert.ok(Math.abs(now.speed - last.speed) < 0.7, `${name}: from ${last.speed.toFixed(1)} to ${now.speed.toFixed(1)} at once`);
        if (moved > 0.01) assert.ok(Math.abs(turnBetween(turnOf([dx, dy]), now.facing)) < 0.1, "the way its nose points");
      }
      last = now;
      if (a.face !== undefined && a.hold > 0 && a.hold < 0.1) {
        faced = true;
        assert.ok(Math.abs(turnBetween(a.facing, turnOfDir(a.face))) < 0.06, "round before it goes on");
      }
    }
    assert.ok(ended, name);
    if (held.length < 2) assert.ok(faced, name);
  }
});
