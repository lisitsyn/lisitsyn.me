"""Build a low-poly model of the map's City Airport in Blender, after the
sprites in assets/images/opengfx/airport.png, with the look of openttd_look.py.

build() makes the scene "Airport Field", all of it as it stands on the map.
export() writes its parts for the page, which puts them together
(assets/js/world/airport.js). Run inside Blender 5.x, or on their own:

    Blender --background --factory-startup --python models/build_airport.py

The parts are modelled in world units from the airport's north corner (see
openttd_buildings.py).
"""
import sys
from math import cos, pi, sin
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_buildings import HEADER, LIGHT, MATERIALS, Part  # noqa: E402
from openttd_look import (clean, make_materials, make_scene, pixel_group, place, triangles, write_models)  # noqa: E402

PREFIX = "Airport"


def terminal_a():
    m = Part(0, 1)
    z = m.storeys(2.5, 12.4, 15.4, 34.0, 3, 0.25)
    # The square tower on its roof, with the lamps round its top.
    x0, x1, y0, y1 = 3.4, 9.2, 26.4, 31.6
    m.walls("Trim", x0, x1, y0, y1, z, z + 1.5)
    m.walls("Wall", x0, x1, y0, y1, z + 1.5, z + 8)
    m.walls("Trim", x0, x1, y0, y1, z + 8, z + 9.5)
    m.walls("Wall", x0, x1, y0, y1, z + 9.5, z + 17)
    m.panes(x0, x1, y0, y1, z + 9.5, z + 15.5, 0.4, 1.3)
    m.walls("Dark", x0 - 0.1, x1 + 0.1, y0 - 0.1, y1 + 0.1, z + 15.5, z + 18)
    m.slab("Dark", x0 - 0.1, x1 + 0.1, y0 - 0.1, y1 + 0.1, z + 18)
    m.slab("Roof", x0 + 0.6, x1 - 0.6, y0 + 0.6, y1 - 0.6, z + 18.05)
    for i in range(3):
        s = x0 + 0.7 + i * (x1 - x0 - 2.2) / 2
        t = y0 + 0.7 + i * (y1 - y0 - 2.2) / 2
        for side in (y0 - 0.2, y1 + 0.2):
            m.box("Lamp", s, s + 0.8, side - 0.05, side + 0.05, z + 15.6, z + 17.4)
        for side in (x0 - 0.2, x1 + 0.2):
            m.box("Lamp", side - 0.05, side + 0.05, t, t + 0.8, z + 15.6, z + 17.4)
    for x, y in ((x0 + 0.6, y0 + 0.6), (x1 - 0.6, y0 + 0.6), (x1 - 0.6, y1 - 0.6), (x0 + 0.6, y1 - 0.6)):
        m.aerial(x, y, z + 18, z + 22)
    # Vents on the other end of the roof.
    for i in range(5):
        m.box("Dark", 4.6 + i * 1.3, 5.1 + i * 1.3, 17.6, 22.6, z, z + 0.8)
    m.canopy(12.3, 15.4, 15.6, 25.6, [(15.1, y) for y in (16.4, 19.2, 22.2, 25.2)])
    return m


def terminal_b():
    m = Part(0, 2)
    z = m.storeys(2.2, 11.6, 34.9, 44.3, 3)
    m.hut(7.0, 39.8, z)
    m.canopy(2.6, 6.8, 44.2, 46.6, [(3.0, 46.3), (6.4, 46.3)])
    return m


def terminal_c():
    m = Part(0, 0)
    z = m.storeys(1.7, 15.7, 0.6, 14.3, 3, 0.25)
    m.hut(5.6, 8.6, z)
    m.canopy(15.6, 18.4, 2.2, 7.0, [(18.1, 2.6), (18.1, 6.6)])
    return m


