/* Tests of the sea lanes from dock to dock, over the edges of the map (world/lanes.js, extras/sealanes.js, vehicles/liners.js). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { seaLaneMethods } from "../assets/js/extras/sealanes.js";
import { linerMethods, sailLane } from "../assets/js/vehicles/liners.js";
import { turnBetween } from "../assets/js/vehicles/poses.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { screenOf } from "../assets/js/world/camera.js";
import { LANE_STEP, channelOf, dockBeyond, gatesOf, inLane, lanesFrom, routesOf, sharpestTurn } from "../assets/js/world/lanes.js";
import { docksOf } from "../assets/js/world/ports.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";
import { seedRandom } from "./helpers.mjs";

const SEEDS = [1, 2, 3, 7, 12345, 4294967290], SIDES = [0, 1, 2, 3], P = 191 * 16;
const worlds = SEEDS.map((seed) => new World(seed, TOWN_DATA));
seedRandom(1);

test("the docks are a cyclic group: a sailing back undoes one, their order does not matter, and any way again and again comes home", () => {
  for (let n = 1; n <= 9; n++) {
    for (let k = 0; k < n; k++) {
      for (const a of SIDES) {
        assert.equal(dockBeyond(dockBeyond(k, a, n), (a + 2) % 4, n), k);
        for (const b of SIDES) assert.equal(dockBeyond(dockBeyond(k, a, n), b, n), dockBeyond(dockBeyond(k, b, n), a, n));
        let at = k;
        for (let i = 0; i < n; i++) at = dockBeyond(at, a, n);
        assert.equal(at, k);
        /* The same wherever it starts. */
        assert.equal(dockBeyond(k, a, n), (dockBeyond(0, a, n) + k) % n);
      }
      const all = new Set([k]);
      for (const at of all) all.add(dockBeyond(at, 0, n));
      assert.equal(all.size, n, "every dock, going the one way");
    }
  }
});

test("lanes cross opposite edges of the map at the same place", () => {
  for (const w of worlds) {
    const [ne, se, sw, nw] = gatesOf(w);
    assert.deepEqual([sw[0] - ne[0], sw[1] - ne[1], se[0] - nw[0], se[1] - nw[1]], [P, 0, 0, P]);
  }
});

test("each route goes unbroken over the edge to the next copy's dock, and is the one back, turned round", () => {
  for (const w of worlds) {
    const { docks, from } = routesOf(w), shift = [[-P, 0], [0, P], [P, 0], [0, -P]];
    assert.ok(docks.length > 0);
    from.forEach((routes, k) => routes.forEach(({ side, to, points }) => {
      points.forEach((p, i) => { if (i) assert.ok(Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) < 2 * LANE_STEP, `seed ${w.seed}: unbroken`); });
      const back = from[to][(side + 2) % 4], [dx, dy] = shift[side];
      assert.equal(back.to, k);
      assert.equal(back.points.length, points.length);
      back.points.forEach(([x, y], i) => {
        const [px, py] = points[points.length - 1 - i];
        assert.ok(Math.hypot(x + dx - px, y + dy - py) < 1e-6, `seed ${w.seed}: dock ${k} side ${side} at ${i}`);
      });
      const end = points.at(-1);
      assert.deepEqual([end[0] - dx, end[1] - dy].map((v) => Math.floor(v / 16)), docks[to].berth);
    }));
  }
});

