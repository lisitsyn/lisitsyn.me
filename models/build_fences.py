"""Build low-poly models of what stands round the farm fields in Blender: the
hedges, the rails and the stone wall, after OpenGFX's sprites, with the look of
openttd_look.py. Each is one level tile's edge long, and joins on to the next.

build() makes the scene "Fences Field", one of each. export() writes the
models for the page. Run on its own:

    Blender --background --factory-startup --python models/build_fences.py
"""
import sys
from math import sqrt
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
VARIANTS = 2         # as FENCE_VARIANTS in assets/js/world/fields.js

# The page draws the leaves and the stones (assets/js/render/fences.js).
MATERIALS = {
    "Leaves": ("Hedge", 1.5, 3.6, 0.0, 0.8),
    "Inside": ("Hedge", 0.0, 1.6, 0.0, 0.6),
    "Dry": ("Deck", 0.8, 2.6, 0.0, 0.6),
    "Blossom": ("White", 1.0, 4.0, 0.0, 0.6),
    "Rail": ("Brown", 1.6, 3.8, 0.0, 0.5),
    "Post Top": ("Straw", 1.5, 3.6, 0.0, 0.3),
    "Wall": ("Rock", 2.4, 5.8, 0.0, 0.8),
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

    def wall(self, rnd):
        a, b = -LONG / 2 - OVER, LONG / 2 + OVER
        self.prism("Wall", *([(x, -1.9, 0), (x, 1.9, 0), (x, 1.4, 4), (x, -1.4, 4)] for x in (a, b)))
        # The stones on top, on edge.
        x = a
        while x < b - 1:
            to = min(x + rnd.uniform(1.9, 3.1), b)
            self.box("Wall", x, to - 0.3, -1.6, 1.6, 4, 5.1 + rnd.uniform(-0.3, 0.8))
            x = to


def fence(kind, variant):
    m, rnd, a, b = Fence(), Random(kind * 10 + variant), -LONG / 2 - OVER, LONG / 2 + OVER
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
    else:
        m.wall(rnd)
    return m


# In the order of FENCES in assets/js/world/fields.js.
KINDS = ["Clipped Hedge", "Hedge and Rails", "Rail Fence", "Hedge", "Hawthorn Hedge", "Dry Stone Wall"]


def build():
    clean(PREFIX + " ")
    pixels = pixel_group(PREFIX)
    materials = make_materials(PREFIX, {**MATERIALS, "Grass": ("Company Colour", 1.8, 0.0, 0.0, 1.8)}, LIGHT)
    meshes = {f"{name} {v + 1}": fence(k, v).mesh(f"{name} {v + 1}", PREFIX, materials) for k, name in enumerate(KINDS) for v in range(VARIANTS)}
    scene = make_scene(PREFIX + " Field", 144, 96, pixels, False)
    ground = Model()
    ground.box("Grass", -200, 200, -200, 200, -2, 0)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0), 45)
    for i, (name, mesh) in enumerate(meshes.items()):
        k, v = divmod(i, VARIANTS)
        place(scene, f"{PREFIX} {name}", mesh, ((k % 3 - 1) * 46 + (v - 0.5) * 8, 48 - (k // 3) * 76 - v * 24, 0), 45)
    return scene, triangles(meshes)


def export():
    models = [fence(k, v) for k in range(len(KINDS)) for v in range(VARIANTS)]
    return write_models("render/fencemodels.js", "FENCE_MODELS", "build_fences.py", "fields' fences", LIGHT, 3, MATERIALS, models,
                        KINDS, HEADER.replace("(vehicles/poses.js)", "(fences.js)"))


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
