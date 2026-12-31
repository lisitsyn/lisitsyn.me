/*
 * The ground, the sea and the clouds drawn with WebGPU, on screens that
 * show brighter than white, so the sun's glitter, the foam and sunlit
 * cloud can be (hdr.js). It draws what the WebGL renderer (water.js,
 * clouds.js) draws, with the same shaders translated to WGSL (glsl.js),
 * in the same passes, onto canvases of its own that show brighter than
 * white; while it draws, the WebGL canvases are hidden and not drawn.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { CLOUDS_GLSL } from "./shaders/clouds.js";
import { CLOUD_SETUP, cloudDrift, skySeconds } from "./clouds.js";
import { gpuContext, gpuMipmaps, gpuProgram, gpuTexture, mipLevels } from "./gpu.js";
import { grassWind } from "./grass.js";
import { HDR_BOOST, HDR_FORMAT, hdrAvailable, hdrCanvas, hdrDevice, hdrWanted, onHdrChange } from "./hdr.js";
import { ATLAS_RAIL } from "../world/map.js";
import { rigUniform } from "../world/oilrigs.js";
import { LAND_FIELDS, LAND_STEPS } from "../world/land.js";
import { WATER_GLSL, WATER_SETUP } from "./water.js";
import { MODE_NIGHT, MODE_WIREFRAME, effectsOn, isOn } from "../page/settings.js";
import { lightNow, roomsLitNow, sunKey, sunNow } from "../page/daylight.js";
import { standsOf } from "./stands.js";
import { SHADE_CELL } from "./shaders/sun.js";
import { GLOW } from "./shaders/common.js";
import { LIVE_SIZE, MESH_FIELDS, MESH_INSTANCE_FIELDS, MESH_NAMES, RAMPS, meshVertices } from "./meshes.js";
import { MESH_ATTRIBUTES, MESH_INSTANCE_ATTRIBUTES, MESH_SHADER, MESH_VERTEX_SHADER } from "./shaders/meshes.js";
import { GROUND_TEXEL, cityGlow, groundTexels } from "./citylights.js";
import { showsP3 } from "../page/browser.js";
import { wrap } from "../world/wrap.js";

export const gpuWaterMethods = {};

const LOOP_SECONDS = WATER_SETUP.LOOP_SECONDS, WAVE_STEPS = WATER_SETUP.WAVE_STEPS, CASCADES = WATER_SETUP.CASCADES;
const SPRITE_FIELDS = WATER_SETUP.SPRITE_FIELDS, VEHICLE_FIELDS = WATER_SETUP.VEHICLE_FIELDS, BALL_FIELDS = WATER_SETUP.BALL_FIELDS, PUFF_FIELDS = WATER_SETUP.PUFF_FIELDS;
/* Blending with alpha premultiplied, for the reflections and the smoke. */
const PREMULTIPLIED = {
  color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
};
/* Adding up, for the wakes. */
const ADDED = {
  color: { srcFactor: "one", dstFactor: "one", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
};
const BLACK = [0, 0, 0, 1], CLEAR = [0, 0, 0, 0];
const CANVAS_FORMAT = HDR_FORMAT, DEPTH_FORMAT = "depth24plus";

/* The clouds' key frames, as cloudKeys() in clouds.js makes them. */
function gpuCloudKeys(gpu, mipmaps, shape, light) {
  const n = CLOUD_SETUP.TEXELS, levels = mipLevels(n);
  const scratch = gpuTexture(gpu, n, n, "rgba16float", "linear", "repeat", 1);
  const slots = [gpuTexture(gpu, n, n, "rgba16float", "mipmap", "repeat", levels), gpuTexture(gpu, n, n, "rgba16float", "mipmap", "repeat", levels)];
  const keys = [-1, -1];
  let sunFor = null;
  function make(encoder, key, slot) {
    shape.set("uTime", key / CLOUD_SETUP.KEYS).draw(encoder, [scratch.target], [CLEAR], {});
    light.set("uSun", ...sunNow()).draw(encoder, [slots[slot].target], [CLEAR], { uShape: scratch });
    mipmaps(encoder, slots[slot]);
    keys[slot] = key;
  }
  return {
    /* Make the key frames `seconds` falls between; returns them and how
     * far between them it is. */
    update (encoder, seconds) {
      const t = (seconds % CLOUD_SETUP.LOOP_SECONDS) / CLOUD_SETUP.LOOP_SECONDS * CLOUD_SETUP.KEYS, key = Math.floor(t), next = (key + 1) % CLOUD_SETUP.KEYS;
      if (sunFor !== sunKey()) {
        keys.fill(-1);
        sunFor = sunKey();
      }
      if (!keys.includes(key)) make(encoder, key, keys[0] === next ? 1 : 0);
      if (!keys.includes(next)) make(encoder, next, keys[0] === key ? 1 : 0);
      return { now: slots[keys.indexOf(key)], next: slots[keys.indexOf(next)], blend: t - key };
    },
  };
}

/* The WebGPU renderer, resolving to null where it cannot be made. Like
 * makeWaterShader() in water.js, it draws from `sprites` (ending their
 * ground layer at groundEnd) out of `atlases`. */
function makeGpuWater(device, world, period, sprites, groundEnd, atlases) {
  const p3 = showsP3();
  const ground = hdrCanvas(device, p3, true), sky = hdrCanvas(device, p3, false), planes = hdrCanvas(device, p3, false);
  if (!ground || !sky || !planes) return Promise.resolve(null);
  const gpu = gpuContext(device), mipmaps = gpuMipmaps(gpu), G = WATER_GLSL, C = CLOUDS_GLSL;
  const spriteBuffers = [{
    arrayStride: SPRITE_FIELDS * 4, stepMode: "instance",
    attributes: [{ shaderLocation: 1, offset: 0, format: "sint32x3" }, { shaderLocation: 2, offset: 12, format: "sint32x4" }, { shaderLocation: 3, offset: 28, format: "sint32" }],
  }];
  const vehicleBuffers = [{
    arrayStride: VEHICLE_FIELDS * 4, stepMode: "instance",
    attributes: [{ shaderLocation: 1, offset: 0, format: "float32x4" }, { shaderLocation: 2, offset: 16, format: "float32x4" }, { shaderLocation: 3, offset: 32, format: "float32x2" }],
  }];
  const ballBuffers = [{
    arrayStride: BALL_FIELDS * 4, stepMode: "instance",
    attributes: [{ shaderLocation: 1, offset: 0, format: "float32x2" }, { shaderLocation: 2, offset: 8, format: "float32x4" }],
  }];
  const puffBuffers = [{
    arrayStride: PUFF_FIELDS * 4, stepMode: "instance",
    attributes: [{ shaderLocation: 1, offset: 0, format: "float32x4" }, { shaderLocation: 2, offset: 16, format: "float32x2" }],
  }];
  let slot = 0;
  const meshBuffers = [[MESH_ATTRIBUTES, MESH_FIELDS, "vertex"], [MESH_INSTANCE_ATTRIBUTES, MESH_INSTANCE_FIELDS, "instance"]].map(([list, fields, stepMode]) => {
    let offset = 0;
    const attributes = list.map(([, size]) => {
      const a = { shaderLocation: slot++, offset, format: `float32x${size}` };
      offset += size * 4;
      return a;
    });
    return { arrayStride: fields * 4, stepMode, attributes };
  });
  const vehicleOptions = { attributes: ["aPos", "aFrom", "aTo", "aMeta"], vertexBuffers: vehicleBuffers };
  const ballOptions = { attributes: ["aPos", "aBall", "aTint"], vertexBuffers: ballBuffers };
  return Promise.all([
    gpuProgram(gpu, G.sprite, G.spriteVertex, ["rgba8unorm", "rgba8unorm", "rgba8unorm"], { attributes: ["aPos", "aSource", "aRect", "aDepth"], vertexBuffers: spriteBuffers }),
    gpuProgram(gpu, G.coast.rows, null, ["r8unorm"]),
    gpuProgram(gpu, G.coast.columns, null, ["r8unorm"]),
    gpuProgram(gpu, G.grass, null, ["rgba8unorm"]),
    gpuProgram(gpu, G.spectrum, null, ["rgba32float"], { unfilterable: { uH0: 1 } }),
    gpuProgram(gpu, G.fft, null, ["rgba32float"], { unfilterable: { uInput: 1 } }),
    gpuProgram(gpu, G.fft, null, ["rgba16float"], { unfilterable: { uInput: 1 } }),
    gpuProgram(gpu, G.sea, null, ["rgba8unorm", "rgba8unorm"]),
    gpuProgram(gpu, G.composite, null, ["rgba16float"]),
    gpuProgram(gpu, C.shape, null, ["rgba16float"]),
    gpuProgram(gpu, C.light, null, ["rgba16float"]),
    gpuProgram(gpu, C.draw, null, [CANVAS_FORMAT], { flipY: true }),
    gpuProgram(gpu, G.upscale, null, [CANVAS_FORMAT], { flipY: true }),
    gpuProgram(gpu, G.vehicle, G.vehicleVertex, ["rgba8unorm"], vehicleOptions),
    gpuProgram(gpu, G.reflection, G.vehicleVertex, ["rgba8unorm"], {blend: PREMULTIPLIED, ...vehicleOptions}),
    gpuProgram(gpu, G.ball, G.ballVertex, ["rgba8unorm"], ballOptions),
    gpuProgram(gpu, G.ball, G.ballVertex, ["rgba8unorm"], {blend: PREMULTIPLIED, ...ballOptions}),
    gpuProgram(gpu, G.aircraft, G.vehicleVertex, [CANVAS_FORMAT], vehicleOptions),
    gpuProgram(gpu, G.smoothVehicle, G.vehicleVertex, [CANVAS_FORMAT], {flipY: true, ...vehicleOptions}),
    gpuProgram(gpu, G.puff, G.puffVertex, [CANVAS_FORMAT], { blend: PREMULTIPLIED, attributes: ["aPos", "aPuff", "aLook"], vertexBuffers: puffBuffers }),
    gpuProgram(gpu, MESH_SHADER, MESH_VERTEX_SHADER, ["rgba8unorm"], { attributes: MESH_NAMES, vertexBuffers: meshBuffers, depth: DEPTH_FORMAT }),
    gpuProgram(gpu, G.wake, G.wakeVertex, ["rgba16float"], { blend: ADDED, ...vehicleOptions }),
    gpuProgram(gpu, G.glowRows, null, ["rgba8unorm"]),
    gpuProgram(gpu, G.glowColumns, null, ["rgba8unorm"]),
    gpuProgram(gpu, G.drape, null, ["rgba8unorm", "rgba8unorm", "rgba8unorm"]),
    gpuProgram(gpu, G.shade, null, ["rgba8unorm"]),
  ]).then((p) => {
    if (p.some((x) => !x)) return null;
    return build(p);
  });

  function build(p) {
    const sprite = p[0], coastRows = p[1], coastColumns = p[2], grass = p[3], spectrum = p[4], fft = p[5], fftLast = p[6];
    const sea = p[7], composite = p[8], shape = p[9], light = p[10], cloudDraw = p[11], upscale = p[12], vehicle = p[13];
    const reflect = p[14], ballUp = p[15], ballDown = p[16], aircraft = p[17], smooth = p[18], puff = p[19], mesh = p[20], wake = p[21], glowRows = p[22], glowColumns = p[23], drape = p[24], shade = p[25];
    ballUp.set("uReflected", 0);
    ballDown.set("uReflected", 1);
    const skies = gpuCloudKeys(gpu, mipmaps, shape, light);

    /* Data that does not change: the shore distances, heights, atlases. */
    const n = world.size - 1;
    const depth = gpuTexture(gpu, n, n, "r8unorm", "linear", "repeat");
    device.queue.writeTexture({ texture: depth.texture }, WATER_SETUP.depthField(world), { bytesPerRow: n }, [n, n]);
    const heightTex = gpuTexture(gpu, n, n, "rgba8unorm", "linear", "repeat");
    const glow = cityGlow(world), glowTex = gpuTexture(gpu, glow.n, glow.n, "r8unorm", "linear", "repeat");
    device.queue.writeTexture({ texture: glowTex.texture }, glow.data, { bytesPerRow: glow.n }, [glow.n, glow.n]);
    device.queue.writeTexture({ texture: heightTex.texture }, groundTexels(world), { bytesPerRow: n * GROUND_TEXEL }, [n, n]);
    const landTex = gpuTexture(gpu, n * LAND_STEPS, n * LAND_STEPS, "rgba8unorm", "linear", "repeat");
    device.queue.writeTexture({ texture: landTex.texture }, world.land, { bytesPerRow: n * LAND_STEPS * LAND_FIELDS }, [n * LAND_STEPS, n * LAND_STEPS]);
    const ways = WATER_SETUP.waysTexture(world), waysTex = gpuTexture(gpu, ways.width, ways.height, "rgba8unorm", "nearest", "clamp");
    device.queue.writeTexture({ texture: waysTex.texture }, ways.data, { bytesPerRow: ways.width * 4 }, [ways.width, ways.height]);
    const stands = standsOf(world, sprites, groundEnd), standsTex = gpuTexture(gpu, stands.n, stands.n, "r8unorm", "linear", "repeat");
    device.queue.writeTexture({ texture: standsTex.texture }, stands.data, { bytesPerRow: stands.n }, [stands.n, stands.n]);
    /* The light on the ground (SHADE_SHADER in shaders/land.js), drawn when the sun moves. */
    const shadeMap = gpuTexture(gpu, period / SHADE_CELL, period / SHADE_CELL, "rgba8unorm", "linear", "repeat");
    let shadeFor = null;
    const atlasTextures = atlases.map((image) => {
      const t = gpuTexture(gpu, image.width, image.height, "rgba8unorm", "nearest", "clamp");
      device.queue.copyExternalImageToTexture({ source: image }, { texture: t.texture }, [image.width, image.height]);
      return t;
    });
    const spriteBuffer = device.createBuffer({ size: sprites.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(spriteBuffer, 0, sprites);
    const layers = [[0, groundEnd / SPRITE_FIELDS], [groundEnd / SPRITE_FIELDS, sprites.length / SPRITE_FIELDS]];

    /* The waves: per cascade, its starting spectrum, two targets the FFT
     * goes back and forth between, and the waves at two steps. */
    const spectra = WATER_SETUP.initialSpectra(period), cascades = CASCADES.map((c, i) => {
      const h0 = gpuTexture(gpu, c.n, c.n, "rgba32float", "nearest", "repeat");
      device.queue.writeTexture({ texture: h0.texture }, spectra[i], { bytesPerRow: c.n * 16 }, [c.n, c.n]);
      const levels = mipLevels(c.n);
      return {
        n: c.n, size: period / c.repeats, h0,
        ping: gpuTexture(gpu, c.n, c.n, "rgba32float", "nearest", "repeat"), pong: gpuTexture(gpu, c.n, c.n, "rgba32float", "nearest", "repeat"),
        waves: [gpuTexture(gpu, c.n, c.n, "rgba16float", "mipmap", "repeat", levels), gpuTexture(gpu, c.n, c.n, "rgba16float", "mipmap", "repeat", levels)],
      };
    });
    const steps = [-1, -1];
    function simulate(encoder, step, slot) {
      const loop = step / WAVE_STEPS;
      cascades.forEach((c) => {
        spectrum.set("uN", c.n).set("uSize", c.size).set("uLoop", loop).draw(encoder, [c.ping.target], [CLEAR], { uH0: c.h0 });
        let from = c.ping, to = c.pong, stages = Math.log2(c.n);
        for (let s = 0; s < 2 * stages; s++) {
          const last = s === 2 * stages - 1, prog = last ? fftLast : fft;
          prog.set("uN", c.n).set("uAxis", s < stages ? 1 : 0).set("uSub", 2**(s % stages + 1));
          prog.draw(encoder, [last ? c.waves[slot].target : to.target], [CLEAR], { uInput: from });
          const swap = from; from = to; to = swap;
        }
        mipmaps(encoder, c.waves[slot]);
      });
      steps[slot] = step;
    }
    function wavesAt(encoder, step, next) {
      if (!steps.includes(step)) simulate(encoder, step, steps[0] === next ? 1 : 0);
      if (!steps.includes(next)) simulate(encoder, next, steps[0] === step ? 1 : 0);
      return [steps.indexOf(step), steps.indexOf(next)];
    }

    /* Targets the size of the canvas, or of the sea's, made anew when it changes. */
    const held = {};
    function sized(name, w, h, format, filter) {
      const t = held[name];
      if (t && t.w === w && t.h === h) return t;
      if (t) t.destroy();
      held[name] = gpuTexture(gpu, w, h, format, filter, "clamp");
      drawnFor = null;
      return held[name];
    }
    let drawnFor = null, glowFor = null, noReflection = gpuTexture(gpu, 1, 1, "rgba8unorm", "linear", "clamp");
    /* Images and models stacked for the GPU (see packVehicles() in water.js) and
     * instances, the vehicles' and the reflections': made anew as they
     * grow. */
    function packed(encoder, held, list) {
      if (WATER_SETUP.packVehicles(held, list, atlases[ATLAS_RAIL])) {
        if (held.tex) held.tex.destroy();
        const c = held.canvas;
        held.tex = gpuTexture(gpu, held.width, held.height, "rgba8unorm", "nearest", "clamp");
        device.queue.copyExternalImageToTexture({ source: c }, { texture: held.tex.texture }, [c.width, c.height]);
      }
      drawMeshes(encoder, held);
      return held.tex;
    }
    /* The models `held` has laid out, into their cells of its texture, as
     * glMeshes() in meshes.js draws them. */
    const corners = meshVertices(), cornerBuffer = device.createBuffer({ size: corners.data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(cornerBuffer, 0, corners.data);
    const live = device.createTexture({ size: [LIVE_SIZE, LIVE_SIZE], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const liveView = live.createView(), liveDepth = device.createTexture({ size: [LIVE_SIZE, LIVE_SIZE], format: DEPTH_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView();
    mesh.set("uSize", LIVE_SIZE, LIVE_SIZE).set("uRamps", RAMPS).set("uWireframe", isOn(MODE_WIREFRAME));
    function drawMeshes(encoder, held) {
      const laid = held.laid;
      if (!laid.count) return;
      const buffer = instances(held.models || (held.models = {}), laid.data.length).buffer;
      device.queue.writeBuffer(buffer, 0, laid.data, 0, laid.count * MESH_INSTANCE_FIELDS);
      const pass = mesh.begin(encoder, [liveView], [CLEAR], liveDepth);
      pass.setBindGroup(0, mesh.bind({}));
      pass.setVertexBuffer(0, cornerBuffer);
      pass.setVertexBuffer(1, buffer);
      laid.draws.forEach(([model, first, count]) => { pass.draw(corners.ranges[model][1], count, corners.ranges[model][0], first); });
      pass.end();
      encoder.copyTextureToTexture({ texture: live }, { texture: held.tex.texture, origin: [0, held.top] }, [LIVE_SIZE, laid.height]);
    }
    function instances(held, floats) {
      if (!held.data || held.data.length < floats) {
        held.data = new Float32Array(floats * 2);
        if (held.buffer) held.buffer.destroy();
        held.buffer = device.createBuffer({ size: held.data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      }
      return held;
    }
    let pack = {}, reflectPack = {}, planePack = {}, vehicleHeld = {}, smoothHeld = {}, reflectHeld = {}, planeHeld = {}, wakeHeld = {}, puffHeld = {}, planesShown = false;
    /* The Swiss roll's balls, upright and reflected, written when it moves. */
    const balls = [{ held: {}, data: null }, { held: {}, data: null }];
    function ballBuffer(i, data) {
      const b = balls[i];
      instances(b.held, data.length);
      if (b.data !== data) {
        device.queue.writeBuffer(b.held.buffer, 0, data);
        b.data = data;
      }
      return b.held.buffer;
    }
    /* The ships' and the roll's reflections into the reflection layer
     * (see drawReflections() in water.js). */
    function drawReflections(encoder, reflection, roll) {
      const rect = reflection.rect, border = -rect[0], sprites = reflection.sprites;
      const layer = sized("reflect", rect[2], rect[3], "rgba8unorm", "linear");
      const tex = sprites.length ? packed(encoder, reflectPack, sprites.map((e) => ({ e }))) : null;
      const pass = reflect.begin(encoder, [layer.target], [CLEAR]);
      if (sprites.length) {
        const rh = instances(reflectHeld, sprites.length * VEHICLE_FIELDS);
        const count = WATER_SETUP.reflectionInstances(reflectPack, sprites, border, rh.data);
        device.queue.writeBuffer(rh.buffer, 0, rh.data, 0, count * VEHICLE_FIELDS);
        reflect.set("uSize", rect[2], rect[3]).set("uRoomsLit", roomsLitNow());
        pass.setBindGroup(0, reflect.bind({ uVehicles: tex }));
        pass.setVertexBuffer(0, rh.buffer);
        pass.draw(6, count);
      }
      if (roll && reflection.roll) {
        ballDown.set("uSize", rect[2], rect[3]).set("uBase", roll.base[0] + border, roll.base[1] + border);
        pass.setPipeline(ballDown.pipeline);
        pass.setBindGroup(0, ballDown.bind({ uOrder: held.order }));
        pass.setVertexBuffer(0, ballBuffer(1, roll.reflected));
        pass.draw(6, roll.count);
      }
      pass.end();
      return layer;
    }

    /* The ships' wakes into the layer the sea shader reads (see drawWakes() in water.js). */
    function drawWakes(encoder, wakes, w, h) {
      const layer = sized("wakes", w, h, "rgba16float", "nearest"), wh = instances(wakeHeld, wakes.count * VEHICLE_FIELDS);
      device.queue.writeBuffer(wh.buffer, 0, wakes.data, 0, wakes.count * VEHICLE_FIELDS);
      wake.set("uSize", w, h);
      const pass = wake.begin(encoder, [layer.target], [CLEAR]);
      pass.setBindGroup(0, wake.bind({}));
      pass.setVertexBuffer(0, wh.buffer);
      pass.draw(6, wakes.count);
      pass.end();
      return layer;
    }

    /* The ground at one pixel per sprite pixel (see GROUND_GLSL in water.js). */
    function drawGround(encoder, low, copies, origin) {
      const w = low.w, h = low.h;
      const g = sized("ground", w, h, "rgba8unorm", "nearest"), trees = sized("trees", w, h, "rgba8unorm", "nearest");
      const order = sized("order", w, h, "rgba8unorm", "nearest");
      const flat = sized("flat", w, h, "rgba8unorm", "nearest"), flatOrder = sized("flatOrder", w, h, "rgba8unorm", "nearest");
      const mapAt = low.at(origin);
      sprite.set("uSize", w, h).set("uScale", 1).set("uEffects", effectsOn());
      const textures = { uAtlas_0: atlasTextures[0], uAtlas_1: atlasTextures[1], uAtlas_2: atlasTextures[2], uAtlas_3: atlasTextures[3], uAtlas_4: atlasTextures[4], uAtlas_5: atlasTextures[5], uAtlas_6: atlasTextures[6], uAtlas_7: atlasTextures[7] };
      /* The ground's sprites, laid on the smooth land, then what stands on them (drawGround() in water.js). */
      layers.forEach((layer, i) => {
        if (i === 1) {
          drape.set("uOrigin", mapAt[0], mapAt[1]).set("uPeriod", period)
            .draw(encoder, [g.target, trees.target, order.target], [BLACK, CLEAR, CLEAR], { uFlat: flat, uFlatOrder: flatOrder, uHeight: heightTex, uLand: landTex, uWays: waysTex });
        }
        if (layer[1] <= layer[0]) return;
        const pass = i ? sprite.begin(encoder, [g.target, trees.target, order.target], null) : sprite.begin(encoder, [flat.target, trees.target, flatOrder.target], [BLACK, CLEAR, CLEAR]);
        copies.forEach((o) => {
          const at = low.at(o);
          sprite.set("uOrigin", at[0], at[1]).set("uDepthBase", o[2] * n);
          pass.setBindGroup(0, sprite.bind(textures));
          pass.setVertexBuffer(0, spriteBuffer, layer[0] * SPRITE_FIELDS * 4);
          pass.draw(6, layer[1] - layer[0]);
        });
        pass.end();
      });
      const rows = sized("rows", w, h, "r8unorm", "nearest"), coast = sized("coast", w, h, "r8unorm", "nearest");
      coastRows.set("uSize", w, h).set("uScale", 1).draw(encoder, [rows.target], [CLEAR], { uGround: g });
      coastColumns.draw(encoder, [coast.target], [CLEAR], { uRows: rows });
      const shaded = sized("shaded", w, h, "rgba8unorm", "nearest");
      if (shadeFor !== sunKey()) {
        shade.set("uSun", ...sunNow()).set("uPeriod", period).draw(encoder, [shadeMap.target], [BLACK], { uHeight: heightTex, uStands: standsTex });
        shadeFor = sunKey();
      }
      grass.set("uSun", ...sunNow()).set("uSize", w, h).set("uOrigin", mapAt[0], mapAt[1]).set("uScale", 1).set("uPeriod", period)
        .draw(encoder, [shaded.target], [BLACK], { uGround: g, uCoast: coast, uHeight: heightTex, uLand: landTex, uOrder: order, uStands: standsTex, uShade: shadeMap });
    }

    /* The glow round the lit windows (GLOW_ROWS_SHADER in shaders/citylights.js). */
    function drawGlow(encoder, low, rooms) {
      const rows = sized("glowRows", low.w, low.h, "rgba8unorm", "nearest"), glow = sized("glow", low.w, low.h, "rgba8unorm", "nearest");
      glowRows.set("uRoomsLit", rooms).draw(encoder, [rows.target], [CLEAR], { uGround: held.ground, uOrder: held.order });
      glowColumns.draw(encoder, [glow.target], [CLEAR], { uGround: rows });
    }

    function setSky(prog, sky) {
      const trails = sky && sky.trails, pushes = sky && sky.pushes;
      prog.set("uTrailCount", trails ? trails.count : 0);
      if (trails?.count) prog.set("uTrails", trails.data);
      prog.set("uPushCount", pushes ? pushes.count : 0);
      if (pushes?.count) prog.set("uPushes", pushes.data).set("uPushGround", pushes.ground);
      const lights = sky && sky.headlights;
      prog.set("uHeadlightCount", lights ? lights.count : 0);
      if (lights) prog.set("uHeadlights", lights.data);
      prog.set("uSun", ...sunNow());
      const cones = sky && sky.cones;
      prog.set("uConeCount", cones ? cones.count : 0);
      if (cones?.count) prog.set("uCones", cones.data);
    }

    const wind = grassWind(period, LOOP_SECONDS);
    composite.set("uPeriod", period).set("uP3", p3 ? 1 : 0).set("uGrassWind", wind).set("uHdrBoost", HDR_BOOST);
    upscale.set("uP3", p3 ? 1 : 0).set("uHdrBoost", HDR_BOOST);
    cloudDraw.set("uPeriod", period).set("uP3", p3 ? 1 : 0).set("uHdrBoost", HDR_BOOST);
    aircraft.set("uP3", p3 ? 1 : 0).set("uHdrBoost", HDR_BOOST);
    smooth.set("uPeriod", period).set("uP3", p3 ? 1 : 0).set("uHdrBoost", HDR_BOOST);
    puff.set("uP3", p3 ? 1 : 0).set("uUp", 1).set("uHdrBoost", HDR_BOOST);
    sea.set("uPeriod", period).set("uRigs", rigUniform(world));

    /* The aircraft, `list` as drawImage()'s arguments, onto their canvas
     * over the clouds' (see AIRCRAFT_SHADER in shaders/vehicles.js). Cleared only
     * while there are some, or were last time. */
    function drawAircraft(encoder, width, height, list) {
      if (planes.canvas.width !== width || planes.canvas.height !== height) {
        planes.canvas.width = width;
        planes.canvas.height = height;
        planesShown = true;
      }
      if (!list.length && !planesShown) return;
      planesShown = list.length > 0;
      const tex = list.length ? packed(encoder, planePack, list.map((e) => ({ e }))) : null;
      const pass = aircraft.begin(encoder, [planes.ctx.getCurrentTexture().createView()], [CLEAR]);
      if (list.length) {
        const ph = instances(planeHeld, list.length * VEHICLE_FIELDS);
        list.forEach((e, i) => {
          ph.data.set([e[1], e[2] + WATER_SETUP.rowOf(planePack, e[0]), e[3], e[4], e[5], e[6], e[7], e[8], e.glow ? GLOW : 0, e.sunlit ?? 1], i * VEHICLE_FIELDS);
        });
        device.queue.writeBuffer(ph.buffer, 0, ph.data, 0, list.length * VEHICLE_FIELDS);
        aircraft.set("uSize", width, height);
        pass.setBindGroup(0, aircraft.bind({ uPlanes: tex }));
        pass.setVertexBuffer(0, ph.buffer);
        pass.draw(6, list.length);
      }
      pass.end();
    }

    const water = { canvas: ground.canvas, clouds: sky.canvas, planes: planes.canvas, lost: false };
    device.lost.then(() => { water.lost = true; });

    /* As water.js's shader.render() and clouds.render() together. */
    water.render = function (width, height, origin, copies, scale, seconds, reflection, skyData, vehicles, roll, flying) {
      if (ground.canvas.width !== width || ground.canvas.height !== height) {
        ground.canvas.width = width;
        ground.canvas.height = height;
      }
      const encoder = device.createCommandEncoder();
      const cloudTime = skySeconds(seconds), keys = skies.update(encoder, cloudTime), drift = cloudDrift(cloudTime, period);
      const low = WATER_SETUP.lowGround(width, height, origin, scale);
      sized("ground", low.w, low.h, "rgba8unorm", "nearest");
      const effects = effectsOn();
      sea.set("uEffects", effects);
      composite.set("uEffects", effects);
      grass.set("uEffects", effects);
      cloudDraw.set("uEffects", effects);
      upscale.set("uEffects", effects);
      aircraft.set("uEffects", effects);
      smooth.set("uEffects", effects);
      const light = lightNow();
      for (const p of [composite, cloudDraw, upscale, aircraft, smooth, puff]) p.set("uLight", ...light);
      const rooms = roomsLitNow();
      composite.set("uRoomsLit", rooms);
      const key = [width, height, scale, low.anchor[0], low.anchor[1], effects, sunKey()].join();
      if (drawnFor !== key) {
        drawGround(encoder, low, copies, origin);
        drawnFor = key;
        glowFor = null;
      }
      if (isOn(MODE_NIGHT) && glowFor !== rooms) {
        drawGlow(encoder, low, rooms);
        drawnFor = key;
        glowFor = rooms;
      }
      const loop = (seconds % LOOP_SECONDS) / LOOP_SECONDS, t = loop * WAVE_STEPS, step = Math.floor(t);
      const slots = wavesAt(encoder, step, (step + 1) % WAVE_STEPS);
      const lw = Math.ceil(width / scale), lh = Math.ceil(height / scale), seaTex = sized("sea", lw, lh, "rgba8unorm", "linear"), seaWindows = sized("seaWindows", lw, lh, "rgba8unorm", "linear");
      let reflectTex = noReflection, reflecting = reflection.sprites.length > 0 || (!!roll && reflection.roll);
      if (reflecting) {
        reflectTex = drawReflections(encoder, reflection, roll);
        sea.set("uReflectRect", reflection.rect);
      }
      const wakes = skyData.wakes, wakeTex = wakes ? drawWakes(encoder, wakes, lw, lh) : noReflection;
      const surf = WATER_SETUP.SURF_WAVES * 2 * Math.PI * loop;
      sea.set("uLoop", loop).set("uWaveBlend", t - step).set("uSurf", surf).set("uCloudDrift", drift[0], drift[1]).set("uCloudBlend", keys.blend)
        .set("uSize", width, height).set("uOrigin", origin[0], origin[1]).set("uScale", scale).set("uSeaScale", scale).set("uReflectOn", reflecting ? 1 : 0).set("uWakesOn", wakes ? 1 : 0)
        .set("uGroundGrid", low.grid).set("uGroundSize", low.w, low.h);
      setSky(sea, skyData);
      const seaTextures = { uDepth: depth, uClouds: keys.now, uCloudsNext: keys.next, uGround: held.ground, uReflect: reflectTex, uWakes: wakeTex };
      cascades.forEach((c, i) => {
        seaTextures[`uWaves_${i}`] = c.waves[slots[0]];
        seaTextures[`uWavesNext_${i}`] = c.waves[slots[1]];
      });
      sea.draw(encoder, [seaTex.target, seaWindows.target], [CLEAR, CLEAR], seaTextures);
      /* The land at one pixel per sprite pixel (see COMPOSITE_SHADER in
       * water.js), as floats for HDR's brighter than white; then the
       * canvas from it and the sea. */
      const phase = [wrap(origin[0], scale), wrap(origin[1], scale)];
      const landW = Math.ceil(width / scale) + 2, landH = Math.ceil(height / scale) + 2;
      const land = sized("land", landW, landH, "rgba16float", "nearest");
      /* The vehicles on a layer like the land's (see VEHICLE_SHADER in water.js). */
      const layer = sized("vehicles", landW, landH, "rgba8unorm", "nearest"), packTex = vehicles?.length ? packed(encoder, pack, vehicles) : null;
      const vpass = vehicle.begin(encoder, [layer.target], [CLEAR]);
      /* The shadows and the roll on this layer; the rest at full
       * resolution after the upscale (SMOOTH_VEHICLE_SHADER). */
      const split = WATER_SETUP.splitVehicles(vehicles || []), moving = split.smooth, rail = atlases[ATLAS_RAIL];
      vehicles = split.layered;
      if (vehicles.length) {
        const vh = instances(vehicleHeld, vehicles.length * VEHICLE_FIELDS);
        const drawn = WATER_SETUP.vehicleInstances(pack, vehicles, rail, phase, scale, vh.data);
        device.queue.writeBuffer(vh.buffer, 0, vh.data, 0, Math.max(drawn.count, 1) * VEHICLE_FIELDS);
        vehicle.set("uSize", landW, landH).set("uLowGrid", phase[0], phase[1]).set("uSeaScale", scale)
          .set("uGroundGrid", low.grid).set("uGroundSize", low.w, low.h);
        const vbind = vehicle.bind({ uVehicles: packTex, uRail: atlasTextures[ATLAS_RAIL], uOrder: held.order });
        vpass.setBindGroup(0, vbind);
        vpass.setVertexBuffer(0, vh.buffer);
        /* Those behind the roll, the roll, then those in front of it. */
        if (drawn.split > 0) vpass.draw(6, drawn.split);
        if (roll && drawn.roll) {
          ballUp.set("uSize", landW, landH).set("uBase", roll.base[0] + 1, roll.base[1] + 1).set("uLowGrid", phase[0], phase[1])
            .set("uSeaScale", scale).set("uGroundGrid", low.grid).set("uGroundSize", low.w, low.h).set("uRollOrder", roll.tile + WATER_SETUP.ORDER_BASE);
          vpass.setPipeline(ballUp.pipeline);
          vpass.setBindGroup(0, ballUp.bind({ uOrder: held.order }));
          vpass.setVertexBuffer(0, ballBuffer(0, roll.upright));
          vpass.draw(6, roll.count);
          vpass.setPipeline(vehicle.pipeline);
          vpass.setBindGroup(0, vbind);
          vpass.setVertexBuffer(0, vh.buffer);
        }
        if (drawn.count > drawn.split) vpass.draw(6, drawn.count - drawn.split, 0, drawn.split);
      }
      vpass.end();
      composite.set("uLowGrid", phase[0], phase[1]).set("uSeaScale", scale).set("uOrigin", origin[0], origin[1])
        .set("uLoop", loop).set("uSurf", surf).set("uCloudDrift", drift[0], drift[1]).set("uCloudBlend", keys.blend)
        .set("uGroundGrid", low.grid).set("uGroundSize", low.w, low.h);
      setSky(composite, skyData);
      composite.draw(encoder, [land.target], [CLEAR],
        { uClouds: keys.now, uCloudsNext: keys.next, uHeight: heightTex, uTrees: held.trees, uGround: held.shaded, uVehicleLayer: layer, uOrder: held.order, uGlow: held.glow || noReflection });
      upscale.set("uSize", width, height).set("uSeaSize", lw, lh).set("uSeaScale", scale).set("uLowGrid", phase[0], phase[1]).set("zTargetHeight", height);
      setSky(upscale, skyData);
      const screen = ground.ctx.getCurrentTexture().createView();
      upscale.draw(encoder, [screen], [BLACK], { uLand: land, uSea: seaTex, uSeaWindows: seaWindows });
      if (moving.length) {
        const sh = instances(smoothHeld, moving.length * VEHICLE_FIELDS);
        const count = WATER_SETUP.smoothInstances(pack, moving, rail, sh.data);
        device.queue.writeBuffer(sh.buffer, 0, sh.data, 0, count * VEHICLE_FIELDS);
        smooth.set("uSize", width, height).set("zTargetHeight", height).set("uLowGrid", phase[0], phase[1]).set("uSeaScale", scale)
          .set("uOrigin", origin[0], origin[1]).set("uGroundGrid", low.grid).set("uGroundSize", low.w, low.h)
          .set("uRollOrder", roll ? roll.tile + WATER_SETUP.ORDER_BASE : -1).set("uLoop", loop).set("uSurf", surf)
          .set("uCloudDrift", drift[0], drift[1]).set("uCloudBlend", keys.blend);
        setSky(smooth, skyData);
        const spass = smooth.begin(encoder, [screen], null);
        spass.setBindGroup(0, smooth.bind({ uVehicles: packTex, uRail: atlasTextures[ATLAS_RAIL], uOrder: held.order, uVehicleLayer: layer,
          uHeight: heightTex, uShade: shadeMap, uClouds: keys.now, uCloudsNext: keys.next }));
        spass.setVertexBuffer(0, sh.buffer);
        spass.draw(6, count);
        spass.end();
      }
      /* The smoke and steam (smoke.js), over all of it. */
      const smoke = skyData.smoke;
      if (smoke) {
        const ph = instances(puffHeld, smoke.count * PUFF_FIELDS);
        device.queue.writeBuffer(ph.buffer, 0, smoke.data, 0, smoke.count * PUFF_FIELDS);
        puff.set("uSize", width, height);
        const ppass = puff.begin(encoder, [screen], null);
        ppass.setBindGroup(0, puff.bind({}));
        ppass.setVertexBuffer(0, ph.buffer);
        ppass.draw(6, smoke.count);
        ppass.end();
      }
      /* The clouds, at their own lower resolution. */
      const pixel = scale * CLOUD_SETUP.PIXEL, cw = Math.ceil(width / pixel), ch = Math.ceil(height / pixel);
      if (sky.canvas.width !== cw || sky.canvas.height !== ch) {
        sky.canvas.width = cw;
        sky.canvas.height = ch;
      }
      cloudDraw.set("uCloudBlend", keys.blend).set("uCloudDrift", drift[0], drift[1]).set("uOrigin", origin[0], origin[1])
        .set("uScale", scale).set("uPixel", pixel).set("uLow", cw, ch).set("zTargetHeight", ch);
      setSky(cloudDraw, skyData);
      cloudDraw.draw(encoder, [sky.ctx.getCurrentTexture().createView()], [CLEAR], { uClouds: keys.now, uCloudsNext: keys.next, uCityGlow: glowTex });
      drawAircraft(encoder, width, height, flying || []);
      device.queue.submit([encoder.finish()]);
    };
    return water;
  }
}

/* --- On the viewport ------------------------------------------------- */

/* Once the WebGL renderer is going (attachWater()), make the WebGPU one
 * where HDR can be shown, and draw with it while HDR is wanted. */
gpuWaterMethods.attachGpuWater = function () {
  const view = this, water = this.water;
  if (!water) return;
  hdrDevice().then((device) => {
    if (!device) return null;
    return makeGpuWater(device, view.world, view.period(), view.sprites, view.groundEnd, water.atlases);
  }).then((gpuWater) => {
    if (!gpuWater || !view.water) return;
    gpuWater.canvas.id = "terrain-gpu";
    gpuWater.clouds.id = "clouds-gpu";
    gpuWater.planes.id = "sky-gpu";
    const gl = view.water.shader.canvas, glClouds = view.water.clouds ? view.water.clouds.canvas : null;
    gl.parentNode.insertBefore(gpuWater.canvas, gl.nextSibling);
    (glClouds || view.canvas).parentNode.insertBefore(gpuWater.clouds, (glClouds || view.canvas).nextSibling);
    gpuWater.clouds.parentNode.insertBefore(gpuWater.planes, gpuWater.clouds.nextSibling);
    view.gpuWater = gpuWater;
    view.useGpuWater(hdrWanted());
    hdrAvailable();
    onHdrChange((on) => { view.useGpuWater(on); });
  });
};

/* Draw with WebGPU (on) or WebGL, showing that one's canvases. */
gpuWaterMethods.useGpuWater = function (on) {
  const g = this.gpuWater, water = this.water;
  if (!g || !water) return;
  g.active = on && !g.lost;
  const gl = [water.shader.canvas, water.clouds && water.clouds.canvas].filter(Boolean);
  /* Swap at once, not by the canvases' fade in, which would dip to black. */
  gl.forEach((c) => {
    c.style.transition = "none";
    c.classList.toggle("gpu-shown", g.active);
  });
  [g.canvas, g.clouds, g.planes].forEach((c) => { c.classList.toggle("ready", g.active && gl[0].classList.contains("ready")); });
  /* The ground must be drawn afresh on the WebGL canvas when it is shown again. */
  this.groundDirty = true;
};

/* Take the WebGPU renderer away, if there is one, for WebGL to draw. */
gpuWaterMethods.dropGpuWater = function () {
  const g = this.gpuWater;
  if (!g) return;
  this.useGpuWater(false);
  [g.canvas, g.clouds, g.planes].forEach((c) => { c.remove(); });
  this.gpuWater = null;
};

/* Draw a frame with WebGPU, as drawWater() would with WebGL; false when
 * WebGPU is not drawing. If its device is lost, WebGL draws from then on. */
gpuWaterMethods.drawGpuWater = function (copies, sky, vehicles, roll) {
  const g = this.gpuWater;
  if (!g || !g.active) return false;
  if (g.lost) {
    this.gaveUp?.push("WebGPU: its device was lost");
    this.dropGpuWater();
    return false;
  }
  g.render(this.canvas.width, this.canvas.height, this.origin(), copies, this.scale, this.water.ms / 1000, this.reflectionLayer(), sky, vehicles, roll, this.skySprites());
  return true;
};
