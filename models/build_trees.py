"""Build low-poly models of the forests' trees in Blender, after OpenGFX's
sprites of them in assets/images/opengfx/trees.png, with the look of
openttd_look.py.

A tree is its wood, the trunk and branches; its crown, a few rough blobs; and
a dark one inside each where it is dense. The page's leaf shader draws the
leaves on the blobs (assets/js/render/leaves.js). It has one grown tree of each
kind and makes the other stages of growth from it (assets/js/render/trees.js):
smaller, then with fewer leaves, and bare.

build() makes the scene "Trees Wood", each kind once, grown. export() writes
the trees for the page. Run inside Blender 5.x, or on their own:

    Blender --background --factory-startup --python models/build_trees.py
"""
import json
import sys
from math import cos, pi, radians, sin, sqrt
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mathutils import Vector  # noqa: E402
from openttd_look import (PALETTE, RAMPS, ROOT, Model, clean, make_materials, make_scene, pixel_group, place, triangles)  # noqa: E402

PREFIX = "Trees"
LIGHT = (0.45, 0.7, 0.55)
SIDES = 10  # of what is round in a crown, as in assets/js/render/trees.js
UP = 1 / cos(radians(30))  # sprite pixels of height to one on screen

# Dark to light, as measured in the sprites.
RAMPS.update({
    "Leaf bright": [0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56],
    "Leaf deep": [0x50, 0x51, 0x52, 0x53, 0x54, 0x55],
    "Leaf pine": [0x60, 0x59, 0x60, 0x61, 0x5A, 0x62, 0x63, 0x5C],
    "Leaf olive": [0x18, 0x51, 0x59, 0x19, 0x52, 0x5A, 0x53],
    "Leaf grey": [0x59, 0x60, 0x5A, 0x62, 0x5B, 0x5C, 0x5D],
    "Leaf copper": [0x69, 0x69, 0x70, 0x71, 0x22, 0x72, 0x73],
    "Leaf blue": [0x60, 0x61, 0x62, 0x63, 0x64],
    "Leaf brown": [0x18, 0x19, 0x59, 0x1A, 0x22, 0x1B],
    "Berry": [0xB3, 0xB3, 0xB3, 0xB4, 0xB4, 0xB5, 0xB5],
    "Bark grey": [0x88, 0x58, 0x6A, 0x20, 0x21],
    "Bark white": [0x10, 0x11, 0x15, 0x0A, 0x0D],
    "Bark red": [0x46, 0x68, 0x69, 0x70, 0x71, 0x72],
    "Bark brown": [0x68, 0x69, 0x70, 0x71, 0x6B],
})
LEAVES = ("bright", "deep", "pine", "olive", "grey", "copper", "blue", "brown")
MATERIALS = {
    **{f"Leaf {name}": (f"Leaf {name}", 1.3, len(RAMPS[f"Leaf {name}"]) - 0.7, 0.0, 1.5) for name in LEAVES},
    **{f"Shade {name}": (f"Leaf {name}", 0.4, 1.8, 0.0, 1.2) for name in LEAVES},
    "Berry": ("Berry", 0.6, 2.2, 0.0, 0.0),
    **{f"Bark {name}": (f"Bark {name}", 0.6, 4.6, 0.0, 1.0) for name in ("grey", "white", "red", "brown")},
}


