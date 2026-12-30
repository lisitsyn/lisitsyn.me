"""What the model scripts here share: a shader that draws models the way
OpenTTD's sprites look, low-poly building blocks, the scenes, and the export
to the page. One Blender unit is one sprite pixel. The look has two parts:

- "Shade", a shader node group: turns the direction a face looks on screen
  into a step of a palette ramp, with a little dither. Every material is this
  group and a ramp of OpenTTD palette colours, so nothing off the palette is
  drawn. It needs no lamps.
- "Pixels", a compositor node group: takes one sample for each Pixel Size x
  Pixel Size block, without blending.

Everything a script makes in Blender is named with its prefix, and running it
again replaces only that. Needs Blender 5.x.
"""
import json
import sys
from math import cos, pi, radians, sin
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
from build_opengfx_atlas import read_png  # noqa: E402

SPRITES = ROOT / "assets/images/opengfx"
PALETTE = read_png(SPRITES / "aircraft.png")[3]  # as every atlas, but whole
PIXEL_SIZE = 8
ELEVATION = radians(30)
SMOOTH_ANGLE = radians(40)  # as SMOOTH_ANGLE in assets/js/render/model.js

# Palette ramps, dark to light.
RAMPS = {
    "Company Colour": [0x52, 0x53, 0x54, 0x55, 0xCE, 0xCF, 0xD0, 0xD1],
    "Grey": [0xD7, 0xD8, 0x88, 0x58, 0x6A, 0x20, 0x21],
    "Metal": [0x58, 0x6A, 0x20, 0x21, 0x28, 0xF5, 0x0A, 0x0B],
    "White": [0x0A, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F],
    "Orange": [0x6D, 0x40, 0x41, 0x42, 0x33],
    "Slate": [0x80, 0x82, 0x83, 0x84, 0x85],
    "Glass": [0x80, 0x82, 0x12],
    "Pane": [0x80, 0x81, 0x83, 0x84, 0x85, 0x86],
    "Lamp": [0x33, 0x44],
    "Red": [0xB4, 0xB5, 0xB6, 0xB7, 0xB8, 0xA4],
    "Amber": [0xB9, 0xBA, 0xBB, 0xBC],
    "Deck": [0x18, 0x19, 0x1A, 0x1B],
    "Sea": [0x9A, 0x9B, 0x9C],
    "Brown": [0x68, 0x69, 0x6A, 0x6B, 0x6C, 0x6D],
    "Blue": [0x91, 0x92, 0x93, 0x94, 0x95, 0x96],
    "Yellow": [0xBC, 0xBD, 0xBE, 0xBF, 0x34],
    "Pale": [0x9F, 0xA0, 0xD4, 0xD3, 0xD2],
    "Skin": [0x73, 0x74, 0x75, 0x76, 0x77, 0x78],
    "Trim": [0x35, 0x36, 0x37, 0x38, 0x39, 0x3A],
    "Grass": [0x51, 0x52, 0x59, 0x5A, 0x53],
    "Brick": [0x47, 0x48, 0x49, 0x4A, 0x4B, 0x4C, 0x4D],
    "Stone": [0x69, 0x6B, 0x22, 0x23, 0x24, 0x25, 0x26],
    "Sand": [0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27],
    "Rust": [0x48, 0x49, 0x4A, 0x4B],
    "Zinc": [0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17],
    "Teal": [0x9A, 0x9B, 0x9C, 0x9D, 0x9E],
    "Flame": [0xE8, 0xEA, 0xEC, 0xEE],
    # Company colours, as the sprites were recoloured (tools/build_opengfx_face.py).
    "Dark blue": [0xC6, 0xC7, 0xC8, 0xC9, 0xCA, 0xCB, 0xCC, 0xCD],
    "Bright red": [0xB3, 0xB4, 0xB5, 0xB6, 0xB7, 0xA4, 0xA5, 0xA6],
    "Sky blue": [0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99],
    "Gold": [0x3E, 0x3F, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45],
    "Cream": [0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79],
    # The towns' buildings', as measured in their sprites: some mix two hues.
    "Maroon": [0x02, 0x29, 0x03, 0x2A, 0x58, 0x2B, 0x6A, 0x7D, 0x20, 0x7E],
    "Ash": [0x03, 0x58, 0x6A, 0x20, 0x21, 0x28, 0xF5, 0x0A, 0x0B, 0x0C],
    "Umber": [0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76],
    "Clay": [0x3D, 0x6D, 0x3E, 0x73, 0x3F, 0x74],
    "Straw": [0x1B, 0x37, 0x38, 0x3F, 0x39, 0x57],
    "Plaster": [0x1C, 0x1D, 0x24, 0x1E, 0x3B, 0x26],
    "Timber": [0x69, 0x47, 0x70, 0x6B, 0x22, 0x23],
    "Pool": [0xD9, 0xDA, 0xDB, 0xDC, 0xDD, 0xDF],
    "Quay": [0x02, 0x70, 0x22, 0x23, 0x24, 0x3A, 0x3B, 0x1F],
    # The bales in the fields, their gates, and the hedges round them.
    "Bale": [0x69, 0x23, 0x24, 0x25, 0x26, 0x27],
    "Timber": [0x69, 0x22, 0x23, 0x24, 0x25],
    "Hedge": [0x50, 0x51, 0x52, 0x53, 0x54, 0x55],
    # The rocks', as measured in OpenGFX's rocky land.
    "Rock": [0xD8, 0x88, 0x58, 0x6A, 0x20, 0x21, 0x28, 0xF5, 0x0A, 0x0B],
    "Lichen": [0x59, 0x5A, 0x5B, 0x5C],
    # The cat's, as measured in its sprite (assets/images/cat.png).
    "Fur": [0x24, 0x25, 0x3B, 0x26, 0x27, 0xA9],
    "Points": [0x70, 0x71, 0x22, 0x23, 0x6E, 0x6F],
    "Nose": [0x4E, 0x76, 0x77],
    "Dark green": [0x58, 0x59, 0x5A, 0x5B, 0x5C, 0x5D, 0x5E, 0x5F],
}


