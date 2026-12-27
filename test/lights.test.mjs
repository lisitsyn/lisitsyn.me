import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setNight } from "../assets/js/page/settings.js";
import { aircraftMethods } from "../assets/js/vehicles/aircraft.js";
import { blinkOn, onPose } from "../assets/js/vehicles/lights.js";
import { shipMethods } from "../assets/js/vehicles/ships.js";
import { DIR_DELTA } from "../assets/js/world/map.js";

/* A light's image is a canvas (lightSprite() in lights.js). */
beforeEach(() => {
  globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) }) };
});
afterEach(() => { delete globalThis.document; });

/* A viewport at scale 1 with the map's origin in the middle of its canvas. */
const screen = { scale: 1, canvas: { width: 1000, height: 1000 }, originAt: () => [500, 500], origin: () => [500, 500], world: { pixelZ: () => 0 } };

test("a ship's lights stay at its bow and stern as it turns", () => {
  for (let type = 0; type < 3; type++) {
    for (let dir = 0; dir < 8; dir++) {
      const view = { ...screen, ...shipMethods, ships: [{ type, dir, x: 0, y: 0, anchored: 1 }] };
      setNight(true);
      const [bow, stern] = view.navLights().map((e) => [e[5] + 1.5, e[6] + 1.5]), body = view.shipSprite(view.ships[0]);
      setNight(false);
      const [dx, dy] = DIR_DELTA[dir], ahead = [2 * (dy - dx), dx + dy], along = (bow[0] - stern[0]) * ahead[0] + (bow[1] - stern[1]) * ahead[1];
      assert.ok(along > 0, `ship ${type}, Direction ${dir}: the first ahead`);
      for (const [x, y] of [bow, stern]) assert.ok(onPose(body, x, y, 3), `ship ${type}, Direction ${dir}: on its hull`);
    }
  }
});

test("an aircraft's first wingtip light, the red one, is on its left as seen from above, whichever way it flies", () => {
  for (let type = 0; type < 6; type++) {
    for (let dir = 0; dir < 8; dir++) {
      const view = { ...screen, ...aircraftMethods }, a = { type, dir, x: 0, y: 0, z: 0 }, e = view.aircraftSprite(a, 0, 0, 0, true);
      let tips = [];
      for (let phase = 0; phase < 1 && !tips.length; phase += 0.3) tips = view.wingtipLights({ ...a, blink: phase }, e);
      const [left, right] = tips.map((l) => [l[5] + 1.5, l[6] + 1.5]), [dx, dy] = DIR_DELTA[dir], f = [2 * (dy - dx), dx + dy];
      /* Screen rows run down: left of a heading has a negative cross product. */
      assert.ok(f[0] * (left[1] - right[1]) - f[1] * (left[0] - right[0]) < 0, `type ${type}, Direction ${dir}: left ${left}, right ${right}`);
      for (const [x, y] of [left, right]) assert.ok(onPose(e, x, y, 2), `type ${type}, Direction ${dir}: on its wing`);
    }
  }
});

test("lights blink, on for under half the time, each in its own phase", (t) => {
  /* The clock held still, or a pause midway would move the phases on. */
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (now = 0; now < 2400; now += 100) {
    let on = 0;
    for (let k = 0; k < 1000; k++) if (blinkOn(k / 1000)) on++;
    assert.ok(on > 440 && on < 460, `${on} of 1000 phases on at ${now} ms`);
  }
});

test("towns have a lamp on every other paved road tile, above the road, and the docks four on each pier", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { townLamps } = await import("../assets/js/render/citylights.js");
  const w = new World(3, TOWN_DATA), lamps = townLamps(w);
  assert.ok(lamps.length > 20, `${lamps.length} lamps`);
  assert.ok(w.ports.length > 0, "a dock");
  const onPiers = lamps.filter((l) => w.isPier(l.tx + l.ty * w.size));
  assert.equal(onPiers.length, 4 * (w.ports.length + w.refineries.length), "four on each pier");
  const onPlatforms = lamps.filter((l) => l.station);
  assert.ok(w.railStations.length > 0, "a railway station");
  assert.equal(onPlatforms.length, 7 * w.railStations.length, "on both sides of each station's four tiles, but for its building");
  for (const l of onPlatforms) {
    const beside = [[0, 0], [-1, 0], [0, -1]].filter(([i, j]) => w.station[l.tx + i + (l.ty + j) * w.size] >= 0);
    assert.ok(beside.length > 0, `at a platform, ${l.x},${l.y}`);
  }
  for (const l of lamps) {
    if (l.station) continue;
    const t = l.tx + l.ty * w.size;
    if (w.isPier(t)) {
      assert.ok(l.x > l.tx * 16 && l.x < l.tx * 16 + 16 && l.y > l.ty * 16 && l.y < l.ty * 16 + 16 && l.z > 0, "over the pier");
      continue;
    }
    assert.ok(w.road[t] && w.paved[t], "on a town road");
    assert.equal((l.tx + l.ty) % 2, 0, "every other tile");
    assert.ok(l.z > w.pixelZ(l.x, l.y), "above the road");
  }
});

