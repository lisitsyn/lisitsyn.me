"""Build low-poly models of the map's animals in Blender, with the look of
openttd_look.py: the cat, a ragdoll, after its sprite in
assets/images/cat.png, and a herring gull.

build() makes the scene "Animals Meadow", the cat with gulls over it. export()
writes the models for the page. Run on its own:

    Blender --background --factory-startup --python models/build_animals.py
"""
import json
import sys
from math import cos, pi, radians, sin
from pathlib import Path

from mathutils import Euler, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (HEADER, ROOT, Model, clean, make_materials, make_scene, pixel_group, place, triangles,  # noqa: E402
                          write_models)

PREFIX = "Animals"
LIGHT = (-0.45, 0.6, 0.65)  # from the upper left, as the cat's sprite

# The page draws those whose names begin with "Fur" with its fur shader.
CAT_MATERIALS = {
    "Fur white": ("Fur", 1.5, 4.6, 0.0, 1.0),
    "Fur brown": ("Points", 0.0, 4.2, 0.0, 1.0),
    "Ear": ("Points", -0.2, 2.6, 0.0, 0.8),
    "Ear inside": ("Umber", 0.4, 3.6, 0.0, 0.8),
    "Rim": ("Points", -0.6, 1.2, 0.0, 0.6),
    "Eye": ("Blue", -0.3, 3.4, 0.0, 0.0),
    "Pupil": ("Grey", 0.0, 0.8, 0.0, 0.0),
    "Glint": ("White", 5.0, 0.0, 0.0, 0.0),
    "Nose": ("Nose", 0.2, 2.4, 0.0, 0.0),
}
# The page turns those whose names begin with "Inner" and "Outer" about the
# wings' joints (assets/js/extras/seagulls.js).
GULL_MATERIALS = {
    "White": ("White", 1.6, 5.2, 0.0, 0.0),
    "Beak": ("Amber", 1.2, 3.0, 0.0, 0.0),
    "Eye": ("Grey", 0.2, 0.0, 0.0, 0.0),
    "Inner grey": ("Zinc", 4.2, 3.6, 0.0, 0.0),
    "Inner white": ("White", 1.2, 5.0, 0.0, 0.0),
    "Outer grey": ("Zinc", 4.2, 3.6, 0.0, 0.0),
    "Outer white": ("White", 1.2, 5.0, 0.0, 0.0),
    "Outer tip": ("Grey", 0.4, 1.4, 0.0, 0.0),
}


NECK = (2, 0, 64)


class Animal(Model):
    def __init__(self):
        super().__init__()
        self.blobs = []  # what blob() made, for the page, and which faces those are
        self.round = set()
        self.nod = 0      # degrees the head is raised, about NECK

    def nodded(self, p):
        return tuple(Vector(NECK) + Euler((0, -radians(self.nod), 0)).to_matrix() @ (Vector(p) - Vector(NECK)))

    def blob(self, material, middle, radii, pitch=0, yaw=0, sides=10, rings=6):
        """An ellipsoid, its x radius raised by `pitch` and turned by `yaw` degrees."""
        middle, pitch = self.nodded(middle), pitch + self.nod
        turn, first = Euler((0, -radians(pitch), radians(yaw))).to_matrix(), len(self.faces)
        self.blobs.append((material, *middle, *radii, pitch, yaw, sides, rings))

        def at(i, k):
            a, b = 2 * pi * i / sides, pi * k / rings - pi / 2
            return tuple(Vector(middle) + turn @ Vector((radii[0] * cos(b) * cos(a), radii[1] * cos(b) * sin(a), radii[2] * sin(b))))
        for k in range(rings):
            for i in range(sides):
                a, b, c, d = at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)
                if k == 0:
                    self.face(material, a, c, d)
                elif k == rings - 1:
                    self.face(material, a, b, d)
                else:
                    self.quad(material, a, b, c, d)
        self.round.update(range(first, len(self.faces)))

    def ear(self, s):
        """On side `s`, from four corners on the head up to a tip, its inside to the front."""
        tip = (4, s * 18, 98.5)
        front, inner, back, outer = (13, s * 13, 82), (8, s * 4.5, 86.5), (-1, s * 10, 84), (7, s * 20, 76)
        for a, b, material in ((outer, front, "Ear inside"), (front, inner, "Ear"), (inner, back, "Ear"), (back, outer, "Ear")):
            self.face(material, *map(self.nodded, (a, b, tip) if s < 0 else (b, a, tip)))