class Tree(Model):
    """A grown tree, in sprite pixels from its foot, heights as on screen
    until finish(). `leaf` and `bark` name its colours; its clumps of leaves
    are `size` pixels wide and grow on the share `cover` of the crown, a share
    of them of each of the materials `mixed`."""

    def __init__(self, leaf, bark, size=2.6, cover=0.86, mixed=()):
        super().__init__()
        self.rounds = []  # what round() made, for the page
        self.leaf, self.bark, self.size, self.cover, self.mixed = leaf, f"Bark {bark}", size, cover, mixed

    def limb(self, a, b, r0, r1, sides=3):
        """A branch or trunk from a to b, as thick as r0 and r1."""
        a, b = Vector(a), Vector(b)
        along = (b - a).normalized()
        u = along.cross(Vector((0, 1, 0.1))).normalized()
        v = along.cross(u)
        rings = [[p + (u * cos(t) + v * sin(t)) * r for t in (2 * pi * i / sides for i in range(sides))] for p, r in ((a, r0), (b, r1))]
        self.prism(self.bark, *[[tuple(p) for p in ring] for ring in rings], ends=(False, True))

    def trunk(self, height, radius, lean=0):
        self.limb((0, 0, 0), (0, 0, 3), radius * 1.5, radius, 5)
        self.limb((0, 0, 3), (lean, 0, height), radius, max(radius * 0.4, 0.5), 5)

    def round(self, material, profile, x=0, y=0):
        """Upright and round, as wide as `profile` says: (height, radius) from the bottom up."""
        self.rounds.append((material, x, y, profile))
        rings = [[(x + r * cos(t), y + r * sin(t), z) for t in (2 * pi * i / SIDES for i in range(SIDES))] for z, r in profile]
        for a, b in zip(rings, rings[1:]):
            for i in range(SIDES):
                k = (i + 1) % SIDES
                self.face(material, a[i], a[k], b[k], b[i])
        self.face(material, *reversed(rings[0]))
        self.face(material, *rings[-1])

    def blob(self, x, y, z, across, high, shade=0.7, limb=True, start=0.45):
        """A round part of the crown, `across` and `high` from its middle, on a
        branch from `start` of the way up to it."""
        if limb:
            self.limb((0, 0, z * start), (x * 0.9, y * 0.9, z), 1.0, 0.5)
        for material, size in ((f"Leaf {self.leaf}", 1.08), (f"Shade {self.leaf}", shade)):
            if size:
                self.round(material, [(z + h * high * size, sqrt(1 - h * h) * across * size) for h in (-0.96, -0.6, 0.1, 0.7, 0.96)], x, y)

    def cone(self, profile, shade=0.66, tiers=0, branches=9):
        """A crown round the trunk, as `profile` for round(), in and out again
        `tiers` times."""
        low, top = profile[0][0], profile[-1][0]

        def wide(z):
            for (z0, r0), (z1, r1) in zip(profile, profile[1:]):
                if z <= z1:
                    return r0 + (r1 - r0) * (z - z0) / (z1 - z0)
            return profile[-1][1]
        outline = profile
        if tiers:
            step = (top - low) / tiers
            outline = [p for i in range(tiers) for z in (low + i * step,) for p in ((z, wide(z) * 1.08), (z + step * 0.92, wide(z + step * 0.92) * 0.72))]
        self.round(f"Leaf {self.leaf}", outline)
        if shade:
            self.round(f"Shade {self.leaf}", [(z + (1 if i == 0 else 0), max(r * shade, 0.2)) for i, (z, r) in enumerate(profile)])
        for i in range(branches):
            z = low + (top - low) * (0.05 + 0.8 * i / branches)
            turn, long = i * 2.39996, wide(z) * 0.8
            self.limb((0, 0, z), (long * cos(turn), long * sin(turn), z + long * 0.25), 0.8, 0.45)

    def finish(self):
        self.vertices = [(x, y, z * UP) for x, y, z in self.vertices]
        return self


def ring(tree, n, far, z, across, high, first=0.0, **more):
    """`n` blobs round the trunk, higher and lower by turns."""
    for i in range(n):
        turn = first + 2 * pi * i / n
        tree.blob(far * cos(turn), far * sin(turn), z + (1.8 if i % 2 else -1.8), across, high, **more)


def birch():
    t = Tree("bright", "white", 1.6, 0.62)
    t.trunk(38, 1.2)
    t.cone([(9, 10), (13, 13), (22, 12), (32, 9), (42, 1.5)], 0, 4, 16)
    return t


