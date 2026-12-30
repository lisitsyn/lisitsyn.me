/*
 * The vehicles' 3D models on the GPU: drawn anew every frame, each turned
 * as its vehicle is, one pixel to a sprite pixel, into cells of a texture,
 * from which the vehicles' shaders put them on the map as they do sprites
 * (packVehicles() in water.js). So the models look like the sprites round
 * them, and are hidden, lit and reflected as those are.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { facing } from "./model.js";
import { MODE_WIREFRAME, isOn } from "../page/settings.js";
import { program } from "./gl.js";
import { MODELS } from "../vehicles/poses.js";
import { MESH_ATTRIBUTES, MESH_INSTANCE_ATTRIBUTES, MESH_SHADER, MESH_VERTEX_SHADER, RAMP_COLOURS, rampStart } from "./shaders/meshes.js";

/* The cells' texture, LIVE_SIZE across and down: room for every vehicle
 * there is at once. */
export const LIVE_SIZE = 1024;

const sum = (list) => list.reduce((n, a) => n + a[1], 0);
export const MESH_FIELDS = sum(MESH_ATTRIBUTES), MESH_INSTANCE_FIELDS = sum(MESH_INSTANCE_ATTRIBUTES);
export const MESH_NAMES = MESH_ATTRIBUTES.concat(MESH_INSTANCE_ATTRIBUTES).map((a) => a[0]);

/* The ramps' colours, for uRamps. */
export const RAMPS = new Float32Array(RAMP_COLOURS.flatMap((c) => [c[0] / 255, c[1] / 255, c[2] / 255, 1]));

/* The sides of a model's faces that a wireframe draws, as a function (face,
 * i) telling whether that from its corner i to the next is: where the surface
 * ends, or turns by more than CREASE. The faces are but a pixel or two wide,
 * so the lines between those nearly level with each other would fill them,
 * and of two faces the one that looks up more has the line. */
const CREASE = Math.cos(28 * Math.PI / 180), LEVEL = 0.1;
export function edgesOf(faces) {
  const sides = new Map(), normals = new Map(), names = new Map(), name = (p) => p.map((v) => Math.round(v * 100)).join();
  faces.forEach((face) => {
    const corners = face.points.map(name);
    names.set(face, corners.map((a, i) => { const b = corners[(i + 1) % corners.length]; return a < b ? `${a};${b}` : `${b};${a}`; }));
  });
  faces.forEach((face) => {
    const n = facing(face.points[0], face.points[1], face.points[2]), size = Math.hypot(...n);
    normals.set(face, n.map((v) => v / size));
    names.get(face).forEach((side) => {
      if (sides.has(side)) sides.get(side).push(face);
      else sides.set(side, [face]);
    });
  });
  return (face, i) => {
    const n = normals.get(face), others = sides.get(names.get(face)[i]).filter((f) => f !== face).map((f) => normals.get(f));
    return others.every((m) => m[0] * n[0] + m[1] * n[1] + m[2] * n[2] < CREASE && n[2] > m[2] - LEVEL);
  };
}

/* aEdge of the corners of triangle (0, i - 1, i) of `face`'s fan: 0 along a
 * side that is drawn, and from it up to 1 at the corner across from it; 1 all
 * over for the others. */
export function edgeCorners(face, i, drawn) {
  const last = face.points.length - 1, sides = [drawn(face, i - 1), i === last && drawn(face, last), i === 2 && drawn(face, 0)];
  return [0, 1, 2].map((corner) => sides.map((side, k) => side && k !== corner ? 0 : 1));
}

/* Every model's triangles, MESH_FIELDS floats a corner (MESH_ATTRIBUTES),
 * and per model its [first corner, how many]. Made once: both of the GPU's
 * renderers ask for them. */
let vertices = null;
export function meshVertices() {
  if (!vertices) vertices = makeVertices();
  return vertices;
}
function makeVertices() {
  const data = [], ranges = [];
  MODELS.forEach((model) => {
    const first = data.length / MESH_FIELDS, drawn = edgesOf(model.faces);
    model.faces.forEach((face) => {
      const a = face.points[0], n = facing(a, face.points[1], face.points[2]), size = Math.hypot(...n), up = n.map((w) => w / size);
      const [ramp, ...numbers] = face.shade, glow = (face.glow || [0, 0, 0]).map((w) => w / 255), start = rampStart(ramp);
      for (let i = 2; i < face.points.length; i++) {
        const edge = edgeCorners(face, i, drawn);
        for (const [k, p] of [a, face.points[i - 1], face.points[i]].entries()) {
          data.push(...p, ...up, ...face.hub, ...numbers, start, ramp.length, face.spin, ...glow, ...edge[k]);
        }
      }
    });
    ranges.push([first, data.length / MESH_FIELDS - first]);
  });
  return { data: new Float32Array(data), ranges };
}

const NO_DOOR = [0, 0, 0];

