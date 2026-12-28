import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { directionOf } from "../assets/js/vehicles/helicopter.js";
import { DIR_DELTA } from "../assets/js/world/map.js";
import { makeRandom } from "../assets/js/world/random.js";
import { poseOf } from "../assets/js/vehicles/poses.js";
import { AIRCRAFT_VIEW_BOXES, aircraftMethods, approachGeometry, crossesHold, dissolveAt, dissolvePoints, flyArrival, glideHeight, flyLanding, holdExit, holdTrack, holdingFix, takeoffClear, inboundStart, landingRoute, likelyClear, newArrival, runwayLeft, sequencePath, toTouchdown, turnInLanes } from "../assets/js/vehicles/aircraft.js";

/* The same random numbers every run, so every test flies the same. */
let realRandom;
beforeEach(() => {
  const rnd = makeRandom(4242);
  realRandom = Math.random;
  Math.random = () => rnd.next() / 4294967296;
});
afterEach(() => {
  Math.random = realRandom;
});

/* A screen at scale 2 with the map's origin at the canvas's corner. */
const view = { scale: 2, canvas: { width: 4000, height: 4000 }, originAt: () => [0, 0] };
const plane = { type: 0, dir: 2 };

/* Where the plane's sprite goes, in canvas pixels, at world (x, 500, 100). */
function leftAt(x, fine) {
  return aircraftMethods.aircraftSprite.call(view, plane, x, 500, 100, fine)[5];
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
  /* These go to the hangar, unless a test says otherwise. */
  for (const a of planes) if (a.departs === undefined) a.departs = false;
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
  a.departs = false;
  /* A landed aircraft standing on the runway until a goes around. */
  const parked = { geo, route: [{ x: geo.ax + 20, y: geo.ay + 87, v: 0, node: 15 }], x: geo.tx - 40, y: geo.ty, v: 0 };
  a.callsign = "OTD12";
  let wentAround = null, resequenced = false, t = 0;
  while (flyArrival(a, DT, [a, parked])) {
    t += DT;
    if (a.phase === "goaround" && !wentAround) {
      wentAround = { x: a.x, z: a.z };
      assert.equal(a.call.text, "OTD12 GO AROUND, CLIMB 4000", "control calls the go-around");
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

test("a landed aircraft rolls off the runway without stopping, slowing as it goes, and never sideways", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200, -1);
  let lastV = Infinity, offAt = null, slowest = Infinity;
  fly([a], () => {
    if (!a.route || offAt) return;
    if (a.y < geo.ay + 80) { offAt = a.v; return; }
    assert.ok(a.v > 0, "never stops on the runway");
    assert.ok(a.v <= lastV + 1e-9, "only slows down on it");
    slowest = Math.min(slowest, a.v);
    lastV = a.v;
  });
  assert.ok(offAt > 0 && slowest >= 10, `off the runway at ${offAt && offAt.toFixed(1)}, never below ${slowest.toFixed(1)}`);
});

test("a landed aircraft parks at a terminal's stand facing it, stands a while, then taxis into the hangar", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200, -1);
  let parked = 0, stand = null, gateWhileParked = null;
  fly([a], () => {
    if (!a.route || a.v !== 0 || a.hold <= 0 || a.face === undefined) return;
    parked += DT;
    stand = [a.x - geo.ax, a.y - geo.ay, a.face];
    gateWhileParked = a.gate;
  });
  const stands = [[26, 41, 5], [56, 22, 3]];
  assert.ok(stands.some((s) => s.join() === stand.join()), `at a stand: ${stand}`);
  assert.equal(stands.findIndex((s) => s.join() === stand.join()), gateWhileParked, "holding that terminal");
  assert.ok(parked >= 8 - 0.1 && parked <= 14 + 0.1, `stood ${parked} s`);
  assert.equal(a.gate, null, "the terminal free again");
  assert.deepEqual([a.x, a.y], [1085, 2003], "into the hangar");
});

test("one aircraft to a terminal: it takes a free one, never the north corner's, and with both taken taxis straight to the hangar", () => {
  /* Land b among aircraft holding terminals `held`; its route. */
  const land = (held) => {
    const b = newArrival(geo, 0, 1600, 1600, 200, 1), planes = [b, ...held.map((gate) => ({ gate, route: [] }))];
    while (!b.route) flyArrival(b, DT, planes);
    return b;
  };
  for (let n = 0; n < 20; n++) assert.equal(land([1]).gate, 0, "the only free terminal");
  for (let n = 0; n < 20; n++) assert.ok(land([]).gate !== 2, "never the one in the north corner");
  const b = land([0, 1]);
  assert.equal(b.gate, undefined, "none free");
  /* Where it goes, rounded; holding short 20 units before the taxiway (6) on the way from the centre. */
  const way = (route) => route.map((p) => [Math.round(p.x - geo.ax), Math.round(p.y - geo.ay)]);
  const off = [[30, 87], [27, 84], [27, 80], [36, 71], [44, 63]];
  assert.deepEqual(way(b.route), [...off, [66, 41], [80, 27], [85, 22], [85, 3]], "straight to the hangar");
  assert.deepEqual(way(landingRoute(geo, 1)), [...off, [66, 41], [80, 27], [75, 22], [56, 22], [75, 22], [80, 27], [85, 22], [85, 3]], "by terminal 2's taxiway");
  assert.deepEqual(way(landingRoute(geo, 0)), [...off, [44, 59], [26, 41], [44, 59], [44, 63], [66, 41], [80, 27], [85, 22], [85, 3]], "by terminal 1");
});

test("on the ground an aircraft only ever moves the way it faces, by any terminal or none, to the hangar or the runway", () => {
  const facing = (dir) => Math.atan2(DIR_DELTA[dir][1], DIR_DELTA[dir][0]);
  const cases = [[[1], false], [[0], false], [[0, 1], false], [[1], true]];
  for (const [held, departs] of cases) {
    const a = newArrival(geo, 0, 1600, 1600, 200, 1), planes = [a, ...held.map((gate) => ({ gate, route: [] }))];
    a.departs = departs;
    let x = a.x, y = a.y, t = 0, gate, worst = 0, where = "", toward = null;
    while (flyArrival(a, DT, planes) && a.phase !== "climb") {
      /* A frame that passes a corner moves partly each way. */
      const corner = !a.route || a.route[0] !== toward;
      toward = a.route ? a.route[0] : null;
      if (a.gate !== undefined && a.gate !== null) gate = a.gate;
      const moved = Math.hypot(a.x - x, a.y - y);
      if (!corner && moved > 1e-6) {
        const off = Math.abs(Math.atan2(Math.sin(Math.atan2(a.y - y, a.x - x) - facing(a.dir)), Math.cos(Math.atan2(a.y - y, a.x - x) - facing(a.dir)))) * 180 / Math.PI;
        if (off > worst) { worst = off; where = `${(a.x - geo.ax).toFixed(1)},${(a.y - geo.ay).toFixed(1)} facing ${a.dir}`; }
      }
      x = a.x;
      y = a.y;
      t += DT;
      assert.ok(t < 240, "there in time");
    }
    assert.ok(worst < 0.5, `${departs ? "departing" : "to the hangar"} with ${held} held: ${worst.toFixed(1)} degrees sideways at ${where}`);
    assert.equal(gate, [0, 1].find((k) => !held.includes(k)), "by the free terminal");
  }
});