def oak():
    t = Tree("deep", "grey", 2.0, 0.74)
    t.trunk(20, 2.5)
    ring(t, 6, 13, 18, 7.5, 6)
    t.blob(0, 0, 24, 10, 8.5)
    return t


def scots_pine():
    t = Tree("pine", "grey", 1.8, 0.88)
    t.trunk(44, 1.7, 1)
    t.blob(1, 0, 44, 13, 5.6, start=0.8)
    t.blob(-4, 3, 33, 12, 4.8, start=0.8)
    t.blob(8, -5, 32, 8, 4, start=0.8)
    t.blob(-10, -3, 22, 7.5, 4, start=0.8)
    t.limb((0, 0, 19), (8, 4, 21), 0.8, 0.5)
    return t


def spruce():
    t = Tree("deep", "grey", 1.6, 0.88, [("Leaf grey", 0.25)])
    t.trunk(34, 1.8)
    t.cone([(5, 13), (8, 12), (22, 7), (38.5, 0.6)], tiers=5)
    return t


def ash():
    t = Tree("bright", "grey", 1.8, 0.7, [("Leaf grey", 0.12)])
    t.trunk(24, 2.2)
    ring(t, 6, 14.5, 18, 7.5, 6.5, 0.4)
    t.blob(-8, 2, 31, 7, 6.5)
    t.blob(4, -1, 26, 10, 8)
    return t


def cedar():
    t = Tree("deep", "grey", 1.8, 0.9, [("Leaf pine", 0.3)])
    t.trunk(55, 2.2)
    for x, y, z, across, high in ((-4, 2, 17, 13, 3.6), (6, -3, 14, 10, 3.4), (-3, -3, 31, 14, 3.4), (6, 3, 30, 11, 3.2),
                                (3, 1, 44, 13, 3.4), (-7, -2, 43, 8, 3), (0, 0, 55, 6.5, 3)):
        t.blob(x, y, z, across, high, start=0.9)
    return t


def elm():
    t = Tree("olive", "brown", 1.8, 0.78)
    t.trunk(18, 2.1)
    for x, y, z, across, high in ((-14, 1, 25, 5.5, 5), (-7, -3, 19, 7, 6), (9, 0, 33, 8.5, 7), (10, 3, 21, 6, 6),
                                         (0, 1, 28, 7.5, 6.5), (1, -4, 11, 7, 4), (-2, 7, 20, 6, 6)):
        t.blob(x, y, z, across, high, start=0.35)
    return t


def hornbeam(leaf="grey"):
    t = Tree(leaf, "grey", 1.6, 0.86, [("Leaf grey" if leaf == "bright" else "Leaf olive", 0.2)])
    t.trunk(38, 2)
    t.cone([(6, 10), (9, 13), (18, 12), (30, 7.5), (40, 5), (45, 1)], tiers=3)
    return t


def copper_beech():
    t = Tree("copper", "grey", 1.6, 0.86, [("Berry", 0.12)])
    t.trunk(22, 1.8)
    t.blob(0, 0, 20.5, 12, 13.5, limb=False)
    for i in range(7):
        t.limb((0, 0, 8 + i * 2), (8 * cos(i * 2.4), 8 * sin(i * 2.4), 15 + i * 2.4), 0.8, 0.45)
    return t


def redwood():
    t = Tree("pine", "red", 1.5, 0.55, [("Leaf olive", 0.15)])
    t.trunk(57, 1.9)
    t.cone([(11, 6), (15, 9), (28, 9.5), (46, 7), (59, 1)], 0, 7, branches=16)
    return t


def cypress():
    t = Tree("olive", "brown", 1.5, 0.94, [("Leaf grey", 0.35)])
    t.trunk(42, 1.8)
    t.cone([(3.5, 8), (7, 10.5), (20, 10.5), (34, 6.5), (48.5, 0.6)], 0.8)
    return t


def fir():
    t = Tree("blue", "grey", 1.6, 0.72)
    t.trunk(56, 1.7)
    t.cone([(17, 3), (22, 5), (30, 6.2), (46, 5), (58.5, 1)], 0.45, tiers=5, branches=14)
    t.blob(-4, 2, 15, 3, 1.5, 0, start=0.9)
    return t