def cat():
    """Sitting up, looking along +x, its tail round its right side."""
    m = Animal()
    white, brown = "Fur white", "Fur brown"
    m.blob(white, (-6, 0, 25), (24, 25, 26), sides=12, rings=7)             # hips and back
    m.blob(white, (1, 0, 42), (21, 22, 27), sides=12, rings=7)              # shoulders
    m.blob(white, (9, 0, 53), (16, 20, 17), sides=12, rings=7)              # ruff
    m.blob(white, (15, 0, 40), (11, 14, 19), pitch=-6)                      # chest
    m.nod = 14
    m.blob(white, (9, 0, 74), (16, 19.5, 15), sides=12, rings=7)            # head
    for s in (-1, 1):
        m.blob(brown, (15.5, s * 9.2, 75.5), (10.5, 9.4, 10.5), yaw=s * 18) # mask
        m.blob(brown, (6, s * 13.5, 79), (10, 7.5, 9))                      # up to the ears
        m.blob(white, (22.5, s * 3.6, 66.5), (6.2, 5.2, 4.8), sides=8, rings=5)     # muzzle
        m.blob("Rim", (23.6, s * 8.6, 74.6), (2.4, 5.1, 4.5), yaw=s * 24, sides=8, rings=4)
        m.blob("Eye", (24.6, s * 8.5, 74.2), (2.2, 3.8, 3.3), yaw=s * 24, sides=8, rings=4)
        m.blob("Pupil", (26.2, s * 8.4, 74.4), (1.2, 1.6, 2.2), yaw=s * 24, sides=6, rings=4)
        m.blob("Glint", (27, s * 8.4 + 1.2, 75.6), (0.7, 0.7, 0.7), sides=4, rings=2)
        m.ear(s)
    m.blob(white, (21, 0, 77), (4.4, 2.7, 7.6), pitch=-34, sides=8)         # blaze
    m.blob("Nose", (28.6, 0, 69.6), (1.7, 2.6, 1.7), sides=6, rings=4)
    m.nod = 0
    for s in (-1, 1):
        m.blob(white, (15, s * 8.5, 21), (8, 7.6, 21), pitch=4, sides=8)    # front legs
        m.blob(white, (20, s * 8.5, 4.4), (9, 6.8, 4.6), sides=8, rings=5)  # and paws
        m.blob(white, (0, s * 17, 16), (18, 10, 16))                        # haunches
        m.blob(white, (15, s * 20, 4.6), (10, 6, 4.8), sides=8, rings=5)
    for i in range(10):                                                     # tail
        turn = 180 + i * 16
        a, r = radians(turn), 7.4 + 3.2 * sin(pi * min(i + 1.5, 9) / 11)
        m.blob(brown, (-1 + 33 * cos(a), 1 + 36 * sin(a), r * 0.92), (r * 1.25, r, r * 0.95), yaw=turn + 90, sides=8, rings=5)
    return m


SHOULDER, ELBOW = (0.45, 0.25), 2.7   # y and z, and y, of what the wings bend about


def gull():
    """Flying along +x, its wings level."""
    m = Animal()
    body = [(-2.0, 0.15, 0.2), (-1.2, 0.05, 0.55), (0, 0, 0.8), (1.2, 0.1, 0.7), (1.8, 0.35, 0.58), (2.4, 0.4, 0.5), (2.75, 0.35, 0.25)]
    m.tube(body, 8, lambda k, i: "White", ("White", "White"))
    m.prism("Beak", [(2.7, y, z) for y, z in ((-0.14, 0.2), (0.14, 0.2), (0, 0.5))], [(3.5, y, z) for y, z in ((-0.05, 0.16), (0.05, 0.16), (0, 0.26))], (False, True))
    for s in (-1, 1):
        m.box("Eye", 2.3, 2.5, min(s * 0.36, s * 0.52), max(s * 0.36, s * 0.52), 0.5, 0.68)
    z = SHOULDER[1]

    def sheet(top, under, points, up=0.07):
        """Thin, its top and its underside each its own."""
        flat = [(x, y, z + up) for x, y in points]
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(points, points[1:] + points[:1]))
        m.face(top, *(flat if area > 0 else reversed(flat)))
        low = [(x, y, z - up) for x, y in points]
        m.face(under, *(reversed(low) if area > 0 else low))
    sheet("White", "White", [(-1.2, 0.35), (-3.1, 0.8), (-3.3, 0), (-3.1, -0.8), (-1.2, -0.35)])
    for s in (-1, 1):
        def side(points):
            return [(x, s * y) for x, y in points]
        sheet("Inner grey", "Inner white", side([(0.95, 0.4), (-0.9, 0.4), (-0.6, ELBOW), (1.3, ELBOW)]))
        sheet("Outer grey", "Outer white", side([(1.3, ELBOW), (-0.6, ELBOW), (-0.75, 4.3), (0.6, 4.3)]))
        sheet("Outer tip", "Outer tip", side([(0.6, 4.3), (-0.75, 4.3), (-1.15, 5.7)]))
    return m