test("taxiing aircraft keep apart, never stand in each other's way for long, and all reach the hangar", () => {
  /* Busy traffic: an arrival every 8 s, up to 4 at once, for 20 minutes. */
  let all = [], t = 0, next = 0, landed = 0, minGap = Infinity;
  const waiting = new Map();
  while (t < 1200 || all.length) {
    if (t < 1200 && t >= next && all.length < 4) {
      all.push(newArrival(geo, 0, 1600, 1600, 200, all.length % 2 ? 1 : -1));
      next = t + 8;
    }
    const before = all;
    all = all.filter((a) => {
      const on = flyArrival(a, DT, before);
      if (!on) landed++;
      return on;
    });
    /* On the ground and out of the hangar's tile. */
    const ground = all.filter((a) => a.route && !(a.y < geo.ay + 16 && a.x >= geo.ax + 80));
    for (let i = 0; i < ground.length; i++) {
      for (let j = i + 1; j < ground.length; j++) minGap = Math.min(minGap, Math.hypot(ground[i].x - ground[j].x, ground[i].y - ground[j].y));
    }
    for (const a of ground) {
      const stuck = a.v === 0 && !(a.hold > 0) ? (waiting.get(a) || 0) + DT : 0;
      waiting.set(a, stuck);
      assert.ok(stuck < 40, `waited ${stuck} s to go on at ${a.x - geo.ax},${a.y - geo.ay}`);
    }
    t += DT;
    assert.ok(t < 1500, "all in the hangar in the end");
  }
  assert.ok(landed > 60, `${landed} landed`);
  assert.ok(minGap >= 10, `taxiing ${minGap.toFixed(1)} apart at closest`);
});

test("aircraft land first come, first served, and one that goes around joins the back of the queue", () => {
  /* Arrivals from both sides at different distances, every 8 s, up to 4 at once, for an hour. */
  let all = [], t = 0, next = 0, n = 0, wentAround = 0;
  const landed = [], places = [];
  const stuck = { geo, route: [{ x: geo.ax + 20, y: geo.ay + 87, v: 0, node: 15 }], x: geo.tx - 60, y: geo.ty, v: 0 };
  while (t < 3600) {
    if (t >= next && all.length < 4) {
      all.push(newArrival(geo, 0, 1400 + (n * 137) % 400, 1300 + (n * 251) % 600, 200, n % 3 ? 1 : -1));
      n++;
      next = t + 8;
    }
    /* For a while, one stuck on the runway, so some go around. */
    const before = t > 600 && t < 660 ? all.concat([stuck]) : all;
    all = all.filter((a) => {
      const was = a.phase, onGround = !!a.route;
      const on = flyArrival(a, DT, before);
      if (a.phase === "goaround" && was !== "goaround") {
        wentAround++;
        assert.ok(all.every((b) => b === a || b.place < a.place), "to the back of the queue");
      }
      if (!onGround && a.route) {
        landed.push(a);
        places.push(a.place);
      }
      return on;
    });
    t += DT;
  }
  assert.ok(landed.length > 150, `${landed.length} landed`);
  for (let i = 1; i < places.length; i++) assert.ok(places[i] > places[i - 1], `landed in queue order: ${places.slice(Math.max(0, i - 3), i + 2)}`);
  assert.ok(wentAround > 0, "some went around, and were queued again");
});

test("an aircraft going into the hangar breaks up into its pixels, which fly apart and go out within a second", () => {
  /* A 6 by 4 cell at (2, 1) of an 8 by 6 sheet, opaque but for its corners. */
  const width = 8, data = new Uint8Array(width * 6 * 4);
  const opaque = [];
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 6; x++) {
      if ((x === 0 || x === 5) && (y === 0 || y === 3)) continue;
      data[((1 + y) * width + 2 + x) * 4 + 3] = 255;
      opaque.push([x, y]);
    }
  }
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points = dissolvePoints({ data, width }, 2, 1, 6, 4, random);
  assert.deepEqual(points.map((p) => [p.x, p.y]), opaque, "one point for each opaque pixel, where it was");
  for (const p of points) {
    assert.deepEqual(dissolveAt(p, 0), [p.x, p.y], "set off from its pixel");
    const later = dissolveAt(p, Math.min(0.29, p.life - 0.01));
    const out = Math.hypot(later[0] - 2.5, later[1] - 1.5 + 4) >= Math.hypot(p.x - 2.5, p.y - 1.5 + 4) - 1;
    assert.ok(out, `flies away from the middle and up: ${[p.x, p.y]} to ${later}`);
    assert.equal(dissolveAt(p, 1.1), null, "gone within 1.1 s");
  }
  const goneAt = points.map((p) => p.life).sort((a, b) => a - b);
  assert.ok(goneAt[goneAt.length - 1] - goneAt[0] > 0.3, "they go out one by one, not all at once");
});

test("an aircraft vanishes at the hangar's door into points, which go out soon after", () => {
  const view = {
    ...aircraftMethods, skyTime: 0, contrails: [], scale: 1, canvas: { width: 9000, height: 9000 }, originAt: () => [4000, 0], passCall() {},
  };
  view.aircraft = [newArrival(geo, 0, 1600, 1600, 200, -1)];
  const a = view.aircraft[0];
  a.departs = false;
  let t = 0, goneAt = null;
  while (view.aircraft.length) {
    view.updateAircraft(DT);
    t += DT;
    if (a.gone && goneAt === null) {
      goneAt = [a.x - geo.ax, a.y - geo.ay];
      assert.equal(view.dissolves.length, 1, "its points set off");
      const drawn = view.landingSprites();
      assert.ok(drawn.length > 200, `only its points drawn, not the aircraft: ${drawn.length}`);
      assert.ok(drawn.every((v) => v.e.pose && v.e.pixel), "each a pixel of it");
      assert.ok(drawn.every((v) => v.over && v.e[3] === 1 && v.e[4] === 1), "a pixel each, over the hangar");
    }
    assert.ok(t < 300);
  }
  assert.ok(goneAt && goneAt[1] < 24 && goneAt[1] > 14, `at the door: ${goneAt}`);
  for (let i = 0; i < 70; i++) view.updateAircraft(DT);
  assert.equal(view.dissolves.length, 0, "all gone in the end");
});

