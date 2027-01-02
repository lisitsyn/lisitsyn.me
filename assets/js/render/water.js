/*
 * The ground, drawn by WebGL 2 where it works: the ground sprites, trees
 * and buildings from a list of them on the GPU, the grass with a surface
 * (grass.js), the shadows of the clouds (clouds.js) on all of it, the
 * vehicles, and the sea, drawn by a pixel shader instead of sprites.
 * This is the renderer and what it is given each frame; the shaders it
 * draws with are in shaders/, as every shader is: the waves, the sea, the
 * land, the sprites, the vehicles and the clouds, and what they share
 * (common.js, screen.js).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_STOPS, ATLAS_TERRAIN, ATLAS_TOWN, CELL_H, ROW_WATER } from "../world/map.js";
import { cityGlow, groundTexels, markAirportWindows, markDepotWindows, markFactoryWindows, markStationWindows, markWindows } from "./citylights.js";
import { CLOUDS_GLSL, CLOUD_MIDDLE, MAX_PUSHES, PUSH_LIFE } from "./shaders/clouds.js";
import { cloudKeys, cloudWindAt, makeClouds, skySeconds } from "./clouds.js";
import { GROUND_MARGIN, frameOf, groundToDraw, mapValues } from "./frame.js";
import { twoSteps } from "./keyframes.js";
import { drawsInSoftware } from "./software.js";
import { depthField } from "./swell.js";
import { coastShaders } from "./shaders/beach.js";
import { markBeach } from "./beach.js";
import { CROSSING_GROUND } from "../world/rails.js";
import { LAND_STEPS } from "../world/land.js";
import { trackCells } from "../world/track.js";
import { waysTexture } from "./ways.js";
import { RIPPLE_REACH } from "./shaders/grass.js";
import { markGrass, markVerges } from "./grass.js";
import { makeTexture, program, programs, useDisplayP3 } from "./gl.js";
import { LIVE_SIZE, glMeshes, layOutPoses } from "./meshes.js";
import { LIVE } from "../vehicles/poses.js";
import { mipLevels } from "./gpu.js";
import { cpu, mark, now as profileNow } from "./profile.js";
import { EFFECT_REFLECTIONS, FLAG_CLOUD_PUSH, MODE_NIGHT, SHOW_SHIPS, isOn } from "../page/settings.js";
import { sunKey } from "../page/daylight.js";
import { nextTask } from "../page/tasks.js";
import { standsOf } from "./stands.js";
import { SHADE_CELL } from "./shaders/sun.js";
import { GLOW, MARK, MARK_TEST, MOST_ORDER_LEAN, ORDER_LEANS, OVER_ALL, SHADOW, SHADOW_SOFT, STANDING } from "./shaders/common.js";
import { CASCADES, FFT_SHADER, SPECTRUM_SHADER, WAVE_PAIRS, initialSpectra, pairLoops, waveWeights } from "./shaders/waves.js";
import { REFLECT_BLUR, REFLECT_WOBBLE, SEA_SHADER } from "./shaders/sea.js";
import { GLOW_COLUMNS_SHADER, GLOW_ROWS_SHADER } from "./shaders/citylights.js";
import { COMPOSITE_SHADER, DRAPE_SHADER, GRASS_SHADER, HINTS_SHADER, SHADE_SHADER, SMOOTH_VEHICLE_SHADER, UPSCALE_SHADER } from "./shaders/land.js";
import { ORDER_BASE, SPRITE_FIELDS, SPRITE_SHADER, SPRITE_VERTEX_SHADER } from "./shaders/sprites.js";
import { AIRCRAFT_SHADER, BALL_FIELDS, BALL_SHADER, BALL_VERTEX_SHADER, PLANE_VERTEX_SHADER, REFLECTION_SHADER, VEHICLE_FIELDS, VEHICLE_SHADER, VEHICLE_VERTEX_SHADER } from "./shaders/vehicles.js";
import { DOT_FIELDS, DOT_SHADER, DOT_VERTEX_SHADER } from "./shaders/dots.js";
import { PUFF_FIELDS, PUFF_SHADER, PUFF_VERTEX_SHADER } from "./shaders/smoke.js";
import { CHART_SHADER } from "./shaders/chart.js";
import { WAKE_SHADER, WAKE_VERTEX_SHADER } from "./shaders/wakes.js";
import { pixelRatio } from "../page/browser.js";
import { copyOf, penOf } from "./pen.js";
import { camera, groundUnder, nearness, screenOf, tileOrder } from "../world/camera.js";
import { clamp } from "../world/clamp.js";

export const waterMethods = {};

/* The colours of water in the OpenGFX sea and shore sprites: the sea
 * (palette entries 217-221) and the wash along the shore. Only where
 * these are does the sea get drawn. */
const WATER_COLOURS = [[32, 68, 112], [36, 72, 116], [40, 76, 120], [44, 80, 124], [48, 84, 128], [68, 96, 140], [72, 100, 144], [100, 132, 168]];
/* What water becomes in the terrain atlas with reduced motion or
 * without WebGL 2: still water of one colour. */
const STILL_WATER = [34, 52, 58];

/* The terrain atlas with water's colours in the water row replaced by colour. */
function recolouredAtlas(atlas, colour) {
  const w = atlas.width, top = ROW_WATER * CELL_H, key = {};
  WATER_COLOURS.forEach((c) => { key[(c[0] << 16) | (c[1] << 8) | c[2]] = true; });
  const c = copyOf(atlas), ctx = penOf(c);
  const img = ctx.getImageData(0, top, w, CELL_H), d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    if (!key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]] || d[p + 3] === 0) continue;
    d[p] = colour[0];
    d[p + 1] = colour[1];
    d[p + 2] = colour[2];
  }
  ctx.putImageData(img, 0, top);
  return c;
}

/* The vehicles' images (see vehicleSprites() in viewport.js), but the
 * rail atlas's, which the GPU has, stacked in one canvas for it, in
 * `pack` as { images, y, canvas, width, height }: made anew when
 * `vehicles` bring one it has not got, as the images load one by one;
 * returns whether it was. The texture the canvas goes in is `width` by
 * `height`: from row `top`, below the images, it has room for the cells
 * the 3D models are drawn in every frame, laid out in `laid`
 * (layOutPoses() in meshes.js). */
function packVehicles(pack, vehicles, rail) {
  let images = pack.images || (pack.images = []), added = !pack.canvas;
  pack.laid = layOutPoses(pack.laid || {}, vehicles.map((v) => v.e).filter(Boolean));
  vehicles.forEach((v) => {
    if (!v.e) return;
    const img = v.e[0];
    if (img === LIVE) return;
    if (img === rail || images.includes(img)) return;
    images.push(img);
    added = true;
  });
  if (!added) return false;
  let w = 1, h = 0;
  pack.y = images.map((img) => {
    const y = h;
    h += img.height;
    w = Math.max(w, img.width);
    return y;
  });
  const c = pack.canvas || (pack.canvas = document.createElement("canvas"));
  c.width = w;
  c.height = Math.max(h, 1);
  const ctx = penOf(c);
  ctx.clearRect(0, 0, c.width, c.height);
  images.forEach((img, i) => { ctx.drawImage(img, 0, pack.y[i]); });
  pack.width = Math.max(w, LIVE_SIZE);
  pack.top = c.height;
  pack.height = c.height + LIVE_SIZE;
  return true;
}

/* The row of `pack`'s texture that image `img` starts at. */
function rowOf(pack, img) {
  return img === LIVE ? pack.top : pack.y[pack.images.indexOf(img)];
}

/* `pack` onto the texture bound to the active unit: its images, if they
 * are `anew`, and its models, drawn by `meshes` (glMeshes()). */
function uploadPack(gl, pack, anew, meshes) {
  if (anew) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, pack.width, pack.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, pack.canvas);
  }
  meshes.draw(pack.top, pack.laid);
}

/* The order vehicle `v` is drawn in among what stands on the tiles: its
 * tile's; or, on a turned map, how near its middle is, AHEAD more, as it is
 * some way across, and in the fraction how much nearer each pixel to the right
 * is, for a long one at a slant (orderAt() in shaders/common.js). */