test("the railway lines have a lamp about every three tiles, beside plain track, all on one side, clear of roads and stations", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { trackLamps } = await import("../assets/js/render/citylights.js");
  for (const seed of [1, 3, 7]) {
    const w = new World(seed, TOWN_DATA), lamps = trackLamps(w), walk = w.railWalk(), tiles = [...new Set(walk.map((p) => p.t))];
    const apart = (l, x, y) => Math.abs(l.tx - x) + Math.abs(l.ty - y);
    const track = w.rail.reduce((sum, bits, t) => sum + (bits && w.station[t] < 0 ? 1 : 0), 0);
    assert.equal(tiles.length, track, "all the track is reached from the stations");
    assert.ok(lamps.length > track / 6 && lamps.length <= track / 2, `${lamps.length} lamps on ${track} tiles`);
    lamps.forEach((l, i) => {
      const t = l.tx + l.ty * w.size;
      assert.ok(w.rail[t] && !w.road[t] && w.station[t] < 0, "by plain track");
      const { from, to } = walk.find((p) => p.t === t), curve = w.trackCurve(t, from, to), a = curve[0], b = curve[curve.length - 1];
      const side = (b[0] - a[0]) * (l.y - l.by[1]) - (b[1] - a[1]) * (l.x - l.by[0]);
      assert.ok(side < 0, "always on the left of the way the line is walked");
      assert.ok(l.z > w.pixelZ(l.x, l.y), "above the ground");
      assert.ok(lamps.every((m, j) => i === j || apart(m, l.tx, l.ty) >= 3), "three tiles apart");
    });
  }
});

test("the lamps light the ground round them and nothing far from them", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { groundTexels, townLamps, trackLamps } = await import("../assets/js/render/citylights.js");
  const w = new World(3, TOWN_DATA), n = w.size - 1, texels = groundTexels(w), lamps = townLamps(w), track = trackLamps(w);
  for (let y = 0; y < n; y += 7) for (let x = 0; x < n; x += 7) assert.equal(texels[(x + y * n) * 4], w.tileHeight(x, y), "heights kept");
  for (const l of lamps) assert.ok(texels[(Math.round(l.x / 16) + Math.round(l.y / 16) * n) * 4 + 1] > 150, "bright under a lamp");
  for (const l of track) assert.ok(texels[(Math.round(l.by[0] / 16) + Math.round(l.by[1] / 16) * n) * 4 + 3] > 80, "the track lit by its lamp");
  for (let k = 0; k < n * n; k++) {
    if (!track.some((l) => Math.hypot(k % n * 16 - l.by[0], Math.floor(k / n) * 16 - l.by[1]) < 30)) assert.equal(texels[k * 4 + 3], 0, "and dark away from it");
  }
  for (let k = 0; k < n * n; k++) {
    const x = k % n, y = (k - x) / n;
    const near = lamps.some((l) => Math.hypot(x * 16 - l.x, y * 16 - l.y) < 18);
    const a = w.airport, onAirport = x >= a.x && x <= a.x + 6 && y >= a.y && y <= a.y + 6;
    const power = [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([dx, dy]) => w.factoryTile[(x + dx) + (y + dy) * w.size] >= 16);
    if (onAirport) assert.ok(texels[k * 4 + 1] > 100, `the airport is floodlit at ${x},${y}`);
    else if (power) assert.ok(texels[k * 4 + 1] > 60, `a power station is floodlit at ${x},${y}`);
    else if (!near) assert.equal(texels[k * 4 + 1], 0, `dark at ${x},${y}`);
  }
});