test("at its leg's end an arrival turns in rather than circle when the runway will likely be clear by then", () => {
  const a = { geo, place: 5 };
  /* Landed, rolling off the runway onto the taxiway, nothing in its way. */
  const off = { geo, place: 4, route: [{ x: geo.ax + 36, y: geo.ay + 71, v: 16, node: 17 }], x: geo.ax + 22, y: geo.ay + 85, v: 10, at: null, next: 17, dir: 6, left: { node: 15, x: geo.ax + 20, y: geo.ay + 87 } };
  assert.ok(likelyClear(a, 250, [a, off]), "250 out, 4.5 s to decide: the one turning off is long gone");
  assert.ok(!likelyClear(a, 50, [a, off]), "too close to be sure");
  /* Just touched down, braking to the runway's end, its way off taken by another aircraft. */
  const braking = { geo, place: 4, route: [{ x: geo.ax + 20, y: geo.ay + 87, v: 0, node: 15 }, { x: geo.ax + 36, y: geo.ay + 71, v: 16, node: 17 }], x: geo.tx, y: geo.ty, v: 40, dir: 1 };
  const stuck = { route: [{ x: geo.ax + 44, y: geo.ay + 63, v: 16, node: 7 }], at: 17, next: null, v: 0, x: geo.ax + 36, y: geo.ay + 71, dir: 7 };
  assert.ok(likelyClear(a, 450, [a, braking]), "braking, the way off free: clear in about 6 s");
  assert.equal(runwayLeft(braking, [a, braking, stuck]), Infinity, "its way off taken by one standing there: it may have to wait");
  assert.ok(!likelyClear(a, 450, [a, braking, stuck]), "so round again");
  const passing = { ...stuck, next: 7, v: 16, x: geo.ax + 40, y: geo.ay + 67 };
  const waits = runwayLeft(braking, [a, braking, passing]) - runwayLeft(braking, [a, braking]);
  assert.ok(waits > 0 && waits < 3, `one taxiing through it: only until it has passed (${waits.toFixed(2)} s)`);
  /* One ahead on final: it lands and clears the runway before this one gets there, and is far enough ahead. */
  const final = newArrival(geo, 0, 1600, 1600, 200, 1);
  final.phase = "merge";
  final.place = 4;
  final.path = [[geo.tx, geo.ty]];
  final.x = geo.tx + 100;
  final.y = geo.ty;
  assert.ok(likelyClear(a, 700, [a, final]), "100 ahead of touchdown, this one 700 out");
  assert.ok(!likelyClear(a, 230, [a, final]), "too close behind it");
  /* Still first come, first served. */
  const earlier = { geo, place: 3, phase: "arc" };
  assert.ok(!likelyClear(a, 700, [a, final, earlier]), "one queued ahead has not turned in yet");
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

test("an arrival on final goes around only if another will still be on the runway when it touches down", () => {
  /* 39 world units out, inside DECISION: touching down in about a second. */
  const goes = (...others) => {
    const a = newArrival(geo, 0, 1600, 1600, 200, 1);
    Object.assign(a, { phase: "merge", x: geo.tx + 39, y: geo.ty, heading: Math.PI, v: 40, path: [[geo.tx, geo.ty]], prev: [geo.tx + 100, geo.ty] });
    flyArrival(a, 1 / 60, [a, ...others]);
    return a.phase === "goaround";
  };
  const off = { x: geo.ax + 36, y: geo.ay + 71, v: 16, node: 17 }, on = [{ x: geo.ax + 44, y: geo.ay + 63, v: 16, node: 7 }];
  const leaving = { geo, route: [off, ...on], x: geo.ax + 28, y: geo.ay + 81, v: 12, at: null, next: 17, dir: 6, left: { node: "15b", x: geo.ax + 27, y: geo.ay + 80 } };
  assert.ok(!goes(leaving), "one all but off it: gone by touchdown");
  const rolling = { geo, route: landingRoute(geo, null), x: geo.tx - 20, y: geo.ty, v: 36, at: null, next: null, dir: 1 };
  assert.ok(goes(rolling), "one rolling out ahead: still on it at touchdown, round again");
  const waiting = { geo, route: [off, ...on], x: geo.ax + 27, y: geo.ay + 81, v: 0, at: "15b", next: null, dir: 6 };
  const standing = { geo, route: on, at: 17, next: null, v: 0, x: off.x, y: off.y, dir: 7 };
  assert.ok(goes(waiting, standing), "one waiting for the way off, where another stands: round again");
});

test("a landing aircraft whose way on is taken brakes to a stop short of it rather than halt", () => {
  const blocker = { geo, route: [{ x: geo.ax + 36, y: geo.ay + 71, v: 16, node: 17 }], x: geo.ax + 20, y: geo.ay + 87, v: 0, at: 15, next: null, dir: 1 };
  const a = newArrival(geo, 0, 1600, 1600, 200, 1);
  Object.assign(a, { route: landingRoute(geo, 0), x: geo.tx, y: geo.ty, v: 40, dir: 1, at: null, next: null });
  const speeds = [];
  for (let i = 0; i < 600; i++) {
    flyLanding(a, 1 / 60, [a, blocker]);
    speeds.push(a.v);
  }
  assert.ok(speeds[0] > 35, `still rolling just after touchdown (${speeds[0].toFixed(1)})`);
  for (let i = 1; i < speeds.length; i++) assert.ok(speeds[i] <= speeds[i - 1] + 1e-9, "only slowing");
  assert.ok(a.v < 1, "stopped in the end");
  assert.ok(Math.hypot(a.x - blocker.x, a.y - blocker.y) >= 32 - 1e-6, "well short of the one in its way");
});

/* Arrival a flown among `others` for `seconds`, calling watch(a) each step; the calls it was given, in order. */
function flyFor(a, others, seconds, watch = () => {}) {
  const calls = [];
  for (let t = 0; t < seconds && (a.route === undefined || a.route === null || a.route.length); t += DT) {
    const said = a.call;
    if (!flyArrival(a, DT, [a, ...others])) break;
    if (a.call && a.call !== said) calls.push(a.call.text);
    watch(a);
  }
  return calls;
}

test("an arrival not cleared by its leg's end holds there on a racetrack away from the runway, then turns in", () => {
  const a = newArrival(geo, 0, 1600, 2400, 200, 1);
  /* One queued ahead that has not turned in keeps it from turning in. */
  a.departs = false;
  const ahead = { place: 0, phase: "arc", side: -1 };
  const { fix, inbound } = holdingFix(geo, 1);
  let laps = 0, wasOut = false, far = 0, wide = 0;
  const calls = flyFor(a, [ahead], 60, () => {
    if (a.phase !== "hold") return;
    /* Along the inbound course, back from the fix, and across it, away from the runway. */
    const dx = a.x - fix[0], dy = a.y - fix[1];
    const back = -(dx * Math.cos(inbound) + dy * Math.sin(inbound)), across = dx * Math.cos(inbound + Math.PI / 2) + dy * Math.sin(inbound + Math.PI / 2);
    assert.ok(a.x >= fix[0] - 2, `on the side away from the runway (${dx.toFixed(1)})`);
    assert.ok(back > -30 && back < 64 + 30, `along the course (${back.toFixed(1)})`);
    far = Math.max(far, back);
    wide = Math.max(wide, Math.abs(across));
    if (back > 32) wasOut = true;
    if (wasOut && back < 2) { laps++; wasOut = false; }
  });
  assert.equal(calls[0], "HOLD AT PURRS AS PUBLISHED", "told to hold");
  assert.ok(laps >= 3, `round the racetrack ${laps} times`);
  assert.ok(far > 50 && wide > 40, `a racetrack, ${far.toFixed(0)} long and ${wide.toFixed(0)} wide`);
  assert.equal(a.phase, "hold", "holding while the one ahead has not turned in");
  ahead.place = Infinity;
  flyFor(a, [ahead], 60);
  assert.ok(a.route, "turns in and lands once cleared");
});

test("a second aircraft holding at a fix is stacked a level above, and told so", () => {
  const ahead = { place: 0, phase: "arc", side: -1 };
  const a = newArrival(geo, 0, 1600, 2400, 200, 1), b = newArrival(geo, 0, 1700, 2500, 200, 1);
  const callsB = [];
  for (let t = 0; t < 40; t += DT) {
    const said = b.call;
    flyArrival(a, DT, [a, b, ahead]);
    flyArrival(b, DT, [a, b, ahead]);
    if (b.call && b.call !== said) callsB.push(b.call.text);
  }
  assert.equal(a.phase, "hold");
  assert.equal(b.phase, "hold");
  assert.equal(b.level - a.level, 16, "a level above");
  assert.ok(callsB.includes("HOLD AT PURRS, MAINTAIN 5000"), callsB.join(" / "));
});

test("control clears an arrival for the approach, to land with the wind, and to vacate the runway towards its stand", () => {
  const a = newArrival(geo, 0, 1600, 2400, 200, 1);
  const calls = flyFor(a, [], 120);
  const turn = calls.findIndex((c) => /^TURN (LEFT|RIGHT) DIRECT MERGE$/.test(c));
  assert.ok(turn >= 0, calls.join(" / "));
  assert.equal(calls[turn + 1], "CLEARED ILS 05");
  assert.match(calls[turn + 2], /^RUNWAY 05 CLEARED TO LAND, WIND 0[2-8]0 ([3-9]|1[0-4])$/);
  assert.match(calls[turn + 3], /^VACATE LEFT, TAXI TO (STAND [12]|HANGAR)$/);
});

test("an aircraft taking off again taxis from terminal 1 to the runway's start, is cleared, rolls, lifts off and climbs away", () => {
  const a = newArrival(geo, 0, 1600, 2400, 200, 1);
  a.departs = true;
  /* Terminal 2 taken, so it parks at terminal 1. */
  const t2 = { gate: 1 };
  const calls = [];
  let liftoff = null, z = null, seen = new Set(), t = 0;
  for (; t < 300; t += DT) {
    const said = a.call;
    if (!flyArrival(a, DT, [a, t2])) break;
    if (a.call && a.call !== said) calls.push(a.call.text);
    if (a.route) {
      if (a.route[0]) seen.add(a.route[0].node);
      if (a.phase !== "climb" && a.route[0]?.takeoff) assert.equal(a.z, 24, "on the ground while it rolls");
    }
    if (a.phase === "climb") {
      if (!liftoff) {
        liftoff = [a.x - geo.ax, a.y - geo.ay];
        assert.ok(a.departing && a.gate === null, "terminal 1 free again");
      }
      assert.ok(z === null || a.z >= z, "climbs, never down");
      z = a.z;
    }
  }
  assert.ok(t < 300, "gone in the end");
  for (const node of [2, 7, 8, 9, 10, 11]) assert.ok(seen.has(node), `by position ${node}: ${[...seen].join(",")}`);
  assert.ok(!seen.has(0) && !seen.has(1), "not by the hangar");
  assert.ok(liftoff && liftoff[0] > 3 && liftoff[0] < 89 && liftoff[1] === 85, `lifts off on the runway: ${liftoff}`);
  assert.ok(z > 100, "high up when gone");
  assert.ok(calls.includes("RUNWAY 05 CLEARED FOR TAKEOFF"), calls.join(" / "));
  assert.equal(calls[calls.length - 1], "CONTACT DEPARTURE, GOOD DAY");
});

test("a departure takes the runway only when nothing is on it and no arrival will touch down before it is off", () => {
  const d = { geo, route: [{ x: geo.ax + 72, y: geo.ay + 85, v: 16, node: 9, lineUp: true }, { x: geo.ax + 89, y: geo.ay + 85, v: 0, node: 10 }, { x: geo.ax + 3, y: geo.ay + 85, v: 40, node: 11, takeoff: true }], x: geo.ax + 58, y: geo.ay + 71, v: 0, at: 8, dir: 3, departing: true, ready: true };
  assert.ok(takeoffClear(d, [d]), "a clear runway");
  const landed = { geo, route: [{ x: geo.ax + 20, y: geo.ay + 87, v: 0, node: 15 }], x: geo.ax + 50, y: geo.ay + 87, v: 20 };
  assert.ok(!takeoffClear(d, [d, landed]), "not with one landed on it");
  const final = (out) => ({ geo, phase: "merge", x: geo.tx + out, y: geo.ty, v: 46, path: [[geo.tx, geo.ty]] });
  assert.ok(!takeoffClear(d, [d, final(150)]), "not with an arrival 150 out");
  assert.ok(takeoffClear(d, [d, final(600)]), "but with one 600 out");
});

test("in busy traffic departures go now and then, and never roll while an arrival touches down", () => {
  let all = [], t = 0, next = 0, departed = 0, landed = 0;
  while (t < 1200) {
    if (t >= next && all.length < 4) {
      all.push(newArrival(geo, 0, 1600, 2400, 200, 1));
      next = t + 8;
    }
    const before = all;
    all = all.filter((a) => {
      const was = a.phase, ground = !!a.route;
      const on = flyArrival(a, DT, before);
      if (was !== "climb" && a.phase === "climb") departed++;
      if (!ground && a.route) {
        landed++;
        /* Taking off, past the holding point, not still landing. */
        const rolling = before.filter((b) => b !== a && b.departing && b.ready && b.route && b.y >= geo.ay + 80);
        assert.equal(rolling.length, 0, "no departure on the runway at touchdown");
      }
      return on;
    });
    t += DT;
  }
  assert.ok(landed > 60, `${landed} landed`);
  assert.ok(departed >= 5, `${departed} took off`);
});

test("a departure taxis to the runway on the eight Directions, never sideways", () => {
  const route = landingRoute(geo, 0, true);
  const from = route.findIndex((q) => q.node === 2);
  for (let i = from + 1; i < route.length; i++) {
    const p = route[i - 1], q = route[i], h = Math.atan2(q.y - p.y, q.x - p.x) / (Math.PI / 4);
    assert.ok(Math.abs(h - Math.round(h)) * 45 <= 6, `${p.node} to ${q.node} is ${(Math.abs(h - Math.round(h)) * 45).toFixed(1)} degrees off`);
  }
  const near = (q, p) => Math.hypot(q.x - geo.ax - p[0], q.y - geo.ay - p[1]) <= 4;
  for (const [node, p] of [[7, [44, 63]], [8, [58, 71]], [9, [72, 85]], [10, [89, 85]]]) {
    assert.ok(route.slice(from).some((q) => q.node === node && near(q, p)), `by OpenTTD's position ${node}`);
  }
  /* No short jog between two turns, which a plane would take crabwise;
   * the last stretch, to the runway's start, ends standing, turning round. */
  const legs = [];
  for (let i = from + 1; i < route.length && !route[i].takeoff; i++) {
    const p = route[i - 1], q = route[i], h = Math.round(Math.atan2(q.y - p.y, q.x - p.x) / (Math.PI / 4));
    if (legs.length && legs[legs.length - 1].h === h) legs[legs.length - 1].len += Math.hypot(q.x - p.x, q.y - p.y);
    else legs.push({ h, len: Math.hypot(q.x - p.x, q.y - p.y) });
  }
  assert.equal(legs.length, 2, "down one diagonal, then along the runway");
  for (let i = 1; i < legs.length - 1; i++) assert.ok(legs[i].len >= 32, `a stretch of ${legs[i].len.toFixed(0)} between turns`);
});

test("each aircraft's views sit with their middles together, so a turn turns it where it is", () => {
  for (const views of AIRCRAFT_VIEW_BOXES) {
    const mids = views.map(([w, h, x, y]) => [x + w / 2, y + h / 2]);
    for (const [x, y] of mids) {
      assert.ok(Math.abs(x - mids[0][0]) <= 1 && Math.abs(y - mids[0][1]) <= 1, `middles ${JSON.stringify(mids)}`);
    }
  }
});

test("with the GPU drawing the aircraft over the clouds, the 2D sky canvas only clears what it drew before", () => {
  const calls = [];
  const ctx = { clearRect: () => calls.push("clear"), drawImage: () => calls.push("draw"), save() {}, restore() {}, fillRect() {} };
  const sky = { width: 100, height: 100, getContext: () => ctx };
  const view = { ...aircraftMethods, sky, canvas: { width: 100, height: 100 }, skyDrawn: [[1, 2, 3, 4]], aircraftSprites: () => [[{}, 0, 0, 4, 4, 10, 10, 4, 4]], aircraftLights: () => [] };
  view.water = { planesDrawn: true };
  view.drawAircraft();
  assert.deepEqual(calls, ["clear"], "the last frame's plane cleared, none drawn");
  view.water.planesDrawn = false;
  view.drawAircraft();
  assert.ok(calls.includes("draw"), "drawn on the 2D canvas without the GPU");
});

test("an aircraft among the buildings has its wingtip lights right after it, behind what covers it, on the ground and in the air", () => {
  /* Lights on now: the blink's phase put at the start of its on time. */
  const onNow = () => 1 - ((performance.now() / 1000 / 1.2) % 1);
  /* A light's image is a canvas (lightSprite() in lights.js). */
  const hadDocument = "document" in globalThis, realDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) }) };
  try {
    const sprite = () => Object.assign([{}, 0, 0, 40, 40, 100, 100, 80, 80], { pose: poseOf("aircraft", 0, 0) });
    const view = {
      ...aircraftMethods, scale: 2,
      aircraftSprite: sprite, nearCamera: (x, y) => [x, y], dissolveSprites: () => [],
    };
    const taxiing = { geo, type: 0, dir: 2, x: geo.ax + 40, y: geo.ay + 60, z: geo.ground, ground: geo.ground, blink: onNow() };
    const flying = { geo, type: 0, dir: 2, x: geo.ax + 400, y: geo.ay + 60, z: geo.ground + 60, ground: geo.ground, blink: onNow() };
    view.aircraft = [taxiing, flying];
    const list = view.landingSprites();
    assert.ok(list.every((v) => !v.over), "nothing over everything");
    [taxiing, flying].forEach((a) => {
      /* In the order by the ground under it, however high it is. */
      const at = list.findIndex((v) => !v.lit && v.depth === a.x + a.y);
      assert.ok(at >= 0, "among the vehicles");
      assert.deepEqual([list[at].tx, list[at].ty], [Math.floor(a.x / 16), Math.floor(a.y / 16)]);
      assert.equal(list[at].standing, a === flying, "no headlights reach one in the air");
      const lights = list.slice(at + 1, at + 3);
      assert.equal(lights.length, 2);
      for (const l of lights) {
        assert.ok(l.lit && !l.over && !l.glow, "lit, as a lamp, not over everything");
        assert.deepEqual([l.tx, l.ty, l.depth], [list[at].tx, list[at].ty, list[at].depth], "where its aircraft is in the order");
      }
    });
    assert.equal(view.aircraftLights().length, 0, "those over the clouds alone have theirs apart");
  } finally {
    if (hadDocument) globalThis.document = realDocument;
    else delete globalThis.document;
  }
});