def alder():
    t = Tree("blue", "brown", 1.9, 0.88, [("Leaf grey", 0.18), ("Leaf brown", 0.07)])
    t.trunk(32, 2)
    ring(t, 5, 8.5, 10, 7.5, 5, 0.3)
    ring(t, 3, 5, 21, 8, 6, 1.1)
    t.blob(-1, 0, 32, 8.5, 7.5)
    return t


def maple():
    t = Tree("grey", "red", 1.6, 0.76, [("Leaf deep", 0.25), ("Leaf copper", 0.12)])
    t.trunk(18, 2.3)
    ring(t, 5, 10.5, 17, 6, 6, 0.2)
    t.blob(0, 0, 25, 8.5, 7)
    return t


def holly():
    t = Tree("deep", "grey", 1.6, 0.88, [("Berry", 0.08), ("Leaf bright", 0.25)])
    t.trunk(26, 2)
    t.blob(0, 0, 13.5, 12, 8)
    t.blob(-0.5, 0, 28, 10.5, 8.5)
    return t


def willow():
    t = Tree("blue", "red", 2.0, 0.86)
    t.trunk(28, 2.4)
    ring(t, 5, 12, 12, 5.6, 6, 0.7, start=0.7)
    t.blob(0, 0, 25, 10.5, 11.5)
    for x, y, z in ((-12, 2, 38), (10, 1, 38), (0, -9, 34), (13, 5, 24), (-14, -3, 25)):
        t.blob(x, y, z, 5, 5.5)
    return t


# By row of trees.png: the maker, and per stage of growth its width and height
# as shares of the grown one's, measured in the sprites, then the shares of its
# leaves it has, and of those that are brown.
YOUNG = (0.5, 0.68, 0.84, 1)
SPARSE, BARE = ((1, 1, 0.7, 0), (1, 1, 0.5, 0.3), (1, 0.97, 0, 0)), ((1, 1, 0.75, 0.15), (1, 1, 0.55, 0.3), (1, 1, 0.3, 0.8))
BROWNED = ((1, 1, 1, 0.55), (1, 1, 0.8, 0.8), (1, 1, 0.7, 1))
KINDS = {
    0: ("Birch", birch, (0.5, 0.74, 0.88, 1), SPARSE),
    1: ("Oak", oak, (0.45, 0.66, 0.88, 1), ((1, 1, 1, 0), (1, 1, 0.9, 0.9), (1, 1, 0.8, 1))),
    2: ("Scots Pine", scots_pine, (0.5, 0.7, 0.85, 1), ((1, 1, 1, 0.55), (1, 1, 0.65, 0.8), (1, 1, 0, 0))),
    3: ("Spruce", spruce, (0.62, 0.77, 0.9, 1), BROWNED),
    4: ("Ash", ash, (0.6, 0.83, 1, 1), ((1, 1, 0.8, 0.35), (1, 1, 0.65, 0.5), (1, 0.93, 0, 0))),
    5: ("Cedar", cedar, (0.45, 0.68, 0.83, 1), ((1, 1, 0.65, 0.4), (1, 1, 0.4, 0.6), (1, 1, 0.28, 0.8))),
    6: ("Elm", elm, (0.56, 0.72, 0.86, 1), SPARSE),
    7: ("Hornbeam", hornbeam, (0.57, 0.7, 0.85, 1), SPARSE),
    8: ("Copper Beech", copper_beech, (0.6, 0.73, 0.87, 1), BARE),
    9: ("Redwood", redwood, (0.48, 0.68, 0.82, 1), ((1, 1, 1, 0), (1, 1, 0.9, 0.1), (1, 1, 0.6, 0.6))),
    12: ("Cypress", cypress, (0.48, 0.62, 0.82, 1), ((1, 1, 1, 0.3), (1, 1, 1, 0.7), (1, 1, 0.95, 1))),
    13: ("Fir", fir, (0.48, 0.67, 0.85, 1), ((1, 1, 0.9, 0), (1, 1, 0.75, 0.2), (1, 1, 0.55, 0.8))),
    14: ("Alder", alder, (0.4, 0.67, 0.9, 1), SPARSE),
    15: ("Maple", maple, (0.52, 0.73, 0.88, 1), SPARSE),
    16: ("Holly", holly, (0.73, 0.81, 0.95, 1), SPARSE),
    17: ("Lime", lambda: hornbeam("bright"), (0.57, 0.7, 0.85, 1), SPARSE),
    18: ("Willow", willow, (0.42, 0.55, 0.8, 1), SPARSE),
}