test("every dock has a lane to each of the four gates, by one channel, over water either way and with no sharp turns", () => {
  for (const w of worlds) {
    const { seed } = w;
    let reached = 0;
    for (const dock of docksOf(w)) {
      const lanes = lanesFrom(w, dock);
      /* One on a lake has none. */
      if (!lanes.length) continue;
      reached++;
      assert.deepEqual(lanes.map((l) => l.side), [0, 1, 2, 3], `seed ${seed}: dock ${dock.berth}`);
      for (const { points, gate } of lanes) {
        const over = ([px, py], what) => {
          const x = Math.min(Math.floor(px / 16), w.size - 2), y = Math.min(Math.floor(py / 16), w.size - 2);
          assert.ok(w.isSea(x, y) && !w.isRig(x + y * w.size) && !w.isPier(x + y * w.size), `seed ${seed}: ${what} over water at ${x},${y}`);
        };
        points.forEach((p, i) => {
          over(p, "the middle");
          const out = inLane(points, i, 1), back = inLane(points, i, -1);
          over(out, "the way out");
          over(back, "the way back");
          /* To starboard: east of x's way is towards less y. */
          const [ax, ay] = points[Math.max(i - 2, 0)], [bx, by] = points[Math.min(i + 2, points.length - 1)];
          assert.ok((bx - ax) * (out[1] - back[1]) - (by - ay) * (out[0] - back[0]) <= 1e-6, `seed ${seed}: they pass port to port`);
        });
        assert.ok(sharpestTurn(points) < 2, `seed ${seed}: dock ${dock.berth}, a turn of ${sharpestTurn(points)}`);
        const [x, y] = points[0], [ex, ey] = points.at(-1);
        assert.deepEqual([Math.floor(x / 16), Math.floor(y / 16)], dock.berth);
        assert.ok(Math.hypot(ex - gate[0], ey - gate[1]) < 8, "it ends at the gate");
      }
      if (channelOf(w, dock).length > 1) for (let i = 0; i < 4; i++) lanes.forEach(({ points }) => assert.ok(Math.hypot(points[i][0] - lanes[0].points[i][0], points[i][1] - lanes[0].points[i][1]) < 1e-6, `seed ${seed}: dock ${dock.berth}, one channel`));
    }
    assert.ok(reached > 0, `seed ${seed}: a dock with lanes`);
  }
});

test("a refinery has a route to each rig and each town of its own island by the sea, over water and never over the edge", () => {
  for (const w of worlds) {
    const { docks, oil } = routesOf(w);
    assert.equal(oil.docks.length, w.refineries.length);
    assert.equal(oil.ends.filter((end) => end.rig).length, w.rigs.length);
    assert.ok(docks.every((dock) => w.ports.includes(dock)), "only the towns' docks over the edge");
    oil.from.forEach((lanes, i) => lanes.forEach((points, j) => {
      /* But a town on a lake. */
      if (!points) return assert.ok(!oil.ends[j].rig && !docks.includes(oil.ends[j]), `seed ${w.seed}: a route`);
      assert.ok(sharpestTurn(points) < 2, `seed ${w.seed}: a turn of ${sharpestTurn(points)}`);
      points.forEach((p, at) => [p, inLane(points, at, 1), inLane(points, at, -1)].forEach(([px, py]) => {
        const x = Math.floor(px / 16), y = Math.floor(py / 16), t = x + y * w.size;
        assert.ok(px >= 0 && py >= 0 && px < P && py < P && w.isSea(x, y) && !w.isRig(t) && !w.isPier(t), `seed ${w.seed}: over water at ${x},${y}`);
      }));
      assert.deepEqual([points[0], points.at(-1)].map((p) => p.slice(0, 2).map((v) => Math.floor(v / 16))), [oil.docks[i].berth, oil.ends[j].berth]);
    }));
  }
});

