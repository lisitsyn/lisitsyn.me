/*
 * Train the factory placement model used by assets/js/extras/factory.js.
 *
 * Generates maps with the site's own generator (assets/js/world/world.js), and on
 * each one runs a profit simulation for every site a factory fits on:
 *
 *   - Goods go by truck: a new road is built from the factory to a road
 *     tile, then trucks drive the road network to every building. Each
 *     building is worth ROAD_PRICE, less the further the trucks go.
 *   - Goods go by train: a station within CATCHMENT tiles of the factory
 *     sends them along the rails to the buildings around the stations
 *     it reaches, worth RAIL_PRICE each.
 *   - Building costs: levelling the land, clearing trees and rough land,
 *     and the new road.
 *
 * The simulation needs searches over the road and rail networks, so the
 * page does not run it. Instead a ridge regression learns to predict it
 * from the cheap factors siteFactors() computes, trained on TRAIN_MAPS
 * maps and checked on TEST_MAPS others. Writes assets/js/extras/factorymodel.js.
 *
 * Usage: node tools/train_factory_model.mjs
 */
import { writeFileSync } from "node:fs";
import { FACTOR_COUNT, featureVector, siteFactors, FOOTPRINT } from "../assets/js/extras/factory.js";
import { TOWN_DATA } from "../assets/js/world/towndata.js";
import { World } from "../assets/js/world/world.js";

const TRAIN_MAPS = 200, TEST_MAPS = 50, TEST_SEED = 1000000;
const RIDGE = 1;                       // on standardised features

// Simulation prices, in $k a year.
const ROAD_PRICE = 1.2, ROAD_RANGE = 24;   // per building, decaying with road tiles driven
const RAIL_PRICE = 0.8, CATCHMENT = 4, STATION_TOWN = 10;
const NEW_ROAD = 1.5, MAX_NEW_ROAD = 40;   // per tile of road built
const LEVEL = 2, TREE = 0.3, ROUGH = 0.5;

const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const N8 = N4.concat([[1, 1], [1, -1], [-1, 1], [-1, -1]]);

/* Breadth-first steps from `from` over tiles where pass(t), up to limit. */
function bfs(size, from, pass, steps, limit) {
  const dist = new Int32Array(size * size).fill(-1), queue = [];
  for (const t of from) { dist[t] = 0; queue.push(t); }
  for (let head = 0; head < queue.length; head++) {
    const t = queue[head], x = t % size, y = (t - x) / size;
    if (dist[t] >= limit) continue;
    for (const [dx, dy] of steps) {
      const nx = x + dx, ny = y + dy, u = nx + ny * size;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size || dist[u] >= 0 || !pass(u)) continue;
      dist[u] = dist[t] + 1;
      queue.push(u);
    }
  }
  return dist;
}

/* The simulated profit of every site in `s` (from siteFactors) on world w. */
function simulate(w, s) {
  const size = w.size, n = size * size;
  const houses = [], roads = [];
  for (let t = 0; t < n; t++) {
    if (w.house[t] >= 0) houses.push(t);
    if (w.road[t]) roads.push(t);
  }
  /* Trucks: what goods sold from each road tile earn. */
  const roadEarns = new Float64Array(n);
  for (const r of roads) {
    const d = bfs(size, [r], (u) => w.road[u], N4, 4 * size);
    let earn = 0;
    for (const h of houses) {
      const x = h % size, y = (h - x) / size;
      let best = -1;
      for (const [dx, dy] of N4) {
        const u = x + dx + (y + dy) * size;
        if (x + dx >= 0 && y + dy >= 0 && x + dx < size && y + dy < size && d[u] >= 0 && (best < 0 || d[u] < best)) best = d[u];
      }
      if (best >= 0) earn += ROAD_PRICE * Math.exp(-best / ROAD_RANGE);
    }
    roadEarns[r] = earn;
  }
  /* The best road connection for each tile: earnings less the new road. */
  const free = (u) => {
    const x = u % size, y = (u - x) / size;
    return (w.isClear(x, y) && w.house[u] < 0 && w.station[u] < 0) || w.road[u];
  };
  const viaRoad = new Float64Array(n).fill(0);
  for (const r of roads) {
    if (roadEarns[r] <= 0) continue;
    const d = bfs(size, [r], (u) => free(u) && !w.road[u], N4, MAX_NEW_ROAD);
    for (let t = 0; t < n; t++) {
      if (d[t] < 0) continue;
      viaRoad[t] = Math.max(viaRoad[t], roadEarns[r] * Math.exp(-d[t] / ROAD_RANGE) - NEW_ROAD * d[t]);
    }
  }
  /* Trains: stations, grouped into the lines' ends, and the buildings
   * around the other stations each one reaches by rail. */
  const group = new Int32Array(n).fill(-1), groups = [];
  for (let t = 0; t < n; t++) {
    if (w.station[t] < 0 || group[t] >= 0) continue;
    const d = bfs(size, [t], (u) => w.station[u] >= 0, N8, size);
    const tiles = [];
    for (let u = 0; u < n; u++) if (d[u] >= 0) { group[u] = groups.length; tiles.push(u); }
    groups.push(tiles);
  }
  const near = groups.map((tiles) => houses.filter((h) => tiles.some((t) => {
    return Math.max(Math.abs(h % size - t % size), Math.abs(Math.floor(h / size) - Math.floor(t / size))) <= STATION_TOWN;
  })).length);
  const railEarns = groups.map((tiles, g) => {
    const d = bfs(size, tiles, (u) => w.rail[u] || w.station[u] >= 0, N8, 4 * size);
    const reached = new Set();
    for (let u = 0; u < n; u++) if (d[u] >= 0 && group[u] >= 0 && group[u] !== g) reached.add(group[u]);
    let earn = 0;
    for (const h of reached) earn += RAIL_PRICE * near[h];
    return earn;
  });

  return s.sites.map((t, k) => {
    const x = t % size, y = (t - x) / size, raw = s.raw.slice(k * FACTOR_COUNT, (k + 1) * FACTOR_COUNT);
    let road = 0;
    for (let j = 0; j < FOOTPRINT; j++) {
      for (let i = 0; i < FOOTPRINT; i++) {
        const u = x + i + (y + j) * size;
        for (const [dx, dy] of N4) road = Math.max(road, viaRoad[u + dx + dy * size] || 0);
      }
    }
    let rail = 0;
    groups.forEach((tiles, g) => {
      const close = tiles.some((u) => {
        const ux = u % size, uy = (u - ux) / size;
        return ux >= x - CATCHMENT && ux < x + FOOTPRINT + CATCHMENT && uy >= y - CATCHMENT && uy < y + FOOTPRINT + CATCHMENT;
      });
      if (close) rail = Math.max(rail, railEarns[g]);
    });
    return road + rail - LEVEL * raw[4] - TREE * raw[5] - ROUGH * raw[6];
  });
}

