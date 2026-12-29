import assert from "node:assert/strict";
import { test } from "node:test";
import { zoomOf } from "../assets/js/page/vehiclewindow.js";
import { STATION_MODELS } from "../assets/js/render/stationmodels.js";
import { STATIONS, stationPart, stationPicture, stationViewMethods } from "../assets/js/render/stations.js";
import { stillPicture } from "../assets/js/render/still.js";
import { markPanes } from "../assets/js/render/citylights.js";
import { WINDOW_ALPHA } from "../assets/js/render/shaders/citylights.js";
import { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_STOPS } from "../assets/js/world/map.js";
import { DOCK_CELLS } from "../assets/js/world/ports.js";
import { PLATFORM_LENGTH, STATION_CELLS } from "../assets/js/world/rails.js";
import { STOP_CELLS } from "../assets/js/world/stops.js";
import { SPRITE_FIELDS, tileSprites } from "../assets/js/world/tiles.js";
import { checkModels, countDrawn, drawWhole, worldOf } from "./helpers.mjs";

test("the stations' parts are low-poly, their faces convex and flat", () => { checkModels(STATION_MODELS, 0, 300, "part"); });

test("each part has a cell of its own in its atlas, with all of its picture", () => {
  /* The stops' slots are 66 by 70, eight to a row; the railway's 64 by 48. */
  [[STOP_CELLS, 66, 70, DOCK_CELLS], [STATION_CELLS, 64, 48, []]].forEach(([cells, slotW, slotH, others]) => {
    Object.entries(cells).forEach(([id, [x, y, w, h, left, top]]) => {
      assert.ok(x % slotW === 0 && y % slotH === 0 && w < slotW && h < slotH, `${id} in its slot`);
      others.forEach((c) => { assert.ok(x >= c[0] + c[2] || c[0] >= x + w || y >= c[1] + c[3] || c[1] >= y + h, id); });
      const all = stillPicture(STATION_MODELS, stationPart(id), w + 80, h + 80, left - 40, top - 40);
      assert.equal(countDrawn(stationPicture(id)), countDrawn(all), `none of ${id} is cut off`);
    });
  });
});

test("each part stands on its tile, along the edge it is drawn for", () => {
  [...Object.keys(STOP_CELLS), ...Object.keys(STATION_CELLS)].forEach((id) => {
    for (const face of stationPart(id)) {
      for (let i = 1; i < face.length; i += 3) {
        const x = (-face[i + 1] - face[i]) / 4, y = (face[i] - face[i + 1]) / 4;
        /* The roofs and signs a little over it. */
        assert.ok(x > -1.6 && x < 17.6 && y > -1.6 && y < 17.6, `${id}: ${x}, ${y}`);
      }
    }
  });
});

test("the railway stations' buildings have windows to light at night, the platforms none", () => {
  const lit = (id) => {
    const { data, width } = stationPicture(id), copy = data.slice();
    markPanes(copy, width);
    return copy.filter((v, i) => i % 4 === 3 && v === Math.round(WINDOW_ALPHA * 255)).length;
  };
  [1073, 1074].forEach((id) => { assert.ok(lit(id) >= 12, `${id}: ${lit(id)}`); });
  [1069, 1070, 1071, 1072].forEach((id) => { assert.equal(lit(id), 0, `${id}`); });
});

test("a station stays in its window whichever way it is turned", () => {
  Object.entries({ busstation: [4, 160, 120], truckstation: [4, 160, 120], busstop: [2, 160, 120], railstation: [2, 320, 240] }).forEach(([kind, [types, w, h]]) => {
    assert.equal(STATIONS[kind].models.length, types);
    for (let type = 0; type < types; type++) {
      const zoom = zoomOf(kind, type);
      assert.ok(zoom > 1, `${kind}: zoom ${zoom}`);
      for (const tilt of [0, Math.PI / 6, Math.PI / 2]) {
        for (let i = 0; i < 4; i++) assert.ok(countDrawn(drawWhole(STATIONS[kind], type, i * Math.PI / 4, tilt, zoom, w, h)) > 500);
      }
    }
  });
});

test("a press finds every kind of station by its parts, and which way it stands", () => {
  const w = worldOf(3), found = new Set();
  const view = Object.assign(Object.create(stationViewMethods), { world: { ...w, isInner: () => false }, scale: 1, originAtScreen: () => [0, 0] });
  Object.setPrototypeOf(view.world, Object.getPrototypeOf(w));
  for (let t = 0; t < w.size * w.size; t++) {
    const x = t % w.size, y = (t - x) / w.size, stop = w.stopTile[t], rail = w.station[t];
    if (stop < 0 && rail < 0) continue;
    const [kind, type] = rail >= 0 ? ["railstation", rail % 2] : stop >= 8 ? ["busstop", stop - 8] : [stop >= 4 ? "truckstation" : "busstation", stop % 4];
    (rail >= 0 ? w.stationPartsAt(x, y) : w.stopPartsAt(x, y)).forEach(({ id, e }) => {
      const pic = stationPicture(id), p = pic.data.findIndex((v, i) => i % 4 === 3 && v) >> 2;
      assert.deepEqual(view.stationAt(e[5] + p % pic.width, e[6] + Math.floor(p / pic.width)), { kind, type }, `${id}`);
    });
    found.add(kind);
  }
  assert.equal(found.size, 4, [...found].join());
  assert.equal(view.stationAt(-1e5, -1e5), null);
  assert.equal(PLATFORM_LENGTH, 4);
});

test("a stop's front shelters are drawn before the airport and the factories in front of them", () => {
  let both = 0;
  for (const seed of [1, 3]) {
    const { sprites, parentStart, parentEnd } = tileSprites(worldOf(seed));
    parentStart.forEach((start, t) => {
      const atlases = [];
      for (let i = start; i < parentEnd[t]; i += SPRITE_FIELDS) atlases.push(sprites[i]);
      const built = atlases.findIndex((a) => a === ATLAS_AIRPORT || a === ATLAS_FACTORY), stop = atlases.lastIndexOf(ATLAS_STOPS);
      if (built < 0 || stop < 0) return;
      both++;
      assert.ok(stop < built, `seed ${seed}, tile ${t}: ${atlases}`);
    });
  }
  assert.ok(both > 0);
});