const AHEAD = 2;
function orderOf(v) {
  if (!camera.redrawn) return tileOrder(v.tx, v.ty) + ORDER_BASE;
  if (!Number.isFinite(v.depth)) return OVER_ALL;
  const turn = v.e.pose?.turn, lean = turn === undefined ? 0 : clamp(-Math.tan(turn) / 2, -MOST_ORDER_LEAN, MOST_ORDER_LEAN);
  return Math.round(v.depth) + AHEAD + ORDER_BASE + (turn === undefined ? 0 : 0.5 + lean / ORDER_LEANS);
}

/* `vehicles` as instances for VEHICLE_SHADER into `data`: their places in
 * `pack` or the rail atlas, and on the land's layer, whose pixel i covers
 * canvas pixels from phase + (i - 1) * scale (see COMPOSITE_SHADER).
 * Returns how many, and how many come before the Swiss roll's entry
 * (rollEntry() in swissroll.js), which BALL_SHADER draws in between. */
function vehicleInstances(pack, vehicles, rail, phase, scale, data) {
  let n = 0, split = -1;
  vehicles.forEach((v) => {
    if (v.roll) {
      split = n;
      return;
    }
    const e = v.e, onRail = e[0] === rail, sy = e[2] + (onRail ? 0 : rowOf(pack, e[0]));
    /* Lit entries (lamps) are as bright as the glowing ones but behind what is nearer. */
    /* A shadow (shadowOf() in vehicles/shadows.js) reaches as far round its sprite as it is soft. */
    const soft = v.shadow ? Math.round(e.cast.soft) : 0;
    const kind = v.glow || v.lit ? GLOW : v.shadow ? SHADOW + soft * SHADOW_SOFT : onRail ? 1 : v.standing || v.over ? STANDING : 0;
    data.set([e[1], sy, e[3], e[4], (e[5] - phase[0]) / scale + 1 - soft, (e[6] - phase[1]) / scale + 1 - soft, e[7] / scale + 2 * soft, e[8] / scale + 2 * soft,
      kind, v.shadow ? OVER_ALL + e.cast.shade : v.glow || v.over ? OVER_ALL : orderOf(v)], n * VEHICLE_FIELDS);
    n++;
  });
  return { count: n, split: split < 0 ? n : split, roll: split >= 0 };
}

/* The aircraft over the clouds and their lights, drawn with WebGL on a
 * canvas of their own over the clouds' (the clouds' is drawn at a lower
 * resolution, CLOUD_PIXEL in clouds.js), as WebGPU draws them
 * (drawAircraft() in watergpu.js): { canvas, lost, render(frame, list) },
 * for a frame from frameOf() (frame.js), list as drawImage()'s arguments,
 * a light's marked glow; or null where WebGL 2 cannot be had. Cleared only while there are some,
 * or were last time. */
export function makePlanes() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext && canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const p3 = useDisplayP3(gl), draw = program(gl, AIRCRAFT_SHADER, PLANE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]), meshes = glMeshes(gl);
  if (!draw || !meshes) return null;
  draw.give({ uPlanes: 0, uP3: p3, uHdrBoost: 0 });
  makeTexture(gl, 0, gl.NEAREST, gl.CLAMP_TO_EDGE);
  let array = gl.createVertexArray(), buffer = gl.createBuffer(), data = new Float32Array(0), pack = {}, shown = true;
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  [[1, 4, 0], [2, 4, 16], [3, 2, 32]].forEach((a) => {
    gl.enableVertexAttribArray(a[0]);
    gl.vertexAttribDivisor(a[0], 1);
    gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, VEHICLE_FIELDS * 4, a[2]);
  });
  const planes = { canvas, lost: false };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    planes.lost = true;
  });
  planes.render = function ({ width, height, values }, list) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      shown = true;
    }
    if (!list.length && !shown) return;
    shown = list.length > 0;
    mark(gl, "aircraft");
    if (list.length) {
      const anew = packVehicles(pack, list.map((e) => ({ e })), null);
      gl.activeTexture(gl.TEXTURE0);
      uploadPack(gl, pack, anew, meshes);
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (list.length) {
      if (data.length < list.length * VEHICLE_FIELDS) data = new Float32Array(list.length * VEHICLE_FIELDS * 2);
      list.forEach((e, i) => {
        data.set([e[1], e[2] + rowOf(pack, e[0]), e[3], e[4], e[5], e[6], e[7], e[8], e.glow ? GLOW : 0, e.sunlit ?? 1], i * VEHICLE_FIELDS);
      });
      draw.give(values);
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, list.length * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, list.length);
    }
    mark(gl, null);
  };
  return planes;
}

/* `vehicles` (as vehicleInstances() takes them) split into those drawn
 * on the land's layer, the shadows and the Swiss roll's place, and the
 * rest, drawn at full resolution (smoothInstances()): with the approach chart
 * shown (`chart`), the first `under` of them under it, then the aircraft. */
export function splitVehicles(vehicles, chart) {
  const layered = [], smooth = [], over = [];
  vehicles.forEach((v) => { (v.roll || v.shadow || !v.e ? layered : chart && v.plane ? over : smooth).push(v); });
  return { layered, smooth: smooth.concat(over), under: smooth.length };
}

/* `vehicles` as instances for SMOOTH_VEHICLE_SHADER into `data`: their
 * places in `pack` or the rail atlas, and on the canvas, in its pixels.
 * Returns how many. */
function smoothInstances(pack, vehicles, rail, data) {
  vehicles.forEach((v, n) => {
    const e = v.e, onRail = e[0] === rail, sy = e[2] + (onRail ? 0 : rowOf(pack, e[0]));
    const kind = v.glow || v.lit ? GLOW : onRail ? 1 : v.standing || v.over ? STANDING : 0;
    data.set([e[1], sy, e[3], e[4], e[5], e[6], e[7], e[8], kind, v.glow || v.over ? OVER_ALL : orderOf(v)], n * VEHICLE_FIELDS);
  });
  return vehicles.length;
}

/* The reflections of ships (shipReflectionSprites() in ships.js) and of
 * the waterfront's buildings (waterfront.js), each
 * [sheet, sx, sy, sw, sh, x, y, lit, atX, atY], a cell of the reflections'
 * sheet, where it goes in sprite pixels from the canvas's corner, and for
 * its windows, the share of its rooms lit all night and where its sprite
 * is, from the map's origin (none for a ship), as instances
 * for REFLECTION_SHADER into `data`, onto the reflection layer, which
 * starts `border` sprite pixels beyond the canvas; the sheet stacked in
 * `pack` (see packVehicles()). Returns how many. */
function reflectionInstances(pack, sprites, border, data) {
  sprites.forEach((p, i) => {
    const top = rowOf(pack, p[0]);
    data.set([p[1], top + p[2], p[8] ?? 0, p[9] ?? 0, p[5] + border, p[6] + border, p[3], p[4], p[7] ?? 0, 0], i * VEHICLE_FIELDS);
  });
  return sprites.length;
}

/* A texture of size n, and a framebuffer to draw into it. */
function target(gl, unit, n, format, filter) {
  makeTexture(gl, unit, filter, gl.REPEAT);
  const texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.texStorage2D(gl.TEXTURE_2D, filter === gl.NEAREST ? 1 : mipLevels(n), format, n, n);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return ok ? { texture, fb } : null;
}

/* Texture units: the ground, the shore distances, each cascade's waves
 * at the last step and at the next, one the FFT reads from, and then UPSCALE_SHADER the sea's windows, the sea, the
 * ships' reflections, the ground with its grass shaded, the atlases the
 * ground's sprites come from, the distances to the water, and the
 * clouds' two key frames (cloudKeys(), which uses the unit after them
 * too; then it has the clouds' shadow). */
const UNIT_GROUND = 0, UNIT_DEPTH = 1, UNIT_WAVES = 2, UNIT_WAVES_NEXT = UNIT_WAVES + CASCADES.length;
const UNIT_FFT = UNIT_WAVES_NEXT + CASCADES.length, UNIT_SEA = UNIT_FFT + 1, UNIT_REFLECT = UNIT_SEA + 1, UNIT_SHADED = UNIT_REFLECT + 1, UNIT_ATLAS = UNIT_SHADED + 1;
const UNIT_COAST_ROWS = UNIT_ATLAS + 8, UNIT_COAST = UNIT_COAST_ROWS + 1, UNIT_CLOUDS = UNIT_COAST + 1, UNIT_HEIGHT = UNIT_CLOUDS + 3, UNIT_TREES = UNIT_HEIGHT + 1, UNIT_LAND = UNIT_TREES + 1;
const UNIT_ORDER = UNIT_LAND + 1, UNIT_VEHICLES = UNIT_ORDER + 1, UNIT_VEHICLE_LAYER = UNIT_VEHICLES + 1, UNIT_REFLECT_PACK = UNIT_VEHICLE_LAYER + 1, UNIT_WAKES = UNIT_REFLECT_PACK + 1, UNIT_GLOW = UNIT_WAKES + 1, UNIT_SHADOW = UNIT_CLOUDS + 2;