test("the hold is laid out off every town: turned another way, or round the other way, where the usual one is over one", () => {
  const usual = holdingFix(geo, 1);
  /* A world of open land, with a town under the far end of the usual hold. */
  const far = holdTrack(usual, 8)[16];
  const town = { x: Math.floor(far[0] / 16), y: Math.floor(far[1] / 16), radii: [4] };
  const world = { size: 513, towns: [town] };
  const laid = approachGeometry([1000, 2000, 24], world);
  const hold = holdingFix(laid, 1);
  assert.notDeepEqual([hold.inbound, hold.turn], [usual.inbound, usual.turn], "not the usual one");
  assert.deepEqual(hold.fix, hold.leg[hold.leg.length - 1], "at the end of the leg as flown");
  assert.ok(![hold.leg, ...turnInLanes(laid, hold.leg)].some((lane) => crossesHold(hold, lane)), "and no lane crosses it");
  for (const p of holdTrack(hold, 8)) {
    assert.ok(Math.hypot(p[0] - (town.x * 16 + 8), p[1] - (town.y * 16 + 8)) / 16 >= 2 + 2, `off the town at ${p.map(Math.round)}`);
    assert.ok(!(p[0] > geo.ax - 40 && p[0] < geo.mx + 40 && Math.abs(p[1] - geo.ty) < 40), "off the final approach");
  }
  const clear = approachGeometry([1000, 2000, 24], { size: 513, towns: [] });
  assert.deepEqual(holdingFix(clear, 1), usual, "the usual one where nothing is under it");
});

