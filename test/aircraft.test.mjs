import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_MIDDLE } from "../assets/js/render/shaders/clouds.js";
import { directionOf } from "../assets/js/world/map.js";
import { DIR_DELTA } from "../assets/js/world/map.js";
import { poseOf } from "../assets/js/vehicles/poses.js";
import { AIRCRAFT_VIEW_BOXES, aircraftMethods, approachGeometry, cruiseSpeed, departureTrail, dissolveAt, dissolvePoints, flyArrival, flyLanding, glideHeight, inboundStart, landingRoute, likelyClear, machCone, newArrival, placeOn, runwayLeft, sunlit, takeoffClear, toTouchdown, wayOnto } from "../assets/js/vehicles/aircraft.js";
import { fakeCanvases, seedRandom, worldOf } from "./helpers.mjs";
import { splitVehicles } from "../assets/js/render/water.js";

seedRandom(4242);
fakeCanvases();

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
function fly(planes, watch, limit = 180, ground = 24) {
  let all = planes.slice(), t = 0;
  /* These go to the hangar, unless a test says otherwise. */
  for (const a of planes) if (a.departs === undefined) a.departs = false;
  while (all.length) {
    const before = all;
    all = all.filter((a) => {
      const on = flyArrival(a, DT, before);
      if (!on) assert.equal(a.z, ground, "goes only from the ground, into the hangar");
      return on;
    });
    t += DT;
    if (watch) watch(t);
    assert.ok(t < limit, "all land within the limit");
  }
  return t;
}

test("an arrival flies in level and straight at cruising speed, then comes down without climbing", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200);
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
      if (wasInbound) assert.ok(a.z < 200, "starts down as soon as it reaches its stack");
      wasInbound = false;
    }
    z = a.z;
  });
});

const between = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

test("an arrival is brought in as at Heathrow: into a stack, downwind, base, onto the localiser at 30 degrees, and down the final approach", () => {
  for (const [x, y] of [[1600, 1600], [1600, 2600], [700, 2300], [1200, 1700], [700, 1500]]) {
    const a = newArrival(geo, 0, x, y, 200), side = a.stack.spin, headings = [];
    let before = a.heading, touchdown = null, glide = null, joined = null;
    fly([a], () => {
      if (!a.route) assert.ok(between(a.heading, before) < 0.03, `from (${x}, ${y}): no sharp turn`);
      if (a.phase === "stack") assert.ok(side * (a.y - geo.ty) > 160, "the stack is well off the runway");
      if (a.phase === "approach") {
        if (between(a.heading, before) < 1e-9 && !headings.some((h) => between(h, a.heading) < 1e-6)) headings.push(a.heading);
        if (joined === null && Math.abs(a.y - geo.ty) < 1e-6) joined = a.x - geo.tx;
        if (glide === null && a.z < 24 + 112) glide = toTouchdown(a);
      }
      before = a.heading;
      if (a.phase === "landed" && !touchdown) touchdown = [a.x, a.y, a.z];
    });
    const expected = [0, -side * Math.PI / 2, Math.PI + side * Math.PI / 6, Math.PI];
    assert.equal(headings.length, 4, `${headings}`);
    headings.forEach((h, i) => assert.ok(between(h, expected[i]) < 1e-6, `leg ${i} on ${h}`));
    assert.ok(joined > 150, `on the centreline from ${joined} out`);
    assert.ok(glide < joined && glide > 150, `level until it meets the glide path on final, ${glide} out`);
    assert.deepEqual(touchdown, [geo.tx, geo.ty, 24]);
  }
});

test("the way onto a stack touches it, from any side", () => {
  for (const stack of geo.stacks) {
    for (let k = 0; k < 24; k++) {
      const [cx, cy] = stack.ends[0], x = cx + 400 * Math.cos(k * Math.PI / 12), y = cy + 400 * Math.sin(k * Math.PI / 12);
      const { heading, left, at } = wayOnto(stack, x, y), [px, py, h] = placeOn(stack.round, at);
      assert.ok(Math.hypot(x + Math.cos(heading) * left - px, y + Math.sin(heading) * left - py) < 1e-6 && between(heading, h) < 1e-6, `${stack.name} from ${k * 15} degrees`);
    }
  }
});