def clean(prefix):
    for scene in [s for s in bpy.data.scenes if s.name.startswith(prefix)]:
        if len(bpy.data.scenes) == 1:
            bpy.data.scenes.new("Scene")
        bpy.data.scenes.remove(scene)
    for data in (bpy.data.objects, bpy.data.meshes, bpy.data.cameras, bpy.data.materials, bpy.data.node_groups):
        for item in [i for i in data if i.name.startswith(prefix)]:
            data.remove(item)


def linear(index):
    channels = [c / 255 for c in PALETTE[index][:3]]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels] + [1]


class Nodes:
    """Adds nodes to a tree and links their inputs in one call."""

    def __init__(self, tree):
        self.tree, self.x = tree, 0

    def add(self, kind, *inputs, **props):
        node = self.tree.nodes.new(kind)
        node.location = (self.x, 0)
        self.x += 190
        for key, value in props.items():
            setattr(node, key, value)
        for slot, value in zip(node.inputs, inputs):
            if isinstance(value, bpy.types.NodeSocket):
                self.tree.links.new(value, slot)
            elif value is not None:
                slot.default_value = value
        return node

    def math(self, operation, *inputs):
        return self.add("ShaderNodeMath", *inputs, operation=operation).outputs[0]

    def vector(self, operation, *inputs):
        node = self.add("ShaderNodeVectorMath", *inputs, operation=operation)
        return node.outputs["Value" if operation == "DOT_PRODUCT" else "Vector"]


