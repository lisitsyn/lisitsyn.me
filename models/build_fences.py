"""Build low-poly models of what stands round the farm fields in Blender: the
hedges, the rails and the stone wall, their gates, and a bale of straw,
and of what stands round the towns' gardens, after OpenGFX's sprites, with the look of
openttd_look.py. Each fence is one level tile's edge long, and joins on to the next.

build() makes the scene "Fences Field", one of each. export() writes the
models for the page. Run on its own:

    Blender --background --factory-startup --python models/build_fences.py
"""
import sys
from math import cos, pi, sin, sqrt
from pathlib import Path
from random import Random

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (HEADER, Model, clean, make_materials, make_scene, pixel_group, place, triangles,  # noqa: E402
                          write_models)

PREFIX = "Fences"
LIGHT = (-0.45, 0.55, 0.7)
LONG = 32 * sqrt(2)  # a tile's edge
OVER = 1.2           # past each end, to close the corners
GATE = 8             # half a gateway
VARIANTS = 2         # as FENCE_VARIANTS in assets/js/world/fields.js

# The page draws the leaves and the stones (assets/js/render/fences.js).
MATERIALS = {
    "Leaves": ("Hedge", 1.5, 3.6, 0.0, 0.8),
    "Inside": ("Hedge", 0.0, 1.6, 0.0, 0.6),
    "Dry": ("Deck", 0.8, 2.6, 0.0, 0.6),
    "Blossom": ("White", 1.0, 4.0, 0.0, 0.6),
    "Rail": ("Brown", 1.6, 3.8, 0.0, 0.5),
    "Post Top": ("Straw", 1.5, 3.6, 0.0, 0.3),
    "Gate": ("Timber", 1.6, 3.2, 0.0, 0.3),
    "Straw": ("Bale", 1.2, 4.6, 0.0, 0.5),
    "Bale End": ("Bale", 1.8, 3.4, 0.0, 0.5),
    "Bale Core": ("Bale", 0.4, 2.8, 0.0, 0.5),
    "Wall": ("Rock", 2.4, 5.8, 0.0, 0.8),
    "Bricks": ("Brick", 2.2, 3.2, 0.0, 0.6),
    "Coping": ("Ash", 2.2, 2.6, 0.0, 0.4),
    "Picket": ("White", 0.0, 2.6, 0.0, 0.6),
}


