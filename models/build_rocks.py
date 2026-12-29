"""Build low-poly models of the map's rocks in Blender, in the colours of
OpenGFX's rocky land, with the look of openttd_look.py. Each stone is the hull
of points on a dented ellipsoid, sunk a little into the ground.

build() makes the scene "Rocks Field", one of each kind. export() writes the
models for the page. Run on its own:

    Blender --background --factory-startup --python models/build_rocks.py
"""
import sys
from math import cos, pi, sin, sqrt
from pathlib import Path
from random import Random

import bmesh
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (HEADER, Model, clean, make_materials, make_scene, pixel_group, place, triangles,  # noqa: E402
                          write_models)

PREFIX = "Rocks"
LIGHT = (-0.45, 0.55, 0.7)  # as OpenGFX's rocks, from the upper left
SUNK = 0.28                 # the share of a stone's height below the ground

# The page draws lichen on the stone (assets/js/render/rocks.js).
MATERIALS = {
    "Stone": ("Rock", 0.4, 7.4, 0.0, 0.9),
    "Lichen": ("Lichen", 0.4, 3.4, 0.0, 0.8),
}


class Rock(Model):
    def stone(self, seed, x, y, wide, deep, high, points=20):
        """A stone `wide` by `deep`, as much as `high` out of the ground."""
        rnd, mesh = Random(seed), bmesh.new()
        half = high / (2 * (1 - SUNK))
        for i in range(points):
            # Evenly over the ball, then dented.
            up = 1 - 2 * (i + 0.5) / points
            a, r = pi * (3 - sqrt(5)) * i + rnd.uniform(-0.3, 0.3), sqrt(1 - up * up)
            dent = rnd.uniform(0.78, 1.0)
            mesh.verts.new((x + wide / 2 * r * cos(a) * dent, y + deep / 2 * r * sin(a) * dent, high - half + half * up * dent))
        bmesh.ops.convex_hull(mesh, input=mesh.verts)
        middle = sum((v.co for v in mesh.verts), Vector()) / len(mesh.verts)
        for face in mesh.faces:
            p = [v.co.copy() for v in face.verts]
            normal = (p[1] - p[0]).cross(p[2] - p[0])
            if normal.length < 1e-6 or max(q.z for q in p) <= 0:
                continue
            if normal.dot(p[0] - middle) < 0:
                p.reverse()
            self.face("Stone", *(tuple(q) for q in p))
        mesh.free()


# By name: its stones, as Rock.stone() takes them, in sprite pixels.
KINDS = {
    "Boulder": [(3, 0, 0, 25, 21, 14), (8, 13, -8, 6, 5, 3.4, 12), (9, -4, 13, 5, 4, 2.6, 10)],
    "Crag": [(12, 0, 0, 17, 15, 22), (15, 9, 6, 11, 9, 9, 14), (17, -9, 8, 6, 5, 3.4, 10)],
    "Slab": [(21, 0, 0, 30, 21, 7.5), (22, -6, 3, 15, 12, 11.5, 14), (24, 15, 9, 5, 5, 2.8, 10)],
    "Two Boulders": [(31, -5, 2, 18, 16, 12), (35, 9, -5, 13, 12, 8, 14)],
    "Rock": [(41, 0, 0, 12, 11, 7.5, 16)],
    "Stones": [(51, -5, 3, 8, 7, 4.4, 12), (52, 4, 5, 6, 5, 3.2, 10), (53, 3, -5, 7, 6, 4, 12), (54, 10, 0, 4, 4, 2.4, 10)],
}


def rock(stones):
    m = Rock()
    for stone in stones:
        m.stone(*stone)
    return m


def build():
    clean(PREFIX + " ")
    pixels = pixel_group(PREFIX)
    materials = make_materials(PREFIX, {**MATERIALS, "Grass": ("Company Colour", 1.8, 0.0, 0.0, 1.8)}, LIGHT)
    meshes = {name: rock(stones).mesh(name, PREFIX, materials) for name, stones in KINDS.items()}
    scene = make_scene(PREFIX + " Field", 144, 80, pixels, False)
    ground = Model()
    ground.box("Grass", -200, 200, -200, 200, -2, 0)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0), 45)
    for i, (name, mesh) in enumerate(meshes.items()):
        place(scene, f"{PREFIX} {name}", mesh, ((i % 3 - 1) * 46, 22 - (i // 3) * 58, 0), 20)
    return scene, triangles(meshes)


def export():
    return write_models("render/rockmodels.js", "ROCK_MODELS", "build_rocks.py", "rocks", LIGHT, 5, MATERIALS, [rock(stones) for stones in KINDS.values()],
                        list(KINDS), HEADER.replace("(vehicles/poses.js)", "(rocks.js)"))


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    made, counts = build()
    made.render.filepath = str(here / "rocks.png")
    bpy.ops.render.render(write_still=True, scene=made.name)
    for other in [s for s in bpy.data.scenes if s != made]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "rocks.blend"), compress=True)
    print("triangles", counts, "bytes", export())