def stages(heights, old):
    return [[across, high, 1, 0] for high, across in zip(heights, YOUNG)] + [list(s) for s in old]


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    scene, meshes = make_scene(PREFIX + " Wood", 330, 220, pixels, False), {}
    for i, (name, make, _, _) in enumerate(KINDS.values()):
        meshes[name] = make().finish().mesh(name, PREFIX, materials)
        place(scene, f"{PREFIX} {name}", meshes[name], (-135 + i % 6 * 54, 90 - i // 6 * 140, 0))
    return scene, triangles(meshes)


HEADER = """/*
 * Generated by export() in models/build_trees.py: low-poly models of the
 * forests' trees, after OpenGFX's sprites, for the map (trees.js) and the
 * window that shows them whole (page/vehiclewindow.js).
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* light, materials and names: as in vehicles/roadmodels.js.
 * trees: by row of the tree atlas, a grown tree of each kind, in sprite pixels
 *   from its foot, x to the right, y away from the viewer and z up, as
 *   name, what it is;
 *   faces, its wood: [material, x, y, z, ...];
 *   rounds, its crown and the shade in it, upright and round: [material, x, y,
 *   then the height and radius of each ring from the bottom up];
 *   leaves: how wide its clumps are, the share of the crown they grow on, and
 *   the materials some are of, [material, share];
 *   stages, per stage of growth its width and height as shares of the grown
 *   one's, the share of the leaves it has, and of those the share gone brown. */
export const TREE_MODELS = {
"""


def export():
    def line(value):
        return json.dumps(value, separators=(",", ":"))

    def short(v):
        v = round(v, 2)
        return int(v) if v == int(v) else v

    names, out = list(MATERIALS), [HEADER, f"  light: {line(LIGHT)},\n  materials: [\n"]
    for ramp, *numbers in MATERIALS.values():
        out.append(f"    {line([[list(PALETTE[i][:3]) for i in RAMPS[ramp]], *numbers])},\n")
    out.append(f"  ],\n  names: {line(names)},\n  trees: {{\n")
    for row, (name, make, heights, old) in KINDS.items():
        tree = make().finish()
        faces = [[names.index(m), *(short(c) for i in face for c in tree.vertices[i])] for m, face in zip(tree.names, tree.faces) if m.startswith("Bark")]
        rounds = [[names.index(m), short(x), short(y), *(short(v) for z, r in profile for v in (z * UP, r))] for m, x, y, profile in tree.rounds]
        leaves = [tree.size, tree.cover, [[names.index(m), share] for m, share in tree.mixed]]
        out.append(f"    {row}: {{\n      name: {line(name)},\n      stages: {line(stages(heights, old))},\n")
        out.append(f"      faces: {line(faces)},\n      rounds: {line(rounds)},\n      leaves: {line(leaves)},\n    }},\n")
    out.append("  },\n};\n")
    path = ROOT / "assets/js/render/treemodels.js"
    path.write_text("".join(out))
    return path.stat().st_size


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    wood, counts = build()
    wood.render.filepath = str(here / "trees.png")
    bpy.ops.render.render(write_still=True, scene=wood.name)
    for other in [s for s in bpy.data.scenes if s != wood]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "trees.blend"), compress=True)
    print("triangles", sum(counts.values()), counts, "bytes", export())
