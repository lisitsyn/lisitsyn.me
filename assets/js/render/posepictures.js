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
import { MODELS, SHADOW, WINDOWS, placer, spun } from "../vehicles/poses.js";
import { NOTHING, painter } from "./model.js";

/* A picture of `pose` (poseOf() in vehicles/poses.js), a pixel to a sprite
 * pixel, the size of its box, as { data, width, height }, for where the
 * GPU does not draw the vehicles (canvasOf()), and to tell what is pressed.
 * The last POSES_KEPT drawn are kept, and stand for those turned less
 * than half a POSE_STEP from them. */
const POSES_KEPT = 1500, POSE_STEP = Math.PI / 48, SHADOW_COLOUR = [0, 0, 0], kept = new Map();
export function picturedPose(pose) {
  const key = [pose.model, pose.part, ...[pose.turn, pose.pitch, pose.roll, pose.spin].map((a) => Math.round(a / POSE_STEP)), pose.box[2], pose.box[3], pose.box[0], pose.box[1], ...(pose.door || []).map((v) => Math.round(v * 4))].join();
  let out = kept.get(key);
  if (out) return out;
  if (kept.size >= POSES_KEPT) kept.clear();
  const [left, top, width, height] = pose.box, model = MODELS[pose.model], place = placer(pose);
  out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const paint = painter(out, model.light, -left, -top, 1, pose.door && ((right, up, near) => inSight(...fromHangar(pose, right, up, near))));
  for (const face of model.faces) {
    paint(face.points.map((p) => place(spun(face, p, pose.spin))), face.shade, pose.part === WINDOWS ? face.glow || NOTHING : pose.part === SHADOW ? SHADOW_COLOUR : null);
  }
  kept.set(key, out);
  return out;
}

/* drawImage()'s arguments for `e`, a sprite as the vehicles' lists have
 * them: as it is, or, of a model (poseSprite() in vehicles/poses.js), with
 * a canvas of its picture. */
export function canvasOf(e) {
  if (!e.pose) return e;
  const pic = picturedPose(e.pose);
  if (!pic.canvas) {
    pic.canvas = document.createElement("canvas");
    pic.canvas.width = pic.width;
    pic.canvas.height = pic.height;
    const ctx = pic.canvas.getContext("2d"), image = ctx.createImageData(pic.width, pic.height);
    image.data.set(pic.data);
    ctx.putImageData(image, 0, 0);
  }
  const at = e.pixel || [0, 0];
  return [pic.canvas, at[0], at[1], ...e.slice(3)];
}
