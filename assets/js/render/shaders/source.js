/*
 * Writing the shaders' GLSL: the tag for their template strings, and
 * JavaScript's numbers as GLSL's.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */
/* A WebGL 2 shader's GLSL for number v. */
export function glslFloat(v) { return Number.isInteger(v) ? v.toFixed(1) : String(v); }

/* GLSL constants from JavaScript values, one declaration a line: each of
 * `floats` a float, or a vecN for an array of N numbers; each of `ints`
 * an int. As glslConsts({ TREE_SWAY }, { ATLAS_TREES }), so a shader uses
 * the JavaScript names and the values are set in one place. */
export function glslConsts(floats, ints) {
  const out = [];
  Object.keys(floats || {}).forEach((k) => {
    const v = floats[k];
    out.push(Array.isArray(v) ? `const vec${v.length} ${k} = vec${v.length}(${v.map(glslFloat).join(", ")});`
      : `const float ${k} = ${glslFloat(v)};`);
  });
  Object.keys(ints || {}).forEach((k) => { out.push(`const int ${k} = ${ints[k]};`); });
  return out.join("\n");
}

/* The tag for a shader's template string: the shader, with a constant
 * declared again the same way (by a chunk of GLSL and the shader that
 * takes it in, as glslConsts() writes them) left out after the first. */
export function glsl(strings, ...values) {
  let text = strings[0];
  values.forEach((value, i) => { text += value + strings[i + 1]; });
  const seen = {};
  return text.split("\n").filter((line) => {
    if (!/^const \w+ \w+ = .*;$/.test(line)) return true;
    if (seen[line]) return false;
    seen[line] = true;
    return true;
  }).join("\n");
}
