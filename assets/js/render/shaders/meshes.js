/*
 * The vehicles' 3D models, drawn small, at one pixel per sprite pixel, for
 * the shaders that put the vehicles on the map.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
import { WIRE_EDGE, WIRE_FILL, WIRE_WHITE } from "./wire.js";
import { MODELS, REFLECTION, SHADOW, TAIL_ROTOR, LEFT_LEG, WINDOWS } from "../../vehicles/poses.js";
import { BACK, DOOR, INNER, OPEN_SIDE, OPEN_TOP, OUTER, SHOULDERS, WALL_TOP } from "../../vehicles/hangar.js";
import { glsl, glslConsts, glslFloat } from "./source.js";
import { COS_VIEW } from "../../world/camera.js";

/* Every colour of every material's ramp, dark to light, one ramp after
 * another, each ramp once: [r, g, b] of 0 to 255; and where each starts. */
const rampStarts = new Map();
export const RAMP_COLOURS = [];
const startsOf = new Map();
export function rampStart(ramp) { return startsOf.get(ramp); }
MODELS.forEach((model) => model.faces.forEach((face) => {
  if (startsOf.has(face.shade[0])) return;
  const key = String(face.shade[0]), known = rampStarts.get(key);
  startsOf.set(face.shade[0], known ?? RAMP_COLOURS.length);
  if (known !== undefined) return;
  rampStarts.set(key, RAMP_COLOURS.length);
  RAMP_COLOURS.push(...face.shade[0]);
}));

/* The models' corners (meshVertices() in render/meshes.js), each its
 * point, its face's normal, the hub its face spins about, its material
 * (aShade: base, gain, across and dither), aKind: where its ramp starts,
 * how many colours that has, and how it spins (STILL and the like in
 * vehicles/poses.js), and its colour when lit, aGlow, or black, and for the wireframe
 * aEdge, how far it is from each of its triangle's sides that are drawn as
 * edges (edgeCorners() in render/meshes.js). Per vehicle
 * drawn (meshInstances()): aCell, the pixel its origin is on; aTurn, its
 * turn, pitch, roll and its rotor's spin; aForm, how its length, width
 * and height are drawn, and which part of it (BODY and the like); and
 * aLight, towards the light, and its height; and aDoor, pose.door
 * (doorFrom() in vehicles/hangar.js) and 1, or 0s. Placed as placer() in
 * vehicles/poses.js does, nearer the viewer being less deep. Its shade is
 * models/openttd_look.py's. */
export const MESH_ATTRIBUTES = [["aPoint", 3], ["aNormal", 3], ["aHub", 3], ["aShade", 4], ["aKind", 3], ["aGlow", 3], ["aEdge", 3]];
export const MESH_INSTANCE_ATTRIBUTES = [["aCell", 2], ["aTurn", 4], ["aForm", 4], ["aLight", 4], ["aDoor", 4]];
/* A reflection fades away from the water, REFLECT_FADED of it gone at the
 * top of what it reflects (REFLECT_FADED in sea.js). */