test("a lane through a hold crosses it, and one that joins it or runs beside it does not", () => {
  for (let k = 0; k < 8; k++) {
    for (const turn of [1, -1]) {
      const hold = { fix: [500, 700], inbound: k * Math.PI / 4, turn }, track = holdTrack(hold, 16);
      const middle = [0, 1].map((c) => (track[0][c] + track[32][c]) / 2), c = Math.cos(hold.inbound), s = Math.sin(hold.inbound);
      const at = (p, along, aside) => [p[0] + c * along - s * turn * aside, p[1] + s * along + c * turn * aside];
      assert.ok(crossesHold(hold, [at(middle, 0, -200), at(middle, 0, 200)]), "straight across");
      assert.ok(crossesHold(hold, [middle, at(middle, 0, 200)]), "out of its middle");
      assert.ok(!crossesHold(hold, [at(hold.fix, -200, 0), hold.fix, at(hold.fix, 200, 0)]), "along its inbound leg");
      assert.ok(!crossesHold(hold, [at(hold.fix, -100, -100), hold.fix, at(hold.fix, 100, -100)]), "to its fix from outside");
      assert.ok(!crossesHold(hold, track), "round it");
    }
  }
});

test("on real maps the sequencing leg has ways in, and neither it nor they nor the way out of the hold cross the hold", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  let turned = 0;
  /* On 36, 76, 115 and 241 there was no leg left to turn in from; on 5, 97, 143 and 179 the hold was over a town. */
  for (const seed of [...Array.from({ length: 20 }, (_, i) => i + 1), 36, 76, 115, 241, 5, 97, 143, 179]) {
    const w = new World(seed, TOWN_DATA), corner = [w.airport.x * 16, w.airport.y * 16, w.airport.level * 8];
    const g = approachGeometry(corner, w), hold = holdingFix(g, 1), usual = holdingFix(approachGeometry(corner), 1);
    if (hold.inbound !== usual.inbound || hold.turn !== usual.turn || hold.fix[0] !== usual.fix[0]) turned++;
    const lanes = turnInLanes(g, hold.leg), out = holdExit(g, hold);
    assert.ok(lanes.length > 0 && out, `ways in on seed ${seed}`);
    for (const lane of [hold.leg, ...lanes, out]) assert.ok(!crossesHold(hold, lane), `seed ${seed}`);
    for (const lane of [...lanes, out]) assert.deepEqual(lane[lane.length - 1], [g.mx, g.my], "to the merge point");
    const length = hold.leg.reduce((sum, p, i) => i ? sum + Math.hypot(p[0] - hold.leg[i - 1][0], p[1] - hold.leg[i - 1][1]) : 0, 0);
    assert.ok(length > 99, `a leg ${length} long on seed ${seed}`);
    const P = (w.size - 1) * 16, off = (d) => d - Math.round(d / P) * P;
    for (const p of holdTrack(hold, 16)) {
      for (const town of w.towns) assert.ok(Math.hypot(off(p[0] - town.x * 16 - 8), off(p[1] - town.y * 16 - 8)) / 16 >= Math.sqrt(town.radii[0]), `off the towns on seed ${seed}`);
    }
  }
  assert.ok(turned > 2, `${turned} of them laid out another way than usual`);
});

