/*
 * WebGPU helpers for the WebGPU renderer (watergpu.js): programs made
 * from the same GLSL as WebGL's (gl.js), translated to WGSL (glsl.js),
 * their uniforms set by name as WebGL's are, textures with the sampler
 * WebGL would have given them, and drawing into them.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { noteProblem } from "../page/problems.js";
import { translate } from "./glsl.js";
import { MIP_SHADER } from "./shaders/mipmaps.js";
import { camera } from "../world/camera.js";

/* Uniforms for every draw go into one ring buffer, UNIFORM_RING bytes,
 * each draw's at the next UNIFORM_ALIGN bytes. A frame uses a few tens of
 * kilobytes; the queue writes each before running the draws after it. */
const UNIFORM_RING = 4 << 20, UNIFORM_ALIGN = 256;

/* A device's shared state: the uniform ring and samplers. */
export function gpuContext(device) {
  const ring = device.createBuffer({ size: UNIFORM_RING, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let head = 0, samplers = {};
  return {
    device,
    /* Room for `bytes` of uniforms, written now. */
    uniforms (data) {
      const size = Math.ceil(data.byteLength / UNIFORM_ALIGN) * UNIFORM_ALIGN;
      if (head + size > UNIFORM_RING) head = 0;
      const offset = head;
      device.queue.writeBuffer(ring, offset, data);
      head += size;
      return { buffer: ring, offset, size: data.byteLength };
    },
    /* A sampler as WebGL's texture parameters: filter "nearest",
     * "linear" or "mipmap" (linear between levels too), wrap "repeat" or
     * "clamp". */
    sampler (filter, wrap) {
      const key = filter + wrap;
      if (!samplers[key]) {
        const f = filter === "nearest" ? "nearest" : "linear", w = wrap === "repeat" ? "repeat" : "clamp-to-edge";
        samplers[key] = device.createSampler({
          magFilter: f, minFilter: f, mipmapFilter: filter === "mipmap" ? "linear" : "nearest",
          addressModeU: w, addressModeV: w,
        });
      }
      return samplers[key];
    },
  };
}

/* How many mipmap levels a texture n texels across has, down to 1 by 1,
 * a power of two or not (each level half the last, rounded down). */
export function mipLevels(n) { return Math.floor(Math.log2(n)) + 1; }

/* A texture w by h of `format`, with `levels` mipmap levels, sampled as
 * `filter` and `wrap` (see sampler()), that can be drawn into; its view
 * of level 0 and of every level. */
export function gpuTexture(gpu, w, h, format, filter, wrap, levels) {
  levels = levels || 1;
  const texture = gpu.device.createTexture({
    size: [w, h], format, mipLevelCount: levels,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
  });
  const levelViews = [];
  for (let l = 0; l < levels; l++) levelViews.push(texture.createView({ baseMipLevel: l, mipLevelCount: 1 }));
  return {
    texture, w, h, format, levels,
    view: texture.createView(), target: levelViews[0], levelViews,
    sampler: gpu.sampler(filter, wrap),
    destroy () { texture.destroy(); },
  };
}

/* Formats that cannot be filtered without a feature. */
const UNFILTERABLE = { rgba32float: 1, r32float: 1 };

/* A program: fragment shader `fragment` and vertex shader `vertex` (null
 * for one triangle over the target), drawing into targets of `formats`.
 * options: flipY (drawing to a canvas, see glsl.js), attributes (as for
 * gl.js's program()), vertexBuffers (WebGPU vertex buffer layouts),
 * unfilterable (names of textures it is given in formats that cannot be
 * filtered), blend (for every target), depth (the format of a depth
 * buffer, for the nearest to cover the rest). Resolves to null where it does
 * not compile, with the error in console. */
export function gpuProgram(gpu, fragment, vertex, formats, options) {
  options = options || {};
  let device = gpu.device, info;
  try {
    info = translate(fragment, vertex, options);
  } catch (e) {
    console.error(e);
    noteProblem(e);
    return Promise.resolve(null);
  }
  const module = device.createShaderModule({ code: info.code });
  const entries = [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } }];
  const unfilterable = options.unfilterable || {};
  info.textures.forEach((t) => {
    entries.push({ binding: t.texture, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: unfilterable[t.name] && !t.sampled ? "unfilterable-float" : "float" } });
    if (t.sampled) entries.push({ binding: t.sampler, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } });
  });
  const bindLayout = device.createBindGroupLayout({ entries });
  return device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [bindLayout] }),
    vertex: { module, entryPoint: "vs_main", buffers: options.vertexBuffers || [] },
    fragment: { module, entryPoint: "fs_main", targets: formats.map((f) => options.blend ? { format: f, blend: options.blend } : { format: f }) },
    primitive: { topology: "triangle-list" },
    ...(options.depth ? { depthStencil: { format: options.depth, depthWriteEnabled: true, depthCompare: "less" } } : {}),
  }).then((pipeline) => makeProgram(gpu, info, pipeline, bindLayout), (e) => {
    console.error(e, info.code);
    noteProblem(e);
    return null;
  });
}