const FADED = 0.7;
/* In a wireframe, faces are its rim that face the viewer less than this, the cosine of the angle. */
const RIM = 0.4;
export const MESH_VERTEX_SHADER = glsl`#version 300 es
precision highp float;
${glslConsts({ COS_VIEW, FADED, TAIL_ROTOR, LEFT_LEG })}
in vec3 aPoint;
in vec3 aNormal;
in vec3 aHub;
in vec4 aShade;
in vec3 aKind;
in vec3 aGlow;
in vec3 aEdge;
in vec2 aCell;
in vec4 aTurn;
in vec4 aForm;
in vec4 aLight;
in vec4 aDoor;
uniform vec2 uSize;
/* camera.zoom, sin and cos. */
uniform vec3 uLooks;
flat out vec4 vShade;
flat out vec4 vRamp;
flat out vec3 vGlow;
flat out vec2 vCell;
out float vFade;
out vec4 vHangar;
out vec3 vEdge;
vec2 turned(vec2 p, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}
/* Rolled, pitched and turned as the vehicle is: along, across and up in the world. */
vec3 posed(vec3 p) {
  vec2 rolled = turned(p.yz, aTurn.z);
  vec2 pitched = turned(vec2(p.x, rolled.y), aTurn.y);
  vec2 way = turned(vec2(pitched.x, rolled.x), aTurn.x);
  return vec3(way, pitched.y);
}
/* Right, up and towards the viewer. */
vec3 seen(vec3 p) {
  return vec3(p.x, p.y * uLooks.y + p.z * uLooks.z, p.z * uLooks.y - p.y * uLooks.z);
}
void main() {
  vEdge = aEdge;
  vec3 p = aPoint;
  vec3 n = aNormal;
  if (aKind.z > LEFT_LEG - 0.5) {
    /* A leg: aHub is the crank's length, the leg's and the hip's height. */
    float by = (aKind.z > LEFT_LEG + 0.5 ? -aHub.x : aHub.x) * clamp((aHub.z - p.z) / aHub.y, 0.0, 1.0);
    p += vec3(by * cos(aTurn.w), 0.0, -by * sin(aTurn.w));
  } else if (aKind.z > 0.5) {
    p -= aHub;
    if (aKind.z > TAIL_ROTOR - 0.5) {
      vec2 a = turned(p.xz, aTurn.w);
      vec2 b = turned(n.xz, aTurn.w);
      p = vec3(a.x, p.y, a.y);
      n = vec3(b.x, n.y, b.y);
    } else {
      p = vec3(turned(p.xy, aTurn.w), p.z);
      n = vec3(turned(n.xy, aTurn.w), n.z);
    }
    p += aHub;
  }
  vec3 stands = posed(p * aForm.xyz);
  vec3 at = seen(stands) * uLooks.x;
  vHangar = vec4(-(stands.x + stands.y) / 4.0, (stands.x - stands.y) / 4.0, stands.z * COS_VIEW, aDoor.w) - vec4(aDoor.xyz, 0.0);
  vec3 facing = seen(posed(n / aForm.xyz));
  /* A reflection is as light as what it reflects. */
  vec3 lit = normalize(seen(posed(n / abs(aForm.xyz))));
  vShade = vec4(aShade.x + aShade.y * max(dot(lit, aLight.xyz), 0.0), aShade.zw, aForm.w);
  /* And how squarely it faces the viewer. */
  vRamp = vec4(aKind.xy, facing.z / length(facing), 0.0);
  vGlow = aGlow;
  vCell = aCell;
  vFade = 1.0 - FADED * clamp(p.z / aLight.w, 0.0, 1.0);
  vec2 pixel = aCell + vec2(at.x, -at.y);
  gl_Position = vec4(pixel / uSize * 2.0 - 1.0, 0.5 - at.z / 1000.0, 1.0);
  /* Facing away: out of sight. */
  if (facing.z <= 1e-5 * length(facing)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
/* inSight() in vehicles/hangar.js. */
const SHOWS_GLSL = glsl`
bool inSight(vec3 p) {
  if (p.y >= DOOR || p.x > OUTER_NEAR) return true;
  if (p.x < OUTER_FAR) return p.y + OUTER_FAR - p.x >= DOOR || p.z + 2.0 * (OUTER_FAR - p.x) >= WALL_TOP;
  float t = DOOR - p.y;
  float x = p.x + t;
  float in0 = (x - INNER_FAR) / (SHOULDER_FAR - INNER_FAR);
  float in1 = (INNER_NEAR - x) / (INNER_NEAR - SHOULDER_NEAR);
  return p.y > BACK && p.x >= INNER_FAR && p.x <= INNER_NEAR && x <= INNER_NEAR
    && p.z + 2.0 * t <= OPEN_SIDE + (OPEN_TOP - OPEN_SIDE) * min(1.0, min(in0, in1));
}`;
export const MESH_SHADER = glsl`#version 300 es
precision highp float;
precision highp int;
${glslConsts({ WIRE_EDGE, WIRE_FILL, WIRE_WHITE, RIM, REFLECTION, SHADOW, WINDOWS, DOOR, BACK, WALL_TOP, OPEN_SIDE, OPEN_TOP, OUTER_FAR: OUTER[0], OUTER_NEAR: OUTER[1], INNER_FAR: INNER[0], INNER_NEAR: INNER[1], SHOULDER_FAR: SHOULDERS[0], SHOULDER_NEAR: SHOULDERS[1] }, { RAMP_COUNT: RAMP_COLOURS.length })}
uniform vec4 uRamps[RAMP_COUNT];
flat in vec4 vShade;
flat in vec4 vRamp;
flat in vec3 vGlow;
flat in vec2 vCell;
in float vFade;
in vec4 vHangar;
in vec3 vEdge;
uniform bool uWireframe;
out vec4 fragColor;
${SHOWS_GLSL}
void main() {
  /* Pixels from the triangle's edges. */
  vec3 off = vEdge / max(fwidth(vEdge), vec3(1e-5));
  if (vHangar.w > 0.5 && !inSight(vHangar.xyz)) discard;
  float part = vShade.w;
  /* Clear where only the windows show, but still in front of those behind it. */
  if (abs(part - WINDOWS) < 0.5) {
    fragColor = vec4(vGlow, vGlow.x > 0.0 ? 1.0 : 0.0);
    return;
  }
  if (abs(part - SHADOW) < 0.5) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec2 q = floor(gl_FragCoord.xy - vCell);
  float noise = fract(sin(dot(q, vec2(12.9898, 78.233))) * 43758.5453);
  float grain = 0.3 * mod(q.x + q.y, 2.0) + 0.7 * noise - 0.5;
  float level = floor(vShade.x + vShade.y * (q.x + 0.5) / ${glslFloat(27)} + vShade.z * grain);
  vec4 colour = uRamps[int(vRamp.x + clamp(level, 0.0, vRamp.y - 1.0) + 0.5)];
  /* The rims of what is round are lines too. */
  if (uWireframe) colour.rgb = min(off.x, min(off.y, off.z)) < 0.7 || vRamp.z < RIM ? colour.rgb * WIRE_EDGE + WIRE_WHITE : colour.rgb * WIRE_FILL;
  fragColor = vec4(colour.rgb, abs(part - REFLECTION) < 0.5 ? vFade : 1.0);
}`;
