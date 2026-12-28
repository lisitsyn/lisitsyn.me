/*
 * How the forests grow: from a few first trees, over some generations, by
 * two rules real forests follow. Trees seed mostly near themselves and now
 * and then far away, so they stand in woods with ragged edges, lone trees
 * out in the open and patches of one kind; and the bigger of two trees too
 * close together shades the other to death, so old woods are thinner and
 * evenly spaced. Trees age and die where they stand, and young ones take
 * the gaps. trees.js puts them on the map.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* The kinds, rows of the tree atlas: conifers like it high up, the rest
 * lower down. The yellow ones (rows 10 and 11) grow nowhere. */
const CONIFERS = [2, 3, 5, 9, 12, 13], BROADLEAVES = [0, 1, 4, 6, 7, 8, 14, 15, 16, 17, 18];
export const KINDS = CONIFERS.concat(BROADLEAVES).sort((a, b) => a - b);
/* Conifers grow best CONIFER_HEIGHT levels up, broadleaves at
 * BROADLEAF_HEIGHT, half as well HEIGHT_REACH from there. */
const CONIFER_HEIGHT = 6, BROADLEAF_HEIGHT = 1.5, HEIGHT_REACH = 3;

/* The stages of growth, columns of the atlas: young to GROWN, then two of
 * old age, then dead, still standing for a generation. A tree is grown at
 * GROWN generations and dies after LIFE of them, from and to. */
export const GROWN = 3, DEAD = 6;
const LIFE = [9, 15], OLD = 2;
/* GENERATIONS pass; at the start, one first tree stands for every
 * TILES_PER_FOUNDER of the island. */
const GENERATIONS = 18, TILES_PER_FOUNDER = 230;

/* Each grown tree sheds SEEDS that could take a generation. They fall
 * SEED_SPREAD tiles away or so, one in ten beyond three times that and a
 * few much further, SEED_FAR at most. */
const SEEDS = 4, SEED_SPREAD = 1.1, SEED_FAR = 40;
/* A seed takes with the chance the ground gives (fertility()), and half
 * that within OWN_KIND tiles of a grown tree of its kind, whose pests are
 * on it. */
const OWN_KIND = 0.7;
/* Two trees stand at least the mean of their rooms apart, or the smaller
 * goes: a seedling's ROOM_YOUNG tiles, a grown tree's ROOM_GROWN. */
const ROOM_YOUNG = 0.26, ROOM_GROWN = 0.47;
/* A tile holds this many trees at most, as OpenTTD's. */
export const TILE_TREES = 4;

/* Good soil lies in patches, SOIL_CELL tiles or so across, with detail
 * SOIL_DETAIL as large: the best WOODED of the land is good for woods, the
 * better the more, and elsewhere, grazed or mown, a seed takes with the
 * chance MEADOW. Now and then a bird drops a seed that takes anywhere, one
 * a generation on every TILES_PER_STRAY: the lone trees. */
const SOIL_CELL = 12, SOIL_DETAIL = 0.35, WOODED = 0.28, MEADOW = 0.012, TILES_PER_STRAY = 700;

function smooth(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/* Smooth noise, 0 to 1, over n by n tiles, a bump every `cell`. */
function noise(rnd, n, cell) {
  const m = Math.ceil(n / cell) + 2, at = Array.from({ length: m * m }, () => rnd.next() / 4294967296);
  return (x, y) => {
    const u = x / cell, v = y / cell, i = Math.floor(u), j = Math.floor(v), a = smooth(0, 1, u - i), b = smooth(0, 1, v - j);
    const row = (k) => at[i + k * m] * (1 - a) + at[i + 1 + k * m] * a;
    return row(j) * (1 - b) + row(j + 1) * b;
  };
}

/* How well kind `kind` grows `height` levels up, 0 to 1. */
function thrives(kind, height) {
  const off = (height - (CONIFERS.includes(kind) ? CONIFER_HEIGHT : BROADLEAF_HEIGHT)) / HEIGHT_REACH;
  return 0.5 ** (off * off);
}

/* The trees by tile, to find those near a point. */
class Stand {
  constructor(n) {
    this.n = n;
    this.tiles = new Map();
  }
  tile(x, y) { return this.tiles.get(Math.floor(x) + Math.floor(y) * this.n) || []; }
  add(tree) {
    const t = Math.floor(tree.x) + Math.floor(tree.y) * this.n, there = this.tiles.get(t);
    if (there) there.push(tree);
    else this.tiles.set(t, [tree]);
  }
  /* Whether a tree within a tile of (x, y) satisfies test(tree, distance). */
  some(x, y, test) {
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        if (this.tile(x + i, y + j).some((o) => test(o, Math.hypot(o.x - x, o.y - y)))) return true;
      }
    }
    return false;
  }
}