test("arrivals to both stacks are strung out along one final, and land one at a time", () => {
  const planes = [0, 1, 2, 3, 4, 5].map((i) => { const [x, y] = placeOn(geo.stacks[i % 2].round, 0); return newArrival(geo, i % 5, x - 300 - 150 * i, y, 230); });
  const touchdowns = [];
  let most = 0;
  fly(planes, (t) => {
    const coming = planes.filter((a) => a.phase === "approach");
    most = Math.max(most, coming.length);
    for (const a of coming) for (const b of coming) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 60, "well apart");
    const up = planes.filter((a) => !a.route);
    for (const a of up) for (const b of up) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 48, `${a.phase} and ${b.phase} clear of each other`);
    for (const spin of [1, -1]) {
      const waiting = planes.filter((a) => a.phase === "stack" && a.stack.spin === spin).sort((a, b) => a.place - b.place);
      for (let i = 1; i < waiting.length; i++) assert.ok(waiting[i].z >= waiting[i - 1].z + 20, "one above the other");
    }
    planes.forEach((a, i) => { if (a.phase === "landed" && touchdowns[i] === undefined) touchdowns[i] = t; });
  }, 300);
  assert.ok(most >= 2, `${most} on the approach at once`);
  const order = touchdowns.slice().sort((p, q) => p - q);
  assert.equal(order.length, 6);
  for (let i = 1; i < order.length; i++) assert.ok(order[i] - order[i - 1] > 2.5, "one landing at a time");
});

test("flights are launched with room for them: three to a stack at most, and never near one another in the air", () => {
  const view = {
    ...aircraftMethods, world: { airport: {} }, airportCorner: () => [1000, 2000, 24], approachFor: () => geo, canvas: { width: 2400, height: 1500 }, scale: 1,
    cu: 0, cv: 4100, contrails: [], skyTime: 0, aircraft: [], updateMode() {}, dissolve() {}, passCall() {}, period: () => 3056,
  };
  let flown = 0, most = 0;
  for (let step = 0; step < 900 * 30; step++) {
    /* As often as they can come at all. */
    if (step % 210 === 0) {
      const before = view.aircraft.length;
      view.launchAircraft();
      flown += view.aircraft.length - before;
    }
    view.updateAircraft(1 / 30);
    const coming = view.aircraft.filter((a) => !a.route && a.phase !== "climb");
    for (const { name } of geo.stacks) most = Math.max(most, coming.filter((a) => a.phase !== "approach" && a.phase !== "goaround" && a.stack.name === name).length);
    for (const a of coming) for (const b of coming) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 48, `${a.phase} and ${b.phase}, ${Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z).toFixed()} apart`);
  }
  assert.ok(flown > 40, `${flown} flown`);
  assert.equal(most, 3);
});

test("control says the side an arrival turns to on screen, onto the localiser and off the runway", () => {
  /* World (x, y) on screen, y down, where a turn to the right is clockwise. */
  const onScreen = (h) => [2 * (Math.sin(h) - Math.cos(h)), Math.cos(h) + Math.sin(h)];
  const sideOf = (from, to) => { const [ax, ay] = onScreen(from), [bx, by] = onScreen(to); return ax * by - ay * bx > 0 ? "RIGHT" : "LEFT"; };
  const said = geo.stacks.map((stack) => {
    const a = newArrival(geo, 0, 700, placeOn(stack.round, 0)[1], 200, stack);
    a.departs = false;
    let turn = null, vacate = null, before = a.heading;
    for (let t = 0; t < 120 && !vacate; t += DT) {
      flyArrival(a, DT, [a]);
      if (!turn && / CLEARED ILS/.test(a.call?.text)) {
        turn = /TURN (\w+)/.exec(a.call.text)[1];
        assert.equal(turn, sideOf(before, a.heading), stack.name);
      }
      vacate = /VACATE (\w+)/.exec(a.call?.text)?.[1];
      if (vacate) assert.equal(vacate, sideOf(Math.PI, Math.atan2(a.route[0].y - a.y, a.route[0].x - a.x)));
      before = a.heading;
    }
    return [turn, vacate];
  });
  assert.deepEqual(said, [["RIGHT", "LEFT"], ["LEFT", "LEFT"]]);
});

test("arrivals all come in the same way, along one airway to each stack, from off screen", () => {
  const lines = new Set();
  for (const [cx, cy] of [[1300, 1900], [1500, 2400], [900, 2600], [1700, 1700], [1100, 1500], [300, 2000]]) {
    const [x, y, h, stack] = inboundStart(geo.stacks[cy > geo.ty ? 0 : 1], cx, 300), a = newArrival(geo, 0, x, y, 200, stack);
    assert.ok(h === 0 && between(a.heading, 0) < 1e-6, "along the runway");
    assert.ok(cx - x >= 300);
    lines.add(y);
    while (a.phase === "inbound") flyArrival(a, DT, [a]);
    assert.ok(between(a.heading, 0) < 0.03, "straight onto the stack's leg");
  }
  assert.equal(lines.size, 2);
});