/* What makeWaterShader() gives where the browser took its context away as it was made, rather than having none that will do. */
const LOST = { lost: true };
/* A WebGL 2 canvas that draws the ground with the sea on it, or null
 * without WebGL 2 on a GPU (drawsInSoftware()) or float render targets
 * (EXT_color_buffer_float). The
 * ground is drawn from `sprites` (tileSprites() in world/tiles.js), the
 * ground sprites ending at groundEnd, out of `atlases`; `unturned` is that
 * list of the unturned map (standsOf()). Its context can
 * be lost at any time (the GPU is reset, or the browser reclaims it),
 * after which shader.lost is true. A promise of it, as it is made a task at
 * a time (nextTask()). */
async function makeWaterShader(...map) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext && canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  if (!gl || drawsInSoftware(gl) || !gl.getExtension("EXT_color_buffer_float")) return null;
  try {
    const shader = await waterShaderOn(gl, canvas, ...map);
    return gl.isContextLost() ? LOST : shader;
  } catch (e) {
    if (gl.isContextLost()) return LOST;
    throw e;
  }
}
/* The same, on WebGL context gl of `canvas`. */
async function waterShaderOn(gl, canvas, world, period, sprites, groundEnd, atlases, unturned) {
  const p3 = useDisplayP3(gl);
  const instanced = ["aPos", "aFrom", "aTo", "aMeta"], coastSources = coastShaders(MARK_TEST);
  const made = programs(gl, {
    sea: [SEA_SHADER], spectrum: [SPECTRUM_SHADER], fft: [FFT_SHADER], composite: [COMPOSITE_SHADER], upscale: [UPSCALE_SHADER], grass: [GRASS_SHADER], drape: [DRAPE_SHADER], shade: [SHADE_SHADER], hints: [HINTS_SHADER], shadow: [CLOUDS_GLSL.shadow],
    sprite: [SPRITE_SHADER, SPRITE_VERTEX_SHADER, ["aPos", "aSource", "aRect", "aDepth"]],
    vehicle: [VEHICLE_SHADER, VEHICLE_VERTEX_SHADER, instanced], reflect: [REFLECTION_SHADER, VEHICLE_VERTEX_SHADER, instanced], wake: [WAKE_SHADER, WAKE_VERTEX_SHADER, instanced],
    ball: [BALL_SHADER, BALL_VERTEX_SHADER, ["aPos", "aBall", "aTint"]], smooth: [SMOOTH_VEHICLE_SHADER, PLANE_VERTEX_SHADER, instanced],
    puff: [PUFF_SHADER, PUFF_VERTEX_SHADER, ["aPos", "aPuff", "aLook"]], chart: [CHART_SHADER], dots: [DOT_SHADER, DOT_VERTEX_SHADER, ["aPos", "aDot"]],
    coastRows: [coastSources.rows], coastColumns: [coastSources.columns], glowRows: [GLOW_ROWS_SHADER], glowColumns: [GLOW_COLUMNS_SHADER],
  });
  if (!made) return null;
  const { sea, spectrum, fft, composite, upscale, grass, drape, shade, hints, shadow, sprite, vehicle, reflect, wake, ball, smooth, puff, chart, dots, coastRows, coastColumns, glowRows, glowColumns } = made;
  /* One triangle covering the whole target. */
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  /* After the triangle, which they are drawn with. */
  const skies = cloudKeys(gl, UNIT_CLOUDS);
  await nextTask();
  const meshes = glMeshes(gl);
  if (!skies || !meshes) return null;

  await nextTask();
  const n = world.size - 1;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  makeTexture(gl, UNIT_DEPTH, gl.LINEAR, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, depthField(world));
  /* The height of each tile corner, in levels, for groundPoint(); the
   * texture's linear filtering between them is World.pixelZ()'s. And the
   * lamps' light there and the forest's shade (groundTexels() in
   * citylights.js). */
  makeTexture(gl, UNIT_HEIGHT, gl.LINEAR, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, groundTexels(world));
  /* The smooth land, bound only while the ground is drawn (drawGround()). */
  makeTexture(gl, UNIT_FFT, gl.LINEAR, gl.REPEAT);
  const land = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n * LAND_STEPS, n * LAND_STEPS, 0, gl.RGBA, gl.UNSIGNED_BYTE, world.land);
  /* And the roads and the railway on it, bound only then too. */
  await nextTask();
  makeTexture(gl, UNIT_FFT, gl.NEAREST, gl.CLAMP_TO_EDGE);
  const ways = gl.getParameter(gl.TEXTURE_BINDING_2D), wayPictures = waysTexture(world);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, wayPictures.width, wayPictures.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, wayPictures.data);
  /* And how high what stands on it is, too. */
  await nextTask();
  makeTexture(gl, UNIT_FFT, gl.LINEAR, gl.REPEAT);
  const stands = gl.getParameter(gl.TEXTURE_BINDING_2D), standing = standsOf(world, unturned.sprites, unturned.groundEnd);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, standing.n, standing.n, 0, gl.RED, gl.UNSIGNED_BYTE, standing.data);
  /* And the light on it (SHADE_SHADER), drawn when the sun moves. */
  makeTexture(gl, UNIT_FFT, gl.LINEAR, gl.REPEAT);
  const shadeMap = gl.getParameter(gl.TEXTURE_BINDING_2D), shadeSize = period / SHADE_CELL, shadeBuffer = gl.createFramebuffer();
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, shadeSize, shadeSize);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadeBuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadeMap, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);

  /* Per cascade: its starting spectrum, two float targets the FFT goes
   * back and forth between, and the waves it ends in, with mipmaps, at
   * two pairs of steps (see WAVE_PAIRS). */
  await nextTask();
  const spectra = initialSpectra(period), cascades = [];
  for (let i = 0; i < CASCADES.length; i++) {
    const c = CASCADES[i];
    makeTexture(gl, UNIT_FFT, gl.NEAREST, gl.REPEAT);
    const h0 = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, c.n, c.n, 0, gl.RGBA, gl.FLOAT, spectra[i]);
    const ping = target(gl, UNIT_FFT, c.n, gl.RGBA32F, gl.NEAREST), pong = target(gl, UNIT_FFT, c.n, gl.RGBA32F, gl.NEAREST);
    const waves = [target(gl, UNIT_FFT, c.n, gl.RGBA16F, gl.LINEAR_MIPMAP_LINEAR), target(gl, UNIT_FFT, c.n, gl.RGBA16F, gl.LINEAR_MIPMAP_LINEAR)];
    if (!ping || !pong || !waves[0] || !waves[1]) return null;
    cascades.push({ n: c.n, size: period / c.repeats, h0, ping, pong, waves });
  }
  /* The sprites, as instances of a quad: their atlas and where in it
   * (aSource), and their size and offset (aRect), as SPRITE_FIELDS
   * integers each. They have a vertex array of their own, as the one
   * triangle the other passes draw has only three vertices. */
  const spriteArray = gl.createVertexArray(), spriteBuffer = gl.createBuffer();
  gl.bindVertexArray(spriteArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, sprites, gl.STATIC_DRAW);
  [1, 2, 3].forEach((loc) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribDivisor(loc, 1);
  });
  gl.bindVertexArray(null);
  /* The vehicles in view, as instances too, VEHICLE_FIELDS floats each,
   * written anew every frame. */
  let vehicleArray = gl.createVertexArray(), vehicleBuffer = gl.createBuffer(), vehicleData = new Float32Array(0);
  /* Point the instances at the first-th in the buffer: WebGL 2 draws
   * have no first instance. */
  function vehicleFrom(first) {
    gl.bindVertexArray(vehicleArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, vehicleBuffer);
    [[1, 4, 0], [2, 4, 16], [3, 2, 32]].forEach((a) => {
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribDivisor(a[0], 1);
      gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, VEHICLE_FIELDS * 4, first * VEHICLE_FIELDS * 4 + a[2]);
    });
  }
  vehicleFrom(0);
  gl.bindVertexArray(null);
  /* The Swiss roll's balls, upright and reflected (see BALL_SHADER). */
  const ballArray = gl.createVertexArray(), ballBuffers = [gl.createBuffer(), gl.createBuffer()];
  function ballsFrom(i) {
    gl.bindVertexArray(ballArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, ballBuffers[i]);
    [[1, 2, 0], [2, 4, 8]].forEach((a) => {
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribDivisor(a[0], 1);
      gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, BALL_FIELDS * 4, a[2]);
    });
  }
  ballsFrom(0);
  gl.bindVertexArray(null);
  /* The smoke's puffs (see PUFF_SHADER). */
  const puffArray = gl.createVertexArray(), puffBuffer = gl.createBuffer();
  gl.bindVertexArray(puffArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, puffBuffer);
  [[1, 4, 0], [2, 2, 16]].forEach((a) => {
    gl.enableVertexAttribArray(a[0]);
    gl.vertexAttribDivisor(a[0], 1);
    gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, PUFF_FIELDS * 4, a[2]);
  });
  gl.bindVertexArray(null);
  /* The sea lanes' dots (see DOT_SHADER), written when they are laid anew. */
  const dotArray = gl.createVertexArray(), dotBuffer = gl.createBuffer();
  let dotsFor = null;
  gl.bindVertexArray(dotArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuffer);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribDivisor(1, 1);
  gl.vertexAttribPointer(1, DOT_FIELDS, gl.FLOAT, false, DOT_FIELDS * 4, 0);
  gl.bindVertexArray(null);
  /* The balls' instances, written when the roll moves (see rollBalls()). */
  const ballsFor = [null, null];
  function uploadBalls(i, data) {
    ballsFrom(i);
    if (ballsFor[i] !== data) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      ballsFor[i] = data;
    }
  }
  let layers = [[0, groundEnd / SPRITE_FIELDS], [groundEnd / SPRITE_FIELDS, sprites.length / SPRITE_FIELDS]];
  await nextTask();
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  atlases.forEach((image, i) => {
    makeTexture(gl, UNIT_ATLAS + i, gl.NEAREST, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  /* What never changes, and which unit each texture is on. */
  const fixed = mapValues(world, period, p3, 0);
  Object.values(made).forEach((p) => { p.give(fixed); });
  const clouds = { uClouds: UNIT_CLOUDS, uCloudsNext: UNIT_CLOUDS + 1 };
  sprite.give({ uAtlas: atlases.map((_, i) => UNIT_ATLAS + i) });
  chart.give({ uChart: UNIT_FFT });
  reflect.give({ uVehicles: UNIT_REFLECT_PACK });
  ball.give({ uOrder: UNIT_ORDER });
  vehicle.give({ uVehicles: UNIT_VEHICLES, uRail: UNIT_ATLAS + ATLAS_RAIL, uOrder: UNIT_ORDER });
  smooth.give({ uShadow: UNIT_SHADOW, uVehicles: UNIT_VEHICLES, uRail: UNIT_ATLAS + ATLAS_RAIL, uOrder: UNIT_ORDER, uVehicleLayer: UNIT_VEHICLE_LAYER, uHeight: UNIT_HEIGHT, uShade: UNIT_FFT });
  sea.give({
    ...clouds, uShadow: UNIT_SHADOW, uGround: UNIT_GROUND, uDepth: UNIT_DEPTH, uReflect: UNIT_REFLECT, uWakes: UNIT_WAKES,
    uWaves: CASCADES.map((_, i) => UNIT_WAVES + i), uWavesNext: CASCADES.map((_, i) => UNIT_WAVES_NEXT + i),
  });
  grass.give({ uGround: UNIT_GROUND, uCoast: UNIT_COAST, uHeight: UNIT_HEIGHT, uOrder: UNIT_ORDER, uLand: UNIT_FFT, uStands: UNIT_COAST_ROWS, uShade: UNIT_SHADED });
  shade.give({ uHeight: UNIT_HEIGHT, uStands: UNIT_COAST_ROWS });
  drape.give({ uFlat: UNIT_COAST_ROWS, uFlatOrder: UNIT_COAST, uHeight: UNIT_HEIGHT, uLand: UNIT_FFT, uWays: UNIT_SHADED });
  coastRows.give({ uGround: UNIT_GROUND });
  coastColumns.give({ uRows: UNIT_COAST_ROWS });
  glowRows.give({ uGround: UNIT_GROUND, uOrder: UNIT_ORDER });
  glowColumns.give({ uGround: UNIT_COAST_ROWS });
  shadow.give(clouds);
  hints.give({ uTrees: UNIT_COAST_ROWS, uOrder: UNIT_ORDER, uHeight: UNIT_HEIGHT });
  composite.give({ uShadow: UNIT_SHADOW, uGlow: UNIT_GLOW, uGround: UNIT_SHADED, uVehicleLayer: UNIT_VEHICLE_LAYER, uHeight: UNIT_HEIGHT, uOrder: UNIT_ORDER, uTrees: UNIT_TREES });
  upscale.give({ uLand: UNIT_LAND, uSea: UNIT_SEA, uSeaWindows: UNIT_FFT });
  puff.give({ uUp: -1 });
  dots.give({ uUp: -1 });
  spectrum.give({ uH0: UNIT_FFT });
  fft.give({ uInput: UNIT_FFT });
  /* The ground, and the ground with its grass shaded, at full
   * resolution: a texture on `unit` and a framebuffer to draw into it,
   * in `held`, made anew when the canvas changes size. */
  function fullTarget(held, unit, w, h, format, filter) {
    if (held.target && held.target.w === w && held.target.h === h) return held.target;
    if (held.target) {
      gl.deleteTexture(held.target.texture);
      if (held.target.trees) gl.deleteTexture(held.target.trees);
      if (held.target.order) gl.deleteTexture(held.target.order);
      gl.deleteFramebuffer(held.target.fb);
    }
    makeTexture(gl, unit, filter || gl.NEAREST, gl.CLAMP_TO_EDGE);
    const texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format || gl.RGBA8, w, h);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    held.target = { w, h, texture, fb };
    drawnFor = null;
    return held.target;
  }
  let flatHeld = {}, flatOrderHeld = {}, groundHeld = {}, shadedHeld = {}, rowsHeld = {}, coastHeld = {}, landHeld = {}, vehicleLayerHeld = {}, hintsHeld = {}, scratchHeld = {}, shadowHeld = {}, reflectHeld = {}, wakeHeld = {}, glowHeld = {}, pack = {}, reflectPack = {}, drawnFor = null, drawnFrame = null, glowFor = null, shadeFor = null;

  function bindTo(unit, texture) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }
  /* The ground into its target: the ground's sprites, on black, in
   * every copy of the map in view (`copies`, their origins), laid on the
   * smooth land (DRAPE_SHADER), then what stands on them; then how far
   * each sprite pixel is from the water; and then the ground with its
   * grass and beaches shaded. Only the `fresh` part of it, where the rest was kept
   * (groundToDraw()). */
  function drawGround(copies, { low, origin, values }, { fresh, around, beyond }) {
    const w = low.w, h = low.h;
    const ground = fullTarget(groundHeld, UNIT_GROUND, w, h), shaded = fullTarget(shadedHeld, UNIT_SHADED, w, h);
    mark(gl, "ground sprites");
    /* All the units are taken: these borrow the coast's, which comes after,
     * and the roads the shaded ground's. */
    const flat = fullTarget(flatHeld, UNIT_COAST_ROWS, w, h), flatOrder = fullTarget(flatOrderHeld, UNIT_COAST, w, h);
    const rows = fullTarget(rowsHeld, UNIT_COAST_ROWS, w, h), coast = fullTarget(coastHeld, UNIT_COAST, w, h, gl.R8);
    gl.bindFramebuffer(gl.FRAMEBUFFER, ground.fb);
    /* The trees' mask (see the sprite shader) beside the ground. */
    if (ground.trees === undefined) {
      makeTexture(gl, UNIT_COAST_ROWS, gl.NEAREST, gl.CLAMP_TO_EDGE);
      ground.trees = gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, ground.trees, 0);
      /* And the order of the tile each pixel's tree or building is on. */
      makeTexture(gl, UNIT_ORDER, gl.NEAREST, gl.CLAMP_TO_EDGE);
      ground.order = gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, ground.order, 0);
      gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    }
    /* The trees' mask has nothing in it yet. */
    gl.bindFramebuffer(gl.FRAMEBUFFER, flat.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, ground.trees, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, flatOrder.texture, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(...beyond);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 0]);
    const mapAt = low.at(origin);
    /* The ground's own size, and a pixel of it to each sprite pixel. */
    const own = { uSize: [w, h], uScale: 1 };
    sprite.give(values, own);
    gl.bindVertexArray(spriteArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
    layers.forEach((layer, i) => {
      if (i === 1) {
        mark(gl, "ground drape");
        gl.bindVertexArray(null);
        bindTo(UNIT_COAST_ROWS, flat.texture);
        bindTo(UNIT_COAST, flatOrder.texture);
        bindTo(UNIT_FFT, land);
        bindTo(UNIT_SHADED, ways);
        gl.bindFramebuffer(gl.FRAMEBUFFER, ground.fb);
        gl.scissor(...around);
        drape.give({ uOrigin: mapAt });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        bindTo(UNIT_SHADED, shaded.texture);
        mark(gl, "ground sprites");
        gl.useProgram(sprite);
        gl.bindVertexArray(spriteArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
      }
      const bytes = layer[0] * SPRITE_FIELDS * 4, stride = SPRITE_FIELDS * 4;
      gl.vertexAttribIPointer(1, 3, gl.INT, stride, bytes);
      gl.vertexAttribIPointer(2, 4, gl.INT, stride, bytes + 12);
      gl.vertexAttribIPointer(3, 1, gl.INT, stride, bytes + 28);
      copies.forEach((o) => {
        const at = low.at(o);
        sprite.give({ uOrigin: at, uDepthBase: Math.round(o[2] * (world.size - 1) * 16) });
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, layer[1] - layer[0]);
      });
    });
    gl.bindVertexArray(null);
    mark(gl, "ground hints");
    gl.scissor(...fresh);
    bindTo(UNIT_COAST_ROWS, ground.trees);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fullTarget(hintsHeld, UNIT_TREES, w, h).fb);
    hints.give(values, { uOrigin: mapAt });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, "ground coast");
    bindTo(UNIT_COAST_ROWS, rows.texture);
    bindTo(UNIT_COAST, coast.texture);
    gl.scissor(...around);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rows.fb);
    coastRows.give(own);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.scissor(...fresh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, coast.fb);
    coastColumns.give(values);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    bindTo(UNIT_COAST_ROWS, stands);
    if (shadeFor !== sunKey()) {
      mark(gl, "ground shade");
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadeBuffer);
      gl.viewport(0, 0, shadeSize, shadeSize);
      shade.give(values);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.viewport(0, 0, w, h);
      gl.enable(gl.SCISSOR_TEST);
      shadeFor = sunKey();
    }
    mark(gl, "ground grass");
    gl.bindFramebuffer(gl.FRAMEBUFFER, shaded.fb);
    bindTo(UNIT_SHADED, shadeMap);
    grass.give(values, { ...own, uOrigin: mapAt });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    bindTo(UNIT_SHADED, shaded.texture);
    gl.disable(gl.SCISSOR_TEST);
    mark(gl, null);
  }
  /* Move what is drawn of the ground along, by way of a texture of its own, as
   * none can be copied onto itself. */
  function moveGround({ low }, { from, to, size }, glowing) {
    mark(gl, "ground move");
    const scratch = fullTarget(scratchHeld, UNIT_COAST_ROWS, low.w, low.h), ground = groundHeld.target;
    function move(fb, texture, attachment = gl.COLOR_ATTACHMENT0) {
      gl.activeTexture(gl.TEXTURE0 + UNIT_COAST_ROWS);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.readBuffer(attachment);
      gl.bindTexture(gl.TEXTURE_2D, scratch.texture);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, ...to, ...from, ...size);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, scratch.fb);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, ...to, ...to, ...size);
    }
    move(ground.fb, ground.texture);
    move(ground.fb, ground.order, gl.COLOR_ATTACHMENT2);
    move(hintsHeld.target.fb, hintsHeld.target.texture);
    move(shadedHeld.target.fb, shadedHeld.target.texture);
    if (glowing) move(glowHeld.target.fb, glowHeld.target.texture);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }
  /* The glow round the lit windows (GLOW_ROWS_SHADER), by way of the
   * coast's rows, which are done with once the ground is drawn: all of it, or
   * as much as drawGround() drew. */
  function drawGlow({ low, values }, { fresh, around }) {
    const rows = fullTarget(rowsHeld, UNIT_COAST_ROWS, low.w, low.h), glow = fullTarget(glowHeld, UNIT_GLOW, low.w, low.h);
    mark(gl, "window glow");
    bindTo(UNIT_COAST_ROWS, rows.texture);
    gl.viewport(0, 0, low.w, low.h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(...around);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rows.fb);
    glowRows.give(values);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.scissor(...fresh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glow.fb);
    glowColumns.give(values);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    mark(gl, null);
  }
  /* The sea at low resolution, made to fit the canvas when it changes size. */
  let low = null;
  function lowTarget(w, h) {
    if (low && low.w === w && low.h === h) return low;
    if (low) {
      gl.deleteTexture(low.texture);
      gl.deleteTexture(low.windows);
      gl.deleteFramebuffer(low.fb);
    }
    makeTexture(gl, UNIT_SEA, gl.LINEAR, gl.CLAMP_TO_EDGE);
    const texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    /* The lit windows it mirrors, for UPSCALE_SHADER. */
    makeTexture(gl, UNIT_FFT, gl.LINEAR, gl.CLAMP_TO_EDGE);
    const windows = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, windows, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    low = { w, h, texture, windows, fb };
    return low;
  }

  /* The waves at pair of steps `pair` (see WAVE_PAIRS) into slot `slot` of each
   * cascade's waves: the spectrum, then an inverse FFT along x and along
   * y, the last stage into the waves. */
  function simulate(pair, slot) {
    const loops = pairLoops(pair);
    gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
    cascades.forEach((c, i) => {
      gl.viewport(0, 0, c.n, c.n);
      spectrum.give({ uN: c.n, uSize: c.size, ...loops });
      gl.bindTexture(gl.TEXTURE_2D, c.h0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, c.ping.fb);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      let from = c.ping, to = c.pong, stages = Math.log2(c.n);
      for (let s = 0; s < 2 * stages; s++) {
        fft.give({ uN: c.n, uAxis: s < stages ? 1 : 0, uSub: 2**(s % stages + 1) });
        gl.bindTexture(gl.TEXTURE_2D, from.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, s === 2 * stages - 1 ? c.waves[slot].fb : to.fb);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const swap = from; from = to; to = swap;
      }
      gl.bindTexture(gl.TEXTURE_2D, c.waves[slot].texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }

  /* Bind the waves `loop` of the way through theirs to UNIT_WAVES and
   * UNIT_WAVES_NEXT, and return the blend of their steps (waveWeights()). */
  const steps = twoSteps(WAVE_PAIRS, simulate);
  function wavesAt(loop) {
    const { now, next, blend } = steps.at(loop);
    cascades.forEach((c, i) => {
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[now].texture);
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES_NEXT + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[next].texture);
    });
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    return waveWeights(blend);
  }

  const shader = { canvas, lost: false };
  /* Draw the ground from `list`, whose own end at `end`, out of `images` from now on (zoom.js). */
  shader.show = function (list, end, images) {
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, list, gl.STATIC_DRAW);
    layers = [[0, end / SPRITE_FIELDS], [end / SPRITE_FIELDS, list.length / SPRITE_FIELDS]];
    images.forEach((image, i) => {
      if (image === atlases[i]) return;
      gl.activeTexture(gl.TEXTURE0 + UNIT_ATLAS + i);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    });
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    atlases = images;
    drawnFor = null;
  };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    shader.lost = true;
  });
  /* The images and models of `vehicles` (see packVehicles()), kept in `held`, onto texture unit `unit`. */
  function packOnto(unit, held, vehicles, rail) {
    const anew = packVehicles(held, vehicles, rail);
    if (!held.texture) {
      makeTexture(gl, unit, gl.NEAREST, gl.CLAMP_TO_EDGE);
      held.texture = true;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    uploadPack(gl, held, anew, meshes);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }
  /* The ships' wakes (shipWakes() in ships.js) into the layer the sea
   * shader reads, w by h, added up where they cross. */
  function drawWakes(wakes, w, h) {
    const layer = fullTarget(wakeHeld, UNIT_WAKES, w, h, gl.RGBA16F);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, w, h);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    vehicleFrom(0);
    gl.bufferData(gl.ARRAY_BUFFER, wakes.data.subarray(0, wakes.count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
    wake.give({ uSize: [w, h] });
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, wakes.count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
  /* The ships' reflections (see reflectionInstances()) and the roll's,
   * into the reflection layer, reflection.rect, for the sea shader. */
  function drawReflections(reflection, { roll, values }) {
    const rect = reflection.rect, border = -rect[0], uSize = [rect[2], rect[3]];
    const layer = fullTarget(reflectHeld, UNIT_REFLECT, rect[2], rect[3], gl.RGBA8, gl.LINEAR), sprites = reflection.sprites;
    if (sprites.length) packOnto(UNIT_REFLECT_PACK, reflectPack, sprites.map((e) => ({ e })), null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, rect[2], rect[3]);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (sprites.length) {
      if (vehicleData.length < sprites.length * VEHICLE_FIELDS) vehicleData = new Float32Array(sprites.length * VEHICLE_FIELDS * 2);
      const count = reflectionInstances(reflectPack, sprites, border, vehicleData);
      vehicleFrom(0);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      reflect.give(values, { uSize });
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    }
    if (roll && reflection.roll) {
      uploadBalls(1, roll.reflected);
      ball.give({ uSize, uBase: roll.base.map((v) => v + border), uReflected: true });
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, roll.count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
  /* The approach chart, `picture` (approachChartPicture() in aircraft.js), its
   * texture made anew when it is drawn anew. On UNIT_FFT, which others borrow too. */
  let chartTexture = null, chartOf = null;
  function drawChart(values, { canvas: image, at }) {
    mark(gl, "approach chart");
    chartTexture ||= gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
    gl.bindTexture(gl.TEXTURE_2D, chartTexture);
    if (chartOf !== image) {
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((name) => { gl.texParameteri(gl.TEXTURE_2D, name, gl.NEAREST); });
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      chartOf = image;
    }
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    chart.give(values, { uChartAt: at, uChartSize: [image.width, image.height] });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  /* The sea lanes' dots (seaLaneDots() in sealanes.js), from each place in `at`. */
  function drawDots(values, { data, at, radius }) {
    mark(gl, "sea lanes");
    gl.bindVertexArray(dotArray);
    if (dotsFor !== data) {
      gl.bindBuffer(gl.ARRAY_BUFFER, dotBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      dotsFor = data;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    at.forEach((uDotsAt) => {
      dots.give(values, { uDotsAt, uDotRadius: radius });
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, data.length / DOT_FIELDS);
    });
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  /* Draw `frame` (frameOf() in frame.js) onto this canvas, with the copies
   * of the map whose origins are `copies` in view, the ships' reflections
   * (see reflectionLayer()) and the vehicles (see vehicleSprites() in
   * viewport.js). The ground is drawn again only when the camera has moved
   * beyond it (see lowGround() in frame.js), and then only what comes into it
   * (groundToDraw()), or all of it when the canvas changed size, the
   * sun moved, or an effect went on or off: some are shaded into it. */
  shader.render = function (frame, copies, reflection, vehicles) {
    const { width, height, scale, low, sky, roll, phase } = frame;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    /* fullTarget() clears drawnFor when it makes a target anew. */
    fullTarget(groundHeld, UNIT_GROUND, low.w, low.h);
    fullTarget(shadedHeld, UNIT_SHADED, low.w, low.h);
    if (drawnFor !== frame.key) {
      const part = groundToDraw(drawnFor === null ? null : drawnFrame, frame), glowing = !!part.kept && glowFor === frame.rooms;
      if (part.kept) moveGround(frame, part.kept, glowing);
      drawGround(copies, frame, part);
      if (glowing) drawGlow(frame, part);
      else glowFor = null;
      drawnFor = frame.key;
      drawnFrame = { look: frame.look, low };
    }
    if (isOn(MODE_NIGHT) && glowFor !== frame.rooms) {
      drawGlow(frame, groundToDraw(null, frame));
      drawnFor = frame.key;
      glowFor = frame.rooms;
    }
    const target = lowTarget(...frame.seaSize);
    mark(gl, "waves");
    const uWaveBlend = wavesAt(frame.loop);
    mark(gl, "cloud keys");
    const values = { ...frame.values, uCloudBlend: skies.update(frame.cloudTime) };
    const shade = fullTarget(shadowHeld, UNIT_SHADOW, ...frame.shadowSize, gl.R16F, gl.LINEAR);
    bindTo(UNIT_SHADOW, shade.texture);
    if (frame.shadows) {
      mark(gl, "cloud shadow");
      gl.bindFramebuffer(gl.FRAMEBUFFER, shade.fb);
      gl.viewport(0, 0, shade.w, shade.h);
      shadow.give(values);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const reflecting = reflection.sprites.length > 0 || (!!roll && reflection.roll);
    if (reflecting) {
      mark(gl, "reflections");
      drawReflections(reflection, frame);
    }
    if (sky.wakes) {
      mark(gl, "wakes");
      drawWakes(sky.wakes, target.w, target.h);
    }
    mark(gl, "sea");
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.w, target.h);
    sea.give(values, { uWaveBlend, uReflectOn: reflecting, uReflectRect: reflection.rect });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    /* The land at one pixel per sprite pixel (see COMPOSITE_SHADER), then
     * the canvas from it and the sea. */
    const [landW, landH] = frame.landSize, uSize = frame.landSize;
    const land = fullTarget(landHeld, UNIT_LAND, landW, landH);
    mark(gl, "vehicles");
    if (vehicles?.length) packOnto(UNIT_VEHICLES, pack, vehicles, atlases[ATLAS_RAIL]);
    const layer = fullTarget(vehicleLayerHeld, UNIT_VEHICLE_LAYER, landW, landH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, landW, landH);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    /* The shadows and the roll on this layer; the rest at full
     * resolution after the upscale (SMOOTH_VEHICLE_SHADER). */
    const split = splitVehicles(vehicles || [], frame.chart), moving = split.smooth;
    vehicles = split.layered;
    if (vehicles.length) {
      if (vehicleData.length < vehicles.length * VEHICLE_FIELDS) vehicleData = new Float32Array(vehicles.length * VEHICLE_FIELDS * 2);
      const drawn = vehicleInstances(pack, vehicles, atlases[ATLAS_RAIL], phase, scale, vehicleData);
      gl.bindBuffer(gl.ARRAY_BUFFER, vehicleBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, drawn.count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      vehicle.give(values, { uSize });
      /* Those behind the roll, the roll, then those in front of it. */
      if (drawn.split > 0) {
        vehicleFrom(0);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, drawn.split);
      }
      if (roll && drawn.roll) {
        uploadBalls(0, roll.upright);
        ball.give(values, { uSize, uBase: roll.base.map((v) => v + 1), uReflected: false });
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, roll.count);
        gl.useProgram(vehicle);
      }
      if (drawn.count > drawn.split) {
        vehicleFrom(drawn.split);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, drawn.count - drawn.split);
      }
      gl.bindVertexArray(null);
    }
    mark(gl, "land");
    gl.bindFramebuffer(gl.FRAMEBUFFER, land.fb);
    gl.viewport(0, 0, landW, landH);
    composite.give(values);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, "upscale");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
    gl.bindTexture(gl.TEXTURE_2D, target.windows);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    upscale.give(values);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (frame.dots) drawDots(values, frame.dots);
    if (moving.length) {
      mark(gl, "smooth vehicles");
      if (vehicleData.length < moving.length * VEHICLE_FIELDS) vehicleData = new Float32Array(moving.length * VEHICLE_FIELDS * 2);
      const count = smoothInstances(pack, moving, atlases[ATLAS_RAIL], vehicleData);
      gl.bindBuffer(gl.ARRAY_BUFFER, vehicleBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.disable(gl.BLEND);
    }
    const drawMoving = (from, to) => {
      if (to === from) return;
      vehicleFrom(from);
      gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
      gl.bindTexture(gl.TEXTURE_2D, shadeMap);
      gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
      smooth.give(values);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, to - from);
      gl.bindVertexArray(null);
    };
    drawMoving(0, split.under);
    if (frame.chart) drawChart(values, frame.chart);
    drawMoving(split.under, moving.length);
    /* The smoke and steam (smoke.js), over all of it. */
    if (sky.smoke) {
      mark(gl, "smoke");
      gl.bindVertexArray(puffArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, puffBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, sky.smoke.data.subarray(0, sky.smoke.count * PUFF_FIELDS), gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      puff.give(values);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, sky.smoke.count);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    }
    mark(gl, null);
  };
  return shader;
}

/* The shaders, for the WebGPU renderer (watergpu.js) to translate
 * (glsl.js), and what they are drawn with. */
export const WATER_SETUP = {
  CASCADES, SPRITE_FIELDS,
  VEHICLE_FIELDS, splitVehicles, smoothInstances, initialSpectra, depthField, waysTexture,
  packVehicles, rowOf, vehicleInstances, reflectionInstances, BALL_FIELDS, PUFF_FIELDS, DOT_FIELDS,
};
export const WATER_GLSL = {
  spectrum: SPECTRUM_SHADER, fft: FFT_SHADER, sea: SEA_SHADER, composite: COMPOSITE_SHADER, upscale: UPSCALE_SHADER,
  grass: GRASS_SHADER, drape: DRAPE_SHADER, shade: SHADE_SHADER, hints: HINTS_SHADER, glowRows: GLOW_ROWS_SHADER, glowColumns: GLOW_COLUMNS_SHADER, sprite: SPRITE_SHADER, spriteVertex: SPRITE_VERTEX_SHADER, coast: coastShaders(MARK_TEST),
  vehicle: VEHICLE_SHADER, vehicleVertex: VEHICLE_VERTEX_SHADER, reflection: REFLECTION_SHADER, wake: WAKE_SHADER, wakeVertex: WAKE_VERTEX_SHADER, ball: BALL_SHADER, ballVertex: BALL_VERTEX_SHADER,
  chart: CHART_SHADER, aircraft: AIRCRAFT_SHADER, smoothVehicle: SMOOTH_VEHICLE_SHADER, puff: PUFF_SHADER, puffVertex: PUFF_VERTEX_SHADER, dots: DOT_SHADER, dotsVertex: DOT_VERTEX_SHADER,
};

/* --- On the viewport ------------------------------------------------- */

/* Draw the ground and the sea with WebGL where WebGL 2 works, on its own
 * canvas under the viewport's, which then has only what moves on it;
 * otherwise, and with reduced motion, where this is not called, the
 * ground is drawn into a canvas (Viewport.prototype.drawGround()) and
 * the sea is still water of one colour. It is made a task at a time, and the
 * promise is kept once it is; a frame drawn before that has no GPU's. */
waterMethods.attachWater = async function (atlas) {
  const marked = recolouredAtlas(atlas, MARK);
  markGrass(marked);
  markBeach(marked);
  const atlases = this.atlases.slice();
  atlases[ATLAS_TERRAIN] = marked;
  atlases[ATLAS_TOWN] = markWindows(this.atlases[ATLAS_TOWN], this.world.town);
  markVerges(atlases[ATLAS_TOWN], this.world.town.roads.grass.map((i) => this.world.town.sprites[i].slice(0, 4)));
  atlases[ATLAS_RAIL] = markStationWindows(this.atlases[ATLAS_RAIL]);
  markVerges(atlases[ATLAS_RAIL], CROSSING_GROUND.concat(trackCells(this.world).map(([, cell]) => cell)));
  atlases[ATLAS_STOPS] = markDepotWindows(this.atlases[ATLAS_STOPS]);
  atlases[ATLAS_AIRPORT] = markAirportWindows(this.atlases[ATLAS_AIRPORT]);
  atlases[ATLAS_FACTORY] = markFactoryWindows(this.atlases[ATLAS_FACTORY]);
  const base = atlases.slice();
  if (this.scenery) atlases.forEach((image, i) => { atlases[i] = this.scenery.atlas(i, image); });
  await nextTask();
  const shader = await makeWaterShader(this.world, this.period(), this.sprites, this.groundEnd, atlases, this.unturned);
  if (shader === LOST) this.loseGraphics();
  if (!shader || shader === LOST) return;
  shader.canvas.id = "terrain-gl";
  shader.canvas.setAttribute("aria-hidden", "true");
  if (this.shown) shader.canvas.classList.add("ready");
  this.canvas.parentNode.insertBefore(shader.canvas, this.canvas);
  await nextTask();
  /* The clouds go over what moves, on a canvas of their own. */
  const clouds = makeClouds(this.period(), cityGlow(this.world));
  if (clouds) {
    clouds.canvas.id = "clouds";
    clouds.canvas.setAttribute("aria-hidden", "true");
    if (this.shown) clouds.canvas.classList.add("ready");
    this.canvas.parentNode.insertBefore(clouds.canvas, this.canvas.nextSibling);
  }
  /* The aircraft over those, on the GPU too (makePlanes()). */
  const planes = makePlanes();
  if (planes) {
    planes.canvas.id = "sky-gl";
    planes.canvas.setAttribute("aria-hidden", "true");
    const below = clouds ? clouds.canvas : this.canvas;
    below.parentNode.insertBefore(planes.canvas, below.nextSibling);
  }
  this.water = { shader, clouds, planes, marked, base, atlases, ms: 0 };
  /* Frees the ground canvas, which WebGL does without. */
  this.resize();
  this.updateMode();
};

waterMethods.updateWater = function (dt) {
  if (this.water) this.water.ms += dt * 1000;
};

/* Give up drawing with the GPU, as `why` has it: the ground is drawn into a canvas, and
 * the sea is still, from then on. */
waterMethods.dropWater = function (why) {
  const water = this.water;
  if (!water) return;
  this.gaveUp?.push(`the GPU: ${why}`);
  this.dropGpuWater();
  water.shader.canvas.remove();
  if (water.clouds) water.clouds.canvas.remove();
  if (water.planes) water.planes.canvas.remove();
  this.water = null;
  this.dropZoom();
  /* The roll's picture, which the GPU drew itself, for drawGround(). */
  this.setRollAmount(this.rollAmount || 0);
  this.resize();
  this.updateMode();
};

/* The browser's graphics have failed: tell the page, once (onGraphicsLost, main.js). */
waterMethods.loseGraphics = function () {
  const tell = this.onGraphicsLost;
  this.onGraphicsLost = null;
  this.gaveUp?.push("the browser's graphics failed");
  tell?.();
};

/* A frame came `ms` after the one before. SLOW_FRAMES in a row more than
 * SLOW_FRAME_MS apart, and the GPU is given up as too slow for the map:
 * two seconds or more at under 5 frames a second, which no passing
 * hitch lasts. */
export const SLOW_FRAME_MS = 200, SLOW_FRAMES = 10;
waterMethods.noteFrame = function (ms) {
  if (!this.water) return;
  this.slowFrames = ms > SLOW_FRAME_MS ? (this.slowFrames || 0) + 1 : 0;
  if (this.slowFrames >= SLOW_FRAMES) this.dropWater(`${SLOW_FRAMES} frames in a row over ${SLOW_FRAME_MS} ms`);
};

/* The terrain atlas to draw the ground with. */
waterMethods.terrainAtlas = function () {
  if (this.water) return this.water.marked;
  if (!this.stillAtlas) this.stillAtlas = recolouredAtlas(this.atlases[ATLAS_TERRAIN], STILL_WATER);
  return this.stillAtlas;
};

/* Draw the ground, the sea and `vehicles` (see vehicleSprites() in
 * viewport.js) with WebGL, afresh every frame; returns false when WebGL
 * is not drawing, for the viewport to draw them itself. If WebGL's
 * context is lost, the ground is drawn into a canvas, and the sea is
 * still, from then on. */
waterMethods.drawWater = function (vehicles) {
  const water = this.water;
  if (!water) return false;
  if (water.shader.lost) {
    this.dropWater("WebGL's context was lost");
    this.loseGraphics();
    return false;
  }
  /* With ?profile=1, each part's JavaScript is timed (see profile.js). */
  let t0 = profileNow();
  /* The ground reaches beyond the canvas (see lowGround()), and so do the
   * copies drawn into it: their origins, and how many maps nearer the
   * viewer they are, for the order of their tiles (see the sprite shader). */
  const copies = this.copiesInView((2 * GROUND_MARGIN + 2) * this.scale).map((c) => {
    const o = this.copyOrigin(c[0], c[1]);
    return [o[0], o[1], nearness(...c)];
  });
  const sky = {
    trails: this.contrailUniforms ? this.contrailUniforms() : null, pushes: this.cloudPushes(),
    headlights: this.headlightUniforms ? this.headlightUniforms() : null,
    cones: this.coneUniforms ? this.coneUniforms() : null, smoke: this.smokePuffs ? this.smokePuffs() : null,
    wakes: this.shipWakes ? this.shipWakes() : null,
  };
  const frame = frameOf({ width: this.canvas.width, height: this.canvas.height, origin: this.origin(), scale: this.scale, seconds: water.ms / 1000, sky, roll: this.rollBalls(), chart: this.approachChartPicture(), dots: this.seaLaneDots() });
  let planes = water.planes;
  if (planes?.lost) {
    planes.canvas.remove();
    planes = water.planes = null;
  }
  cpu("sky and roll", t0);
  /* WebGPU draws instead where HDR is shown (watergpu.js). */
  if (this.drawGpuWater && this.drawGpuWater(frame, copies, vehicles)) {
    /* WebGPU draws them on a canvas of its own. */
    if (planes) planes.render(frame, []);
    water.planesDrawn = false;
    this.groundDirty = false;
    return true;
  }
  t0 = profileNow();
  const reflection = this.reflectionLayer();
  cpu("reflections", t0);
  t0 = profileNow();
  water.shader.render(frame, copies, reflection, vehicles);
  cpu("ground and sea", t0);
  t0 = profileNow();
  if (water.clouds?.lost) {
    water.clouds.canvas.remove();
    water.clouds = null;
  }
  if (water.clouds) water.clouds.render(frame);
  cpu("clouds", t0);
  t0 = profileNow();
  if (planes) planes.render(frame, this.skySprites ? this.skySprites() : []);
  cpu("aircraft", t0);
  water.planesDrawn = !!planes;
  this.groundDirty = false;
  return true;
};

/* The ships' reflections in view of the canvas, for the sea shader, as
 * { sprites, rect, roll }: sprites from shipReflectionSprites() in
 * ships.js; rect the reflection layer the GPU draws them into, in sprite
 * pixels from the canvas's corner, the canvas and a border REFLECT_BORDER
 * wide, as the waves tilt the view and the blur reaches that far; and
 * whether the Swiss roll's reflection goes in it too (see BALL_SHADER). */
const REFLECT_BORDER = REFLECT_WOBBLE + REFLECT_BLUR + 2;
waterMethods.reflectionLayer = function () {
  const w = Math.ceil(this.canvas.width / this.scale), h = Math.ceil(this.canvas.height / this.scale), b = REFLECT_BORDER;
  /* On a smaller map they are too small to tell. */
  const on = isOn(EFFECT_REFLECTIONS) && camera.zoom === 1;
  /* The waterfront's buildings (waterfront.js), then the ships over them. */
  const buildings = on ? this.waterfrontReflectionSprites(w, h) : [];
  return {
    sprites: buildings.concat(on && this.ships.length && isOn(SHOW_SHIPS) ? this.shipReflectionSprites(w, h) : []),
    rect: [-b, -b, w + 2 * b, h + 2 * b],
    roll: on,
  };
};

/* Push the clouds away from the point of them under the page point
 * (clientX, clientY), at CLOUD_MIDDLE up (see MAX_PUSHES in shaders/clouds.js).
 * Pressing again near a push still held keeps that one going: dragging
 * moves the map with the finger, so the point under it stays put. With
 * MAX_PUSHES going, a press is ignored: dropping one before it has
 * faded away would make the clouds jump. */
waterMethods.pushClouds = function (clientX, clientY) {
  const water = this.water;
  if (!water || !water.clouds || !isOn(FLAG_CLOUD_PUSH)) return;
  const dpr = pixelRatio(), o = this.origin(), now = water.ms / 1000;
  const u = (clientX * dpr - o[0]) / this.scale, v = (clientY * dpr - o[1]) / this.scale;
  const [x, y] = groundUnder(u, v, CLOUD_MIDDLE);
  water.holding = [clientX, clientY];
  const pushes = water.pushes || (water.pushes = []);
  function near(p) { return Math.hypot(p.x - x, p.y - y) < 16; }
  const held = pushes.filter((p) => now - p.last < 0.5 && near(p))[0];
  if (held) {
    held.last = now;
    return;
  }
  if (pushes.length < MAX_PUSHES) pushes.push({ x, y, start: now, last: now });
};

/* The finger has lifted: the push under it is let go. */
waterMethods.releaseClouds = function () {
  if (this.water) this.water.holding = null;
};

/* The pushes for the shaders, as { data, ground, count }, drifting with
 * the wind once let go, at the copy of the map nearest the camera; and
 * where the line of sight from each, CLOUD_MIDDLE up, meets the ground,
 * for the grass's ripples (uPushGround in shaders/grass.js). A finger held still
 * keeps pushing. A push is forgotten once it has drifted, or the camera
 * moved, so far off screen that neither the clouds it moves nor its
 * ripples, which fade to a twentieth PUSH_REACH out, reach the screen:
 * the shaders no longer work it out, and the map can drop back to its
 * idle frame rate (frameMs() in viewport.js). */
const PUSH_REACH = 3 * RIPPLE_REACH;
waterMethods.cloudPushes = function () {
  const water = this.water, now = water.ms / 1000;
  if (water.holding) this.pushClouds(water.holding[0], water.holding[1]);
  const period = this.period(), w = this.world;
  const placed = (water.pushes || []).filter((p) => now - p.last < PUSH_LIFE).map((p) => {
    /* Carried on by the wind where it is (cloudWindAt()), on the sky's clock. */
    const wind = cloudWindAt(p.x, p.y, skySeconds(now), period), gone = skySeconds(now - p.last), at = this.nearCamera(p.x + wind[0] * gone, p.y + wind[1] * gone);
    let [u, v] = screenOf(at[0], at[1], CLOUD_MIDDLE), [cx, cy] = groundUnder(u, v), cz = 0;
    for (let k = 0; k < 5; k++) {
      cz = w.pixelZ(cx, cy);
      [cx, cy] = groundUnder(u, v, cz);
    }
    return { p, at, ground: [cx, cy, cz] };
  }).filter((e) => this.nearScreen(e.at[0], e.at[1], CLOUD_MIDDLE, PUSH_REACH) || this.nearScreen(e.ground[0], e.ground[1], e.ground[2], PUSH_REACH));
  water.pushes = placed.map((e) => e.p);
  if (!placed.length) return null;
  const data = water.pushData || (water.pushData = new Float32Array(MAX_PUSHES * 4));
  const ground = water.pushGround || (water.pushGround = new Float32Array(MAX_PUSHES * 4));
  placed.forEach((e, i) => {
    data.set([e.at[0], e.at[1], now - e.p.start, now - e.p.last], i * 4);
    ground.set([e.ground[0], e.ground[1], e.ground[2], 0], i * 4);
  });
  return { data, ground, count: placed.length };
};

/* Is world point (x, y, z), at the copy of the map nearest the camera,
 * within `reach` world units, any way along the ground, of the screen?
 * A circle that wide on the ground is 2 sqrt 2 times it across on
 * screen and sqrt 2 times it down, in sprite pixels. */
waterMethods.nearScreen = function (x, y, z, reach) {
  const [px, py] = this.canvasPoint(x, y, z), { zoom } = camera, mx = 2.9 * reach * zoom * this.scale, my = 1.5 * reach * zoom * camera.values.uView[1] * this.scale;
  return px > -mx && px < this.canvas.width + mx && py > -my && py < this.canvas.height + my;
};
