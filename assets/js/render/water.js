/*
 * The ground, drawn by WebGL 2 where it works: the ground sprites, trees
 * and buildings from a list of them on the GPU, the grass with a surface
 * (grass.js), the shadows of the clouds (clouds.js) on all of it, the
 * vehicles, and the sea, drawn by a pixel shader instead of sprites.
 * This is the renderer and what it is given each frame; the shaders it
 * draws with are in shaders/: the waves, the sea, the land, the sprites
 * and the vehicles, and what they share (common.js).
 *
 * Part of the OpenTTD-style map on the home page, ported from OpenTTD
 * (https://github.com/OpenTTD/OpenTTD) and drawn with OpenGFX sprites
 * (https://github.com/OpenTTD/OpenGFX); see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { ATLAS_RAIL, ATLAS_TERRAIN, ATLAS_TOWN, CELL_H, ROW_WATER } from "../world/map.js";
import { cityGlow, groundTexels, markWindows } from "./citylights.js";
import { CLOUD_MIDDLE, MAX_PUSHES, PUSH_LIFE, cloudDrift, cloudKeys, cloudWindAt, makeClouds, setCones, setSky, skySeconds } from "./clouds.js";
import { coastShaders, markBeach } from "./beach.js";
import { RIPPLE_REACH, grassWind, markGrass } from "./grass.js";
import { makeTexture, program, useDisplayP3 } from "./gl.js";
import { mipLevels } from "./gpu.js";
import { cpu, mark, now as profileNow } from "./profile.js";
import { EFFECT_REFLECTIONS, SHOW_SHIPS, effectsOn, isOn } from "../page/settings.js";
import { GLOW, MARK, MARK_TEST, OVER_ALL, SHADOW, STANDING } from "./shaders/common.js";
import { CASCADES, FFT_SHADER, LOOP_SECONDS, SPECTRUM_SHADER, WAVE_STEPS, initialSpectra } from "./shaders/waves.js";
import { DEPTH_TILES, REFLECT_WOBBLE, SEA_SHADER } from "./shaders/sea.js";
import { COMPOSITE_SHADER, GRASS_SHADER, SMOOTH_VEHICLE_SHADER, UPSCALE_SHADER } from "./shaders/land.js";
import { ORDER_BASE, SPRITE_FIELDS, SPRITE_SHADER, SPRITE_VERTEX_SHADER } from "./shaders/sprites.js";
import { AIRCRAFT_SHADER, BALL_FIELDS, PLANE_VERTEX_SHADER, BALL_SHADER, BALL_VERTEX_SHADER, REFLECTION_SHADER, VEHICLE_FIELDS, VEHICLE_SHADER, VEHICLE_VERTEX_SHADER } from "./shaders/vehicles.js";

export var waterMethods = {};

/* The colours of water in the OpenGFX sea and shore sprites: the sea
 * (palette entries 217-221) and the wash along the shore. Only where
 * these are does the sea get drawn. */
var WATER_COLOURS = [[32, 68, 112], [36, 72, 116], [40, 76, 120], [44, 80, 124], [48, 84, 128], [68, 96, 140], [72, 100, 144], [100, 132, 168]];
/* What water becomes in the terrain atlas with reduced motion or
 * without WebGL 2: still water of one colour. */
var STILL_WATER = [34, 52, 58];

/* The terrain atlas with water's colours in the water row replaced by colour. */
function recolouredAtlas(atlas, colour) {
  var w = atlas.width, top = ROW_WATER * CELL_H, key = {};
  WATER_COLOURS.forEach(function (c) { key[(c[0] << 16) | (c[1] << 8) | c[2]] = true; });
  var c = document.createElement("canvas");
  c.width = w;
  c.height = atlas.height;
  var ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(atlas, 0, 0);
  var img = ctx.getImageData(0, top, w, CELL_H), d = img.data;
  for (var p = 0; p < d.length; p += 4) {
    if (!key[(d[p] << 16) | (d[p + 1] << 8) | d[p + 2]] || d[p + 3] === 0) continue;
    d[p] = colour[0];
    d[p + 1] = colour[1];
    d[p + 2] = colour[2];
  }
  ctx.putImageData(img, 0, top);
  return c;
}

/* Distance from each sea tile's middle to the nearest middle of a tile
 * with land on it, the map wrapping round, as 0 (at land) to 255
 * (DEPTH_TILES or more), one byte per tile. */
function depthField(world) {
  var n = world.size - 1, R = DEPTH_TILES, offsets = [], out = new Uint8Array(n * n);
  for (var dy = -R; dy <= R; dy++) {
    for (var dx = -R; dx <= R; dx++) {
      var d = Math.hypot(dx, dy);
      if (d <= R) offsets.push([dx, dy, d]);
    }
  }
  offsets.sort(function (a, b) { return a[2] - b[2]; });
  function wrap(v) { return v - Math.floor(v / n) * n; }
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      var best = 0;
      if (world.isSea(x, y)) {
        best = R;
        for (var i = 0; i < offsets.length; i++) {
          var o = offsets[i];
          if (!world.isSea(wrap(x + o[0]), wrap(y + o[1]))) { best = o[2]; break; }
        }
      }
      out[x + y * n] = Math.round(best / R * 255);
    }
  }
  return out;
}

/* The vehicles' images (see vehicleSprites() in viewport.js), but the
 * rail atlas's, which the GPU has, stacked in one canvas for it, in
 * `pack` as { images, y, canvas }: made anew when `vehicles` bring one
 * it has not got, as the images load one by one; returns whether it was. */
