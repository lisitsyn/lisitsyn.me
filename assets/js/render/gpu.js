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
import { translate } from "./glsl.js";

/* Uniforms for every draw go into one ring buffer, UNIFORM_RING bytes,
 * each draw's at the next UNIFORM_ALIGN bytes. A frame uses a few tens of
 * kilobytes; the queue writes each before running the draws after it. */
var UNIFORM_RING = 4 << 20, UNIFORM_ALIGN = 256;

/* A device's shared state: the uniform ring and samplers. */
export function gpuContext(device) {
  var ring = device.createBuffer({ size: UNIFORM_RING, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  var head = 0, samplers = {};
  return {
    device: device,
    /* Room for `bytes` of uniforms, written now. */
    uniforms: function (data) {
      var size = Math.ceil(data.byteLength / UNIFORM_ALIGN) * UNIFORM_ALIGN;
      if (head + size > UNIFORM_RING) head = 0;
      var offset = head;
      device.queue.writeBuffer(ring, offset, data);
      head += size;
      return { buffer: ring, offset: offset, size: data.byteLength };
    },
    /* A sampler as WebGL's texture parameters: filter "nearest",
     * "linear" or "mipmap" (linear between levels too), wrap "repeat" or
     * "clamp". */
    sampler: function (filter, wrap) {
      var key = filter + wrap;
      if (!samplers[key]) {
        var f = filter === "nearest" ? "nearest" : "linear", w = wrap === "repeat" ? "repeat" : "clamp-to-edge";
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
  var texture = gpu.device.createTexture({
    size: [w, h], format: format, mipLevelCount: levels,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
  });
  var levelViews = [];
  for (var l = 0; l < levels; l++) levelViews.push(texture.createView({ baseMipLevel: l, mipLevelCount: 1 }));
  return {
    texture: texture, w: w, h: h, format: format, levels: levels,
    view: texture.createView(), target: levelViews[0], levelViews: levelViews,
    sampler: gpu.sampler(filter, wrap),
    destroy: function () { texture.destroy(); },
  };
}

/* Formats that cannot be filtered without a feature. */
var UNFILTERABLE = { rgba32float: 1, r32float: 1 };

/* A program: fragment shader `fragment` and vertex shader `vertex` (null
 * for one triangle over the target), drawing into targets of `formats`.
 * options: flipY (drawing to a canvas, see glsl.js), attributes (as for
 * gl.js's program()), vertexBuffers (WebGPU vertex buffer layouts),
 * unfilterable (names of textures it is given in formats that cannot be
 * filtered), blend (for every target). Resolves to null where it does
 * not compile, with the error in console. */
export function gpuProgram(gpu, fragment, vertex, formats, options) {
  options = options || {};
  var device = gpu.device, info;
  try {
    info = translate(fragment, vertex, options);
  } catch (e) {
    console.error(e);
    return Promise.resolve(null);
  }
  var module = device.createShaderModule({ code: info.code });
  var entries = [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } }];
  var unfilterable = options.unfilterable || {};
  info.textures.forEach(function (t) {
    entries.push({ binding: t.texture, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: unfilterable[t.name] && !t.sampled ? "unfilterable-float" : "float" } });
    if (t.sampled) entries.push({ binding: t.sampler, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } });
  });
  var bindLayout = device.createBindGroupLayout({ entries: entries });
  return device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [bindLayout] }),
    vertex: { module: module, entryPoint: "vs_main", buffers: options.vertexBuffers || [] },
    fragment: { module: module, entryPoint: "fs_main", targets: formats.map(function (f) { return options.blend ? { format: f, blend: options.blend } : { format: f }; }) },
    primitive: { topology: "triangle-list" },
  }).then(function (pipeline) {
    return makeProgram(gpu, info, pipeline, bindLayout);
  }, function (e) {
    console.error(e, info.code);
    return null;
  });
}

