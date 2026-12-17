import assert from "node:assert/strict";
import { test } from "node:test";
import { aircraftMethods, approachGeometry, flyArrival, glideHeight, inboundStart, newArrival, sequencePath, toTouchdown } from "../assets/js/vehicles/aircraft.js";

/* A screen at scale 2 with the map's origin at the canvas's corner. */
const view = { scale: 2, canvas: { width: 4000, height: 4000 }, originAt: () => [0, 0] };
const plane = { type: 0, dir: 2 };

/* Where the plane's sprite goes, in canvas pixels, at world (x, 500, 100). */
function leftAt(x, fine) {
  return aircraftMethods.aircraftSprite.call(view, null, plane, x, 500, 100, fine)[5];
}

test("a plane moves a canvas pixel at a time, not a sprite pixel", () => {
  const steps = new Set();
  for (let x = 100; x < 110; x += 0.25) steps.add(leftAt(x, true) - leftAt(x + 0.25, true));
  assert.deepEqual([...steps].sort(), [1], "a quarter world unit is half a sprite pixel, one canvas pixel");
});

test("a shadow stays on whole sprite pixels, as the ground's layer has them", () => {
  for (let x = 100; x < 110; x += 0.25) assert.equal(leftAt(x, false) % 2, 0);
});

/* An airport with its north corner at (1000, 2000) and its ground at 24:
 * touchdown at (1089, 2087), the runway towards -x. */
const geo = approachGeometry([1000, 2000, 24]);
const DT = 1 / 60;

/* Fly `planes` together as updateAircraft() does, calling watch(t) each
 * frame, until all are in the hangar; fails past `limit` seconds. */
function fly(planes, watch, limit = 180) {
  let all = planes.slice(), t = 0;
  while (all.length) {
    const before = all;
    all = all.filter((a) => {
      const on = flyArrival(a, DT, before);
      if (!on) assert.equal(a.z, 24, "goes only from the ground, into the hangar");
      return on;
    });
    t += DT;
    if (watch) watch(t);
    assert.ok(t < limit, "all land within the limit");
  }
  return t;
}

test("an arrival flies in level and straight at cruising speed, then comes down without climbing", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200, 1);
  const start = [a.x, a.y], heading = a.heading;
  let z = a.z, wasInbound = true;
  fly([a], () => {
    if (a.phase === "inbound") {
      assert.equal(a.z, 200);
      assert.equal(a.heading, heading);
      const off = (a.x - start[0]) * Math.sin(heading) - (a.y - start[1]) * Math.cos(heading);
      assert.ok(Math.abs(off) < 1e-6, "on a straight line, as its contrail is drawn");
    } else {
      assert.ok(a.z <= z + 1e-9, "never climbs");
      if (wasInbound) assert.ok(a.z < 200, "starts down as soon as it reaches the arc");
      wasInbound = false;
    }
    z = a.z;
  });
});

test("an arrival lines up with the runway and touches down at its far end", () => {
  for (const [x, y, side] of [[1600, 1600, -1], [1600, 2600, 1], [700, 2300, 1], [1200, 1700, -1]]) {
    const a = newArrival(geo, 0, x, y, 200, side);
    let locked = null, touchdown = null;
    fly([a], () => {
      if (a.phase === "merge" && a.x - geo.tx <= 48 && !locked) locked = Math.abs(a.y - geo.ty);
      if (a.phase === "landed" && !touchdown) touchdown = [a.x, a.y, a.z];
    });
    assert.ok(locked < 3, `from (${x}, ${y}): ${locked} off the centreline on short final`);
    assert.ok(Math.abs(touchdown[1] - geo.ty) < 1e-9 && touchdown[0] <= geo.tx && touchdown[2] === 24);
  }
});

test("arrivals from both arcs merge onto final with separation", () => {
  const planes = [newArrival(geo, 0, 1600, 1600, 200, -1), newArrival(geo, 1, 1600, 2600, 200, 1),
    newArrival(geo, 2, 1700, 1500, 220, -1), newArrival(geo, 3, 1700, 2700, 220, 1)];
  const touchdowns = [];
  let minGap = Infinity;
  fly(planes, (t) => {
    const merging = planes.filter((a) => a.phase === "merge");
    for (let i = 0; i < merging.length; i++) {
      for (let j = i + 1; j < merging.length; j++) minGap = Math.min(minGap, Math.abs(toTouchdown(merging[i]) - toTouchdown(merging[j])));
    }
    planes.forEach((a, i) => { if (a.phase === "landed" && touchdowns[i] === undefined) touchdowns[i] = t; });
  });
  assert.ok(minGap > 120, `kept ${minGap} world units apart turning in`);
  const order = touchdowns.slice().sort((p, q) => p - q);
  for (let i = 1; i < order.length; i++) assert.ok(order[i] - order[i - 1] > 2.5, "one landing at a time");
});