def shade_group(prefix):
    tree = bpy.data.node_groups.new(prefix + " Shade", "ShaderNodeTree")
    for name, default in (("Steps", 8), ("Base", 1), ("Gain", 2), ("Across", 0), ("Dither", 0.5)):
        tree.interface.new_socket(name, in_out="INPUT", socket_type="NodeSocketFloat").default_value = default
    tree.interface.new_socket("Light", in_out="INPUT", socket_type="NodeSocketVector")
    tree.interface.new_socket("Level", in_out="OUTPUT", socket_type="NodeSocketFloat")
    n = Nodes(tree)
    inputs = n.add("NodeGroupInput").outputs
    geometry = n.add("ShaderNodeNewGeometry").outputs

    def to_camera(vector, kind):
        return n.add("ShaderNodeVectorTransform", vector, vector_type=kind,
                     convert_from="WORLD", convert_to="CAMERA").outputs[0]

    # The light stays where it is on screen whichever way a vehicle turns, as
    # in the sprites. Camera space here has z pointing away.
    light = n.vector("NORMALIZE", n.vector("MULTIPLY", inputs["Light"], (1, 1, -1)))
    lit = n.math("MAXIMUM", n.vector("DOT_PRODUCT", to_camera(geometry["Normal"], "NORMAL"), light), 0)
    centre = n.add("ShaderNodeObjectInfo").outputs["Location"]
    offset = to_camera(n.vector("SUBTRACT", geometry["Position"], centre), "VECTOR")
    across = n.math("DIVIDE", n.add("ShaderNodeSeparateXYZ", offset).outputs[0], 27)
    # One dither value a sprite pixel: a third checkerboard, the rest noise.
    place = to_camera(geometry["Position"], "POINT")
    cell = n.vector("FLOOR", n.vector("MULTIPLY", place, (1, 1, 0)))
    split = n.add("ShaderNodeSeparateXYZ", cell).outputs
    checker = n.math("FLOORED_MODULO", n.math("ADD", split[0], split[1]), 2)
    noise = n.add("ShaderNodeTexWhiteNoise", cell, noise_dimensions="3D").outputs["Value"]
    dither = n.math("SUBTRACT", n.math("MULTIPLY_ADD", checker, 0.3, n.math("MULTIPLY", noise, 0.7)), 0.5)

    step = n.math("MULTIPLY_ADD", lit, inputs["Gain"], inputs["Base"])
    step = n.math("MULTIPLY_ADD", across, inputs["Across"], step)
    step = n.math("MULTIPLY_ADD", dither, inputs["Dither"], step)
    n.add("NodeGroupOutput", n.math("DIVIDE", step, inputs["Steps"]))
    return tree


def ramp_group(name, ramp):
    """A ramp as a group, so changing it once recolours all that use it."""
    tree = bpy.data.node_groups.new(name, "ShaderNodeTree")
    tree.interface.new_socket("Level", in_out="INPUT", socket_type="NodeSocketFloat")
    tree.interface.new_socket("Color", in_out="OUTPUT", socket_type="NodeSocketColor")
    n = Nodes(tree)
    node = n.add("ShaderNodeValToRGB", n.add("NodeGroupInput").outputs[0])
    node.color_ramp.interpolation = "CONSTANT"
    elements = node.color_ramp.elements
    elements.remove(elements[1])
    for i, index in enumerate(ramp):
        element = elements[0] if i == 0 else elements.new(i / len(ramp))
        element.position, element.color = i / len(ramp), linear(index)
    n.add("NodeGroupOutput", node.outputs["Color"])
    return tree


