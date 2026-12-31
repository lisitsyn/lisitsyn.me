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
import { ATLAS_AIRPORT, ATLAS_FACTORY, ATLAS_RAIL, ATLAS_TERRAIN, ATLAS_TOWN, CELL_H, ROW_WATER } from "../world/map.js";
import { cityGlow, groundTexels, markAirportWindows, markFactoryWindows, markStationWindows, markWindows } from "./citylights.js";
import { CLOUD_MIDDLE, MAX_PUSHES, PUSH_LIFE } from "./shaders/clouds.js";
import { cloudDrift, cloudKeys, cloudWindAt, makeClouds, setCones, setSky, skySeconds } from "./clouds.js";
import { drawsInSoftware } from "./software.js";
import { depthField } from "./swell.js";
import { coastShaders } from "./shaders/beach.js";
import { markBeach } from "./beach.js";
import { CROSSING_GROUND } from "../world/rails.js";
import { LAND_STEPS } from "../world/land.js";
import { trackCells } from "../world/track.js";
import { waysTexture } from "./ways.js";
import { rigUniform } from "../world/oilrigs.js";
import { RIPPLE_REACH } from "./shaders/grass.js";
import { grassWind, markGrass, markVerges } from "./grass.js";
import { makeTexture, program, programs, useDisplayP3 } from "./gl.js";
import { LIVE_SIZE, glMeshes, layOutPoses } from "./meshes.js";
import { LIVE } from "../vehicles/poses.js";
import { mipLevels } from "./gpu.js";
import { cpu, mark, now as profileNow } from "./profile.js";
import { EFFECT_REFLECTIONS, FLAG_CLOUD_PUSH, MODE_NIGHT, SHOW_SHIPS, effectsOn, isOn } from "../page/settings.js";
import { lightNow, roomsLitNow, sunKey, sunNow } from "../page/daylight.js";
import { standsOf } from "./stands.js";
import { SHADE_CELL } from "./shaders/sun.js";
import { GLOW, MARK, MARK_TEST, OVER_ALL, SHADOW, SHADOW_SOFT, STANDING } from "./shaders/common.js";
import { CASCADES, FFT_SHADER, LOOP_SECONDS, SPECTRUM_SHADER, WAVE_STEPS, initialSpectra } from "./shaders/waves.js";
import { REFLECT_BLUR, REFLECT_WOBBLE, SEA_SHADER } from "./shaders/sea.js";
import { GLOW_COLUMNS_SHADER, GLOW_ROWS_SHADER } from "./shaders/citylights.js";
import { COMPOSITE_SHADER, DRAPE_SHADER, GRASS_SHADER, SHADE_SHADER, SMOOTH_VEHICLE_SHADER, UPSCALE_SHADER } from "./shaders/land.js";
import { ORDER_BASE, SPRITE_FIELDS, SPRITE_SHADER, SPRITE_VERTEX_SHADER } from "./shaders/sprites.js";
import { AIRCRAFT_SHADER, BALL_FIELDS, BALL_SHADER, BALL_VERTEX_SHADER, PLANE_VERTEX_SHADER, REFLECTION_SHADER, VEHICLE_FIELDS, VEHICLE_SHADER, VEHICLE_VERTEX_SHADER } from "./shaders/vehicles.js";
import { PUFF_FIELDS, PUFF_SHADER, PUFF_VERTEX_SHADER } from "./shaders/smoke.js";
import { WAKE_SHADER, WAKE_VERTEX_SHADER } from "./shaders/wakes.js";
import { pixelRatio } from "../page/browser.js";
import { penOf } from "./pen.js";
import { groundUnder, screenOf } from "../world/camera.js";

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
  const c = document.createElement("canvas");
  c.width = w;
  c.height = atlas.height;
  const ctx = penOf(c);
  ctx.drawImage(atlas, 0, 0);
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
      kind, v.shadow ? OVER_ALL + e.cast.shade : v.glow || v.over ? OVER_ALL : v.tx + v.ty + ORDER_BASE], n * VEHICLE_FIELDS);
    n++;
  });
  return { count: n, split: split < 0 ? n : split, roll: split >= 0 };
}

/* The aircraft over the clouds and their lights, drawn with WebGL on a
 * canvas of their own over the clouds' (the clouds' is drawn at a lower
 * resolution, CLOUD_PIXEL in clouds.js), as WebGPU draws them
 * (drawAircraft() in watergpu.js): { canvas, lost, render(width, height,
 * list) }, list as drawImage()'s arguments, a light's marked glow; or
 * null where WebGL 2 cannot be had. Cleared only while there are some,
 * or were last time. */
