/*
 * The sea's palette animation (palette.cpp DoPaletteAnimations()).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_TERRAIN, CELL_H, ROW_WATER } from "./map.js";

export var waterMethods = {};

/* _extra_palette_values.dark_water (table/palettes.h). OpenTTD cycles
 * these through palette entries 245-249. The OpenGFX sea is drawn in
 * static entries 217-221, which hold the same five colours, so moving
 * each sea pixel along the cycle animates it as if it used 245-249. */
var DARK_WATER = [[32, 68, 112], [36, 72, 116], [40, 76, 120], [44, 80, 124], [48, 84, 128]];
var CYCLES = DARK_WATER.length;
/* palette_animation_counter goes up by 8 every tick. */
var COUNTER_STEP = 8;
var TICK_MS = 27;

/* The cycle step at counter c: EXTR(320, EPV_CYCLES_DARK_WATER). */
function darkWaterStep(c) {
  return (((c * 320) & 0xffff) * CYCLES) >> 16;
}

/* One copy of the terrain atlas per cycle step, the sea row recoloured. */
function recolouredAtlases(atlas) {
  var w = atlas.width, top = ROW_WATER * CELL_H;
  var key = {};
  DARK_WATER.forEach(function (c, i) { key[(c[0] << 16) | (c[1] << 8) | c[2]] = i; });
  return DARK_WATER.map(function (_, step) {
    var c = document.createElement("canvas");
    c.width = w;
    c.height = atlas.height;
    var ctx = c.getContext("2d");
    ctx.drawImage(atlas, 0, 0);
    var img = ctx.getImageData(0, top, w, CELL_H), d = img.data;
    for (var p = 0; p < d.length; p += 4) {
      var i = key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]];
      if (i === undefined || d[p + 3] === 0) continue;
      var to = DARK_WATER[(i + step) % CYCLES];
      d[p] = to[0];
      d[p + 1] = to[1];
      d[p + 2] = to[2];
    }
    ctx.putImageData(img, 0, top);
    return c;
  });
}

waterMethods.attachWater = function (atlas) {
  this.water = { atlases: recolouredAtlases(atlas), ms: 0, step: 0 };
  this.updateMode();
};

/* Advance the cycle; the cached ground is redrawn when the step changes. */
waterMethods.updateWater = function (dt) {
  var water = this.water;
  if (!water) return;
  water.ms += dt * 1000;
  var step = darkWaterStep(Math.floor(water.ms / TICK_MS) * COUNTER_STEP);
  if (step === water.step) return;
  water.step = step;
  this.groundDirty = true;
};

/* The terrain atlas for this cycle step. */
waterMethods.terrainAtlas = function () {
  return this.water ? this.water.atlases[this.water.step] : this.atlases[ATLAS_TERRAIN];
};