function makeProgram(gpu, info, pipeline, bindLayout) {
  const data = new ArrayBuffer(info.uniformSize), f32 = new Float32Array(data), i32 = new Int32Array(data), u32 = new Uint32Array(data);
  const p = { info, pipeline };
  const uniforms = Object.entries(info.uniforms).map(([name, { type, offset }]) => {
    const view = type.s === "f" ? f32 : type.s === "i" ? i32 : u32, n = type.m ? 4 * type.m : type.a ? 4 * type.a : type.n;
    return [name, view, offset / 4, n];
  });
  /* As the WebGL programs' give() (gl.js): set each uniform that `own`, or
   * else `values`, has by its name, to a number, an array of them, or a
   * yes or no. */
  p.give = function (values, own = {}) {
    uniforms.forEach(([name, view, at, n]) => {
      const v = own[name] ?? values[name] ?? camera.values[name];
      if (v === undefined) return;
      if (typeof v !== "object") view[at] = +v;
      else for (let k = 0; k < v.length && k < n; k++) view[at + k] = +v[k];
    });
    return p;
  };
  /* The bind group for one draw: this program's uniforms as they are now,
   * and `textures`, by the GLSL names of the samplers, each a texture
   * from gpuTexture() (or { view, sampler }). */
  p.bind = function (textures) {
    const slot = gpu.uniforms(new Uint8Array(data));
    const entries = [{ binding: 0, resource: { buffer: slot.buffer, offset: slot.offset, size: slot.size } }];
    info.textures.forEach((t) => {
      const tex = textures[t.name];
      if (!tex) throw new Error(`gpu: no texture ${t.name}`);
      entries.push({ binding: t.texture, resource: tex.view });
      if (t.sampled) entries.push({ binding: t.sampler, resource: tex.sampler });
    });
    return gpu.device.createBindGroup({ layout: bindLayout, entries });
  };
  /* Draw into `targets` (views; a gpuTexture's .target), clearing them to
   * `clear` (colours, one per target) or keeping what is there (null). */
  p.draw = function (encoder, targets, clear, textures, vertices, instances) {
    const pass = p.begin(encoder, targets, clear);
    pass.setBindGroup(0, p.bind(textures));
    pass.draw(vertices || 3, instances || 1);
    pass.end();
  };
  /* As draw(), but over `part` of the targets only, [x, y, w, h], keeping the rest. */
  p.drawPart = function (encoder, targets, part, textures) {
    const pass = p.begin(encoder, targets, null);
    pass.setBindGroup(0, p.bind(textures));
    pass.setScissorRect(...part);
    pass.draw(3);
    pass.end();
  };
  /* As draw(), for draws of its own; `depth`, a view of the depth buffer, cleared, if it has one. */
  p.begin = function (encoder, targets, clear, depth) {
    const pass = encoder.beginRenderPass({
      colorAttachments: targets.map((view, i) => clear ? { view, loadOp: "clear", storeOp: "store", clearValue: clear[i] } : { view, loadOp: "load", storeOp: "store" }),
      ...(depth ? { depthStencilAttachment: { view: depth, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" } } : {}),
    });
    pass.setPipeline(pipeline);
    return pass;
  };
  return p;
}

/* Mipmaps for a texture from gpuTexture(), each level the linear blend
 * of the one before, as WebGL's generateMipmap() makes them. */
export function gpuMipmaps(gpu) {
  const device = gpu.device, module = device.createShaderModule({ code: MIP_SHADER }), pipelines = {};
  const sampler = gpu.sampler("linear", "clamp");
  function pipeline(format) {
    if (!pipelines[format]) {
      pipelines[format] = device.createRenderPipeline({
        layout: "auto", vertex: { module, entryPoint: "vs" },
        fragment: { module, entryPoint: "fs", targets: [{ format }] }, primitive: { topology: "triangle-list" },
      });
    }
    return pipelines[format];
  }
  return function (encoder, tex) {
    const pipe = pipeline(tex.format);
    for (let l = 1; l < tex.levels; l++) {
      const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.levelViews[l - 1] }, { binding: 1, resource: sampler }] });
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: tex.levelViews[l], loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
      pass.end();
    }
  };
}
