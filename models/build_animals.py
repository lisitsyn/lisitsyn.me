"""Build a low-poly model of the map's herring gull in Blender, with the look of
openttd_look.py. (The cat is build_cat.py's.)

build() makes the scene "Animals Meadow", gulls over grass. export()
writes the model for the page. Run on its own:

    Blender --background --factory-startup --python models/build_animals.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (HEADER, ROOT, Model, clean, make_materials, make_scene, pixel_group, place, triangles,  # noqa: E402
                          write_models)

PREFIX = "Animals"
LIGHT = (-0.45, 0.6, 0.65)  # from the upper left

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


SHOULDER, ELBOW = (0.45, 0.25), 2.7   # y and z, and y, of what the wings bend about


def gull():
    """Flying along +x, its wings level."""
    m = Model()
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
    gull_materials = {"Gull " + k: v for k, v in GULL_MATERIALS.items()}
    materials = make_materials(PREFIX, {**gull_materials, "Grass": ("Company Colour", 2.4, 0.0, 0.0, 1.5)}, LIGHT)
    flying = gull()
    flying.names = ["Gull " + name for name in flying.names]
    meshes = {"Gull": flying.mesh("Gull", PREFIX, materials)}
    scene = make_scene(PREFIX + " Meadow", 200, 140, pixels, False)
    ground = Model()
    ground.box("Grass", -300, 300, -300, 300, -2, 0)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0), 45)
    for i, (x, y, z, turn) in enumerate(((-62, 20, 50, 30), (-72, -40, 40, 70), (60, 10, 45, 160), (70, -50, 34, 200))):
        place(scene, f"{PREFIX} Gull {i}", meshes["Gull"], (x, y, z), turn, (3, 3, 3))
    return scene, triangles(meshes)


def export():
    header = HEADER.replace("OpenGFX's sprites, for the map (vehicles/poses.js)", "%s")
    return write_models("extras/gullmodel.js", "GULL_MODEL", "build_animals.py", "seagulls", LIGHT, 0, GULL_MATERIALS, [gull()], None,
                        header % ("%s", "%s", "a herring gull, for the map (extras/seagulls.js)"))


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