def make_materials(prefix, materials, light):
    """`materials`, by name: (ramp, step facing away from the light, steps
    gained facing it, steps gained from the left end to the right, dither in
    steps). `light` points towards the light: right, up, towards the viewer."""
    shade, ramps, made = shade_group(prefix), {}, {}
    for name, (ramp, *numbers) in materials.items():
        steps = RAMPS[ramp]
        if ramp not in ramps:
            ramps[ramp] = ramp_group(f"{prefix} {ramp}", steps)
        material = bpy.data.materials.new(f"{prefix} {name}")
        material.use_nodes = True
        material.use_backface_culling = True
        tree = material.node_tree
        tree.nodes.clear()
        n = Nodes(tree)
        level = n.add("ShaderNodeGroup", node_tree=shade)
        for slot, value in zip(level.inputs, [len(steps), *numbers, light]):
            slot.default_value = value
        colour = n.add("ShaderNodeGroup", node_tree=ramps[ramp])
        tree.links.new(level.outputs[0], colour.inputs[0])
        n.add("ShaderNodeOutputMaterial", n.add("ShaderNodeEmission", colour.outputs[0]).outputs[0])
        material.diffuse_color = linear(steps[len(steps) // 2])
        made[name] = material
    return made


def pixel_group(prefix):
    tree = bpy.data.node_groups.new(prefix + " Pixels", "CompositorNodeTree")
    tree.interface.new_socket("Image", in_out="INPUT", socket_type="NodeSocketColor")
    tree.interface.new_socket("Pixel Size", in_out="INPUT", socket_type="NodeSocketFloat").default_value = PIXEL_SIZE
    tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    n = Nodes(tree)
    inputs = n.add("NodeGroupInput").outputs
    size = n.add("ShaderNodeCombineXYZ", inputs[1], inputs[1], 1.0).outputs[0]
    pixel = n.add("CompositorNodeImageCoordinates", inputs[0]).outputs["Pixel"]
    whole = n.add("CompositorNodeImageInfo", inputs[0]).outputs["Dimensions"]
    block = n.vector("FLOOR", n.vector("DIVIDE", pixel, size))
    middle = n.vector("MULTIPLY", n.vector("ADD", block, (0.5, 0.5, 0)), size)
    # Off the exact middle: that is a corner of four samples when the size is even.
    uv = n.vector("DIVIDE", n.vector("ADD", middle, (0.25, 0.25, 0)), whole)
    # Map UV multiplies the result by the third component, as alpha.
    uv = n.vector("ADD", uv, (0, 0, 1))
    sample = n.add("CompositorNodeMapUV", inputs[0], uv)
    sample.inputs["Interpolation"].default_value = "Nearest"
    n.add("NodeGroupOutput", sample.outputs[0])
    return tree


class Model:
    """Faces with a material each; x forward, y to the left, z up."""

    def __init__(self):
        self.vertices, self.faces, self.names = [], [], []

    def face(self, material, *points):
        """A face, convex (the page's renderer needs that), anticlockwise from outside."""
        first = len(self.vertices)
        self.vertices += points
        self.faces.append(range(first, first + len(points)))
        self.names.append(material)

    def box(self, material, x0, x1, y0, y1, z0, z1, top=None):
        """A box without its underside."""
        a, b, c, d = (x0, y0), (x1, y0), (x1, y1), (x0, y1)
        for p, q in ((a, b), (b, c), (c, d), (d, a)):
            self.face(material, (*p, z0), (*q, z0), (*q, z1), (*p, z1))
        self.face(top or material, *((*p, z1) for p in (a, b, c, d)))

    def prism(self, material, a, b, ends=(True, True)):
        """What lies between outlines `a` and `b`, of as many corners in the same
        order, with an end at each where `ends` says so. Convex."""
        corners = [Vector(p) for p in (*a, *b)]
        middle = sum(corners, Vector()) / len(corners)
        faces = [(a[i - 1], a[i], b[i], b[i - 1]) for i in range(len(a))]
        faces += [outline for outline, end in ((a, ends[0]), (b, ends[1])) if end]
        for points in faces:
            p = [Vector(q) for q in points]
            normal = sum(((p[i - 1] - p[0]).cross(p[i] - p[0]) for i in range(2, len(p))), Vector())
            if normal.length < 1e-6:
                continue
            outward = normal.dot(sum(p, Vector()) / len(p) - middle) > 0
            self.face(material, *(points if outward else reversed(points)))

    def quad(self, material, a, b, c, d):
        """A face of four corners, as two triangles where they are not in a plane."""
        p, q, r, s = map(Vector, (a, b, c, d))
        normal = (q - p).cross(r - p)
        if normal.length > 1e-6 and abs(normal.normalized().dot(s - p)) < 0.02:
            self.face(material, a, b, c, d)
            return
        for points in ((a, b, c), (a, c, d)):
            u, v, w = map(Vector, points)
            if (v - u).cross(w - u).length > 1e-6:
                self.face(material, *points)

    def post(self, material, x, y, z0, z1, radius, sides=6, top=None):
        """Upright, round; its top in `top` if given. No underside."""
        ring = [(x + radius * cos(a), y + radius * sin(a)) for a in (2 * pi * (i + 0.5) / sides for i in range(sides))]
        for i, (px, py) in enumerate(ring):
            qx, qy = ring[(i + 1) % sides]
            self.face(material, (px, py, z0), (qx, qy, z0), (qx, qy, z1), (px, py, z1))
        self.face(top or material, *((px, py, z1) for px, py in ring))

    def tube(self, sections, sides, material, caps=(None, None), y=0):
        """A round body along x through `sections`, (x, z, radius) from back to
        front. material(section, side) names each face's; side 0 looks to +y, and
        a quarter of `sides` on, up. `caps`: the back's and the front's."""
        half = pi / sides
        rings = [[(x, y + r / cos(half) * cos((2 * i - 1) * half), z + r / cos(half) * sin((2 * i - 1) * half))
                  for i in range(sides)] for x, z, r in sections]
        for k, (a, b) in enumerate(zip(rings, rings[1:])):
            for i in range(sides):
                j = (i + 1) % sides
                self.face(material(k, i), a[i], a[j], b[j], b[i])
        if caps[0]:
            self.face(caps[0], *reversed(rings[0]))
        if caps[1]:
            self.face(caps[1], *rings[-1])

    def mesh(self, name, prefix, materials, smooth=()):
        """Its mesh, the faces of the materials `smooth` shaded as one round
        surface where they meet at less than SMOOTH_ANGLE."""
        mesh = bpy.data.meshes.new(f"{prefix} {name}")
        used = sorted(set(self.names))
        mesh.from_pydata(self.vertices, [], [tuple(f) for f in self.faces])
        for material in used:
            mesh.materials.append(materials[material])
        for polygon, material in zip(mesh.polygons, self.names):
            polygon.material_index = used.index(material)
            polygon.use_smooth = material in smooth
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.001)
        bm.to_mesh(mesh)
        bm.free()
        mesh.validate()
        if smooth:
            mesh.set_sharp_from_angle(angle=SMOOTH_ANGLE)
        return mesh


def make_scene(name, width, height, pixels, transparent):
    scene = bpy.data.scenes.new(name)
    render = scene.render
    render.engine = "BLENDER_EEVEE"
    render.resolution_x, render.resolution_y = width * PIXEL_SIZE, height * PIXEL_SIZE
    render.resolution_percentage = 100
    render.film_transparent = transparent
    # One sample in the middle of each pixel: no antialiasing, so no colour
    # between two palette entries.
    render.filter_size = 0
    render.dither_intensity = 0
    scene.eevee.taa_render_samples = 1
    scene.eevee.taa_samples = 1
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    camera = bpy.data.cameras.new(name + " Camera")
    camera.type, camera.ortho_scale = "ORTHO", max(width, height)
    camera.clip_end = 2000
    eye = bpy.data.objects.new(name + " Camera", camera)
    eye.rotation_euler = (pi / 2 - ELEVATION, 0, 0)
    eye.location = Euler(eye.rotation_euler).to_matrix() @ Vector((0, 0, 600))
    scene.collection.objects.link(eye)
    scene.camera = eye
    tree = bpy.data.node_groups.new(name + " Compositor", "CompositorNodeTree")
    tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    n = Nodes(tree)
    layers = n.add("CompositorNodeRLayers", scene=scene)
    n.add("NodeGroupOutput", n.add("CompositorNodeGroup", layers.outputs["Image"], node_tree=pixels).outputs[0])
    scene.compositing_node_group = tree
    render.use_compositing = True
    return scene


def place(scene, name, mesh, location, turn=0, scale=(1, 1, 1)):
    item = bpy.data.objects.new(name, mesh)
    item.location, item.rotation_euler, item.scale = location, (0, 0, radians(turn)), scale
    scene.collection.objects.link(item)
    return item


def snap(item, turn):
    """Move an item by less than a pixel, so its middle and its lowest point lie
    on edges between pixels: a line one pixel wide then draws unbroken."""
    shape = item.rotation_euler.to_matrix() @ Matrix.Diagonal(item.scale)
    spot = turn.transposed() @ item.location
    low = spot.y + min((turn.transposed() @ shape @ v.co).y for v in item.data.vertices)
    item.location = turn @ (spot + Vector((round(spot.x) - spot.x, round(low) - low, 0)))


def make_sheet(name, atlas, cell, meshes, views, pixels):
    """The models laid out as in the page's `atlas`: a row of cells, `cell` in
    size, for each of `meshes`, a column for each of `views`, (turn, scale),
    with its lowest point and its middle where the atlas has them."""
    width, height, rows, _ = read_png(SPRITES / atlas)
    height = cell[1] * len(meshes)
    scene = make_scene(name, width, height, pixels, True)
    turn = Euler((pi / 2 - ELEVATION, 0, 0)).to_matrix()
    for row, (vehicle, mesh) in enumerate(meshes.items()):
        for column, (angle, scale) in enumerate(views):
            left, top = column * cell[0], row * cell[1]
            drawn = [(x, y) for y in range(cell[1]) for x in range(cell[0]) if rows[top + y][left + x]]
            middle = left + (min(x for x, _ in drawn) + max(x for x, _ in drawn) + 1) / 2
            bottom = top + max(y for _, y in drawn) + 1
            shape = Matrix.Rotation(radians(angle), 3, "Z") @ Matrix.Diagonal(scale)
            seen = [turn.transposed() @ shape @ v.co for v in mesh.vertices]
            across = (min(p.x for p in seen) + max(p.x for p in seen)) / 2
            spot = turn @ Vector((middle - width / 2 - across, height / 2 - bottom - min(p.y for p in seen), 0))
            place(scene, f"{name} {vehicle} {column}", mesh, spot, angle, scale)
    return scene


def triangles(meshes):
    return {name: sum(len(p.vertices) - 2 for p in mesh.polygons) for name, mesh in meshes.items()}


HEADER = """/*
 * Generated by export() in models/%s: low-poly models of the
 * %s, after OpenGFX's sprites, for the map (vehicles/poses.js) and
 * the vehicle window (page/vehiclewindow.js).
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* light: towards the light: right, up, and towards the viewer.
 * middle: how high the models' middle is, about which they turn.
 * materials: [palette ramp from dark to light, step facing away from the light,
 *   steps gained facing it, steps gained from the left end to the right, dither
 *   in steps].
 * names: the materials' names, for those that do something: windows light up at
 *   night, and rotors turn.
 * models: per vehicle type, its faces: [material, x, y, z, x, y, z, ...], convex,
 *   anticlockwise from outside, in sprite pixels, x forward and z up. */
"""


def write_models(file, constant, script, what, light, middle, materials, models, types=None, header=HEADER, smooth=()):
    """Write the page's copy of `models`, a list, as assets/js/<file>, with the
    names `types` of the models if given, and the materials `smooth` (Model.mesh())."""
    def line(value):
        return json.dumps(value, separators=(",", ":"))

    names, out = list(materials), [header % (script, what), f"export const {constant} = {{\n"]
    out.append(f"  light: {line(light)},\n  middle: {middle},\n  materials: [\n")
    for ramp, *numbers in materials.values():
        out.append(f"    {line([[list(PALETTE[i][:3]) for i in RAMPS[ramp]], *numbers])},\n")
    out.append(f"  ],\n  names: {line(names)},\n")
    if smooth:
        out.append(f"  smooth: {line([names.index(name) for name in smooth])},\n")
    if types:
        out.append(f"  types: {line(types)},\n")
    out.append("  models: [\n")
    for m in models:
        out.append("    [\n")
        for material, face in zip(m.names, m.faces):
            out.append(f"      {line([names.index(material), *(round(c, 2) for i in face for c in m.vertices[i])])},\n")
        out.append("    ],\n")
    out.append("  ],\n};\n")
    path = ROOT / "assets/js" / file
    path.write_text("".join(out))
    return path.stat().st_size