test("the towns glow up at the clouds, and the open country does not, but for the floodlit power stations", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { cityGlow } = await import("../assets/js/render/citylights.js");
  const { POWER_TILE } = await import("../assets/js/world/power.js");
  const w = new World(3, TOWN_DATA), glow = cityGlow(w), n = glow.n;
  const at = w.towns.map((t) => glow.data[t.x + t.y * n]);
  assert.ok(at.every((g) => g > 60), `every town glows: ${at}`);
  assert.ok(Math.max(...at) > 200, "the big ones most");
  const power = [];
  for (let t = 0; t < w.size * w.size; t++) if (w.factoryTile[t] >= POWER_TILE) power.push({ x: t % w.size, y: Math.floor(t / w.size) });
  let dark = 0;
  for (let k = 0; k < n * n; k++) {
    const x = k % n, y = (k - x) / n;
    const far = [...w.towns, { x: w.airport.x + 3, y: w.airport.y + 3 }].every((t) => Math.hypot(t.x - x, t.y - y) > 30) &&
      power.every((p) => Math.hypot(p.x - x, p.y - y) > 12);
    if (far) { dark++; assert.equal(glow.data[k], 0, `dark at ${x},${y}`); }
  }
  assert.ok(dark > 100, "some open country checked");
});

test("the runway is edged with lights, green where aircraft land and red at its far end, with strobes flashing in towards it", async () => {
  const { runwayLights } = await import("../assets/js/render/citylights.js");
  const lights = runwayLights(0), colour = (l) => l[2][1].join();
  const edges = lights.filter((l) => l[0] > 1 && l[0] < 95 && l[1] !== 87);
  assert.ok(edges.length >= 20 && edges.every((l) => l[1] === 81.5 || l[1] === 92.5), "along both edges");
  assert.ok(lights.filter((l) => l[0] === 95).every((l) => colour(l) === "40,200,70"), "green threshold at the landing end");
  assert.ok(lights.filter((l) => l[0] === 1).every((l) => colour(l) === "220,40,40"), "red at the far end");
  const strobe = (s) => runwayLights(s).filter((l) => l[3]).map((l) => l[0]);
  const seen = [0, 1, 2, 3, 4, 5, 6].map((k) => strobe(k * 0.06 + 0.01)[0]);
  assert.deepEqual(seen, [...new Set(seen)].sort((a, b) => b - a), "the strobes run in towards the runway, each somewhere new");
  assert.ok(seen[0] >= 124 && seen[seen.length - 1] <= 102, "over both cleared tiles before it");
  const steady = lights.filter((l) => l[0] > 96 && !l[3]);
  const centre = steady.filter((l) => l[1] === 87).map((l) => l[0]);
  assert.ok(Math.min(...centre) < 100 && Math.max(...centre) > 124 && centre.length >= 8, `approach lights along both tiles: ${centre}`);
  assert.ok(steady.some((l) => l[1] !== 87), "and a crossbar");
  for (const x of seen) assert.ok(steady.every((l) => Math.hypot(l[0] - x, l[1] - 87) >= 1.5), `the flash at ${x} on no steady light, so it is seen`);
  assert.ok(lights.every((l) => l[2][0].join() === "255,255,255"), "every one white-hot in the middle, as bright as HDR goes");
});

test("the trees shade the ground smoothly, darker the denser the forest, and nothing far from them", async () => {
  const { World } = await import("../assets/js/world/world.js");
  const { TOWN_DATA } = await import("../assets/js/world/towndata.js");
  const { forestShade } = await import("../assets/js/render/citylights.js");
  const { NO_TREE } = await import("../assets/js/world/trees.js");
  const w = new World(3, TOWN_DATA), n = w.size - 1, shade = forestShade(w);
  const trees = (x, y, r) => {
    let c = 0;
    for (let j = -r; j < r; j++) for (let i = -r; i < r; i++) {
      const t = ((x + i + n) % n) + ((y + j + n) % n) * w.size;
      if (w.treeType[t] !== NO_TREE) c += w.treeCount[t];
    }
    return c;
  };
  let deep = 0, lone = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const s = shade[x + y * n];
      assert.ok(s >= 0 && s <= 1);
      assert.ok(Math.abs(s - shade[(x + 1) % n + y * n]) < 0.25 && Math.abs(s - shade[x + ((y + 1) % n) * n]) < 0.25, `smooth at ${x},${y}`);
      if (trees(x, y, 8) === 0) assert.equal(s, 0, `no shade far from trees at ${x},${y}`);
      if (trees(x, y, 2) >= 40) deep = Math.max(deep, s);
      if (trees(x, y, 8) <= 4) lone = Math.max(lone, s);
    }
  }
  assert.ok(deep > 0.8, `deep in a forest ${deep.toFixed(2)}`);
  assert.ok(lone < 0.05, `by a lone tree ${lone.toFixed(2)}`);
});