def concourse():
    m = Part(2, 1)
    z = m.storeys(33.3, 42.8, 18.4, 27.9, 2)
    x, y = 38.05, 23.15
    m.rounds(x, y, [("Trim", 3.3, z, 3.3, z + 1.2), (("Glass", "Glass shade"), 3.1, z + 1.2, 3.1, z + 6), ("Rim", 3.3, z + 6, 3.3, z + 7.5),
                    ("Rim", 3.3, z + 7.5), ("Roof", 2.7, z + 7.55)], 12)
    for dx, dy, h in ((-0.9, 0.2, 5), (0.2, 0.1, 6), (0.3, 1.3, 4.5)):
        m.aerial(x + dx, y + dy, z + 7.5, z + 7.5 + h)
    return m


def tower():
    m = Part(5, 3)
    z = m.storeys(82.4, 91.6, 51.0, 60.6, 1)
    x, y = 87.0, 55.8
    m.rounds(x, y, [("Wall", 2.15, z, 2.15, 32.5)], 10)
    m.rounds(x, y, [
        ("Rim", 3.2, 29, 4.0, 32), ("Trim", 4.0, 32, 4.3, 33.2), ("Green", 4.3, 33.2, 6.4, 40), ("Trim", 6.4, 40, 6.7, 41.2),
        ("Rim", 6.7, 41.2, 8.0, 43.5), ("Rim", 8.0, 43.5, 8.0, 46), ("Rim", 8.0, 46), ("Roof", 7.4, 46.05),
        ("Trim", 4.9, 46, 4.9, 47), (("Glass", "Glass shade"), 4.9, 47, 5.3, 54), ("Rim", 5.4, 54, 5.4, 56), ("Rim", 5.4, 56), ("Roof", 4.8, 56.05),
    ])
    m.face("Plinth", *reversed([(x + 3.2 * cos(2 * pi * (i + 0.5) / 8), y + 3.2 * sin(2 * pi * (i + 0.5) / 8), 29) for i in range(8)]))
    m.hut(x, y, 56, 1.7)
    for i in range(8):
        a = 2 * pi * (i + 0.5) / 8
        m.aerial(x + 5.1 * cos(a), y + 5.1 * sin(a), 54, 61)
    m.box("Red", x - 0.7, x - 0.35, y - 0.2, y + 0.2, 59, 65)
    m.box("Red", x + 0.35, x + 0.7, y - 0.2, y + 0.2, 59, 64)
    m.canopy(83.0, 87.0, 60.5, 63.0, [(83.4, 62.7), (86.6, 62.7)])
    return m


def hangar():
    m = Part(5, 0)
    x0, x1, y0, y1, eave = 80.3, 95.2, 0.3, 15.4, 18.0
    profile = [(x0, 0), (x0, eave), (85.4, 27), (90.1, 27), (x1, eave), (x1, 0)]
    # Walls and roof, outside and in; open at the end facing the apron.
    for (px, pz), (qx, qz) in zip(profile, profile[1:]):
        sheet = [(px, y0, pz), (px, y1, pz), (qx, y1, qz), (qx, y0, qz)]
        m.face("Iron", *reversed(sheet))
        m.face("Inside", *((max(x0 + 0.4, min(x1 - 0.4, x)), y, z - (0.6 if z else 0)) for x, y, z in sheet))
        # The frame round the opening.
        inner_p, inner_q = (87.75 + (x - 87.75) * 0.9 for x in (px, qx))
        m.face("Wall", (inner_q, y1 + 0.05, qz * 0.93), (inner_p, y1 + 0.05, pz * 0.93), (px, y1 + 0.05, pz), (qx, y1 + 0.05, qz))
    back = [(x, y0, z) for x, z in profile]
    m.face("Iron", *reversed(back))
    m.face("Inside", *((x, y0 + 0.4, z) for x, _, z in back))
    # Green stripes down both slopes, and along the ridge.
    for a, b in ((x0, 85.4), (x1, 90.1)):
        for s in (2.6, 6.8, 11.0):
            points = [(a, y0 + s, eave), (a, y0 + s + 2.1, eave), (b, y0 + s + 2.1, 27), (b, y0 + s, 27)]
            points = [(x + (0.05 if a == x1 else -0.05), y, z + 0.1) for x, y, z in points]
            m.face("Green", *(points if a == x1 else reversed(points)))
    m.slab("Green", 89.0, 90.0, y0, y1, 27.1)
    m.slab("Green", 85.5, 86.5, y0, y1, 27.1)
    for s in (2.4, 8.2):
        m.face("Glass", (x1 + 0.05, y0 + s, 9.5), (x1 + 0.05, y0 + s + 4, 9.5), (x1 + 0.05, y0 + s + 4, 12.5), (x1 + 0.05, y0 + s, 12.5))
        m.face("Glass", (x0 - 0.05, y0 + s + 4, 9.5), (x0 - 0.05, y0 + s, 9.5), (x0 - 0.05, y0 + s, 12.5), (x0 - 0.05, y0 + s + 4, 12.5))
    return m