class Fence(Model):
    def row(self, material, sections):
        """A hedge through `sections`, (x, half its width, height)."""
        def outline(x, w, h):
            return [(x, -w * 0.9, 0), (x, -w, h * 0.55), (x, -w * 0.6, h), (x, w * 0.6, h), (x, w, h * 0.55), (x, w * 0.9, 0)]
        rings = [outline(*s) for s in sections]
        for a, b in zip(rings, rings[1:]):
            for i in range(5):
                self.quad(material, a[i], b[i], b[i + 1], a[i + 1])
        self.face(material, *reversed(rings[0]))
        self.face(material, *rings[-1])
        for face in list(self.faces[-2:]):
            p = [Vector(self.vertices[i]) for i in face]
            end = -1 if p[0].x < sections[1][0] else 1
            if (p[1] - p[0]).cross(p[2] - p[0]).x * end < 0:
                self.faces[self.faces.index(face)] = face[::-1]

    def hedge(self, rnd, x0, x1, wide, high, uneven, steps):
        """Uneven, but at its ends, where the next one joins on."""
        sections = []
        for i in range(steps + 1):
            free = uneven if 0 < i < steps else 0
            sections.append((x0 + (x1 - x0) * i / steps, wide * (1 + free * rnd.uniform(-0.4, 0.5)), high * (1 + free * rnd.uniform(-0.6, 1.0))))
        self.row("Leaves", sections)
        w, h = min(s[1] for s in sections) - 0.7, min(s[2] for s in sections) - 0.7
        self.row("Inside", [(x0 + 0.5, w, h), (x1 - 0.5, w, h)])

    def rails(self, rnd, x0, x1, posts):
        for z in (1.7, 4.0):
            self.box("Rail", x0, x1, -0.35, 0.35, z, z + 1.15)
        for i in range(posts):
            x, h = x0 + (x1 - x0) * (i + 0.5) / posts, 6 + rnd.uniform(-0.3, 0.5)
            self.box("Rail", x - 0.8, x + 0.8, -1, 0.7, 0, h, top="Post Top")

    def gate(self, open_):
        """A gate between its posts, shut, or open, away from the viewer."""
        for x in (-GATE - 0.9, GATE + 0.9):
            self.box("Rail", x - 0.9, x + 0.9, -0.9, 0.9, 0, 7.4, top="Post Top")

        def bar(p, q, z0, z1, w0, w1, thick=0.35):
            """From p to q along the gate, its foot at z0 and w0, its top at z1 and w1."""
            def at(along, side, z):
                return (-GATE + side, along, z) if open_ else (-GATE + along, -side, z)
            self.prism("Gate", [at(p, -thick, z0), at(p, thick, z0), at(p, thick, z1), at(p, -thick, z1)],
                       [at(q, -thick, w0), at(q, thick, w0), at(q, thick, w1), at(q, -thick, w1)])
        for z in (1.0, 3.1, 5.2):
            bar(0, 2 * GATE, z, z + 0.95, z, z + 0.95)
        for x in (0, 2 * GATE - 1):
            bar(x, x + 1, 0.8, 6.4, 0.8, 6.4, 0.45)
        bar(1, 2 * GATE - 1, 1.2, 2.3, 4.9, 6.0, 0.45)

    def bale(self):
        """Lying on its round side, its ends along x."""
        r, half, sides = 4.4, 3.4, 14
        ring = [(r * cos(2 * pi * (i + 0.5) / sides), r + r * sin(2 * pi * (i + 0.5) / sides) - 0.25) for i in range(sides)]
        for (y, z), (v, w) in zip(ring, ring[1:] + ring[:1]):
            self.face("Straw", (half, y, z), (half, v, w), (-half, v, w), (-half, y, z))
        for s in (1, -1):
            # Rings, as it was rolled up.
            for k, (outer, inner) in enumerate(((1, 0.72), (0.72, 0.4), (0.4, 0))):
                def at(p, share):
                    return (s * half, p[0] * share, r - 0.25 + (p[1] - r + 0.25) * share)
                for p, q in zip(ring, ring[1:] + ring[:1]):
                    corners = [at(p, outer), at(q, outer), at(q, inner), at(p, inner)][:4 if inner else 3]
                    self.face("Bale Core" if k == 1 else "Bale End", *(corners if s > 0 else corners[::-1]))

    def wall(self, rnd, a, b):
        self.prism("Wall", *([(x, -1.9, 0), (x, 1.9, 0), (x, 1.4, 4), (x, -1.4, 4)] for x in (a, b)))
        # The stones on top, on edge.
        x = a
        while x < b - 1:
            to = min(x + rnd.uniform(1.9, 3.1), b)
            self.box("Wall", x, to - 0.3, -1.6, 1.6, 4, 5.1 + rnd.uniform(-0.3, 0.8))
            x = to


    def bricks(self, a, b, piers):
        """A garden wall, with a coping and piers."""
        self.box("Bricks", a, b, -0.8, 0.8, 0, 4.6)
        self.box("Coping", a, b, -1.1, 1.1, 4.6, 5.3)
        for i in range(piers + 1):
            x = a + 1.2 + (b - a - 2.4) * i / piers
            self.box("Bricks", x - 1.2, x + 1.2, -1.3, 1.3, 0, 5.6)
            self.box("Coping", x - 1.5, x + 1.5, -1.5, 1.5, 5.6, 6.3)

    def pickets(self, a, b, pales, rnd):
        """A white fence of pointed pales on two rails."""
        for z in (1.3, 3.3):
            self.box("Picket", a, b, -0.55, -0.15, z, z + 0.6)
        for i in range(pales):
            x, h = a + (b - a) * (i + 0.5) / pales, 4.5 + rnd.uniform(-0.15, 0.15)
            corners = [(x - 0.55, 0.3), (x + 0.55, 0.3), (x + 0.55, -0.15), (x - 0.55, -0.15)]
            for (p, q), (r, s) in zip(corners, corners[1:] + corners[:1]):
                self.quad("Picket", (r, s, 0), (p, q, 0), (p, q, h), (r, s, h))
            for s in (0.3, -0.15):
                tip = [(x - 0.55, s, h), (x, s, h + 1), (x + 0.55, s, h)]
                self.face("Picket", *(tip if s > 0 else tip[::-1]))


