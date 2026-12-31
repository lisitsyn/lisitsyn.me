/*
 * Pictures of the vehicles' models as they stand on the map
 * (vehicles/poses.js), drawn without the GPU by painter() in model.js.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { fromHangar, inSight } from "../vehicles/hangar.js";
import { FIRST, MODELS, SHADOW, WINDOWS, placer, poseOf, spun } from "../vehicles/poses.js";
import { NOTHING, painter } from "./model.js";
import { newCanvas, penOf } from "./pen.js";
import { camera } from "../world/camera.js";
import { wrap } from "../world/wrap.js";

/* A picture of `pose` (poseOf() in vehicles/poses.js), a pixel to a sprite
 * pixel, the size of its box, as { data, width, height }. */
function drawPose(pose) {
  const [left, top, width, height] = pose.box, model = MODELS[pose.model], place = placer(pose);
  const out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const paint = painter(out, model.light, -left, -top, 1, pose.door && ((right, up, near) => inSight(...fromHangar(pose, right, up, near))));
  for (const face of model.faces) {
    paint(face.points.map((p) => place(spun(face, p, pose.spin))), face.shade, pose.part === WINDOWS ? face.glow || NOTHING : pose.part === SHADOW ? SHADOW_COLOUR : null);
  }
  return out;
}

/* drawPose() of `pose`, to tell what is pressed. The last POSES_KEPT drawn
 * are kept, and stand for those turned less than half a POSE_STEP from them. */
const POSES_KEPT = 1500, POSE_STEP = Math.PI / 48, SHADOW_COLOUR = [0, 0, 0], kept = new Map();
export function picturedPose(pose) {
  const key = [pose.model, pose.part, ...[pose.turn, pose.pitch, pose.roll, pose.spin].map((a) => Math.round(a / POSE_STEP)), pose.box[2], pose.box[3], pose.box[0], pose.box[1], camera.zoom, camera.tilt, ...(pose.door || []).map((v) => Math.round(v * 4))].join();
  let out = kept.get(key);
  if (out) return out;
  if (kept.size >= POSES_KEPT) kept.clear();
  out = drawPose(pose);
  kept.set(key, out);
  return out;
}

/* What canvasOf() draws of `pose`: one canvas for all poses that are less than
 * half a step from it, as { canvas, box }, box being its own, as the pose's
 * differs with the least turn. Pedals turn by PEDAL_STEP, as legs are but a
 * few pixels. The CANVASES_KEPT last used are kept. */
const CANVASES_KEPT = 3000, PEDAL_STEP = Math.PI / 12, ROUND = 2 * Math.PI, canvases = new Map();
function sharedPicture(pose) {
  const step = (a, by) => Math.round(wrap(a, ROUND) / by) % Math.round(ROUND / by);
  const { kind } = MODELS[pose.model], spinStep = kind === "cyclist" ? PEDAL_STEP : POSE_STEP;
  const turn = step(pose.turn, POSE_STEP), pitch = Math.round(pose.pitch / POSE_STEP), roll = Math.round(pose.roll / POSE_STEP), spin = step(pose.spin, spinStep);
  const key = `${pose.model} ${pose.part} ${turn} ${pitch} ${roll} ${spin}${pose.door ? ` ${pose.door.map((v) => Math.round(v * 4))}` : ""}`;
  let out = canvases.get(key);
  if (out) canvases.delete(key);
  else {
    const near = poseOf(kind, pose.model - FIRST[kind], turn * POSE_STEP, { pitch: pitch * POSE_STEP, roll: roll * POSE_STEP, spin: spin * spinStep, part: pose.part });
    if (pose.door) near.door = pose.door;
    const { width, height, data } = drawPose(near), canvas = newCanvas(width, height);
    penOf(canvas).putImageData(new ImageData(data, width, height), 0, 0);
    out = { canvas, box: near.box };
    if (canvases.size >= CANVASES_KEPT) canvases.delete(canvases.keys().next().value);
  }
  canvases.set(key, out);
  return out;
}

/* drawImage()'s arguments for `e`, a sprite as the vehicles' lists have
 * them: as it is, or, of a model (poseSprite() in vehicles/poses.js), with
 * a canvas of its picture. */
export function canvasOf(e) {
  if (!e.pose) return e;
  const { canvas, box } = sharedPicture(e.pose), own = e.pose.box;
  /* A pixel of it, where the same is in the shared one. */
  if (e.pixel) return [canvas, e.pixel[0] + own[0] - box[0], e.pixel[1] + own[1] - box[1], ...e.slice(3)];
  const size = e[7] / e[3];
  return [canvas, 0, 0, box[2], box[3], e[5] + (box[0] - own[0]) * size, e[6] + (box[1] - own[1]) * size, box[2] * size, box[3] * size];
}