test("where the leg is laid out further out, arrivals fly it, one goes around, and all land", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  for (const seed of [47, 76, 199]) {
    const w = new World(seed, TOWN_DATA), g = approachGeometry([w.airport.x * 16, w.airport.y * 16, 24], w), leg = holdingFix(g, 1).leg;
    assert.ok(leg[0][1] > sequencePath(g, 1)[0][1], "its fix further from the runway");
    const planes = [0, 1, 2, 3].map((k) => {
      const [x, y, h] = inboundStart(g, 1, leg[0][0] - 100 * k, leg[0][1] + 60 * k, 300 + 80 * k);
      const a = newArrival(g, k, x, y, 200, 1);
      assert.ok(Math.abs(Math.atan2(Math.sin(a.heading - h), Math.cos(a.heading - h))) < 1e-9, "straight for the fix on one of the eight headings");
      return a;
    });
    fly(planes, null, 400);
    const a = newArrival(g, 0, leg[0][0] - 400, leg[0][1], 200, 1), parked = { geo: g, route: [{ x: g.ax + 20, y: g.ay + 87, v: 0, node: 15 }], x: g.tx - 40, y: g.ty, v: 0 };
    a.departs = false;
    let t = 0, around = false;
    while (flyArrival(a, DT, [a, parked])) {
      t += DT;
      if (a.phase === "goaround") {
        parked.y = g.ay;
        around = true;
        assert.ok(a.y <= leg[0][1] + 40, "back along the leg's line");
      }
      assert.ok(t < 300, "lands in the end");
    }
    assert.ok(around, "went around");
  }
});