function packVehicles(pack, vehicles, rail) {
  var images = pack.images || (pack.images = []), added = false;
  vehicles.forEach(function (v) {
    if (!v.e) return;
    var img = v.e[0];
    if (img === rail || images.indexOf(img) >= 0) return;
    images.push(img);
    added = true;
  });
  if (!added) return false;
  var w = 1, h = 0;
  pack.y = images.map(function (img) {
    var y = h;
    h += img.height;
    w = Math.max(w, img.width);
    return y;
  });
  var c = pack.canvas || (pack.canvas = document.createElement("canvas"));
  c.width = w;
  c.height = Math.max(h, 1);
  var ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  images.forEach(function (img, i) { ctx.drawImage(img, 0, pack.y[i]); });
  return true;
}

/* `vehicles` as instances for VEHICLE_SHADER into `data`: their places in
 * `pack` or the rail atlas, and on the land's layer, whose pixel i covers
 * canvas pixels from phase + (i - 1) * scale (see COMPOSITE_SHADER).
 * Returns how many, and how many come before the Swiss roll's entry
 * (rollEntry() in swissroll.js), which BALL_SHADER draws in between. */
function vehicleInstances(pack, vehicles, rail, phase, scale, data) {
  var n = 0, split = -1;
  vehicles.forEach(function (v) {
    if (v.roll) {
      split = n;
      return;
    }
    var e = v.e, onRail = e[0] === rail, sy = e[2] + (onRail ? 0 : pack.y[pack.images.indexOf(e[0])]);
    /* Lit entries (lamps) are as bright as the glowing ones but behind what is nearer. */
    var kind = v.glow || v.lit ? GLOW : v.shadow ? SHADOW : onRail ? 1 : v.standing || v.over ? STANDING : 0;
    data.set([e[1], sy, e[3], e[4], (e[5] - phase[0]) / scale + 1, (e[6] - phase[1]) / scale + 1, e[7] / scale, e[8] / scale,
      kind, v.glow || v.shadow || v.over ? OVER_ALL : v.tx + v.ty + ORDER_BASE], n * VEHICLE_FIELDS);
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
  var canvas = document.createElement("canvas");
  var gl = canvas.getContext && canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  var p3 = useDisplayP3(gl), draw = program(gl, AIRCRAFT_SHADER, PLANE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]);
  if (!draw) return null;
  gl.useProgram(draw);
  gl.uniform1i(draw.u.uPlanes, 0);
  gl.uniform1i(draw.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(draw.u.uHdrBoost, 0);
  makeTexture(gl, 0, gl.NEAREST, gl.CLAMP_TO_EDGE);
  var array = gl.createVertexArray(), buffer = gl.createBuffer(), data = new Float32Array(0), pack = {}, shown = true;
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  [[1, 4, 0], [2, 4, 16], [3, 2, 32]].forEach(function (a) {
    gl.enableVertexAttribArray(a[0]);
    gl.vertexAttribDivisor(a[0], 1);
    gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, VEHICLE_FIELDS * 4, a[2]);
  });
  var planes = { canvas: canvas, lost: false };
  canvas.addEventListener("webglcontextlost", function (e) {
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
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (list.length) {
      if (packVehicles(pack, list.map(function (e) { return { e: e }; }), null)) {
        gl.activeTexture(gl.TEXTURE0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pack.canvas);
      }
      if (data.length < list.length * VEHICLE_FIELDS) data = new Float32Array(list.length * VEHICLE_FIELDS * 2);
      list.forEach(function (e, i) {
        data.set([e[1], e[2] + pack.y[pack.images.indexOf(e[0])], e[3], e[4], e[5], e[6], e[7], e[8], e.glow ? GLOW : 0, 0], i * VEHICLE_FIELDS);
      });
      gl.useProgram(draw);
      gl.uniform2f(draw.u.uSize, width, height);
      gl.uniform1i(draw.u.uEffects, effectsOn());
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
  var layered = [], smooth = [];
  vehicles.forEach(function (v) { (v.roll || v.shadow || !v.e ? layered : smooth).push(v); });
  return { layered: layered, smooth: smooth };
}

/* `vehicles` as instances for SMOOTH_VEHICLE_SHADER into `data`: their
 * places in `pack` or the rail atlas, and on the canvas, in its pixels.
 * Returns how many. */
function smoothInstances(pack, vehicles, rail, data) {
  vehicles.forEach(function (v, n) {
    var e = v.e, onRail = e[0] === rail, sy = e[2] + (onRail ? 0 : pack.y[pack.images.indexOf(e[0])]);
    var kind = v.glow || v.lit ? GLOW : onRail ? 1 : v.standing || v.over ? STANDING : 0;
    data.set([e[1], sy, e[3], e[4], e[5], e[6], e[7], e[8], kind, v.glow || v.over ? OVER_ALL : v.tx + v.ty + ORDER_BASE], n * VEHICLE_FIELDS);
  });
  return vehicles.length;
}

/* The ships' reflections (shipReflectionSprites() in ships.js), each
 * [sheet, sx, sy, sw, sh, x, y], a cell of the reflections' sheet and
 * where it goes in sprite pixels from the canvas's corner, as instances
 * for REFLECTION_SHADER into `data`, onto the reflection layer, which
 * starts `border` sprite pixels beyond the canvas; the sheet stacked in
 * `pack` (see packVehicles()). Returns how many. */
function reflectionInstances(pack, sprites, border, data) {
  sprites.forEach(function (p, i) {
    var top = pack.y[pack.images.indexOf(p[0])];
    data.set([p[1], top + p[2], p[3], p[4], p[5] + border, p[6] + border, p[3], p[4], 0, 0], i * VEHICLE_FIELDS);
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
var GROUND_MARGIN = 128;
function lowGround(w, h, origin, scale) {
  var m = GROUND_MARGIN;
  var ax = Math.floor((-origin[0] / scale - m) / m) * m, ay = Math.floor((-origin[1] / scale - m) / m) * m;
  var gx = origin[0] + ax * scale, gy = origin[1] + ay * scale;
  return {
    w: Math.ceil(w / scale) + 2 * m + 2, h: Math.ceil(h / scale) + 2 * m + 2, grid: [gx, gy, scale, 0], anchor: [ax, ay],
    at: function (o) { return [(o[0] - gx) / scale + 1, (o[1] - gy) / scale + 1]; },
  };
}

/* A texture of size n, and a framebuffer to draw into it. */
function target(gl, unit, n, format, filter) {
  makeTexture(gl, unit, filter, gl.REPEAT);
  var texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.texStorage2D(gl.TEXTURE_2D, filter === gl.NEAREST ? 1 : mipLevels(n), format, n, n);
  var fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return ok ? { texture: texture, fb: fb } : null;
}

/* Texture units: the ground, the shore distances, each cascade's waves
 * at the last step and at the next, one the FFT reads from, the sea, the
 * ships' reflections, the ground with its grass shaded, the atlases the
 * ground's sprites come from, the distances to the water, and the
 * clouds' two key frames (cloudKeys(), which uses the unit after them
 * too). */
var UNIT_GROUND = 0, UNIT_DEPTH = 1, UNIT_WAVES = 2, UNIT_WAVES_NEXT = UNIT_WAVES + CASCADES.length;
var UNIT_FFT = UNIT_WAVES_NEXT + CASCADES.length, UNIT_SEA = UNIT_FFT + 1, UNIT_REFLECT = UNIT_SEA + 1, UNIT_SHADED = UNIT_REFLECT + 1, UNIT_ATLAS = UNIT_SHADED + 1;
var UNIT_COAST_ROWS = UNIT_ATLAS + 8, UNIT_COAST = UNIT_COAST_ROWS + 1, UNIT_CLOUDS = UNIT_COAST + 1, UNIT_HEIGHT = UNIT_CLOUDS + 3, UNIT_TREES = UNIT_HEIGHT + 1, UNIT_LAND = UNIT_TREES + 1;
var UNIT_ORDER = UNIT_LAND + 1, UNIT_VEHICLES = UNIT_ORDER + 1, UNIT_VEHICLE_LAYER = UNIT_VEHICLES + 1, UNIT_REFLECT_PACK = UNIT_VEHICLE_LAYER + 1;

/* A WebGL 2 canvas that draws the ground with the sea on it, or null
 * without WebGL 2 or float render targets (EXT_color_buffer_float). The
 * ground is drawn from `sprites` (Viewport.prototype.cacheTiles()), the
 * ground sprites ending at groundEnd, out of `atlases`. Its context can
 * be lost at any time (the GPU is reset, or the browser reclaims it),
 * after which shader.lost is true. */
function makeWaterShader(world, period, sprites, groundEnd, atlases) {
  var canvas = document.createElement("canvas");
  var gl = canvas.getContext && canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) return null;
  var p3 = useDisplayP3(gl);
  var sea = program(gl, SEA_SHADER), spectrum = program(gl, SPECTRUM_SHADER), fft = program(gl, FFT_SHADER);
  var composite = program(gl, COMPOSITE_SHADER), upscale = program(gl, UPSCALE_SHADER), grass = program(gl, GRASS_SHADER);
  var sprite = program(gl, SPRITE_SHADER, SPRITE_VERTEX_SHADER, ["aPos", "aSource", "aRect", "aDepth"]);
  var vehicle = program(gl, VEHICLE_SHADER, VEHICLE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]);
  var reflect = program(gl, REFLECTION_SHADER, VEHICLE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]);
  var ball = program(gl, BALL_SHADER, BALL_VERTEX_SHADER, ["aPos", "aBall", "aTint"]);
  var smooth = program(gl, SMOOTH_VEHICLE_SHADER, PLANE_VERTEX_SHADER, ["aPos", "aFrom", "aTo", "aMeta"]);
  var coastSources = coastShaders(MARK_TEST), coastRows = program(gl, coastSources.rows), coastColumns = program(gl, coastSources.columns);
  if (!sea || !spectrum || !fft || !composite || !upscale || !grass || !sprite || !vehicle || !smooth || !reflect || !ball || !coastRows || !coastColumns) return null;
  /* One triangle covering the whole target. */
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  /* After the triangle, which they are drawn with. */
  var skies = cloudKeys(gl, UNIT_CLOUDS);
  if (!skies) return null;

  var n = world.size - 1;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  makeTexture(gl, UNIT_DEPTH, gl.LINEAR, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, depthField(world));
  /* The height of each tile corner, in levels, for groundPoint(); the
   * texture's linear filtering between them is World.pixelZ()'s. And the
   * lamps' light there (groundTexels() in citylights.js). */
  makeTexture(gl, UNIT_HEIGHT, gl.LINEAR, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, n, n, 0, gl.RG, gl.UNSIGNED_BYTE, groundTexels(world));
  gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);

  /* Per cascade: its starting spectrum, two float targets the FFT goes
   * back and forth between, and the waves it ends in, with mipmaps, at
   * two steps (see WAVE_STEPS). */
  var spectra = initialSpectra(period), cascades = [];
  for (var i = 0; i < CASCADES.length; i++) {
    var c = CASCADES[i];
    makeTexture(gl, UNIT_FFT, gl.NEAREST, gl.REPEAT);
    var h0 = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, c.n, c.n, 0, gl.RGBA, gl.FLOAT, spectra[i]);
    var ping = target(gl, UNIT_FFT, c.n, gl.RGBA32F, gl.NEAREST), pong = target(gl, UNIT_FFT, c.n, gl.RGBA32F, gl.NEAREST);
    var waves = [target(gl, UNIT_FFT, c.n, gl.RGBA16F, gl.LINEAR_MIPMAP_LINEAR), target(gl, UNIT_FFT, c.n, gl.RGBA16F, gl.LINEAR_MIPMAP_LINEAR)];
    if (!ping || !pong || !waves[0] || !waves[1]) return null;
    cascades.push({ n: c.n, size: period / c.repeats, h0: h0, ping: ping, pong: pong, waves: waves });
  }
  /* The sprites, as instances of a quad: their atlas and where in it
   * (aSource), and their size and offset (aRect), as SPRITE_FIELDS
   * integers each. They have a vertex array of their own, as the one
   * triangle the other passes draw has only three vertices. */
  var spriteArray = gl.createVertexArray(), spriteBuffer = gl.createBuffer();
  gl.bindVertexArray(spriteArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, sprites, gl.STATIC_DRAW);
  [1, 2, 3].forEach(function (loc) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribDivisor(loc, 1);
  });
  gl.bindVertexArray(null);
  /* The vehicles in view, as instances too, VEHICLE_FIELDS floats each,
   * written anew every frame. */
  var vehicleArray = gl.createVertexArray(), vehicleBuffer = gl.createBuffer(), vehicleData = new Float32Array(0);
  /* Point the instances at the first-th in the buffer: WebGL 2 draws
   * have no first instance. */
  function vehicleFrom(first) {
    gl.bindVertexArray(vehicleArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, vehicleBuffer);
    [[1, 4, 0], [2, 4, 16], [3, 2, 32]].forEach(function (a) {
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribDivisor(a[0], 1);
      gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, VEHICLE_FIELDS * 4, first * VEHICLE_FIELDS * 4 + a[2]);
    });
  }
  vehicleFrom(0);
  gl.bindVertexArray(null);
  /* The Swiss roll's balls, upright and reflected (see BALL_SHADER). */
  var ballArray = gl.createVertexArray(), ballBuffers = [gl.createBuffer(), gl.createBuffer()];
  function ballsFrom(i) {
    gl.bindVertexArray(ballArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, ballBuffers[i]);
    [[1, 2, 0], [2, 4, 8]].forEach(function (a) {
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribDivisor(a[0], 1);
      gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, BALL_FIELDS * 4, a[2]);
    });
  }
  ballsFrom(0);
  gl.bindVertexArray(null);
  /* The balls' instances, written when the roll moves (see rollBalls()). */
  var ballsFor = [null, null];
  function uploadBalls(i, data) {
    ballsFrom(i);
    if (ballsFor[i] !== data) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      ballsFor[i] = data;
    }
  }
  var layers = [[0, groundEnd / SPRITE_FIELDS], [groundEnd / SPRITE_FIELDS, sprites.length / SPRITE_FIELDS]];
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  atlases.forEach(function (image, i) {
    makeTexture(gl, UNIT_ATLAS + i, gl.NEAREST, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  gl.useProgram(sprite);
  gl.uniform1iv(sprite.u.uAtlas, atlases.map(function (_, i) { return UNIT_ATLAS + i; }));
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
  gl.uniform1i(smooth.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(smooth.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.uniform1f(smooth.u.uPeriod, period);
  gl.uniform1i(smooth.u.uP3, p3 ? 1 : 0);
  gl.uniform1f(smooth.u.uHdrBoost, 0);
  gl.useProgram(sea);
  gl.uniform1i(sea.u.uGround, UNIT_GROUND);
  gl.uniform1i(sea.u.uDepth, UNIT_DEPTH);
  gl.uniform1iv(sea.u.uWaves, CASCADES.map(function (_, i) { return UNIT_WAVES + i; }));
  gl.uniform1iv(sea.u.uWavesNext, CASCADES.map(function (_, i) { return UNIT_WAVES_NEXT + i; }));
  gl.uniform1f(sea.u.uPeriod, period);
  gl.uniform1i(sea.u.uReflect, UNIT_REFLECT);
  gl.uniform1i(sea.u.uClouds, UNIT_CLOUDS);
  gl.uniform1i(sea.u.uCloudsNext, UNIT_CLOUDS + 1);
  gl.useProgram(grass);
  gl.uniform1i(grass.u.uGround, UNIT_GROUND);
  gl.uniform1i(grass.u.uCoast, UNIT_COAST);
  gl.uniform1i(grass.u.uHeight, UNIT_HEIGHT);
  gl.uniform1f(grass.u.uPeriod, period);
  gl.useProgram(coastRows);
  gl.uniform1i(coastRows.u.uGround, UNIT_GROUND);
  gl.useProgram(coastColumns);
  gl.uniform1i(coastColumns.u.uRows, UNIT_COAST_ROWS);
  gl.useProgram(composite);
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
  gl.uniform1i(upscale.u.uP3, p3 ? 1 : 0);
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
    var texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format || gl.RGBA8, w, h);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    held.target = { w: w, h: h, texture: texture, fb: fb };
    drawnFor = null;
    return held.target;
  }
  var groundHeld = {}, shadedHeld = {}, rowsHeld = {}, coastHeld = {}, landHeld = {}, vehicleLayerHeld = {}, reflectHeld = {}, pack = {}, reflectPack = {}, drawnFor = null;

  /* The ground into its target: black, then each layer of sprites in
   * every copy of the map in view (`copies`, their origins); then how far
   * each sprite pixel is from the water; and then the ground with its
   * grass and beaches shaded. */
  function drawGround(copies, scale, low) {
    var w = low.w, h = low.h;
    var ground = fullTarget(groundHeld, UNIT_GROUND, w, h), shaded = fullTarget(shadedHeld, UNIT_SHADED, w, h);
    mark(gl, "ground sprites");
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
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.viewport(0, 0, w, h);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 0]);
    gl.useProgram(sprite);
    gl.uniform1i(sprite.u.uEffects, effectsOn());
    gl.uniform2f(sprite.u.uSize, w, h);
    gl.uniform1f(sprite.u.uScale, 1);
    gl.bindVertexArray(spriteArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuffer);
    layers.forEach(function (layer) {
      var bytes = layer[0] * SPRITE_FIELDS * 4, stride = SPRITE_FIELDS * 4;
      gl.vertexAttribIPointer(1, 3, gl.INT, stride, bytes);
      gl.vertexAttribIPointer(2, 4, gl.INT, stride, bytes + 12);
      gl.vertexAttribIPointer(3, 1, gl.INT, stride, bytes + 28);
      copies.forEach(function (o) {
        var at = low.at(o);
        gl.uniform2f(sprite.u.uOrigin, at[0], at[1]);
        gl.uniform1i(sprite.u.uDepthBase, o[2] * (world.size - 1));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, layer[1] - layer[0]);
      });
    });
    gl.bindVertexArray(null);
    var rows = fullTarget(rowsHeld, UNIT_COAST_ROWS, w, h, gl.R8), coast = fullTarget(coastHeld, UNIT_COAST, w, h, gl.R8);
    mark(gl, "ground coast");
    gl.bindFramebuffer(gl.FRAMEBUFFER, rows.fb);
    gl.useProgram(coastRows);
    gl.uniform2f(coastRows.u.uSize, w, h);
    gl.uniform1f(coastRows.u.uScale, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, coast.fb);
    gl.useProgram(coastColumns);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, "ground grass");
    gl.bindFramebuffer(gl.FRAMEBUFFER, shaded.fb);
    gl.useProgram(grass);
    gl.uniform1i(grass.u.uEffects, effectsOn());
    gl.uniform2f(grass.u.uSize, w, h);
    var mapAt = low.at(copies.origin);
    gl.uniform2f(grass.u.uOrigin, mapAt[0], mapAt[1]);
    gl.uniform1f(grass.u.uScale, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, null);
  }
  /* The sea at low resolution, made to fit the canvas when it changes size. */
  var low = null;
  function lowTarget(w, h) {
    if (low && low.w === w && low.h === h) return low;
    if (low) {
      gl.deleteTexture(low.texture);
      gl.deleteFramebuffer(low.fb);
    }
    makeTexture(gl, UNIT_SEA, gl.LINEAR, gl.CLAMP_TO_EDGE);
    var texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
    low = { w: w, h: h, texture: texture, fb: fb };
    return low;
  }

  /* The waves at step `step` (see WAVE_STEPS) into slot `slot` of each
   * cascade's waves: the spectrum, then an inverse FFT along x and along
   * y, the last stage into the waves. */
  function simulate(step, slot) {
    var loop = step / WAVE_STEPS;
    gl.activeTexture(gl.TEXTURE0 + UNIT_FFT);
    cascades.forEach(function (c, i) {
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
      var from = c.ping, to = c.pong, stages = Math.log2(c.n);
      for (var s = 0; s < 2 * stages; s++) {
        gl.uniform1f(fft.u.uAxis, s < stages ? 1 : 0);
        gl.uniform1f(fft.u.uSub, Math.pow(2, s % stages + 1));
        gl.bindTexture(gl.TEXTURE_2D, from.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, s === 2 * stages - 1 ? c.waves[slot].fb : to.fb);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        var swap = from; from = to; to = swap;
      }
      gl.bindTexture(gl.TEXTURE_2D, c.waves[slot].texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    });
    steps[slot] = step;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }

  /* The step each slot of the waves holds; -1 for none yet. */
  var steps = [-1, -1];
  /* Make the slots hold steps `step` and `next`, working out at most the
   * one that is new when time has moved on by a step, and bind them to
   * UNIT_WAVES and UNIT_WAVES_NEXT. */
  function wavesAt(step, next) {
    if (steps.indexOf(step) < 0) simulate(step, steps[0] === next ? 1 : 0);
    if (steps.indexOf(next) < 0) simulate(next, steps[0] === step ? 1 : 0);
    var a = steps.indexOf(step), b = steps.indexOf(next);
    cascades.forEach(function (c, i) {
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[a].texture);
      gl.activeTexture(gl.TEXTURE0 + UNIT_WAVES_NEXT + i);
      gl.bindTexture(gl.TEXTURE_2D, c.waves[b].texture);
    });
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }

  var shader = { canvas: canvas, lost: false };
  canvas.addEventListener("webglcontextlost", function (e) {
    e.preventDefault();
    shader.lost = true;
  });
  /* The images `pack` holds (see packVehicles()) onto texture unit `unit`. */
  function uploadPack(unit, held) {
    if (!held.texture) {
      makeTexture(gl, unit, gl.NEAREST, gl.CLAMP_TO_EDGE);
      held.texture = true;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, held.canvas);
    gl.activeTexture(gl.TEXTURE0 + UNIT_GROUND);
  }
  /* The ships' reflections (see reflectionInstances()) and the roll's,
   * into the reflection layer, reflection.rect, for the sea shader. */
  function drawReflections(reflection, roll) {
    var rect = reflection.rect, border = -rect[0];
    var layer = fullTarget(reflectHeld, UNIT_REFLECT, rect[2], rect[3], gl.RGBA8, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, rect[2], rect[3]);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    var sprites = reflection.sprites;
    if (sprites.length) {
      var list = sprites.map(function (p) { return { e: [p[0]] }; });
      if (packVehicles(reflectPack, list, null)) uploadPack(UNIT_REFLECT_PACK, reflectPack);
      if (vehicleData.length < sprites.length * VEHICLE_FIELDS) vehicleData = new Float32Array(sprites.length * VEHICLE_FIELDS * 2);
      var count = reflectionInstances(reflectPack, sprites, border, vehicleData);
      vehicleFrom(0);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.useProgram(reflect);
      gl.uniform2f(reflect.u.uSize, rect[2], rect[3]);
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
   * (rollBalls() in swissroll.js, or null). The ground is drawn again
   * only when the camera has moved beyond it (see lowGround()) or the
   * canvas changed size. */
  shader.render = function (width, height, origin, copies, scale, seconds, reflection, sky, vehicles, roll) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    var effects = effectsOn();
    /* The grass's detail is shaded into the ground, so turning it on or
     * off draws the ground again. */
    var low = lowGround(width, height, origin, scale);
    var key = [width, height, scale, low.anchor[0], low.anchor[1], effects].join();
    copies.origin = origin;
    /* fullTarget() clears drawnFor when it makes a target anew. */
    fullTarget(groundHeld, UNIT_GROUND, low.w, low.h);
    fullTarget(shadedHeld, UNIT_SHADED, low.w, low.h);
    if (drawnFor !== key) {
      drawGround(copies, scale, low);
      drawnFor = key;
    }
    var loop = (seconds % LOOP_SECONDS) / LOOP_SECONDS;
    var target = lowTarget(Math.ceil(canvas.width / scale), Math.ceil(canvas.height / scale));
    var t = loop * WAVE_STEPS, step = Math.floor(t);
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
    var cloudTime = skySeconds(seconds), drift = cloudDrift(cloudTime, period), cloudBlend = skies.update(cloudTime);
    mark(gl, "sea");
    gl.uniform2f(sea.u.uCloudDrift, drift[0], drift[1]);
    gl.uniform1f(sea.u.uCloudBlend, cloudBlend);
    setSky(gl, sea, sky);
    gl.uniform2f(sea.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(sea.u.uOrigin, origin[0], origin[1]);
    gl.uniform1f(sea.u.uScale, scale);
    gl.uniform1f(sea.u.uSeaScale, scale);
    var reflecting = reflection.sprites.length > 0 || (!!roll && reflection.roll);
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
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    /* The land at one pixel per sprite pixel (see COMPOSITE_SHADER), then
     * the canvas from it and the sea. */
    var phase = [((origin[0] % scale) + scale) % scale, ((origin[1] % scale) + scale) % scale];
    var landW = Math.ceil(canvas.width / scale) + 2, landH = Math.ceil(canvas.height / scale) + 2;
    var land = fullTarget(landHeld, UNIT_LAND, landW, landH);
    mark(gl, "vehicles");
    var layer = fullTarget(vehicleLayerHeld, UNIT_VEHICLE_LAYER, landW, landH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
    gl.viewport(0, 0, landW, landH);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    /* The shadows and the roll on this layer; the rest at full
     * resolution after the upscale (SMOOTH_VEHICLE_SHADER). */
    var split = splitVehicles(vehicles || []), moving = split.smooth;
    if (vehicles && vehicles.length && packVehicles(pack, vehicles, atlases[ATLAS_RAIL])) uploadPack(UNIT_VEHICLES, pack);
    vehicles = split.layered;
    if (vehicles.length) {
      if (vehicleData.length < vehicles.length * VEHICLE_FIELDS) vehicleData = new Float32Array(vehicles.length * VEHICLE_FIELDS * 2);
      var drawn = vehicleInstances(pack, vehicles, atlases[ATLAS_RAIL], phase, scale, vehicleData);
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
    gl.uniform2f(composite.u.uGroundSize, low.w, low.h);
    setSky(gl, composite, sky);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    mark(gl, "upscale");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(upscale);
    gl.uniform2f(upscale.u.uSize, canvas.width, canvas.height);
    gl.uniform2f(upscale.u.uSeaSize, target.w, target.h);
    gl.uniform1f(upscale.u.uSeaScale, scale);
    gl.uniform2f(upscale.u.uLowGrid, phase[0], phase[1]);
    gl.uniform1i(upscale.u.uEffects, effects);
    setCones(gl, upscale, sky);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (moving.length) {
      mark(gl, "smooth vehicles");
      if (vehicleData.length < moving.length * VEHICLE_FIELDS) vehicleData = new Float32Array(moving.length * VEHICLE_FIELDS * 2);
      var count = smoothInstances(pack, moving, atlases[ATLAS_RAIL], vehicleData);
      vehicleFrom(0);
      gl.bufferData(gl.ARRAY_BUFFER, vehicleData.subarray(0, count * VEHICLE_FIELDS), gl.DYNAMIC_DRAW);
      gl.disable(gl.BLEND);
      gl.useProgram(smooth);
      gl.uniform2f(smooth.u.uSize, canvas.width, canvas.height);
      gl.uniform2f(smooth.u.uLowGrid, phase[0], phase[1]);
      gl.uniform1f(smooth.u.uSeaScale, scale);
      gl.uniform2f(smooth.u.uOrigin, origin[0], origin[1]);
      gl.uniform4fv(smooth.u.uGroundGrid, low.grid);
      gl.uniform2f(smooth.u.uGroundSize, low.w, low.h);
      gl.uniform1f(smooth.u.uRollOrder, roll ? roll.tile + ORDER_BASE : -1);
      gl.uniform1i(smooth.u.uEffects, effects);
      gl.uniform1f(smooth.u.uLoop, loop);
      gl.uniform1f(smooth.u.uSurf, SURF_WAVES * 2 * Math.PI * loop);
      gl.uniform2f(smooth.u.uCloudDrift, drift[0], drift[1]);
      gl.uniform1f(smooth.u.uCloudBlend, cloudBlend);
      setSky(gl, smooth, sky);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
      gl.bindVertexArray(null);
    }
    mark(gl, null);
  };
  return shader;
}

/* Surf lines reaching the shore per loop, one every 12 seconds or so. */
var SURF_WAVES = 22;

/* The shaders, for the WebGPU renderer (watergpu.js) to translate
 * (glsl.js), and what they are drawn with. */
export var WATER_SETUP = {
  LOOP_SECONDS: LOOP_SECONDS, WAVE_STEPS: WAVE_STEPS, CASCADES: CASCADES, SURF_WAVES: SURF_WAVES, SPRITE_FIELDS: SPRITE_FIELDS,
  VEHICLE_FIELDS: VEHICLE_FIELDS, splitVehicles: splitVehicles, smoothInstances: smoothInstances, initialSpectra: initialSpectra, depthField: depthField, lowGround: lowGround,
  packVehicles: packVehicles, vehicleInstances: vehicleInstances, reflectionInstances: reflectionInstances, BALL_FIELDS: BALL_FIELDS, ORDER_BASE: ORDER_BASE,
};
export var WATER_GLSL = {
  spectrum: SPECTRUM_SHADER, fft: FFT_SHADER, sea: SEA_SHADER, composite: COMPOSITE_SHADER, upscale: UPSCALE_SHADER,
  grass: GRASS_SHADER, sprite: SPRITE_SHADER, spriteVertex: SPRITE_VERTEX_SHADER, coast: coastShaders(MARK_TEST),
  vehicle: VEHICLE_SHADER, vehicleVertex: VEHICLE_VERTEX_SHADER, reflection: REFLECTION_SHADER, ball: BALL_SHADER, ballVertex: BALL_VERTEX_SHADER,
  aircraft: AIRCRAFT_SHADER, smoothVehicle: SMOOTH_VEHICLE_SHADER,
};

/* --- On the viewport ------------------------------------------------- */

/* Draw the ground and the sea with WebGL where WebGL 2 works, on its own
 * canvas under the viewport's, which then has only what moves on it;
 * otherwise, and with reduced motion, where this is not called, the
 * ground is drawn into a canvas (Viewport.prototype.drawGround()) and
 * the sea is still water of one colour. */
waterMethods.attachWater = function (atlas) {
  var marked = recolouredAtlas(atlas, MARK);
  markGrass(marked);
  markBeach(marked);
  var atlases = this.atlases.slice();
  atlases[ATLAS_TERRAIN] = marked;
  atlases[ATLAS_TOWN] = markWindows(this.atlases[ATLAS_TOWN], this.world.town);
  var shader = makeWaterShader(this.world, this.period(), this.sprites, this.groundEnd, atlases);
  if (!shader) return;
  shader.canvas.id = "terrain-gl";
  shader.canvas.setAttribute("aria-hidden", "true");
  if (this.shown) shader.canvas.classList.add("ready");
  this.canvas.parentNode.insertBefore(shader.canvas, this.canvas);
  /* The clouds go over what moves, on a canvas of their own. */
  var clouds = makeClouds(this.period(), cityGlow(this.world));
  if (clouds) {
    clouds.canvas.id = "clouds";
    clouds.canvas.setAttribute("aria-hidden", "true");
    if (this.shown) clouds.canvas.classList.add("ready");
    this.canvas.parentNode.insertBefore(clouds.canvas, this.canvas.nextSibling);
  }
  /* The aircraft over those, on the GPU too (makePlanes()). */
  var planes = makePlanes();
  if (planes) {
    planes.canvas.id = "sky-gl";
    planes.canvas.setAttribute("aria-hidden", "true");
    var below = clouds ? clouds.canvas : this.canvas;
    below.parentNode.insertBefore(planes.canvas, below.nextSibling);
  }
  this.water = { shader: shader, clouds: clouds, planes: planes, marked: marked, atlases: atlases, ms: 0 };
  /* Frees the ground canvas, which WebGL does without. */
  this.resize();
  this.updateMode();
};

waterMethods.updateWater = function (dt) {
  if (this.water) this.water.ms += dt * 1000;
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
  var water = this.water;
  if (!water) return false;
  if (water.shader.lost) {
    water.shader.canvas.remove();
    if (water.clouds) water.clouds.canvas.remove();
    if (water.planes) water.planes.canvas.remove();
    this.water = null;
    /* The roll's picture, which the GPU drew itself, for drawGround(). */
    this.setRollAmount(this.rollAmount || 0);
    this.resize();
    this.updateMode();
    return false;
  }
  /* With ?profile=1, each part's JavaScript is timed (see profile.js). */
  var t0 = profileNow();
  /* The ground reaches beyond the canvas (see lowGround()), and so do the
   * copies drawn into it: their origins, and how many maps along x + y
   * they are, for the order of their tiles (see the sprite shader). */
  var copies = this.copiesInView((2 * GROUND_MARGIN + 2) * this.scale).map(function (c) {
    var o = this.copyOrigin(c[0], c[1]);
    return [o[0], o[1], c[0] + c[1]];
  }, this);
  var sky = {
    trails: this.contrailUniforms ? this.contrailUniforms() : null, pushes: this.cloudPushes(),
    headlights: this.headlightUniforms ? this.headlightUniforms() : null,
    cones: this.coneUniforms ? this.coneUniforms() : null,
  };
  /* WebGPU draws instead where HDR is shown (watergpu.js). */
  var roll = this.rollBalls();
  var planes = water.planes;
  if (planes && planes.lost) {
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
  var reflection = this.reflectionLayer();
  cpu("reflections", t0);
  t0 = profileNow();
  water.shader.render(this.canvas.width, this.canvas.height, this.origin(), copies, this.scale, water.ms / 1000, reflection, sky, vehicles, roll);
  cpu("ground and sea", t0);
  t0 = profileNow();
  if (water.clouds && water.clouds.lost) {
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
 * wide, as the waves tilt the view that far; and whether the Swiss
 * roll's reflection goes in it too (see BALL_SHADER). */
var REFLECT_BORDER = REFLECT_WOBBLE + 2;
waterMethods.reflectionLayer = function () {
  var w = Math.ceil(this.canvas.width / this.scale), h = Math.ceil(this.canvas.height / this.scale), b = REFLECT_BORDER;
  var on = isOn(EFFECT_REFLECTIONS);
  /* The waterfront's buildings (waterfront.js), then the ships over them. */
  var buildings = on ? this.waterfrontReflectionSprites(w, h) : [];
  return {
    sprites: buildings.concat(on && this.ships.length && isOn(SHOW_SHIPS) ? this.shipReflectionSprites(w, h) : []),
    rect: [-b, -b, w + 2 * b, h + 2 * b],
    roll: on,
  };
};

/* Push the clouds away from the point of them under the page point
 * (clientX, clientY), at CLOUD_MIDDLE up (see MAX_PUSHES in clouds.js).
 * Pressing again near a push still held keeps that one going: dragging
 * moves the map with the finger, so the point under it stays put. With
 * MAX_PUSHES going, a press is ignored: dropping one before it has
 * faded away would make the clouds jump. */
waterMethods.pushClouds = function (clientX, clientY) {
  var water = this.water;
  if (!water || !water.clouds) return;
  var dpr = window.devicePixelRatio || 1, o = this.origin(), now = water.ms / 1000;
  var u = (clientX * dpr - o[0]) / this.scale, v = (clientY * dpr - o[1]) / this.scale;
  var x = (v + CLOUD_MIDDLE - u / 2) / 2, y = (v + CLOUD_MIDDLE + u / 2) / 2;
  water.holding = [clientX, clientY];
  var pushes = water.pushes || (water.pushes = []);
  function near(p) { return Math.hypot(p.x - x, p.y - y) < 16; }
  var held = pushes.filter(function (p) { return now - p.last < 0.5 && near(p); })[0];
  if (held) {
    held.last = now;
    return;
  }
  if (pushes.length < MAX_PUSHES) pushes.push({ x: x, y: y, start: now, last: now });
};

/* The finger has lifted: the push under it is let go. */
waterMethods.releaseClouds = function () {
  if (this.water) this.water.holding = null;
};

/* The pushes for the shaders, as { data, ground, count }, drifting with
 * the wind once let go, at the copy of the map nearest the camera; and
 * where the line of sight from each, CLOUD_MIDDLE up, meets the ground,
 * for the grass's ripples (uPushGround in grass.js). A finger held still
 * keeps pushing. A push is forgotten once it has drifted, or the camera
 * moved, so far off screen that neither the clouds it moves nor its
 * ripples, which fade to a twentieth PUSH_REACH out, reach the screen:
 * the shaders no longer work it out, and the map can drop back to its
 * idle frame rate (frameMs() in viewport.js). */
var PUSH_REACH = 3 * RIPPLE_REACH;
waterMethods.cloudPushes = function () {
  var water = this.water, now = water.ms / 1000;
  if (water.holding) this.pushClouds(water.holding[0], water.holding[1]);
  var period = this.period(), w = this.world, self = this;
  var placed = (water.pushes || []).filter(function (p) { return now - p.last < PUSH_LIFE; }).map(function (p) {
    /* Carried on by the wind where it is (cloudWindAt()), on the sky's clock. */
    var wind = cloudWindAt(p.x, p.y, skySeconds(now), period), gone = skySeconds(now - p.last), at = self.nearCamera(p.x + wind[0] * gone, p.y + wind[1] * gone);
    var cx = at[0] - CLOUD_MIDDLE / 2, cy = at[1] - CLOUD_MIDDLE / 2, cz = 0;
    for (var k = 0; k < 5; k++) {
      cz = w.pixelZ(cx, cy);
      cx = at[0] + (cz - CLOUD_MIDDLE) * 0.5;
      cy = at[1] + (cz - CLOUD_MIDDLE) * 0.5;
    }
    return { p: p, at: at, ground: [cx, cy, cz] };
  }).filter(function (e) {
    return self.nearScreen(e.at[0], e.at[1], CLOUD_MIDDLE, PUSH_REACH) || self.nearScreen(e.ground[0], e.ground[1], e.ground[2], PUSH_REACH);
  });
  water.pushes = placed.map(function (e) { return e.p; });
  if (!placed.length) return null;
  var data = water.pushData || (water.pushData = new Float32Array(MAX_PUSHES * 4));
  var ground = water.pushGround || (water.pushGround = new Float32Array(MAX_PUSHES * 4));
  placed.forEach(function (e, i) {
    data.set([e.at[0], e.at[1], now - e.p.start, now - e.p.last], i * 4);
    ground.set([e.ground[0], e.ground[1], e.ground[2], 0], i * 4);
  });
  return { data: data, ground: ground, count: placed.length };
};

/* Is world point (x, y, z), at the copy of the map nearest the camera,
 * within `reach` world units, any way along the ground, of the screen?
 * A circle that wide on the ground is 2 sqrt 2 times it across on
 * screen and sqrt 2 times it down, in sprite pixels. */
waterMethods.nearScreen = function (x, y, z, reach) {
  var o = this.origin(), s = this.scale;
  var px = o[0] + (y - x) * 2 * s, py = o[1] + (x + y - z) * s, mx = 2.9 * reach * s, my = 1.5 * reach * s;
  return px > -mx && px < this.canvas.width + mx && py > -my && py < this.canvas.height + my;
};
