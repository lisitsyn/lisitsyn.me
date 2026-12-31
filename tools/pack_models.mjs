#!/usr/bin/env node
/*
 * Pack a file of 3D models (assets/js/.../*models.js) for the built site.
 *
 * Written out, the models' faces are most of the page's script. Neighbouring
 * faces share their corners, so each corner is written once per model, as the
 * step from the one before, and the faces point back to it, as Quake's
 * models have them; and with two decimals at most, the numbers go as whole
 * ones. facesFrom() in assets/js/world/faces.js reads them back exactly, which
 * is checked here before anything is written.
 *
 * tools/build_site.py runs this on each file of models it bundles.
 *
 *   tools/pack_models.mjs FILE      writes the packed module to stdout
 */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { BACKSLASH, FIRST, RADIX, facesFrom } from "../assets/js/world/faces.js";

function digit(d) {
  const code = d + FIRST;
  return String.fromCharCode(code < BACKSLASH ? code : code + 1);
}

/* Whole number n as facesFrom() reads it. */
function written(n) {
  let text = "";
  for (; n >= RADIX; n = Math.floor(n / RADIX)) text += digit(RADIX + n % RADIX);
  return text + digit(n);
}

/* Is it a list of faces: a material and three numbers for each corner, of two decimals at most? */
function isFaces(value) {
  return Array.isArray(value) && value.length > 0 && value.every((face) => Array.isArray(face) && face.length > 9 && face.length % 3 === 1
    && Number.isInteger(face[0]) && face[0] >= 0 && face.every((v) => typeof v === "number" && Math.round(v * 100) / 100 === v));
}

/* The texts for `lists` of faces, as facesFrom() takes them. */
export function packFaces(lists) {
  const heads = [], corners = [], steps = [[], [], []];
  lists.forEach((faces) => {
    const met = new Map(), last = [0, 0, 0];
    faces.forEach(([material, ...at]) => {
      heads.push(material, at.length / 3);
      for (let i = 0; i < at.length; i += 3) {
        const p = at.slice(i, i + 3).map((v) => Math.round(v * 100)), key = p.join();
        corners.push(met.has(key) ? met.size - met.get(key) : 0);
        if (met.has(key)) continue;
        met.set(key, met.size);
        p.forEach((n, k) => {
          const by = n - last[k];
          steps[k].push(by < 0 ? -2 * by - 1 : 2 * by);
          last[k] = n;
        });
      }
    });
  });
  return [heads, corners, ...steps].map((numbers) => numbers.map(written).join(""));
}

/* `value` as JavaScript, its lists of faces, added to `lists`, as calls of next(). */
function code(value, lists) {
  if (isFaces(value)) {
    lists.push(value);
    return `next(${value.length})`;
  }
  if (Array.isArray(value)) return `[${value.map((v) => code(v, lists)).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}:${code(v, lists)}`).join(",")}}`;
  return JSON.stringify(value);
}

/* The module of models `name`, exporting `models`, for a script in a directory beside world/. */
export function packedModule(name, models) {
  const lists = [], text = code(models, lists), packed = packFaces(lists), next = facesFrom(...packed);
  /* What was -0 comes back as 0. */
  lists.forEach((faces) => { assert.deepEqual(next(faces.length), faces.map((face) => face.map((v) => v + 0)), `${name}: its faces do not come back the same`); });
  return `import { facesFrom } from "../world/faces.js";\n\nconst next = facesFrom(${packed.map((t) => JSON.stringify(t)).join(", ")});\nexport const ${name} = ${text};\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const exported = Object.entries(await import(pathToFileURL(process.argv[2]).href));
  if (exported.length !== 1) throw new Error(`${process.argv[2]}: exports ${exported.length} names, not one`);
  process.stdout.write(packedModule(...exported[0]));
}