test("an arrival goes around while the runway is busy, climbs away and lands on its next approach", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200);
  a.departs = false;
  /* A landed aircraft standing on the runway from when a has left its stack until it goes around. */
  const parked = { geo, route: [{ x: geo.ax + 20, y: geo.ay + 87, v: 0, node: 15 }], x: geo.tx - 40, y: geo.ty, v: 0 };
  a.callsign = "OTD12";
  let wentAround = null, circled = false, t = 0;
  while (flyArrival(a, DT, a.phase === "approach" ? [a, parked] : [a])) {
    t += DT;
    if (a.phase === "goaround" && !wentAround) {
      wentAround = { x: a.x, z: a.z };
      assert.equal(a.call.text, "OTD12 GO AROUND, CLIMB 5000", "control calls the go-around");
      parked.y = geo.ay;
    }
    if (a.phase === "goaround") assert.ok(a.z >= wentAround.z - 1e-9, "climbs away, never down");
    if (wentAround && a.phase === "stack") circled = true;
    assert.ok(t < 240, "lands in the end");
  }
  assert.ok(wentAround, "went around");
  assert.ok(wentAround.x - geo.tx <= 40 && wentAround.x > geo.tx, `decided ${wentAround.x - geo.tx} out`);
  assert.ok(circled, "back in a stack");
  assert.deepEqual([a.x, a.y], [1085, 2003], "into the hangar");
});

test("the glide meets the runway smoothly", () => {
  assert.equal(glideHeight(0), 0);
  const slope = glideHeight(1000) - glideHeight(999);
  assert.ok(Math.abs((glideHeight(48.001) - glideHeight(47.999)) / 0.002 - slope) < 1e-3, "no kink where the round-out starts");
  assert.ok(glideHeight(1) < 0.01, "flat at touchdown");
});

test("a landed aircraft brakes, taxis no faster than taxi speed and turns 90 degrees at most at once", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200);
  let maxV = 0, dirs = [];
  fly([a], () => {
    if (!a.route) return;
    assert.equal(a.z, 24);
    if (a.route.length <= 4) maxV = Math.max(maxV, a.v);
    if (dirs[dirs.length - 1] !== a.dir) dirs.push(a.dir);
  });
  assert.ok(maxV <= 16 + 1e-9);
  for (let i = 1; i < dirs.length; i++) assert.ok(Math.min((dirs[i] - dirs[i - 1] + 8) % 8, (dirs[i - 1] - dirs[i] + 8) % 8) <= 2);
  assert.deepEqual([a.x, a.y], [1085, 2003], "into the hangar");
});

test("a landed aircraft rolls off the runway without stopping, slowing as it goes, and never sideways", () => {
  const a = newArrival(geo, 0, 1600, 1600, 200);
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
  const a = newArrival(geo, 0, 1600, 1600, 200);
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
    const b = newArrival(geo, 0, 1600, 1600, 200), planes = [b, ...held.map((gate) => ({ gate, route: [] }))];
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
  assert.deepEqual(way(landingRoute(geo, 1)), [...off, [66, 41], [80, 27], [75, 22], [56, 22], [75, 22], [85, 22], [85, 3]], "by terminal 2's taxiway");
  assert.deepEqual(way(landingRoute(geo, 0)), [...off, [44, 59], [26, 41], [46, 61], [66, 41], [80, 27], [85, 22], [85, 3]], "by terminal 1");
});