function mapData(seed) {
  const w = new World(seed, TOWN_DATA), s = siteFactors(w), y = simulate(w, s);
  const X = s.sites.map((_, k) => featureVector(s.raw, k * FACTOR_COUNT));
  return { X, y };
}

/* Solve A x = b by Gaussian elimination with partial pivoting. */
function solve(A, b) {
  const m = b.length, M = A.map((row, i) => row.concat([b[i]]));
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[m] / row[i]);
}

const F = FACTOR_COUNT;
const train = [];
for (let seed = 1; seed <= TRAIN_MAPS; seed++) train.push(mapData(seed));
const rows = train.flatMap((d) => d.X.map((x, k) => [x, d.y[k]]));
const mean = new Array(F).fill(0), std = new Array(F).fill(0);
let yMean = 0;
for (const [x, y] of rows) { for (let i = 0; i < F; i++) mean[i] += x[i] / rows.length; yMean += y / rows.length; }
for (const [x] of rows) for (let i = 0; i < F; i++) std[i] += (x[i] - mean[i]) ** 2 / rows.length;
for (let i = 0; i < F; i++) std[i] = Math.sqrt(std[i]) || 1;
const A = Array.from({ length: F }, (_, i) => Array.from({ length: F }, (_, j) => (i === j ? RIDGE : 0)));
const b = new Array(F).fill(0);
for (const [x, y] of rows) {
  const z = x.map((v, i) => (v - mean[i]) / std[i]);
  for (let i = 0; i < F; i++) {
    b[i] += z[i] * (y - yMean);
    for (let j = 0; j < F; j++) A[i][j] += z[i] * z[j];
  }
}
const weights = solve(A, b);
const predict = (x) => yMean + x.reduce((sum, v, i) => sum + weights[i] * (v - mean[i]) / std[i], 0);

/* On unseen maps: R² over all sites, and the share of the best site's
 * simulated profit that the model's pick earns. */
let ssRes = 0, ssTot = 0, shares = 0, testMaps = 0, testMean = 0, testRows = [];
for (let seed = TEST_SEED; seed < TEST_SEED + TEST_MAPS; seed++) {
  const d = mapData(seed);
  if (!d.y.length) continue;
  const p = d.X.map(predict);
  d.y.forEach((y, k) => testRows.push([y, p[k]]));
  let pick = 0;
  p.forEach((v, k) => { if (v > p[pick]) pick = k; });
  const best = Math.max(...d.y);
  shares += best > 0 ? Math.max(d.y[pick], 0) / best : 1;
  testMaps++;
}
for (const [y] of testRows) testMean += y / testRows.length;
for (const [y, p] of testRows) { ssRes += (y - p) ** 2; ssTot += (y - testMean) ** 2; }

const round = (v) => Math.round(v * 1e4) / 1e4;
const model = {
  weights: weights.map(round), mean: mean.map(round), std: std.map(round), bias: round(yMean),
  trainMaps: TRAIN_MAPS, testMaps, r2: round(1 - ssRes / ssTot), pickShare: round(shares / testMaps),
};
writeFileSync(new URL("../assets/js/extras/factorymodel.js", import.meta.url), `/*
 * The factory placement model for factory.js: ridge regression weights
 * over standardised factors, and how it did on unseen maps.
 * Generated by tools/train_factory_model.mjs.
 */
export var FACTORY_MODEL = ${JSON.stringify(model)};
`);
console.log(`${rows.length} training sites; R² ${model.r2} on ${testMaps} unseen maps; picks earn ${Math.round(model.pickShare * 100)}% of the best`);
console.log(model);