def fence(kind, variant):
    m, rnd, a, b = Fence(), Random(kind * 10 + variant), -LONG / 2 - OVER, LONG / 2 + OVER
    # The towns' gardens' keep to their own tile.
    c, d = -LONG / 2 + 0.4, LONG / 2 - 0.4
    if kind == 0:
        m.hedge(rnd, a, b, 2.7, 5.6, 0.06, 4)
    elif kind == 1:
        m.hedge(rnd, a, -11, 2.6, 5.4, 0.25, 3)
        m.hedge(rnd, 11, b, 2.6, 5.4, 0.25, 3)
        m.rails(rnd, -12, 12, 2)
    elif kind == 2:
        m.rails(rnd, a, b, 4)
    elif kind == 3:
        m.hedge(rnd, a, b, 2.9, 5.6, 0.32, 7)
    elif kind == 4:
        m.hedge(rnd, a, b, 3.0, 5.6, 0.8, 8)
    elif kind == 5:
        m.wall(rnd, a, b)
    elif kind == 9:
        m.bricks(c, d, 3 + variant)
    elif kind == 10:
        m.hedge(rnd, c, d, 1.7, 4.8, 0.05 + 0.08 * variant, 4)
    elif kind == 11:
        m.pickets(c, d, 15, rnd)
    else:
        # A gate, shut and open, and either side of it hedge, rails or wall.
        for x0, x1 in ((a, -GATE - 1.4), (GATE + 1.4, b)):
            if kind == 6:
                m.hedge(rnd, x0, x1, 2.7, 5.6, 0.2, 3)
            elif kind == 7:
                m.rails(rnd, x0, x1, 1)
            else:
                m.wall(rnd, x0, x1)
        m.gate(variant == 1)
    return m


def bale():
    m = Fence()
    m.bale()
    return m


# In the order of FENCES and GATES in assets/js/world/fields.js, and last
# the towns' (assets/js/world/gardens.js).
KINDS = ["Clipped Hedge", "Hedge and Rails", "Rail Fence", "Hedge", "Hawthorn Hedge", "Dry Stone Wall",
         "Field Gate", "Field Gate", "Field Gate", "Garden Wall", "Garden Hedge", "Picket Fence"]
BALE = "Round Bale"  # after them


def build():
    clean(PREFIX + " ")
    pixels = pixel_group(PREFIX)
    materials = make_materials(PREFIX, {**MATERIALS, "Grass": ("Company Colour", 1.8, 0.0, 0.0, 1.8)}, LIGHT)
    meshes = {f"{name} {k * VARIANTS + v + 1}": fence(k, v).mesh(f"{name} {k * VARIANTS + v + 1}", PREFIX, materials) for k, name in enumerate(KINDS) for v in range(VARIANTS)}
    meshes[BALE] = bale().mesh(BALE, PREFIX, materials, smooth=("Straw",))
    scene = make_scene(PREFIX + " Field", 152, 160, pixels, False)
    ground = Model()
    ground.box("Grass", -200, 200, -200, 200, -2, 0)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0), 45)
    for i, (name, mesh) in enumerate(meshes.items()):
        k, v = divmod(i, VARIANTS)
        place(scene, f"{PREFIX} {name}", mesh, ((k % 3 - 1) * 46 + (v - 0.5) * 8, 104 - (k // 3) * 76 - v * 24, 0), 45)
    return scene, triangles(meshes)


def export():
    models = [fence(k, v) for k in range(len(KINDS)) for v in range(VARIANTS)] + [bale()]
    return write_models("render/fencemodels.js", "FENCE_MODELS", "build_fences.py", "fields' fences", LIGHT, 3, MATERIALS, models,
                        [*KINDS, BALE], HEADER.replace("(vehicles/poses.js)", "(fences.js)"), smooth=("Straw",))


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    made, counts = build()
    made.render.filepath = str(here / "fences.png")
    bpy.ops.render.render(write_still=True, scene=made.name)
    for other in [s for s in bpy.data.scenes if s != made]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "fences.blend"), compress=True)
    print("triangles", counts, "bytes", export())