/* Give each pose of `sprites` (drawImage()'s arguments; those of
 * poseSprite() in vehicles/poses.js have one) a cell of the texture, the
 * sprite's place in it being that, or, with `pixel`, that pixel of it: into
 * `held`, for drawing them, as { data, draws, height }: the instances,
 * MESH_INSTANCE_FIELDS floats each (MESH_INSTANCE_ATTRIBUTES), [model,
 * first, count] of them for each model there is, and how far down the
 * texture they reach. One there is no room for has a cell of no size. */
export function layOutPoses(held, sprites) {
  const poses = new Set();
  sprites.forEach((e) => { if (e.pose) poses.add(e.pose); });
  /* The tallest first, in rows as tall as their first. */
  const list = [...poses].sort((a, b) => b.box[3] - a.box[3]), cells = new Map();
  let x = 0, y = 0, tall = 0;
  list.forEach((pose) => {
    const [, , w, h] = pose.box;
    if (x + w > LIVE_SIZE) {
      x = 0;
      y += tall;
      tall = 0;
    }
    if (y + h > LIVE_SIZE) return;
    cells.set(pose, [x, y]);
    x += w;
    tall = Math.max(tall, h);
  });
  sprites.forEach((e) => {
    if (!e.pose) return;
    const cell = cells.get(e.pose), at = e.pixel || [0, 0];
    if (cell) [e[1], e[2]] = [cell[0] + at[0], cell[1] + at[1]];
    else e[3] = e[4] = e[7] = e[8] = 0;
  });
  const drawn = [...cells.keys()].sort((a, b) => a.model - b.model);
  if (!held.data || held.data.length < drawn.length * MESH_INSTANCE_FIELDS) held.data = new Float32Array((drawn.length + 16) * MESH_INSTANCE_FIELDS);
  held.count = drawn.length;
  held.draws = [];
  held.height = y + tall;
  drawn.forEach((pose, i) => {
    const cell = cells.get(pose), model = MODELS[pose.model], bright = Math.hypot(...model.light), last = held.draws[held.draws.length - 1];
    if (last && last[0] === pose.model) last[2]++;
    else held.draws.push([pose.model, i, 1]);
    held.data.set([cell[0] - pose.box[0], cell[1] - pose.box[1], pose.turn, pose.pitch, pose.roll, pose.spin, ...pose.form, pose.part,
      ...model.light.map((v) => v / bright), model.reach[1][2], ...(pose.door || NO_DOOR), pose.door ? 1 : 0], i * MESH_INSTANCE_FIELDS);
  });
  return held;
}

/* The models with WebGL: { draw(top, laid) }, which draws `laid`
 * (layOutPoses()) and copies it into the texture bound to the active unit,
 * from row `top` down, leaving no vertex array bound and drawing to the
 * canvas; or null where its shaders do not compile. */
export function glMeshes(gl) {
  const mesh = program(gl, MESH_SHADER, MESH_VERTEX_SHADER, MESH_NAMES);
  if (!mesh) return null;
  const { data, ranges } = meshVertices(), array = gl.createVertexArray(), instances = gl.createBuffer(), fb = gl.createFramebuffer();
  gl.useProgram(mesh);
  gl.uniform2f(mesh.u.uSize, LIVE_SIZE, LIVE_SIZE);
  gl.uniform4fv(mesh.u.uRamps, RAMPS);
  gl.uniform1i(mesh.u.uWireframe, isOn(MODE_WIREFRAME) ? 1 : 0);
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  let offset = 0;
  MESH_ATTRIBUTES.forEach(([, size], i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, MESH_FIELDS * 4, offset);
    offset += size * 4;
  });
  gl.bindVertexArray(null);
  /* WebGL 2 draws have no first instance: point them at it instead. */
  function instancesFrom(first) {
    let at = first * MESH_INSTANCE_FIELDS * 4;
    MESH_INSTANCE_ATTRIBUTES.forEach(([, size], i) => {
      const slot = MESH_ATTRIBUTES.length + i;
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribDivisor(slot, 1);
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, MESH_INSTANCE_FIELDS * 4, at);
      at += size * 4;
    });
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([format, attachment]) => {
    const buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, format, LIVE_SIZE, LIVE_SIZE);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
  });
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ok) return null;
  return {
    draw(top, laid) {
      if (!laid.count) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(0, 0, LIVE_SIZE, LIVE_SIZE);
      gl.disable(gl.BLEND);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, LIVE_SIZE, laid.height);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
      gl.clearBufferfv(gl.DEPTH, 0, [1]);
      gl.disable(gl.SCISSOR_TEST);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(mesh);
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      gl.bufferData(gl.ARRAY_BUFFER, laid.data.subarray(0, laid.count * MESH_INSTANCE_FIELDS), gl.DYNAMIC_DRAW);
      laid.draws.forEach(([model, first, count]) => {
        instancesFrom(first);
        gl.drawArraysInstanced(gl.TRIANGLES, ranges[model][0], ranges[model][1], count);
      });
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(null);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, top, 0, 0, LIVE_SIZE, laid.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
  };
}