test("on the ground an aircraft only ever moves the way it faces, by any terminal or none, to the hangar or the runway", () => {
  const facing = (dir) => Math.atan2(DIR_DELTA[dir][1], DIR_DELTA[dir][0]);
  const cases = [[[1], false], [[0], false], [[0, 1], false], [[1], true]];
  for (const [held, departs] of cases) {
    const a = newArrival(geo, 0, 1600, 1600, 200), planes = [a, ...held.map((gate) => ({ gate, route: [] }))];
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
      all.push(newArrival(geo, 0, 1600, all.length % 2 ? 2600 : 1600, 200));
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
      all.push(newArrival(geo, 0, 1400 + (n * 137) % 400, 1300 + (n * 251) % 600, 200));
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
  view.aircraft = [newArrival(geo, 0, 1600, 1600, 200)];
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

test("an arrival leaves its stack when the runway will likely be clear by the time it is there", () => {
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
  /* One ahead on final: it lands and clears the runway before this one gets there. */
  const final = { geo, phase: "approach", left: 100 };
  assert.ok(likelyClear(a, 700, [a, final]), "100 ahead of touchdown, this one 700 out");
  assert.ok(!likelyClear(a, 230, [a, final]), "too close behind it");
  assert.ok(!likelyClear(a, 700, [a, { ...final, left: 720 }]) && likelyClear(a, 300, [a, { ...final, left: 720 }]), "nor just ahead of one from the other stack");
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
    const a = newArrival(geo, 0, 1600, 1600, 200);
    Object.assign(a, { phase: "approach", left: 39, told: 2, x: geo.tx + 39, y: geo.ty, heading: Math.PI, v: 40, wind: { from: 40, knots: 5, seed: 0 } });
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
  const a = newArrival(geo, 0, 1600, 1600, 200);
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

test("arrivals that cannot land yet go round again, told so, a level apart, and land once they can", () => {
  /* A departure waiting on the runway keeps them from landing. */
  const busy = { geo, departing: true, ready: true, route: [{ x: geo.ax + 3, y: geo.ay + 85, v: 0, takeoff: true }], x: geo.ax + 80, y: geo.ay + 85, v: 0, hold: 99, at: 9, next: null };
  const a = newArrival(geo, 0, 1600, 2400, 200), b = newArrival(geo, 0, 1800, 2600, 200), calls = [[], []];
  a.departs = b.departs = false;
  for (let t = 0; t < 60; t += DT) {
    [a, b].forEach((p, i) => {
      const said = p.call;
      flyArrival(p, DT, [a, b, busy]);
      if (p.call && p.call !== said) calls[i].push(p.call.text);
    });
  }
  assert.deepEqual(calls, [["HOLD AT PURRS, MAINTAIN 7000"], ["HOLD AT PURRS, MAINTAIN 8000"]], "told once each");
  assert.deepEqual([a.phase, b.phase], ["stack", "stack"]);
  assert.deepEqual([a.z - 24, b.z - 24], [112, 140], "a level apart");
  flyFor(a, [b], 60);
  assert.ok(a.route, "lands once it can");
  flyFor(b, [a], 60);
  assert.ok(b.route, "and then the next");
});

test("control clears an arrival for the approach, to land with the wind, and to vacate the runway towards its stand", () => {
  const a = newArrival(geo, 0, 1600, 2400, 200);
  const calls = flyFor(a, [], 120);
  assert.deepEqual(calls.splice(0, calls.indexOf("TURN RIGHT DIRECT MEOWS, CLEARED ILS 05")).slice(-1), ["LEAVE PURRS HEADING 230"]);
  assert.match(calls[1], /^RUNWAY 05 CLEARED TO LAND, WIND 0[2-8]0 ([3-9]|1[0-4])$/);
  assert.match(calls[2], /^VACATE LEFT, TAXI TO (STAND [12]|HANGAR)$/);
});

test("an aircraft taking off again taxis from terminal 1 to the runway's start, is cleared, rolls, lifts off and climbs away", () => {
  const a = newArrival(geo, 0, 1600, 2400, 200);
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
  const final = (out) => ({ geo, phase: "approach", left: out, v: 46 });
  assert.ok(!takeoffClear(d, [d, final(150)]), "not with an arrival 150 out");
  assert.ok(takeoffClear(d, [d, final(600)]), "but with one 600 out");
});

test("in busy traffic departures go now and then, and never roll while an arrival touches down", () => {
  let all = [], t = 0, next = 0, departed = 0, landed = 0;
  while (t < 1200) {
    if (t >= next && all.length < 4) {
      all.push(newArrival(geo, 0, 1600, 2400, 200));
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
});

/* How many of `world`'s tiles that the stacks of `g` go over are built on. */
function builtOver(g, world) {
  const n = world.size - 1, at = (v) => ((Math.floor(v / 16) % n) + n) % n, tiles = new Set();
  for (const { round } of g.stacks) {
    for (let d = 0; d < round.length; d += 2) {
      const [x, y] = placeOn(round, d);
      tiles.add(at(x) + at(y) * world.size);
    }
  }
  return [...tiles].filter((t) => world.house[t] >= 0 || world.factoryTile[t] >= 0).length;
}

test("a stack goes elsewhere where its usual place is built on, and still leads in to the runway", () => {
  const size = 513, open = { size, house: new Int16Array(size * size).fill(-1), factoryTile: new Int16Array(size * size).fill(-1) };
  assert.deepEqual(approachGeometry([1000, 2000, 24], open), geo, "the usual places on open land");
  const [x, y] = geo.stacks[0].ends[0], world = { ...open, house: open.house.slice() };
  world.house[Math.floor(x / 16) + Math.floor((y - 44) / 16) * size] = 0;
  const other = approachGeometry([1000, 2000, 24], world);
  assert.notDeepEqual(other.stacks[0].ends, geo.stacks[0].ends);
  assert.deepEqual(other.stacks[1], geo.stacks[1], "the other as it was");
  for (const { approach } of other.stacks) {
    const [ex, ey] = placeOn(approach, approach.length);
    assert.ok(Math.hypot(ex - geo.tx, ey - geo.ty) < 1e-6);
    assert.ok(approach.pieces.every((piece) => piece.length > 0));
  }
});

test("on real maps the stacks keep off the towns and the industries on most of them, and arrivals land", () => {
  let over = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const w = worldOf(seed), g = approachGeometry([w.airport.x * 16, w.airport.y * 16, w.airport.level * 8], w);
    if (builtOver(g, w)) over++;
    for (const { approach } of g.stacks) assert.ok(approach.pieces.every((piece) => piece.length > 0), `seed ${seed}`);
    if (seed <= 3) fly([0, 1, 2, 3].map((k) => newArrival(g, k, g.tx + 500 - 300 * k, g.ty + 700 - 460 * k, 200)), null, 300, g.ground);
  }
  assert.ok(over <= 5, `${over} of 20 over a few houses, with no clear place near`);
});

test("a departure leaves a contrail once it is up at cruising height and on its way out, behind it all the way, until it is gone", () => {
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

test("the supersonic airliner cruises twice as fast, its contrail with it, and shows a Mach cone once, as it breaks through", () => {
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
  /* Arriving: in at twice the speed, slowing to FLIGHT_SPEED by the stack, its contrail ended as it slows. */
  const b = newArrival(geo, 5, 1600, 1600, 200);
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
  /* That frame on, slowing a frame's worth (ACCELERATION) towards its speed in the stack. */
  assert.ok(Math.abs(b.v - 70) <= 10 * DT + 1e-9, `at FLIGHT_SPEED by the stack: ${b.v}`);
  assert.ok(trail.end !== null, "its contrail ended once it slowed");
  assert.equal(machCone(b, 1), 0, "none for one already supersonic as it comes in");
});

test("a departure flies out on one of the eight headings, so it is drawn facing the way it goes, never sliding sideways", () => {
  for (let n = 0; n < 20; n++) {
    const a = newArrival(geo, n % 6, 1600, 1600, 200);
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

test("an aircraft's shine fades smoothly from cruising height down to the clouds, where it goes under them", () => {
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

test("the approach chart is drawn once, and only moved as the map scrolls", () => {
  const was = globalThis.document, drawn = [];
  let from = [500, 300];
  const view = {
    ...aircraftMethods, world: { airport: {} }, scale: 2, approachChart: true, airportCorner: () => [1000, 2000, 24], approachFor: () => geo,
    canvasPoint: () => from, requestFrame() {}, drawApproachChart: (ctx, o) => { drawn.push(o); },
  };
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
  try {
    const { canvas, at: [x, y] } = view.approachChartPicture();
    from = [460, 330];
    const moved = view.approachChartPicture();
    assert.deepEqual(moved.at, [x - 40, y + 30]);
    assert.equal(moved.canvas, canvas, "the same picture");
    assert.equal(drawn.length, 1);
    view.scale = 1;
    assert.notEqual(view.approachChartPicture().canvas, canvas, "another at another size");
    assert.equal(drawn.length, 2);
    view.approachChart = false;
    assert.equal(view.approachChartPicture(), null);
  } finally { globalThis.document = was; }
});

test("the aircraft are drawn over the approach chart, and the rest under it", () => {
  const truck = { e: [] }, far = { e: [], plane: true }, near = { e: [], plane: true }, shadow = { e: [], shadow: true }, list = [far, shadow, truck, near];
  assert.deepEqual(splitVehicles(list, {}), { layered: [shadow], smooth: [truck, far, near], under: 1 });
  assert.deepEqual(splitVehicles(list, null), { layered: [shadow], smooth: [far, truck, near], under: 3 }, "by depth without it");
});