def jetway(tile, wall, corner, end):
    """From a wall of the concourse to a corner on a pillar, and on to a stand."""
    m = Part(*tile)
    m.tube(wall, corner, ends=(False, True))
    m.tube(corner, end)
    m.rounds(*corner, [("Plinth", 0.75, 0, 0.75, 5.4)], 6)
    x, y = corner
    m.box("Rim", x - 1.5, x + 1.5, y - 1.5, y + 1.5, 5.4, 10.62)
    return m


def tunnel():
    m = Part(1, 1)
    m.tube((12.4, 24.8), (33.3, 24.8), ends=(False, False))
    for x in (18, 28):
        m.rounds(x, 24.8, [("Plinth", 0.6, 0, 0.6, 5.4)], 6)
    return m


def fence(along):
    """Along x or y, on tile (0, 0)."""
    m = Part()

    def bar(material, s, e, z0, z1, half):
        at = (s, e, 0.5 - half, 0.5 + half) if along == "x" else (0.5 - half, 0.5 + half, s, e)
        m.box(material, *at, z0, z1)
    for i in range(8):
        bar("Green", i * 2 + 0.3, i * 2 + 0.75, 0, 4, 0.2)
    for z in (1.3, 2.9):
        bar("Trim", 0, 16, z, z + 0.7, 0.06)
    return m