test("each rig has a passenger route to the town nearest by sea, on the same island", () => {
  for (const w of worlds) {
    const { crew, docks } = routesOf(w);
    assert.deepEqual(crew.map(({ rig }) => [rig.x, rig.y]), w.rigs.map((r) => [r.x, r.y]));
    crew.forEach(({ rig, to, points }) => {
      assert.ok(docks.includes(to));
      assert.deepEqual([points[0], points.at(-1)].map((p) => p.slice(0, 2).map((v) => Math.floor(v / 16))), [rig.berth, to.berth]);
      const long = points.length * LANE_STEP / 16;
      docks.forEach((dock) => { assert.ok(long < 3 * Math.hypot(dock.berth[0] - rig.berth[0], dock.berth[1] - rig.berth[1]) + 30, `seed ${w.seed}: ${long} tiles to the nearest`); });
      points.forEach((p, at) => [p, inLane(points, at, 1), inLane(points, at, -1)].forEach(([px, py]) => {
        const x = Math.floor(px / 16), y = Math.floor(py / 16), t = x + y * w.size;
        assert.ok(px >= 0 && py >= 0 && px < P && py < P && w.isSea(x, y) && !w.isRig(t) && !w.isPier(t), `seed ${w.seed}: over water at ${x},${y}`);
      }));
      assert.ok(sharpestTurn(points) < 2);
    });
  }
});

test("a tanker takes its route from the refinery to a rig, ties up there, and comes back", () => {
  const w = worlds[0], view = Object.assign(Object.create(shipMethods), linerMethods, { world: w, ships: [], requestFrame() {}, texts: [] }), called = [], dt = 0.1;
  view.placeTankers();
  const [k] = view.ships.filter((s) => s.oil && !s.port.rig);
  view.ships = [k];
  view.oilPorts.forEach((p) => { if (p.ship !== k) p.ship = null; });
  let was = [k.x, k.y], sailed = 0;
  for (let s = 0; called.length < 3 && s < 3600; s += dt) {
    const at = k.port.ship === k ? k.port : null;
    view.updateShips(dt);
    if (k.lane) sailed += dt;
    const step = [k.x - was[0], k.y - was[1]].map((d) => Math.abs(d - Math.round(d / P) * P));
    assert.ok(Math.hypot(...step) < 3, `no jump: ${step}`);
    was = [k.x, k.y];
    if (!at && k.port.ship === k) called.push(!!k.port.rig);
  }
  assert.deepEqual(called, [true, false, true]);
  assert.ok(sailed > 60);
});

test("a ship sails its route from one dock to the other and back, turning smoothly, and always on the map", () => {
  const w = worlds[0], k = { type: 0, lane: routesOf(w).from[0][0].points, bound: 1, at: 20, speed: 0, dir: 0 }, ends = [], dt = 0.1;
  let facing = null;
  for (let s = 0; ends.length < 3 && s < 3600; s += dt) {
    const lying = k.anchored > 0;
    sailLane([k], k, dt, w);
    if (facing !== null) assert.ok(Math.abs(turnBetween(facing, k.facing)) < 0.25, `a jump of ${turnBetween(facing, k.facing)}`);
    facing = k.facing;
    if (k.x < 0 || k.y < 0 || k.x >= P || k.y >= P || !w.isSea(k.tx, k.ty)) assert.fail(`off the map's sea at ${k.x},${k.y}`);
    if (!lying && k.anchored > 0) ends.push(k.at > k.lane.length / 2);
  }
  assert.deepEqual(ends, [true, false, true]);
});

test("the lanes' dots are laid once, and only moved as the map scrolls", () => {
  const origin = [800, 500], w = worlds[0], dock = docksOf(w)[0], [x, y] = dock.berth.map((t) => t * 16 + 8), [u, v] = screenOf(x, y);
  const view = { ...seaLaneMethods, world: w, scale: 2, canvas: { width: 1600, height: 1000 }, requestFrame() {}, period: () => 3056, origin: () => [origin[0] - u * 2, origin[1] - v * 2] };
  assert.equal(view.seaLaneDots(), null);
  assert.ok(view.showSeaLanes(dock));
  const { data, at } = view.seaLaneDots();
  assert.ok(data.length > 1000 && at.some(([px, py]) => px === 800 && py === 500), "the dock where it is seen");
  origin[0] -= 40;
  const moved = view.seaLaneDots();
  assert.equal(moved.data, data, "the same dots");
  assert.ok(moved.at.some(([px, py]) => px === 760 && py === 500));
  view.scale = 1;
  assert.notEqual(view.seaLaneDots().data, data, "others at another size");
});