test("every leg flown in, sequencing and turning in is on one of the eight headings", () => {
  const octant = (p, q) => {
    const h = Math.atan2(q[1] - p[1], q[0] - p[0]) / (Math.PI / 4);
    return Math.abs(h - Math.round(h)) < 1e-9;
  };
  for (const side of [-1, 1]) {
    const legs = sequencePath(geo, side);
    for (let i = 1; i < legs.length; i++) assert.ok(octant(legs[i - 1], legs[i]), "sequencing leg");
  }
  for (const [cx, cy] of [[1300, 1900], [1500, 2400], [900, 2600], [1700, 1700], [1100, 1500]]) {
    const side = cy >= geo.ty ? 1 : -1, s = inboundStart(geo, side, cx, cy, 300);
    const a = newArrival(geo, 0, s[0], s[1], 200, side);
    assert.ok(octant([s[0], s[1]], a.join), `flies in from (${cx}, ${cy}) on one of them`);
    let turnedIn = false;
    fly([a], () => {
      if (a.phase !== "merge" || turnedIn) return;
      turnedIn = true;
      assert.match(a.call.text, /^TURN (LEFT|RIGHT) DIRECT MERGE$/, "control clears it to turn in");
      const way = [a.prev].concat(a.path);
      for (let i = 2; i < way.length; i++) assert.ok(octant(way[i - 1], way[i]), "turns in on them");
      const [p, m] = way.slice(-3, -1), into = Math.atan2(m[1] - p[1], m[0] - p[0]);
      assert.ok(Math.abs(Math.atan2(Math.sin(Math.PI - into), Math.cos(Math.PI - into))) <= Math.PI / 4 + 1e-9, "joins final at 45 degrees at most");
    });
    assert.ok(turnedIn);
  }
});

test("an arrival goes around while the runway is busy, climbs away and lands on its next approach", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200, -1);
  /* A landed aircraft standing on the runway until a goes around. */
  const parked = { route: [], x: geo.tx - 40, y: geo.ty };
  a.callsign = "OTD12";
  let wentAround = null, resequenced = false, t = 0;
  while (flyArrival(a, DT, [a, parked])) {
    t += DT;
    if (a.phase === "goaround" && !wentAround) {
      wentAround = { x: a.x, z: a.z };
      assert.equal(a.call.text, "OTD12 GO AROUND", "control calls the go-around");
      parked.y = geo.ay;
    }
    if (a.phase === "goaround") assert.ok(a.z >= wentAround.z - 1e-9, "climbs away, never down");
    if (wentAround && a.phase === "arc") resequenced = true;
    assert.ok(t < 240, "lands in the end");
  }
  assert.ok(wentAround, "went around");
  assert.ok(wentAround.x - geo.tx <= 40 && wentAround.x > geo.tx, `decided ${wentAround.x - geo.tx} out`);
  assert.ok(resequenced, "back on its sequencing leg");
  assert.deepEqual([a.x, a.y], [1085, 2003], "into the hangar");
});

test("the glide meets the runway smoothly", () => {
  assert.equal(glideHeight(0), 0);
  const slope = glideHeight(1000) - glideHeight(999);
  assert.ok(Math.abs((glideHeight(48.001) - glideHeight(47.999)) / 0.002 - slope) < 1e-3, "no kink where the round-out starts");
  assert.ok(glideHeight(1) < 0.01, "flat at touchdown");
});

test("a landed aircraft brakes, taxis no faster than taxi speed and turns a Direction step at a time", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200, -1);
  let maxV = 0, dirs = [];
  fly([a], () => {
    if (!a.route) return;
    assert.equal(a.z, 24);
    if (a.route.length <= 4) maxV = Math.max(maxV, a.v);
    if (dirs[dirs.length - 1] !== a.dir) dirs.push(a.dir);
  });
  assert.ok(maxV <= 16 + 1e-9);
  for (let i = 1; i < dirs.length; i++) assert.equal(Math.min((dirs[i] - dirs[i - 1] + 8) % 8, (dirs[i - 1] - dirs[i] + 8) % 8), 1);
  assert.deepEqual([a.x, a.y], [1085, 2003], "into the hangar");
});

test("a landed aircraft comes to a full stop on the runway before it turns off", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200, -1);
  let runway = null, stopped = 0, turned = false, lastV = Infinity, braking = true;
  fly([a], () => {
    if (!a.route) return;
    if (runway === null) runway = a.dir;
    if ((a.dir !== runway || a.y !== geo.ty) && !turned) {
      turned = true;
      assert.ok(stopped >= 0.5, `stood still ${stopped} s before turning`);
    }
    if (!turned) {
      if (braking && a.v > 0) assert.ok(a.v <= lastV + 1e-9, "only slows down until it stops");
      if (a.v === 0) { braking = false; stopped += DT; }
      lastV = a.v;
    }
  });
  assert.ok(turned && !braking);
});

test("a click on the airport's ground hits it, and one beside it does not", () => {
  const map = { ...aircraftMethods, scale: 2, world: { airport: { x: 10, y: 20, level: 3 } }, originAt: () => [0, 0], nearCamera: (x, y) => [x, y] };
  /* World point (x, y) on the airport's ground, in canvas pixels. */
  const at = (x, y) => [(y - x) * 2 * 2, (x + y - 24) * 2];
  const hits = (x, y) => aircraftMethods.hitsAirport.apply(map, at(x, y));
  assert.ok(hits(160 + 48, 320 + 48), "the middle");
  assert.ok(hits(160.5, 320.5) && hits(160 + 95, 320 + 95), "the corners");
  assert.ok(!hits(159, 340) && !hits(200, 320 + 97), "beside it");
});