test("the hold is laid out off every factory and power station too", () => {
  const usual = holdingFix(geo, 1);
  /* A world of open land, with a factory's tiles under the far end of the usual hold. */
  const far = holdTrack(usual, 8)[16], size = 513;
  const factoryTile = new Int16Array(size * size).fill(-1);
  const fx = Math.floor(far[0] / 16), fy = Math.floor(far[1] / 16);
  for (let y = fy - 1; y <= fy + 1; y++) for (let x = fx - 1; x <= fx + 1; x++) factoryTile[x + y * size] = 0;
  const hold = holdingFix(approachGeometry([1000, 2000, 24], { size, towns: [], factoryTile }), 1);
  assert.notDeepEqual([hold.inbound, hold.turn], [usual.inbound, usual.turn], "not the usual one");
  for (const p of holdTrack(hold, 16)) {
    const tx = Math.floor(p[0] / 16), ty = Math.floor(p[1] / 16);
    assert.ok(Math.max(Math.abs(tx - fx), Math.abs(ty - fy)) > 1 + 1, `off the factory at ${p.map(Math.round)}`);
  }
});

test("on real maps the hold keeps off the factories and power stations", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { aircraftMethods } = await import("../assets/js/vehicles/aircraft.js");
  let clear = 0, seen = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const w = new World(seed, TOWN_DATA);
    if (!w.airport) continue;
    seen++;
    const view = { world: w };
    const corner = [w.airport.x * 16, w.airport.y * 16, w.airport.level * 8];
    const hold = holdingFix(aircraftMethods.approachFor.call(view, corner), 1), n = w.size - 1;
    const over = holdTrack(hold, 16).some((p) => {
      const tx = ((Math.floor(p[0] / 16) % n) + n) % n, ty = ((Math.floor(p[1] / 16) % n) + n) % n;
      return w.factoryTile[tx + ty * w.size] >= 0;
    });
    if (!over) clear++;
  }
  assert.ok(seen >= 6 && clear === seen, `${clear} of ${seen} holds off every factory`);
});

test("an aircraft holding where the hold is laid out another way flies it and comes back to the fix", () => {
  const laid = { ...geo, holds: { 1: { ...holdingFix(geo, 1), inbound: holdingFix(geo, 1).inbound + Math.PI / 2, turn: -1 } } };
  const a = newArrival(laid, 0, 1600, 2400, 200, 1);
  a.departs = false;
  const ahead = { place: 0, phase: "arc", side: -1 };
  const hold = laid.holds[1], track = holdTrack(hold, 16);
  let laps = 0, away = false, worst = 0, flown = 0;
  for (let t = 0; t < 120; t += DT) {
    flyArrival(a, DT, [a, ahead]);
    if (a.phase !== "hold") continue;
    flown += DT;
    const d = Math.hypot(a.x - hold.fix[0], a.y - hold.fix[1]);
    if (d > 60) away = true;
    if (away && d < 4) { laps++; away = false; }
    /* After the first lap, on the published track. */
    if (laps >= 1) worst = Math.max(worst, Math.min(...track.map((p) => Math.hypot(p[0] - a.x, p[1] - a.y))));
  }
  assert.ok(laps >= 3, `${laps} laps`);
  assert.ok(worst < 12, `on the track as published, ${worst.toFixed(1)} off at most`);
});

test("lone arrivals from the same place are turned in at different points along the leg, not all on one track", () => {
  const turnIns = [];
  for (let n = 0; n < 12; n++) {
    const a = newArrival(geo, 0, 1600, 1600, 200, -1);
    while (a.phase !== "merge" && flyArrival(a, DT, [a]));
    turnIns.push([a.x, a.y]);
  }
  const xs = turnIns.map((p) => p[0]), ys = turnIns.map((p) => p[1]);
  const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  assert.ok(spread > 5 * 16, `turn-ins spread over ${(spread / 16).toFixed(1)} tiles`);
});

test("a departure leaves a contrail once it is up at cruising height and on its way out, behind it all the way, until it is gone", async () => {
  const { departureTrail } = await import("../assets/js/vehicles/aircraft.js");
  const a = { type: 4, geo, ground: 24, x: geo.ax + 3, y: geo.ay + 85, z: 24, v: 40, heading: Math.PI, dir: 1, phase: "climb", climbed: 0, straight: 150, outbound: -Math.PI / 2 + 0.2, route: null };
  const view = { aircraft: [a], contrails: [], skyTime: 0, dissolve() {}, passCall() {} };
  let trail = null, startedAt = null, steps = 0;
  while (view.aircraft.length && steps++ < 60 * 120) {
    aircraftMethods.updateAircraft.call(view, DT);
    if (!trail && view.contrails.length) {
      trail = view.contrails[0];
      startedAt = { z: a.z, v: a.v, heading: a.heading };
    }
    if (trail && view.aircraft.length) {
      /* The trail's head, where the engines are, as the shaders lay it. */
      const t = view.skyTime - trail.start, hx = trail.x + trail.vx * t, hy = trail.y + trail.vy * t;
      assert.ok(Math.abs(Math.hypot(a.x - hx, a.y - hy) - 11) < 1, "its engines' trail right behind it");
      assert.equal(trail.end, null, "still being laid");
    }
  }
  assert.ok(trail, "leaves a contrail");
  assert.ok(startedAt.z >= 192 && startedAt.v >= 70, `once up at ${startedAt.z} and at ${startedAt.v}`);
  assert.ok(Math.abs(Math.atan2(Math.sin(startedAt.heading - a.outbound), Math.cos(startedAt.heading - a.outbound))) < 1e-6, "and turned onto its way out");
  assert.equal(departureTrail({ ...a, z: 100 }, 0), null, "none while still climbing");
  assert.equal(view.aircraft.length, 0, "gone in the end");
  assert.equal(trail.end, view.skyTime, "the trail ends as it goes, and then fades");
});