test("every route has a ship of its own, anywhere along it", () => {
  const along = [];
  for (const w of worlds) {
    const view = Object.assign(Object.create(shipMethods), linerMethods, { world: w, updateMode() {}, requestFrame() {} }), { from, oil, crew } = routesOf(w);
    view.attachShips();
    view.attachLiners();
    const on = (points, type) => view.ships.filter((k) => k.lane === points && (type === undefined || k.type === type)).length;
    from.flat().filter(({ side }) => side < 2).forEach(({ points }) => { assert.equal(on(points), 2); });
    oil.from.flat().filter(Boolean).forEach((points) => { assert.equal(on(points, 0), 1); });
    crew.forEach(({ points }) => { assert.equal(on(points, 2), 1); });
    along.push(...view.ships.filter((k) => k.lane).map((k) => k.at / (k.lane.length - 1)));
  }
  for (let part = 0; part < 4; part++) assert.ok(along.filter((f) => Math.floor(f * 4) === part).length > along.length / 8, `some in quarter ${part} of their routes`);
});

test("with all the ships about, none stays where it is but at anchor or at a dock", () => {
  for (const w of worlds.slice(0, 2)) {
    const view = Object.assign(Object.create(shipMethods), linerMethods, { world: w, updateMode() {}, requestFrame() {} }), dt = 0.1, last = new Map();
    view.attachShips();
    view.attachLiners();
    for (let s = 0; s < 600; s += dt) {
      view.updateShips(dt);
      view.ships.forEach((k) => {
        const was = last.get(k), by = was && [k.x - was.x, k.y - was.y].map((d) => d - Math.round(d / P) * P);
        if (!was || k.anchored > 0 || k.docked > 0 || Math.hypot(...by) > 16) last.set(k, { x: k.x, y: k.y, s });
        else if (s - was.s > 60) assert.fail(`seed ${w.seed}: a ship of type ${k.type} at ${k.tx},${k.ty} stuck for a minute`);
      });
    }
  }
});

/* Two ships on one lane, in water as `open` (routesOf()), a from its start and b, `bound` its way, from `at` steps along it, for
 * `seconds`: whether either stopped, and the least there was between them. */
function sailTwo(bound, at, { open = 0, ...more } = {}, seconds = 30) {
  const w = { size: 192 }, lane = Array.from({ length: 401 }, (_, k) => [500 + 5 * k, 800, open]);
  const ships = [{ type: 0, lane, bound: 1, at: 100 }, { type: 1, lane, bound, at, ...more }].map((k) => ({ anchorAt: 0, speed: 14, x: 500 + 5 * k.at, y: 800, dir: k.bound > 0 ? 5 : 1, ...k }));
  let stopped = false, least = Infinity;
  for (let t = 0; t < seconds; t += 0.05) {
    ships.forEach((k) => { if (!(k.anchored > 0)) sailLane(ships, k, 0.05, w); });
    stopped ||= ships.some((k) => k.stopped > 0);
    least = Math.min(least, Math.hypot(ships[0].x - ships[1].x, ships[0].y - ships[1].y));
  }
  return { ships, stopped, least };
}

test("two ships that meet on a lane make way to starboard, pass clear without stopping, and come back to it", () => {
  const { ships: [a, b], stopped, least } = sailTwo(-1, 160, { open: 0.2 }, 22);
  assert.ok(!stopped, "neither stops");
  assert.ok(least > 7.5, `${least} apart, more than they are wide`);
  assert.ok(a.x > b.x, "past each other");
  assert.ok(Math.abs(a.y - 797.5) < 0.5 && Math.abs(b.y - 802.5) < 0.5, `back at y ${a.y} and ${b.y}`);
});

test("a ship still stops for one at anchor ahead of it, and not for ever", () => {
  const { ships: [a, b], stopped } = sailTwo(-1, 150, { anchored: 1000 });
  assert.ok(stopped);
  assert.ok(a.x > b.x, "then sails on past");
});