def build():
    clean(PREFIX + " ")
    pixels = pixel_group(PREFIX)
    materials = make_materials(PREFIX, {**CAT_MATERIALS, **{"Gull " + k: v for k, v in GULL_MATERIALS.items()}, "Grass": ("Company Colour", 2.4, 0.0, 0.0, 1.5)}, LIGHT)
    flying = gull()
    flying.names = ["Gull " + name for name in flying.names]
    meshes = {"Cat": cat().mesh("Cat", PREFIX, materials, [k for k in CAT_MATERIALS if k.startswith("Fur")]), "Gull": flying.mesh("Gull", PREFIX, materials)}
    scene = make_scene(PREFIX + " Meadow", 200, 140, pixels, False)
    ground = Model()
    ground.box("Grass", -300, 300, -300, 300, -2, 0)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0), 45)
    place(scene, PREFIX + " Cat", meshes["Cat"], (0, -90, 0), -110)
    for i, (x, y, z, turn) in enumerate(((-62, 20, 50, 30), (-72, -40, 40, 70), (60, 10, 45, 160), (70, -50, 34, 200))):
        place(scene, f"{PREFIX} Gull {i}", meshes["Gull"], (x, y, z), turn, (3, 3, 3))
    return scene, triangles(meshes)


def export():
    header = HEADER.replace("OpenGFX's sprites, for the map (vehicles/poses.js)", "%s")
    fur = [name for name in CAT_MATERIALS if name.startswith("Fur")]
    sitting = cat()
    names = list(CAT_MATERIALS)
    blobs = "".join(f"    {json.dumps([names.index(b[0]), *(round(v, 2) for v in b[1:])], separators=(',', ':'))},\n" for b in sitting.blobs)
    kept = [k for k in range(len(sitting.faces)) if k not in sitting.round]
    sitting.faces, sitting.names = [sitting.faces[k] for k in kept], [sitting.names[k] for k in kept]
    write_models("extras/catmodel.js", "CAT_MODEL", "build_animals.py", "cat", LIGHT, 46, CAT_MATERIALS, [sitting], None,
                 header % ("%s", "%s", "its sprite, for the map (extras/cat.js)"), fur)
    path = ROOT / "assets/js/extras/catmodel.js"
    path.write_text(path.read_text().replace("sprite pixels, x forward and z up. */", """sprite pixels, x forward and z up.
 * blobs: its round parts, ellipsoids, whose faces the page makes: [material,
 *   x, y, z of the middle, the three radii, how far the first is raised and
 *   then turned in degrees, how many sides and rings]. */""").replace("  models: [\n", f"  blobs: [\n{blobs}  ],\n  models: [\n"))
    return (path.stat().st_size,
            write_models("extras/gullmodel.js", "GULL_MODEL", "build_animals.py", "seagulls", LIGHT, 0, GULL_MATERIALS, [gull()], None,
                         header % ("%s", "%s", "a herring gull, for the map (extras/seagulls.js)")))


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    made, counts = build()
    made.render.filepath = str(here / "animals.png")
    bpy.ops.render.render(write_still=True, scene=made.name)
    for other in [s for s in bpy.data.scenes if s != made]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "animals.blend"), compress=True)
    print("triangles", counts, "bytes", export())
