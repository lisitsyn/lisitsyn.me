"""Build low-poly models of the map's road cyclists in Blender, after the
group in assets/images/cyclists.png, with the look of openttd_look.py.

build() makes the scene "Cyclists Road", the four of them in line on a road.
export() writes the models for the page. Run inside Blender 5.x, or on their own:

    Blender --background --factory-startup --python models/build_cyclists.py
"""
import sys
from math import cos, pi, sin
from pathlib import Path

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (Model, clean, make_materials, make_scene, pixel_group, place, triangles,  # noqa: E402
                          write_models)

PREFIX = "Cyclists"
LIGHT = (0.5, -0.3, 0.75)  # as the trucks
MIDDLE = 4.5

# The page turns the materials whose names begin with "Leg" with the pedals.
MATERIALS = {
    "Tyre": ("Grey", 1.4, 2.0, 0.0, 0.0),
    "Frame": ("Metal", 2.0, 4.0, 0.0, 0.0),
    "Leg": ("Skin", 1.2, 3.6, 0.0, 0.0),
    "Leg shorts": ("Grey", 0.2, 1.6, 0.0, 0.0),
    "Leg shoe": ("White", 1.0, 3.0, 0.0, 0.0),
    "Shorts": ("Grey", 0.2, 1.6, 0.0, 0.0),
    "Skin": ("Skin", 1.6, 3.8, 0.0, 0.0),
    "Helmet": ("White", 1.6, 4.0, 0.0, 0.0),
    "Red": ("Red", 1.4, 4.4, 0.0, 0.0),
    "Yellow": ("Yellow", 0.6, 4.2, 0.0, 0.0),
    "Blue": ("Blue", 0.8, 4.6, 0.0, 0.0),
    "Pale": ("Pale", 0.8, 4.2, 0.0, 0.0),
    "Asphalt": ("Grey", 3.0, 0.0, 0.0, 1.2),
    "Line": ("White", 1.5, 0.0, 0.0, 0.0),
    "Grass": ("Company Colour", 2.4, 0.0, 0.0, 1.5),
}

WHEEL, RIM, AXLE = 1.95, 1.05, 2.75   # wheels' outer and inner radius, and how far from the middle
CRANK = (-0.3, 1.9)                   # x and z of what the pedals turn about