def radio_mast():
    m = Part(0, 3)
    x, y, half, top = 7.6, 56.0, 1.35, 50.0
    corners = [(x + i * half, y + j * half) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    for cx, cy in corners:
        m.box("Mast", cx - 0.2, cx + 0.2, cy - 0.2, cy + 0.2, 0, top)
    for k in range(10):
        for i in range(4):
            a, b = corners[i], corners[(i + 1) % 4]
            if k % 2:
                a, b = b, a
            m.strut((*a, k * 5), (*b, k * 5 + 4.4))
    m.box("Dark", x - 1.8, x + 1.8, y - 1.8, y + 1.8, top, top + 1)
    m.box("Mast", x - 0.3, x + 0.3, y - 0.3, y + 0.3, top + 1, 68)
    m.aerial(x, y, 68, 74)
    m.dish(x + 1.6, y - 0.6, 58, (1, -0.25, 0.5), 9)
    m.dish(x - 0.6, y + 1.8, 56, (-0.25, 1, 0.5), 9)
    m.dish(x - 0.6, y + 0.4, 68, (-0.6, 0.6, 0.6), 4.5)
    for px, py in ((1.2, 63.2), (14.6, 49.9), (1.6, 49.6)):
        m.beam("Mast", (px, py, 0), (x + (px - x) * 0.18, y + (py - y) * 0.18, 48))
    return m


def radar():
    """A striped aerial, turned edge on to the viewer, as OpenTTD's first frame."""
    m = Part(5, 4)
    x, y, reach, thick, stripes = 87.8, 72.2, 1.7, 0.4, 8
    m.box("Mast", x - 0.4, x + 0.4, y - 0.4, y + 0.4, 0, 3)
    ends = [(x + reach * i - thick * j / 2, y + reach * i + thick * j / 2) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    for i in range(stripes):
        z0, z1 = 3 + i * 2.5, 5.5 + i * 2.5
        m.prism("White" if i % 2 else "Red", [(*p, z0) for p in ends], [(*p, z1) for p in ends], (i == 0, i == stripes - 1))
    return m


def field():
    """The ground, for the window: the map draws its own."""
    m = Part()
    m.box("Earth", 0, 96, 0, 96, -3, 0, "Grass")
    m.face("Earth", (0, 0, -3), (0, 96, -3), (96, 96, -3), (96, 0, -3))
    for points in (((0, 0), (96, 0), (96, 32), (0, 32)), ((0, 32), (48, 32), (48, 48), (0, 48)),
                   ((68, 32), (83, 32), (35, 80), (20, 80)), ((22.3, 48), (39.3, 48), (71.3, 80), (54.3, 80)),
                   ((0, 80), (96, 80), (96, 96), (0, 96))):
        m.flat("Tarmac", 0.05, *points)
    # Stands, outlined.
    for tx, ty in ((2, 0), (3, 1), (1, 2)):
        x0, y0 = tx * 16 + 1.5, ty * 16 + 1.5
        for s, e in ((0, 3.4), (4.2, 8.8), (9.6, 13)):
            for near in (0, 12.3):
                m.slab("Paint", x0 + s, x0 + e, y0 + near, y0 + near + 0.7, 0.1)
                m.slab("Paint", x0 + near, x0 + near + 0.7, y0 + s, y0 + e, 0.1)
    # The runway.
    for i in range(8):
        m.slab("Paint", 17 + i * 8, 23.4 + i * 8, 87.6, 88.4, 0.1)
    for x in (3.5, 84):
        for y in (82.4, 85.4, 88.4, 91.4):
            m.slab("Paint", x, x + 8.5, y, y + 1.7, 0.1)
    for i in range(6):
        m.box("Edge light", i * 16 + 0.5, i * 16 + 1.3, 80.2, 80.9, 0, 0.8)
    return m


# By the names airport.js knows them by.
PARTS = {
    "terminalA": terminal_a, "terminalB": terminal_b, "terminalC": terminal_c, "concourse": concourse, "tower": tower, "hangar": hangar,
    "jetway1": lambda: jetway((2, 0), (41, 18.4), (41, 15.6), (44.1, 12.5)),
    "jetway2": lambda: jetway((3, 1), (42.8, 26.2), (51.5, 26.2), (54.6, 23.1)),
    "jetway3": lambda: jetway((2, 2), (37.4, 27.9), (37.4, 37.5), (34.0, 40.9)),
    "tunnel": tunnel, "fenceX": lambda: fence("x"), "fenceY": lambda: fence("y"), "mast": radio_mast, "radar": radar, "field": field,
}


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    scene, meshes = make_scene(PREFIX + " Field", 416, 280, pixels, False), {}
    for name, make in PARTS.items():
        part = make()
        tx, ty = part.tile
        meshes[name] = part.finish().mesh(name, PREFIX, materials)
        if name.startswith("fence"):
            continue
        place(scene, f"{PREFIX} {name}", meshes[name], (2 * (ty - tx), -2 * (tx + ty) + 192, 0))
    fences = [("x", t, 0, 0, 0) for t in (1, 2, 3, 4)] + [("x", t, 5, 0, 15) for t in range(6)]
    fences += [("y", 5, t, 15, 0) for t in (1, 2, 3, 4)] + [("y", 0, t, 0, 0) for t in (3, 4)]
    for along, tx, ty, dx, dy in fences:
        x, y = tx * 16 + dx, ty * 16 + dy
        place(scene, f"{PREFIX} fence {along} {tx} {ty}", meshes["fence" + along.upper()], (2 * (y - x), -2 * (x + y) + 192, 0))
    return scene, triangles(meshes)


def export():
    return write_models("world/airportmodels.js", "AIRPORT_MODELS", "build_airport.py", "City Airport's parts", LIGHT, 0,
                        MATERIALS, [make().finish() for make in PARTS.values()], list(PARTS), HEADER % ("%s", "%s", "airport.js"))


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    made, counts = build()
    made.render.filepath = str(here / "airport.png")
    bpy.ops.render.render(write_still=True, scene=made.name)
    for other in [s for s in bpy.data.scenes if s != made]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "airport.blend"), compress=True)
    print("triangles", sum(counts.values()), counts, "bytes", export())