function makeProgram(gpu, info, pipeline, bindLayout) {
  var data = new ArrayBuffer(info.uniformSize), f32 = new Float32Array(data), i32 = new Int32Array(data), u32 = new Uint32Array(data);
  var p = { info: info, pipeline: pipeline };
  /* Set uniform `name` to the numbers given, or to an array of them;
   * booleans as 0 or 1. Names a shader does not use are ignored, as
   * WebGL ignores them. */
  p.set = function (name) {
    var u = info.uniforms[name];
    if (!u) return p;
    var values = arguments.length === 2 && typeof arguments[1] === "object" ? arguments[1] : Array.prototype.slice.call(arguments, 1);
    var view = u.type.s === "f" ? f32 : u.type.s === "i" ? i32 : u32, at = u.offset / 4;
    var n = u.type.m ? 4 * u.type.m : u.type.a ? 4 * u.type.a : u.type.n;
    for (var k = 0; k < values.length && k < n; k++) view[at + k] = +values[k];
    return p;
  };
  /* The bind group for one draw: this program's uniforms as they are now,
   * and `textures`, by the GLSL names of the samplers, each a texture
   * from gpuTexture() (or { view, sampler }). */
  p.bind = function (textures) {
    var slot = gpu.uniforms(new Uint8Array(data));
    var entries = [{ binding: 0, resource: { buffer: slot.buffer, offset: slot.offset, size: slot.size } }];
    info.textures.forEach(function (t) {
      var tex = textures[t.name];
      if (!tex) throw new Error("gpu: no texture " + t.name);
      entries.push({ binding: t.texture, resource: tex.view });
      if (t.sampled) entries.push({ binding: t.sampler, resource: tex.sampler });
    });
    return gpu.device.createBindGroup({ layout: bindLayout, entries: entries });
  };
  /* Draw into `targets` (views; a gpuTexture's .target), clearing them to
   * `clear` (colours, one per target) or keeping what is there (null). */
  p.draw = function (encoder, targets, clear, textures, vertices, instances) {
    var pass = p.begin(encoder, targets, clear);
    pass.setBindGroup(0, p.bind(textures));
    pass.draw(vertices || 3, instances || 1);
    pass.end();
  };
  p.begin = function (encoder, targets, clear) {
    var pass = encoder.beginRenderPass({
      colorAttachments: targets.map(function (view, i) {
        return clear ? { view: view, loadOp: "clear", storeOp: "store", clearValue: clear[i] } : { view: view, loadOp: "load", storeOp: "store" };
      }),
    });
    pass.setPipeline(pipeline);
    return pass;
  };
  return p;
}

/* Mipmaps for a texture from gpuTexture(), each level the linear blend
 * of the one before, as WebGL's generateMipmap() makes them. */
var MIP_SHADER = `@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let c = vec2f(f32(i & 1u) * 2.0, f32(i >> 1u) * 2.0);
  return V(vec4f(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0, 0.0, 1.0), c);
}
@fragment fn fs(v: V) -> @location(0) vec4f { return textureSampleLevel(t, s, v.uv, 0.0); }`;
export function gpuMipmaps(gpu) {
  var device = gpu.device, module = device.createShaderModule({ code: MIP_SHADER }), pipelines = {};
  var sampler = gpu.sampler("linear", "clamp");
  function pipeline(format) {
    if (!pipelines[format]) {
      pipelines[format] = device.createRenderPipeline({
        layout: "auto", vertex: { module: module, entryPoint: "vs" },
        fragment: { module: module, entryPoint: "fs", targets: [{ format: format }] }, primitive: { topology: "triangle-list" },
      });
    }
    return pipelines[format];
  }
  return function (encoder, tex) {
    var pipe = pipeline(tex.format);
    for (var l = 1; l < tex.levels; l++) {
      var bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.levelViews[l - 1] }, { binding: 1, resource: sampler }] });
      var pass = encoder.beginRenderPass({ colorAttachments: [{ view: tex.levelViews[l], loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(3);
      pass.end();
    }
  };
}