export function makePlanes() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext && canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const p3 = useDisplayP3(gl), draw = program(gl, AIRCRAFT_SHADER, PLANE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]), meshes = glMeshes(gl);
  if (!draw || !meshes) return null;
  gl.useProgram(draw);
  gl.uniform1i(draw.u.uPlanes, 0);
  gl.uniform1i(draw.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(draw.u.uHdrBoost, 0);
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
  planes.render = function (width, height, list) {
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
      gl.useProgram(draw);
      gl.uniform2f(draw.u.uSize, width, height);
      gl.uniform1i(draw.u.uEffects, effectsOn());
      gl.uniform4fv(draw.u.uLight, lightNow());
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
 * rest, drawn at full resolution (smoothInstances()). */
function splitVehicles(vehicles) {
  const layered = [], smooth = [];
  vehicles.forEach((v) => { (v.roll || v.shadow || !v.e ? layered : smooth).push(v); });
  return { layered, smooth };
}

/* `vehicles` as instances for SMOOTH_VEHICLE_SHADER into `data`: their
 * places in `pack` or the rail atlas, and on the canvas, in its pixels.
 * Returns how many. */
function smoothInstances(pack, vehicles, rail, data) {
  vehicles.forEach((v, n) => {
    const e = v.e, onRail = e[0] === rail, sy = e[2] + (onRail ? 0 : rowOf(pack, e[0]));
    const kind = v.glow || v.lit ? GLOW : onRail ? 1 : v.standing || v.over ? STANDING : 0;
    data.set([e[1], sy, e[3], e[4], e[5], e[6], e[7], e[8], kind, v.glow || v.over ? OVER_ALL : v.tx + v.ty + ORDER_BASE], n * VEHICLE_FIELDS);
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

/* The ground's size and grid (see GROUND_GLSL) for a canvas w by h with
 * the map's origin at `origin`, at scale `scale`; its anchor, the sprite
 * pixel from the map's origin that its first pixel is drawn for; and
 * at(o), the origin of a copy of the map whose origin is at canvas pixel
 * o, as ground pixels. The ground reaches GROUND_MARGIN sprite pixels or
 * more beyond the canvas on every side, and its anchor moves in steps of
 * GROUND_MARGIN, so a camera moving less than that draws from the same
 * ground: it is drawn again (the sprites, the coast and the grass) only
 * when the anchor moves, not on every frame of a drag. */
const GROUND_MARGIN = 128;
function lowGround(w, h, origin, scale) {
  const m = GROUND_MARGIN;
  const ax = Math.floor((-origin[0] / scale - m) / m) * m, ay = Math.floor((-origin[1] / scale - m) / m) * m;
  const gx = origin[0] + ax * scale, gy = origin[1] + ay * scale;
  return {
    w: Math.ceil(w / scale) + 2 * m + 2, h: Math.ceil(h / scale) + 2 * m + 2, grid: [gx, gy, scale, 0], anchor: [ax, ay],
    at (o) { return [(o[0] - gx) / scale + 1, (o[1] - gy) / scale + 1]; },
  };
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
 * too). */
const UNIT_GROUND = 0, UNIT_DEPTH = 1, UNIT_WAVES = 2, UNIT_WAVES_NEXT = UNIT_WAVES + CASCADES.length;
const UNIT_FFT = UNIT_WAVES_NEXT + CASCADES.length, UNIT_SEA = UNIT_FFT + 1, UNIT_REFLECT = UNIT_SEA + 1, UNIT_SHADED = UNIT_REFLECT + 1, UNIT_ATLAS = UNIT_SHADED + 1;
const UNIT_COAST_ROWS = UNIT_ATLAS + 8, UNIT_COAST = UNIT_COAST_ROWS + 1, UNIT_CLOUDS = UNIT_COAST + 1, UNIT_HEIGHT = UNIT_CLOUDS + 3, UNIT_TREES = UNIT_HEIGHT + 1, UNIT_LAND = UNIT_TREES + 1;
const UNIT_ORDER = UNIT_LAND + 1, UNIT_VEHICLES = UNIT_ORDER + 1, UNIT_VEHICLE_LAYER = UNIT_VEHICLES + 1, UNIT_REFLECT_PACK = UNIT_VEHICLE_LAYER + 1, UNIT_WAKES = UNIT_REFLECT_PACK + 1, UNIT_GLOW = UNIT_WAKES + 1;

/* A WebGL 2 canvas that draws the ground with the sea on it, or null
 * without WebGL 2 on a GPU (drawsInSoftware()) or float render targets
 * (EXT_color_buffer_float). The
 * ground is drawn from `sprites` (tileSprites() in world/tiles.js), the
 * ground sprites ending at groundEnd, out of `atlases`. Its context can
 * be lost at any time (the GPU is reset, or the browser reclaims it),
 * after which shader.lost is true. */
function makeWaterShader(world, period, sprites, groundEnd, atlases) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext && canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  if (!gl || drawsInSoftware(gl) || !gl.getExtension("EXT_color_buffer_float")) return null;
  const p3 = useDisplayP3(gl);
  const instanced = ["aPos", "aFrom", "aTo", "aMeta"], coastSources = coastShaders(MARK_TEST);
  const made = programs(gl, {
    sea: [SEA_SHADER], spectrum: [SPECTRUM_SHADER], fft: [FFT_SHADER], composite: [COMPOSITE_SHADER], upscale: [UPSCALE_SHADER], grass: [GRASS_SHADER], drape: [DRAPE_SHADER], shade: [SHADE_SHADER],
    sprite: [SPRITE_SHADER, SPRITE_VERTEX_SHADER, ["aPos", "aSource", "aRect", "aDepth"]],
    vehicle: [VEHICLE_SHADER, VEHICLE_VERTEX_SHADER, instanced], reflect: [REFLECTION_SHADER, VEHICLE_VERTEX_SHADER, instanced], wake: [WAKE_SHADER, WAKE_VERTEX_SHADER, instanced],
    ball: [BALL_SHADER, BALL_VERTEX_SHADER, ["aPos", "aBall", "aTint"]], smooth: [SMOOTH_VEHICLE_SHADER, PLANE_VERTEX_SHADER, instanced],
    puff: [PUFF_SHADER, PUFF_VERTEX_SHADER, ["aPos", "aPuff", "aLook"]],
    coastRows: [coastSources.rows], coastColumns: [coastSources.columns], glowRows: [GLOW_ROWS_SHADER], glowColumns: [GLOW_COLUMNS_SHADER],
  });
  if (!made) return null;
  const { sea, spectrum, fft, composite, upscale, grass, drape, shade, sprite, vehicle, reflect, wake, ball, smooth, puff, coastRows, coastColumns, glowRows, glowColumns } = made;
  /* One triangle covering the whole target. */
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  /* After the triangle, which they are drawn with. */
  const skies = cloudKeys(gl, UNIT_CLOUDS);
  const meshes = glMeshes(gl);
  if (!skies || !meshes) return null;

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
  makeTexture(gl, UNIT_FFT, gl.NEAREST, gl.CLAMP_TO_EDGE);
  const ways = gl.getParameter(gl.TEXTURE_BINDING_2D), wayPictures = waysTexture(world);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, wayPictures.width, wayPictures.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, wayPictures.data);
  /* And how high what stands on it is, too. */
  makeTexture(gl, UNIT_FFT, gl.LINEAR, gl.REPEAT);
  const stands = gl.getParameter(gl.TEXTURE_BINDING_2D), standing = standsOf(world, sprites, groundEnd);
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
   * two steps (see WAVE_STEPS). */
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
  /* The balls' instances, written when the roll moves (see rollBalls()). */
  const ballsFor = [null, null];
  function uploadBalls(i, data) {
    ballsFrom(i);
    if (ballsFor[i] !== data) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      ballsFor[i] = data;
    }
  }
  const layers = [[0, groundEnd / SPRITE_FIELDS], [groundEnd / SPRITE_FIELDS, sprites.length / SPRITE_FIELDS]];
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  atlases.forEach((image, i) => {
    makeTexture(gl, UNIT_ATLAS + i, gl.NEAREST, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  gl.useProgram(sprite);
  gl.uniform1iv(sprite.u.uAtlas, atlases.map((_, i) => UNIT_ATLAS + i));
  gl.useProgram(reflect);
  gl.uniform1i(reflect.u.uVehicles, UNIT_REFLECT_PACK);
  gl.useProgram(ball);
  gl.uniform1i(ball.u.uOrder, UNIT_ORDER);
  gl.useProgram(vehicle);
  gl.uniform1i(vehicle.u.uVehicles, UNIT_VEHICLES);
  gl.uniform1i(vehicle.u.uRail, UNIT_ATLAS + ATLAS_RAIL);
  gl.uniform1i(vehicle.u.uOrder, UNIT_ORDER);
  gl.useProgram(smooth);
  gl.uniform1i(smooth.u.uVehicles, UNIT_VEHICLES);
  gl.uniform1i(smooth.u.uRail, UNIT_ATLAS + ATLAS_RAIL);
  gl.uniform1i(smooth.u.uOrder, UNIT_ORDER);
  gl.uniform1i(smooth.u.uVehicleLayer, UNIT_VEHICLE_LAYER);
  gl.uniform1i(smooth.u.uHeight, UNIT_HEIGHT);
  gl.uniform1i(smooth.u.uShade, UNIT_FFT);
  gl.uniform1i(smooth.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(smooth.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.uniform1f(smooth.u.uPeriod, period);
  gl.uniform1i(smooth.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(smooth.u.uHdrBoost, 0);
  gl.useProgram(sea);
  gl.uniform1i(sea.u.uGround, UNIT_GROUND);
  gl.uniform1i(sea.u.uDepth, UNIT_DEPTH);
  gl.uniform1iv(sea.u.uWaves, CASCADES.map((_, i) => UNIT_WAVES + i));
  gl.uniform1iv(sea.u.uWavesNext, CASCADES.map((_, i) => UNIT_WAVES_NEXT + i));
  gl.uniform1f(sea.u.uPeriod, period);
  gl.uniform4fv(sea.u.uRigs, rigUniform(world));
  gl.uniform1i(sea.u.uReflect, UNIT_REFLECT);
  gl.uniform1i(sea.u.uWakes, UNIT_WAKES);
  gl.uniform1i(sea.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(sea.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.useProgram(grass);
  gl.uniform1i(grass.u.uGround, UNIT_GROUND);
  gl.uniform1i(grass.u.uCoast, UNIT_COAST);
  gl.uniform1i(grass.u.uHeight, UNIT_HEIGHT);
  gl.uniform1i(grass.u.uOrder, UNIT_ORDER);
  gl.uniform1i(grass.u.uLand, UNIT_FFT);
  gl.uniform1i(grass.u.uStands, UNIT_COAST_ROWS);
  gl.uniform1i(grass.u.uShade, UNIT_SHADED);
  gl.uniform1f(grass.u.uPeriod, period);
  gl.useProgram(shade);
  gl.uniform1i(shade.u.uHeight, UNIT_HEIGHT);
  gl.uniform1i(shade.u.uStands, UNIT_COAST_ROWS);
  gl.uniform1f(shade.u.uPeriod, period);
  gl.useProgram(drape);
  gl.uniform1i(drape.u.uFlat, UNIT_COAST_ROWS);
  gl.uniform1i(drape.u.uFlatOrder, UNIT_COAST);
  gl.uniform1i(drape.u.uHeight, UNIT_HEIGHT);
  gl.uniform1i(drape.u.uLand, UNIT_FFT);
  gl.uniform1i(drape.u.uWays, UNIT_SHADED);
  gl.uniform1f(drape.u.uPeriod, period);
  gl.useProgram(coastRows);
  gl.uniform1i(coastRows.u.uGround, UNIT_GROUND);
  gl.useProgram(coastColumns);
  gl.uniform1i(coastColumns.u.uRows, UNIT_COAST_ROWS);
  gl.useProgram(glowRows);
  gl.uniform1i(glowRows.u.uGround, UNIT_GROUND);
  gl.uniform1i(glowRows.u.uOrder, UNIT_ORDER);
  gl.useProgram(glowColumns);
  gl.uniform1i(glowColumns.u.uGround, UNIT_COAST_ROWS);
  gl.useProgram(composite);
  gl.uniform1i(composite.u.uGlow, UNIT_GLOW);
  gl.uniform1i(composite.u.uGround, UNIT_SHADED);
  gl.uniform1i(composite.u.uVehicleLayer, UNIT_VEHICLE_LAYER);
  gl.uniform1i(composite.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(composite.u.uPeriod, period);
  gl.uniform4fv(composite.u.uGrassWind, grassWind(period, LOOP_SECONDS));
  gl.uniform1i(composite.u.uHeight, UNIT_HEIGHT);
  gl.uniform1i(composite.u.uOrder, UNIT_ORDER);
  gl.uniform1i(composite.u.uTrees, UNIT_TREES);
  gl.uniform1i(composite.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(composite.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.useProgram(upscale);
  gl.uniform1i(upscale.u.uLand, UNIT_LAND);
  gl.uniform1i(upscale.u.uSea, UNIT_SEA);
  gl.uniform1i(upscale.u.uSeaWindows, UNIT_FFT);
  gl.uniform1i(upscale.u.uP3, p3 ? 1 : 0);
  gl.useProgram(puff);
  gl.uniform1i(puff.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(puff.u.uHdrBoost, 0);
  gl.uniform1f(puff.u.uUp, -1);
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
  let flatHeld = {}, flatOrderHeld = {}, groundHeld = {}, shadedHeld = {}, rowsHeld = {}, coastHeld = {}, landHeld = {}, vehicleLayerHeld = {}, reflectHeld = {}, wakeHeld = {}, glowHeld = {}, pack = {}, reflectPack = {}, drawnFor = null, glowFor = null, shadeFor = null;

  function bindTo(unit, texture) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }
  /* The ground into its target: the ground's sprites, on black, in
   * every copy of the map in view (`copies`, their origins), laid on the
   * smooth land (DRAPE_SHADER), then what stands on them; then how far
   * each sprite pixel is from the water; and then the ground with its
   * grass and beaches shaded. */
  function drawGround(copies, scale, low) {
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
      makeTexture(gl, UNIT_TREES, gl.NEAREST, gl.CLAMP_TO_EDGE);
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
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 0]);
    const mapAt = low.at(copies.origin);
    gl.useProgram(sprite);
    gl.uniform1i(sprite.u.uEffects, effectsOn());
    gl.uniform2f(sprite.u.uSize, w, h);
    gl.uniform1f(sprite.u.uScale, 1);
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
        gl.useProgram(drape);
        gl.uniform2f(drape.u.uOrigin, mapAt[0], mapAt[1]);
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
        gl.uniform2f(sprite.u.uOrigin, at[0], at[1]);
        gl.uniform1i(sprite.u.uDepthBase, o[2] * (world.size - 1));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, layer[1] - layer[0]);
      });
    });
    gl.bindVertexArray(null);
    mark(gl, "ground coast");
    bindTo(UNIT_COAST_ROWS, rows.texture);
    bindTo(UNIT_COAST, coast.texture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rows.fb);
    gl.useProgram(coastRows);
    gl.uniform2f(coastRows.u.uSize, w, h);
    gl.uniform1f(coastRows.u.uScale, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, coast.fb);
    gl.useProgram(coastColumns);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    bindTo(UNIT_COAST_ROWS, stands);
    if (shadeFor !== sunKey()) {
      mark(gl, "ground shade");
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadeBuffer);
      gl.viewport(0, 0, shadeSize, shadeSize);
      gl.useProgram(shade);
      gl.uniform4fv(shade.u.uSun, sunNow());
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.viewport(0, 0, w, h);
      shadeFor = sunKey();
    }
    mark(gl, "ground grass");
    gl.bindFramebuffer(gl.FRAMEBUFFER, shaded.fb);
    gl.useProgram(grass);
    bindTo(UNIT_SHADED, shadeMap);
    gl.uniform4fv(grass.u.uSun, sunNow());
    gl.uniform1i(grass.u.uEffects, effectsOn());
    gl.uniform2f(grass.u.uSize, w, h);
    gl.uniform2f(grass.u.uOrigin, mapAt[0], mapAt[1]);
    gl.uniform1f(grass.u.uScale, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    bindTo(UNIT_SHADED, shaded.texture);
    mark(gl, null);
  }
  /* The glow round the lit windows (GLOW_ROWS_SHADER), by way of the
   * coast's rows, which are done with once the ground is drawn. */
  function drawGlow(low, rooms) {
    const rows = fullTarget(rowsHeld, UNIT_COAST_ROWS, low.w, low.h), glow = fullTarget(glowHeld, UNIT_GLOW, low.w, low.h);
    mark(gl, "window glow");
    gl.viewport(0, 0, low.w, low.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rows.fb);
    gl.useProgram(glowRows);
    gl.uniform1f(glowRows.u.uRoomsLit, rooms);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glow.fb);
    gl.useProgram(glowColumns);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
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

  /* The waves at step `step` (see WAVE_STEPS) into slot `slot` of each
   * cascade's waves: the spectrum, then an inverse FFT along x and along
   * y, the last stage into the waves. */
  function simulate(step, slot) {
    const loop = step / WAVE_STEPS;
    gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
    cascades.forEach((c, i) => {
      gl.viewport(0, 0, c.n, c.n);
      gl.useProgram(spectrum);
      gl.uniform1i(spectrum.u.uH0, UNIT_FFT);
      gl.uniform1f(spectrum.u.uN, c.n);
      gl.uniform1f(spectrum.u.uSize, c.size);
      gl.uniform1f(spectrum.u.uLoop, loop);
      gl.bindTexture(gl.TEXTURE_2D, c.h0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, c.ping.fb);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(fft);
      gl.uniform1i(fft.u.uInput, UNIT_FFT);
      gl.uniform1f(fft.u.uN, c.n);
      let from = c.ping, to = c.pong, stages = Math.log2(c.n);
      for (let s = 0; s < 2 * stages; s++) {
        gl.uniform1f(fft.u.uAxis, s < stages ? 1 : 0);
        gl.uniform1f(fft.u.uSub, 2**(s % stages + 1));
        gl.bindTexture(gl.TEXTURE_2D, from.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, s === 2 * stages - 1 ? c.waves[slot].fb : to.fb);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const swap = from; from = to; to = swap;
      }
      gl.bindTexture(gl.TEXTURE_2D, c.waves[slot].texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    });
    steps[slot] = step;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }

  /* The step each slot of the waves holds; -1 for none yet. */
  const steps = [-1, -1];
  /* Make the slots hold steps `step` and `next`, working out at most the
   * one that is new when time has moved on by a step, and bind them to
   * UNIT_WAVES and UNIT_WAVES_NEXT. */
  function wavesAt(step, next) {
    if (!steps.includes(step)) simulate(step, steps[0] === next ? 1 : 0);
    if (!steps.includes(next)) simulate(next, steps[0] === step ? 1 : 0);
    const a = steps.indexOf(step), b = steps.indexOf(next);
    cascades.forEach((c, i) => {
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[a].texture);
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES_NEXT + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[b].texture);
    });
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }

  const shader = { canvas, lost: false };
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
    gl.useProgram(wake);
    gl.uniform2f(wake.u.uSize, w, h);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, wakes.count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
  /* The ships' reflections (see reflectionInstances()) and the roll's,
   * into the reflection layer, reflection.rect, for the sea shader. */
  function drawReflections(reflection, roll) {
    const rect = reflection.rect, border = -rect[0];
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
      gl.useProgram(reflect);
      gl.uniform2f(reflect.u.uSize, rect[2], rect[3]);
      gl.uniform1f(reflect.u.uRoomsLit, roomsLitNow());
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    }
    if (roll && reflection.roll) {
      uploadBalls(1, roll.reflected);
      gl.useProgram(ball);
      gl.uniform2f(ball.u.uSize, rect[2], rect[3]);
      gl.uniform2f(ball.u.uBase, roll.base[0] + border, roll.base[1] + border);
      gl.uniform1i(ball.u.uReflected, 1);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, roll.count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
  /* Draw onto this canvas, `width` by `height`, the ground from map
   * origin `origin` at sprite scale, with the copies of the map whose
   * origins are `copies` in view, `seconds` into the sea's motion, with
   * the ships' reflections (see reflectionLayer()), the contrails and
   * pushes (see setSky()) for the clouds' shadows and reflections, the
   * vehicles (see vehicleSprites() in viewport.js) and the Swiss roll
   * (rollBalls() in swissroll.js, or null), and sky.smoke, the smoke
   * (smokePuffs() in smoke.js, or null). The ground is drawn again
   * only when the camera has moved beyond it (see lowGround()) or the
   * canvas changed size. */
  shader.render = function (width, height, origin, copies, scale, seconds, reflection, sky, vehicles, roll) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const effects = effectsOn();
    /* The grass's detail is shaded into the ground, so turning it on or
     * off draws the ground again. */
    const low = lowGround(width, height, origin, scale);
    const key = [width, height, scale, low.anchor[0], low.anchor[1], effects, sunKey()].join();
    copies.origin = origin;
    /* fullTarget() clears drawnFor when it makes a target anew. */
    fullTarget(groundHeld, UNIT_GROUND, low.w, low.h);
    fullTarget(shadedHeld, UNIT_SHADED, low.w, low.h);
    if (drawnFor !== key) {
      drawGround(copies, scale, low);
      drawnFor = key;
      glowFor = null;
    }
    const rooms = roomsLitNow();
    if (isOn(MODE_NIGHT) && glowFor !== rooms) {
      drawGlow(low, rooms);
      drawnFor = key;
      glowFor = rooms;
    }
    const loop = (seconds % LOOP_SECONDS) / LOOP_SECONDS;
    const target = lowTarget(Math.ceil(canvas.width / scale), Math.ceil(canvas.height / scale));
    const t = loop * WAVE_STEPS, step = Math.floor(t);
    mark(gl, "waves");
    wavesAt(step, (step + 1) % WAVE_STEPS);
    mark(gl, "sea");
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.w, target.h);
    gl.useProgram(sea);
    gl.uniform1f(sea.u.uLoop, loop);
    gl.uniform1f(sea.u.uWaveBlend, t - step);
    gl.uniform1f(sea.u.uSurf, SURF_WAVES * 2 * Math.PI * loop);
    mark(gl, "cloud keys");
    const cloudTime = skySeconds(seconds), drift = cloudDrift(cloudTime, period), cloudBlend = skies.update(cloudTime);
    mark(gl, "sea");
    gl.uniform2f(sea.u.uCloudDrift, drift[0], drift[1]);
    gl.uniform1f(sea.u.uCloudBlend, cloudBlend);
    setSky(gl, sea, sky);
    gl.uniform2f(sea.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(sea.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(sea.u.uScale, scale);
    gl.uniform1f(sea.u.uSeaScale, scale);
    const reflecting = reflection.sprites.length > 0 || (!!roll && reflection.roll);
    gl.uniform1i(sea.u.uReflectOn, reflecting ? 1 : 0);
    gl.uniform1i(sea.u.uEffects, effects);
    gl.uniform4fv(sea.u.uGroundGrid, low.grid);
    gl.uniform2f(sea.u.uGroundSize, low.w, low.h);
    if (reflecting) {
      mark(gl, "reflections");
      drawReflections(reflection, roll);
      gl.useProgram(sea);
      gl.uniform4fv(sea.u.uReflectRect, reflection.rect);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.viewport(0, 0, target.w, target.h);
      mark(gl, "sea");
    }
    gl.uniform1i(sea.u.uWakesOn, sky.wakes ? 1 : 0);
    if (sky.wakes) {
      mark(gl, "wakes");
      drawWakes(sky.wakes, target.w, target.h);
      gl.useProgram(sea);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.viewport(0, 0, target.w, target.h);
      mark(gl, "sea");
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    /* The land at one pixel per sprite pixel (see COMPOSITE_SHADER), then
     * the canvas from it and the sea. */
    const phase = [((origin[0] % scale) + scale) % scale, ((origin[1] % scale) + scale) % scale];
    const landW = Math.ceil(canvas.width / scale) + 2, landH = Math.ceil(canvas.height / scale) + 2;
    const land = fullTarget(landHeld, UNIT_LAND, landW, landH);
    mark(gl, "vehicles");
    if (vehicles?.length) packOnto(UNIT_VEHICLES, pack, vehicles, atlases[ATLAS_RAIL]);
    const layer = fullTarget(vehicleLayerHeld, UNIT_VEHICLE_LAYER, landW, landH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, landW, landH);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    /* The shadows and the roll on this layer; the rest at full
     * resolution after the upscale (SMOOTH_VEHICLE_SHADER). */
    const split = splitVehicles(vehicles || []), moving = split.smooth;
    vehicles = split.layered;
    if (vehicles.length) {
      if (vehicleData.length < vehicles.length * VEHICLE_FIELDS) vehicleData = new Float32Array(vehicles.length * VEHICLE_FIELDS * 2);
      const drawn = vehicleInstances(pack, vehicles, atlases[ATLAS_RAIL], phase, scale, vehicleData);
      gl.bindBuffer(gl.ARRAY_BUFFER, vehicleBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, drawn.count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.useProgram(vehicle);
      gl.uniform2f(vehicle.u.uSize, landW, landH);
      gl.uniform2f(vehicle.u.uLowGrid, phase[0], phase[1]);
      gl.uniform1f(vehicle.u.uSeaScale, scale);
      gl.uniform4fv(vehicle.u.uGroundGrid, low.grid);
      gl.uniform2f(vehicle.u.uGroundSize, low.w, low.h);
      /* Those behind the roll, the roll, then those in front of it. */
      if (drawn.split > 0) {
        vehicleFrom(0);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, drawn.split);
      }
      if (roll && drawn.roll) {
        uploadBalls(0, roll.upright);
        gl.useProgram(ball);
        gl.uniform2f(ball.u.uSize, landW, landH);
        gl.uniform2f(ball.u.uBase, roll.base[0] + 1, roll.base[1] + 1);
        gl.uniform2f(ball.u.uLowGrid, phase[0], phase[1]);
        gl.uniform1f(ball.u.uSeaScale, scale);
        gl.uniform4fv(ball.u.uGroundGrid, low.grid);
        gl.uniform2f(ball.u.uGroundSize, low.w, low.h);
        gl.uniform1f(ball.u.uRollOrder, roll.tile + ORDER_BASE);
        gl.uniform1i(ball.u.uReflected, 0);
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
    gl.useProgram(composite);
    gl.uniform2f(composite.u.uLowGrid, phase[0], phase[1]);
    gl.uniform1f(composite.u.uSeaScale, scale);
    gl.uniform2f(composite.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(composite.u.uLoop, loop);
    gl.uniform1f(composite.u.uSurf, SURF_WAVES * 2 * Math.PI * loop);
    gl.uniform2f(composite.u.uCloudDrift, drift[0], drift[1]);
    gl.uniform1f(composite.u.uCloudBlend, cloudBlend);
    gl.uniform4fv(composite.u.uGroundGrid, low.grid);
    gl.uniform1i(composite.u.uEffects, effects);
    gl.uniform4fv(composite.u.uLight, lightNow());
    gl.uniform1f(composite.u.uRoomsLit, rooms);
    gl.uniform2f(composite.u.uGroundSize, low.w, low.h);
    setSky(gl, composite, sky);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, "upscale");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(upscale);
    gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
    gl.bindTexture(gl.TEXTURE_2D, target.windows);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    gl.uniform2f(upscale.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(upscale.u.uSeaSize, target.w, target.h);
    gl.uniform1f(upscale.u.uSeaScale, scale);
    gl.uniform2f(upscale.u.uLowGrid, phase[0], phase[1]);
    gl.uniform1i(upscale.u.uEffects, effects);
    gl.uniform4fv(upscale.u.uLight, lightNow());
    setCones(gl, upscale, sky);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (moving.length) {
      mark(gl, "smooth vehicles");
      if (vehicleData.length < moving.length * VEHICLE_FIELDS) vehicleData = new Float32Array(moving.length * VEHICLE_FIELDS * 2);
      const count = smoothInstances(pack, moving, atlases[ATLAS_RAIL], vehicleData);
      vehicleFrom(0);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.disable(gl.BLEND);
      gl.useProgram(smooth);
      gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
      gl.bindTexture(gl.TEXTURE_2D, shadeMap);
      gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
      gl.uniform2f(smooth.u.uSize, canvas.width, canvas.height);
      gl.uniform2f(smooth.u.uLowGrid, phase[0], phase[1]);
      gl.uniform1f(smooth.u.uSeaScale, scale);
      gl.uniform2f(smooth.u.uOrigin, origin[0], origin[1]);
      gl.uniform4fv(smooth.u.uGroundGrid, low.grid);
      gl.uniform2f(smooth.u.uGroundSize, low.w, low.h);
      gl.uniform1f(smooth.u.uRollOrder, roll ? roll.tile + ORDER_BASE : -1);
      gl.uniform1i(smooth.u.uEffects, effects);
      gl.uniform4fv(smooth.u.uLight, lightNow());
      gl.uniform1f(smooth.u.uLoop, loop);
      gl.uniform1f(smooth.u.uSurf, SURF_WAVES * 2 * Math.PI * loop);
      gl.uniform2f(smooth.u.uCloudDrift, drift[0], drift[1]);
      gl.uniform1f(smooth.u.uCloudBlend, cloudBlend);
      setSky(gl, smooth, sky);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
      gl.bindVertexArray(null);
    }
    /* The smoke and steam (smoke.js), over all of it. */
    if (sky.smoke) {
      mark(gl, "smoke");
      gl.bindVertexArray(puffArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, puffBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, sky.smoke.data.subarray(0, sky.smoke.count * PUFF_FIELDS), gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(puff);
      gl.uniform2f(puff.u.uSize, canvas.width, canvas.height);
      gl.uniform4fv(puff.u.uLight, lightNow());
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, sky.smoke.count);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    }
    mark(gl, null);
  };
  return shader;
}

/* Surf lines reaching the shore per loop, one every 12 seconds or so. */
const SURF_WAVES = 22;

/* The shaders, for the WebGPU renderer (watergpu.js) to translate
 * (glsl.js), and what they are drawn with. */
export const WATER_SETUP = {
  LOOP_SECONDS, WAVE_STEPS, CASCADES, SURF_WAVES, SPRITE_FIELDS,
  VEHICLE_FIELDS, splitVehicles, smoothInstances, initialSpectra, depthField, waysTexture, lowGround,
  packVehicles, rowOf, vehicleInstances, reflectionInstances, BALL_FIELDS, ORDER_BASE, PUFF_FIELDS,
};
export const WATER_GLSL = {
  spectrum: SPECTRUM_SHADER, fft: FFT_SHADER, sea: SEA_SHADER, composite: COMPOSITE_SHADER, upscale: UPSCALE_SHADER,
  grass: GRASS_SHADER, drape: DRAPE_SHADER, shade: SHADE_SHADER, glowRows: GLOW_ROWS_SHADER, glowColumns: GLOW_COLUMNS_SHADER, sprite: SPRITE_SHADER, spriteVertex: SPRITE_VERTEX_SHADER, coast: coastShaders(MARK_TEST),
  vehicle: VEHICLE_SHADER, vehicleVertex: VEHICLE_VERTEX_SHADER, reflection: REFLECTION_SHADER, wake: WAKE_SHADER, wakeVertex: WAKE_VERTEX_SHADER, ball: BALL_SHADER, ballVertex: BALL_VERTEX_SHADER,
  aircraft: AIRCRAFT_SHADER, smoothVehicle: SMOOTH_VEHICLE_SHADER, puff: PUFF_SHADER, puffVertex: PUFF_VERTEX_SHADER,
};

/* --- On the viewport ------------------------------------------------- */

/* Draw the ground and the sea with WebGL where WebGL 2 works, on its own
 * canvas under the viewport's, which then has only what moves on it;
 * otherwise, and with reduced motion, where this is not called, the
 * ground is drawn into a canvas (Viewport.prototype.drawGround()) and
 * the sea is still water of one colour. */
waterMethods.attachWater = function (atlas) {
  const marked = recolouredAtlas(atlas, MARK);
  markGrass(marked);
  markBeach(marked);
  const atlases = this.atlases.slice();
  atlases[ATLAS_TERRAIN] = marked;
  atlases[ATLAS_TOWN] = markWindows(this.atlases[ATLAS_TOWN], this.world.town);
  markVerges(atlases[ATLAS_TOWN], this.world.town.roads.grass.map((i) => this.world.town.sprites[i].slice(0, 4)));
  atlases[ATLAS_RAIL] = markStationWindows(this.atlases[ATLAS_RAIL]);
  markVerges(atlases[ATLAS_RAIL], CROSSING_GROUND.concat(trackCells(this.world).map(([, cell]) => cell)));
  atlases[ATLAS_AIRPORT] = markAirportWindows(this.atlases[ATLAS_AIRPORT]);
  atlases[ATLAS_FACTORY] = markFactoryWindows(this.atlases[ATLAS_FACTORY]);
  const shader = makeWaterShader(this.world, this.period(), this.sprites, this.groundEnd, atlases);
  if (!shader) return;
  shader.canvas.id = "terrain-gl";
  shader.canvas.setAttribute("aria-hidden", "true");
  if (this.shown) shader.canvas.classList.add("ready");
  this.canvas.parentNode.insertBefore(shader.canvas, this.canvas);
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
  this.water = { shader, clouds, planes, marked, atlases, ms: 0 };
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
  /* The roll's picture, which the GPU drew itself, for drawGround(). */
  this.setRollAmount(this.rollAmount || 0);
  this.resize();
  this.updateMode();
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
    return false;
  }
  /* With ?profile=1, each part's JavaScript is timed (see profile.js). */
  let t0 = profileNow();
  /* The ground reaches beyond the canvas (see lowGround()), and so do the
   * copies drawn into it: their origins, and how many maps along x + y
   * they are, for the order of their tiles (see the sprite shader). */
  const copies = this.copiesInView((2 * GROUND_MARGIN + 2) * this.scale).map((c) => {
    const o = this.copyOrigin(c[0], c[1]);
    return [o[0], o[1], c[0] + c[1]];
  });
  const sky = {
    trails: this.contrailUniforms ? this.contrailUniforms() : null, pushes: this.cloudPushes(),
    headlights: this.headlightUniforms ? this.headlightUniforms() : null,
    cones: this.coneUniforms ? this.coneUniforms() : null, smoke: this.smokePuffs ? this.smokePuffs() : null,
    wakes: this.shipWakes ? this.shipWakes() : null,
  };
  /* WebGPU draws instead where HDR is shown (watergpu.js). */
  const roll = this.rollBalls();
  let planes = water.planes;
  if (planes?.lost) {
    planes.canvas.remove();
    planes = water.planes = null;
  }
  cpu("sky and roll", t0);
  if (this.drawGpuWater && this.drawGpuWater(copies, sky, vehicles, roll)) {
    /* WebGPU draws them on a canvas of its own. */
    if (planes) planes.render(this.canvas.width, this.canvas.height, []);
    water.planesDrawn = false;
    this.groundDirty = false;
    return true;
  }
  t0 = profileNow();
  const reflection = this.reflectionLayer();
  cpu("reflections", t0);
  t0 = profileNow();
  water.shader.render(this.canvas.width, this.canvas.height, this.origin(), copies, this.scale, water.ms / 1000, reflection, sky, vehicles, roll);
  cpu("ground and sea", t0);
  t0 = profileNow();
  if (water.clouds?.lost) {
    water.clouds.canvas.remove();
    water.clouds = null;
  }
  if (water.clouds) water.clouds.render(this.canvas.width, this.canvas.height, this.origin(), this.scale, water.ms / 1000, sky);
  cpu("clouds", t0);
  t0 = profileNow();
  if (planes) planes.render(this.canvas.width, this.canvas.height, this.skySprites ? this.skySprites() : []);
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
  const on = isOn(EFFECT_REFLECTIONS);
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
  const x = (v + CLOUD_MIDDLE - u / 2) / 2, y = (v + CLOUD_MIDDLE + u / 2) / 2;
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
  const o = this.origin(), s = this.scale;
  const [u, v] = screenOf(x, y, z), px = o[0] + u * s, py = o[1] + v * s, mx = 2.9 * reach * s, my = 1.5 * reach * s;
  return px > -mx && px < this.canvas.width + mx && py > -my && py < this.canvas.height + my;
};