/* The stage of growth of a tree. */
export function stageOf(tree) {
  if (tree.age >= tree.life) return DEAD;
  if (tree.age < tree.life - OLD) return Math.min(tree.age, GROWN);
  return DEAD - (tree.life - tree.age);
}

/* The room a tree takes, in tiles. */
export function roomOf(tree) {
  return ROOM_YOUNG + (ROOM_GROWN - ROOM_YOUNG) * Math.min(1, tree.age / GROWN);
}

/* Grow a forest on n by n tiles by the random numbers of `rnd`:
 * plantable(x, y) says whether trees may stand on a tile, height(x, y) how
 * high it is. Returns the trees, as { x, y, kind, age, life }, in tiles. */
export function growForest(rnd, n, plantable, height) {
  const random = () => rnd.next() / 4294967296;
  const broad = noise(rnd, n, SOIL_CELL), fine = noise(rnd, n, SOIL_CELL * SOIL_DETAIL);
  const soil = new Float32Array(n * n), land = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (plantable(x, y)) land.push([0.6 * broad(x, y) + 0.4 * fine(x, y), x + y * n]);
  }
  land.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  land.forEach(([, t], i) => { soil[t] = MEADOW + (1 - MEADOW) * Math.max(0, 1 - i / (WOODED * land.length)) ** 2; });
  const fertility = (x, y) => (x >= 0 && y >= 0 && x < n && y < n ? soil[Math.floor(x) + Math.floor(y) * n] : 0);
  const newTree = (x, y, kind, age) => ({ x, y, kind, age, life: LIFE[0] + Math.floor(random() * (LIFE[1] - LIFE[0] + 1)) });

  /* Some kinds are common and most are rare. */
  const ranked = KINDS.map((kind) => [random(), kind]).sort((a, b) => a[0] - b[0]).map(([, kind], i) => [kind, 1 / (i + 2)]);
  const kindFor = (h) => {
    const odds = ranked.map(([kind, share]) => share * thrives(kind, h));
    let pick = random() * odds.reduce((sum, v) => sum + v, 0);
    const i = odds.findIndex((v) => (pick -= v) < 0);
    return ranked[Math.max(0, i)][0];
  };
  let trees = [];
  for (let left = Math.round(n * n / TILES_PER_FOUNDER), tries = 0; left > 0 && tries < 200 * n; tries++) {
    const x = random() * n, y = random() * n;
    if (random() >= fertility(x, y)) continue;
    trees.push(newTree(x, y, kindFor(height(Math.floor(x), Math.floor(y))), Math.floor(random() * LIFE[0])));
    left--;
  }

  for (let g = 0; g < GENERATIONS; g++) {
    trees.forEach((tree) => { tree.age++; });
    trees = trees.filter((tree) => tree.age <= tree.life);
    const grown = trees.filter((tree) => tree.age >= GROWN && tree.age < tree.life), parents = new Stand(n);
    grown.forEach((tree) => { parents.add(tree); });
    for (const tree of grown) {
      for (let s = 0; s < SEEDS; s++) {
        const u = random(), turn = random() * 2 * Math.PI, far = Math.min(SEED_FAR, SEED_SPREAD * Math.sqrt(u / (1 - u)));
        const x = tree.x + Math.cos(turn) * far, y = tree.y + Math.sin(turn) * far;
        let chance = fertility(x, y);
        if (!chance) continue;
        chance *= thrives(tree.kind, height(Math.floor(x), Math.floor(y)));
        if (parents.some(x, y, (o, d) => o.kind === tree.kind && d < OWN_KIND)) chance /= 2;
        if (random() < chance) trees.push(newTree(x, y, tree.kind, 0));
      }
    }
    for (let s = 0; s < n * n / TILES_PER_STRAY; s++) {
      const x = random() * n, y = random() * n;
      if (fertility(x, y)) trees.push(newTree(x, y, kindFor(height(Math.floor(x), Math.floor(y))), 0));
    }
    trees = thinned(trees, n);
  }
  return trees;
}

/* `trees` without those the bigger ones shade out (see ROOM_YOUNG). */
function thinned(trees, n) {
  const kept = new Stand(n), out = [];
  trees.map((tree, i) => [tree, i]).sort((a, b) => b[0].age - a[0].age || a[1] - b[1]).forEach(([tree]) => {
    if (kept.tile(tree.x, tree.y).length >= TILE_TREES || kept.some(tree.x, tree.y, (o, d) => d < (roomOf(o) + roomOf(tree)) / 2)) return;
    kept.add(tree);
    out.push(tree);
  });
  return out;
}