test("the supersonic airliner cruises twice as fast, its contrail with it, and shows a Mach cone once, as it breaks through", async () => {
  const { cruiseSpeed, departureTrail, machCone } = await import("../assets/js/vehicles/aircraft.js");
  assert.equal(cruiseSpeed(5), 2 * cruiseSpeed(0), "twice as fast");
  /* Departing: climbs out, then speeds up to twice as fast before its contrail starts. */
  const a = { type: 5, geo, ground: 24, x: geo.ax + 3, y: geo.ay + 85, z: 24, v: 40, heading: Math.PI, dir: 1, phase: "climb", climbed: 0, straight: 150, outbound: -Math.PI / 2, route: null };
  const view = { aircraft: [a], contrails: [], skyTime: 0, dissolve() {}, passCall() {} };
  let top = 0, shocks = 0, before = 0, trailSpeed = null, shownFor = 0;
  while (view.aircraft.length) {
    aircraftMethods.updateAircraft.call(view, DT);
    top = Math.max(top, a.v);
    const cone = machCone(a, view.skyTime);
    if (a.v < cruiseSpeed(5)) before += cone;
    if (cone > 0) { shocks = Math.max(shocks, cone); shownFor += DT; }
    if (view.contrails.length && trailSpeed === null) trailSpeed = Math.hypot(view.contrails[0].vx, view.contrails[0].vy);
  }
  assert.equal(top, 140, "up to twice FLIGHT_SPEED");
  assert.equal(trailSpeed, 140, "its contrail laid at that speed");
  assert.equal(before, 0, "no cone before it breaks through");
  assert.ok(shocks > 0.9, "its full cone as it does");
  assert.ok(shownFor > 1 && shownFor < 1.6, `shown for ${shownFor.toFixed(2)} s, not the whole flight`);
  assert.equal(departureTrail({ ...a, type: 5, z: 300, v: 70 }, 0), null, "no contrail yet at an ordinary airliner's speed");
  /* Arriving: in at twice the speed, slowing to FLIGHT_SPEED by the turn in, its contrail ended as it slows. */
  const b = newArrival(geo, 5, 1600, 1600, 200, -1);
  assert.equal(b.v, 140, "comes in at cruising speed");
  const trail = { type: 5, seed: 0, start: 0, end: null, x: b.x, y: b.y, z: 200, vx: Math.cos(b.heading) * b.v, vy: Math.sin(b.heading) * b.v };
  b.trail = trail;
  const arrive = { aircraft: [b], contrails: [trail], skyTime: 0, dissolve() {}, passCall() {} };
  let last = b.v;
  while (b.phase === "inbound") {
    aircraftMethods.updateAircraft.call(arrive, DT);
    assert.ok(b.v <= last + 1e-9, "only slows");
    last = b.v;
  }
  /* That frame on, slowing a frame's worth (ACCELERATION) towards its speed on the leg. */
  assert.ok(Math.abs(b.v - 70) <= 10 * DT + 1e-9, `at FLIGHT_SPEED by the turn in: ${b.v}`);
  assert.ok(trail.end !== null, "its contrail ended once it slowed");
  assert.equal(machCone(b, 1), 0, "none for one already supersonic as it comes in");
});

test("a departure flies out on one of the eight headings, so it is drawn facing the way it goes, never sliding sideways", () => {
  for (let n = 0; n < 20; n++) {
    const a = newArrival(geo, n % 6, 1600, 1600, 200, 1);
    a.departs = true;
    let out = false, steps = 0;
    const all = [a];
    while (flyArrival(a, DT, all) && steps++ < 60 * 400) {
      if (a.phase !== "climb") continue;
      const k = a.outbound / (Math.PI / 4);
      assert.ok(Math.abs(k - Math.round(k)) < 1e-9, `way out ${a.outbound} on one of the eight headings`);
      /* Once turned onto it, the sprite's Direction is the way it moves. */
      if (Math.abs(Math.atan2(Math.sin(a.heading - a.outbound), Math.cos(a.heading - a.outbound))) < 1e-6) {
        out = true;
        assert.equal(a.dir, directionOf(Math.cos(a.heading), Math.sin(a.heading)));
        const k2 = a.heading / (Math.PI / 4);
        assert.ok(Math.abs(k2 - Math.round(k2)) < 1e-6, "flying exactly as it faces");
      }
    }
    if (a.phase === "climb" || out) assert.ok(out, "turned onto its way out");
  }
});

test("an aircraft's shine fades smoothly from cruising height down to the clouds, where it goes under them", async () => {
  const { sunlit } = await import("../assets/js/vehicles/aircraft.js");
  const { CLOUD_MIDDLE } = await import("../assets/js/render/shaders/clouds.js");
  assert.equal(sunlit({ z: CLOUD_MIDDLE }), 0, "none at the clouds");
  assert.equal(sunlit({ z: 300 }), 1, "all of it high up");
  let last = 0;
  for (let z = CLOUD_MIDDLE; z <= 300; z += 0.5) {
    const s = sunlit({ z });
    assert.ok(s >= last && s - last < 0.02, `no jump at ${z}: ${last} to ${s}`);
    last = s;
  }
});

test("a departure far out in the sky breaks up into points with its shadow, going on the way it flew, over the clouds", () => {
  const view = {
    ...aircraftMethods, skyTime: 0, contrails: [], scale: 1, canvas: { width: 9000, height: 9000 }, originAt: () => [4000, 4000], passCall() {},
    world: { pixelZ: () => 0 }, nearCamera: (x, y) => [x, y],
  };
  const a = { type: 3, geo, ground: 24, x: geo.ax, y: geo.ay - 1599, z: 192, v: 70, heading: -Math.PI / 2, outbound: -Math.PI / 2, dir: 7, phase: "climb", climbed: 900, straight: 100, route: null, blink: 0 };
  view.aircraft = [a];
  assert.equal(view.dissolvePixels(true).length, 0);
  for (let i = 0; i < 5 && view.aircraft.length; i++) view.updateAircraft(DT);
  assert.equal(view.aircraft.length, 0, "gone");
  assert.equal(view.dissolves.length, 1);
  const middle = (list) => list.reduce((sum, e) => sum + e[5], 0) / list.length;
  const first = view.dissolvePixels(true), shadows = view.aircraftShadowSprites();
  assert.ok(first.length > 200 && first.every((e) => e.pose && e.pixel && e[3] === 1 && e.sunlit === 1), `${first.length} points`);
  assert.ok(shadows.length > 100 && shadows.every((v) => v.shadow && v.e.pixel), "its shadow's too");
  assert.equal(view.dissolveSprites().length, 0, "none among the vehicles, under the clouds");
  for (let i = 0; i < 15; i++) view.updateAircraft(DT);
  const later = view.dissolvePixels(true);
  assert.ok(later.length > 100 && middle(later) < middle(first) - 15, "on up to the left, as it flew");
  for (let i = 0; i < 70; i++) view.updateAircraft(DT);
  assert.equal(view.dissolves.length + view.dissolvePixels(true).length + view.aircraftShadowSprites().length, 0, "all gone in the end");
});