class Cyclist(Model):
    """Riding towards +x, on wheels standing at z 0, in sprite pixels."""

    def limb(self, material, a, b, wide_a, wide_b, thick_a, thick_b, ends=(True, True)):
        """From `a` to `b`, (x, y, z), so wide across the bicycle and so thick at each."""
        along = Vector((b[0] - a[0], 0, b[2] - a[2])).normalized()
        up = Vector((-along.z, 0, along.x))

        def outline(at, wide, thick):
            return [tuple(Vector(at) + up * (thick / 2 * j) + Vector((0, wide / 2 * i, 0)))
                    for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        self.prism(material, outline(a, wide_a, thick_a), outline(b, wide_b, thick_b), ends)

    def wheel(self, x, sides=8, half=0.3):
        def at(i, r, y):
            a = 2 * pi * (i + 0.5) / sides
            return (x + r * cos(a), y, WHEEL + r * sin(a))
        for i in range(sides):
            j = i + 1
            self.face("Tyre", at(i, WHEEL, half), at(j, WHEEL, half), at(j, WHEEL, -half), at(i, WHEEL, -half))
            self.face("Tyre", at(i, RIM, -half), at(i, WHEEL, -half), at(j, WHEEL, -half), at(j, RIM, -half))
            self.face("Tyre", at(j, RIM, half), at(j, WHEEL, half), at(i, WHEEL, half), at(i, RIM, half))


def cyclist(jersey):
    m = Cyclist()
    for x in (-AXLE, AXLE):
        m.wheel(x)
    seat, head, crank = (-1.5, 0, 4.7), (2.0, 0, 4.6), (CRANK[0], 0, CRANK[1])
    for a, b in ((seat, crank), (seat, head), (crank, head), ((-AXLE, 0, WHEEL), crank), (head, (AXLE, 0, WHEEL))):
        m.limb("Frame", a, b, 0.5, 0.5, 0.7, 0.7)
    # Hips, back, arms down to the bars, and head.
    m.limb("Shorts", (-2.1, 0, 5.1), (-0.9, 0, 6.0), 1.9, 2.0, 1.5, 1.7)
    m.limb(jersey, (-1.2, 0, 5.8), (1.7, 0, 7.6), 2.0, 2.5, 1.7, 1.8)
    for s in (-1, 1):
        m.limb(jersey, (1.6, s * 1.1, 7.3), (2.1, s * 1.15, 6.2), 0.8, 0.7, 0.9, 0.8)
        m.limb("Skin", (2.1, s * 1.15, 6.2), (3.0, s * 0.9, 4.8), 0.7, 0.6, 0.8, 0.8)
        hip, knee, foot = (-1.3, s * 0.7, 5.3), (0.9, s * 0.8, 3.9), (CRANK[0], s * 0.8, CRANK[1])
        middle = tuple((p + q) / 2 for p, q in zip(hip, knee))
        m.limb("Leg shorts", hip, middle, 0.9, 0.8, 1.4, 1.2)
        m.limb("Leg", middle, knee, 0.8, 0.7, 1.2, 1.0)
        m.limb("Leg", knee, (foot[0], foot[1], foot[2] + 0.3), 0.7, 0.6, 1.0, 0.8)
        m.box("Leg shoe", foot[0] - 0.5, foot[0] + 0.9, min(s * 0.45, s * 1.15), max(s * 0.45, s * 1.15), foot[2] - 0.4, foot[2] + 0.3)
    m.limb("Skin", (1.9, 0, 7.6), (3.2, 0, 8.4), 1.0, 1.3, 1.0, 1.2)
    m.limb("Helmet", (1.5, 0, 8.9), (3.5, 0, 9.0), 1.3, 1.4, 1.1, 0.9)
    return m


RIDERS = [("Red", "Red"), ("Yellow", "Yellow"), ("Blue", "Blue"), ("Pale", "Pale")]  # from the front


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    meshes = {name: cyclist(jersey).mesh(name, PREFIX, materials) for name, jersey in RIDERS}
    scene = make_scene(PREFIX + " Road", 80, 48, pixels, False)
    ground = Model()
    ground.box("Grass", -160, 160, -160, 160, -2, -0.4)
    ground.box("Asphalt", -160, 160, -13, 13, -0.4, 0)
    for i in range(-12, 13):
        ground.box("Line", i * 12 - 3, i * 12 + 3, -0.5, 0.5, 0, 0.05)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0), 45)
    along, across = Vector((1, 1, 0)).normalized(), Vector((-1, 1, 0)).normalized()
    for i, (name, mesh) in enumerate(meshes.items()):
        place(scene, f"{PREFIX} {name}", mesh, along * ((1.5 - i) * 10) + across * 6.5, 45)
        place(scene, f"{PREFIX} {name} back", mesh, along * ((i - 1.5) * 10) - across * 6.5, -135)
    return scene, triangles(meshes)


def export():
    return write_models("vehicles/cyclistmodels.js", "CYCLIST_MODELS", "build_cyclists.py", "road cyclists", LIGHT, MIDDLE,
                        MATERIALS, [cyclist(jersey) for _, jersey in RIDERS])


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    made, counts = build()
    made.render.filepath = str(here / "cyclists.png")
    bpy.ops.render.render(write_still=True, scene=made.name)
    for other in [s for s in bpy.data.scenes if s != made]:
        bpy.data.scenes.remove(other)
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "cyclists.blend"), compress=True)
    print("triangles", counts, "bytes", export())
