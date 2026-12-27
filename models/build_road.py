"""Build low-poly models of the map's trucks and buses in Blender, after their
sprites in assets/images/opengfx/trucks.png, with the look of openttd_look.py.

build() makes two scenes: "Road Street", all of them on a road, and "Road
Sheet", laid out as trucks.png is. export() writes the models for the page's
vehicle window. Run inside Blender 5.x.
"""
import sys
from math import cos, pi, sin
from pathlib import Path

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (ELEVATION, Model, clean, make_materials, make_scene, make_sheet, pixel_group,  # noqa: E402
                          place, snap, triangles, write_models)

PREFIX = "Road"
# As the trains: from the right, and towards the viewer.
LIGHT = (0.5, -0.3, 0.75)
MIDDLE = 4.5

# As in build_trains.py.
MATERIALS = {
    "Livery": ("Company Colour", 1.6, 2.9, 0.8, 0.3),
    "Livery dark": ("Company Colour", 1.4, 1.6, 0.8, 0.2),
    "Livery bright": ("Company Colour", 2.4, 3.6, 0.6, 0.0),
    "Livery roof": ("Company Colour", 3.6, 4.6, 0.6, 1.0),
    "Cab": ("Company Colour", 3.4, 2.2, 0.0, 0.4),
    "Cab front": ("Company Colour", 3.0, 2.2, 0.0, 0.4),
    "Roof": ("Grey", 1.6, 4.0, 1.4, 0.8),
    "Canvas": ("Grey", 1.8, 3.2, 1.0, 0.9),
    "Post": ("Slate", 0.8, 1.6, 0.4, 0.4),
    "Black": ("Grey", 0.1, 0.4, 0.0, 0.0),
    "Tyre": ("Grey", 0.2, 1.0, 0.0, 0.0),
    "Hub": ("Slate", 1.4, 1.0, 0.0, 0.0),
    "Glass": ("Pane", 0.4, 1.2, 0.0, 0.0),
    "Glass shine": ("Pane", 1.4, 1.6, 0.4, 0.0),
    "Window": ("Pane", 1.8, 1.6, 0.0, 0.0),
    "Window shine": ("Pane", 3.4, 2.4, 0.0, 0.0),
    "Asphalt": ("Grey", 3.0, 0.0, 0.0, 1.2),
    "Line": ("White", 1.5, 0.0, 0.0, 0.0),
    "Grass": ("Company Colour", 2.4, 0.0, 0.0, 1.5),
}

R = 1 / cos(ELEVATION)      # height that shows as one pixel row
HALF, SIDE, CAB = 14.0, 4.0, 8.0  # half the length and width; where the cab begins
FLOOR, EAVES = 1.2, 8.0
ARCH = [(-SIDE, EAVES), (-2.6, 8.9), (-0.9, 9.3), (0.9, 9.3), (2.6, 8.9), (SIDE, EAVES)]
FLAT = [(-SIDE, 8.4), (SIDE, 8.4)]
PROUD = 0.06                # how far flat details stand off the body


class Vehicle(Model):
    """Its front towards +x, on wheels standing at z 0, in sprite pixels."""

    def side(self, material, x0, x1, z0, z1, proud=PROUD):
        """A flat panel on both sides."""
        y = SIDE + proud
        self.face(material, (x0, -y, z0), (x1, -y, z0), (x1, -y, z1), (x0, -y, z1))
        self.face(material, (x1, y, z0), (x0, y, z0), (x0, y, z1), (x1, y, z1))

    def body(self, roof, material):
        """The part behind the cab, its roof through `roof`, (y, z)."""
        outline = [(-SIDE, FLOOR), *roof, (SIDE, FLOOR)]
        for i, (p, q) in enumerate(zip(outline, outline[1:])):
            name = "Livery" if i in (0, len(outline) - 2) else material
            self.face(name, (-HALF, *p), (CAB, *p), (CAB, *q), (-HALF, *q))
        self.face("Livery", *((CAB, *p) for p in reversed(outline)))
        self.face("Livery", *((-HALF, *p) for p in outline))

    def cab(self, levels):
        """Up through `levels`, (z, back, front, half the width)."""
        for (z0, a0, b0, h0), (z1, a1, b1, h1) in zip(levels, levels[1:]):
            low, high = [[(a, -h, z), (b, -h, z), (b, h, z), (a, h, z)]
                         for z, a, b, h in ((z0, a0, b0, h0), (z1, a1, b1, h1))]
            for i in range(4):
                j = (i + 1) % 4
                self.face("Cab front" if i == 1 else "Cab", low[i], low[j], high[j], high[i])
        z, a, b, h = levels[-1]
        self.face("Cab", (a, -h, z), (b, -h, z), (b, h, z), (a, h, z))

    def windscreen(self, low, high, panes):
        """On the front between two of the cab's levels: `panes`, (left, right)
        from -1 to 1, each of two triangles, dark, and the sky shining in it."""
        def at(u, v):
            z, _, x, half = (p + (q - p) * v for p, q in zip(low, high))
            return (x + PROUD, u * half, z + PROUD / 2)
        for u0, u1 in panes:
            a, b, c, d = at(u0, 0.1), at(u1, 0.1), at(u1, 0.92), at(u0, 0.92)
            self.face("Glass", a, c, d)
            self.face("Glass shine", a, b, c)

    def window(self, x0, x1, z0, z1, dark="Glass", light="Glass shine"):
        """On both sides, as the windscreen's panes."""
        y = SIDE + PROUD
        self.face(dark, (x0, -y, z0), (x1, -y, z1), (x0, -y, z1))
        self.face(light, (x0, -y, z0), (x1, -y, z0), (x1, -y, z1))
        self.face(dark, (x1, y, z0), (x0, y, z1), (x1, y, z1))
        self.face(light, (x1, y, z0), (x0, y, z0), (x0, y, z1))

    def wheels(self, radius=1.9):
        for x in (-6.5, 11.3):
            for s in (-1, 1):
                def ring(r, y):
                    return [(x + r * cos(a), s * y, radius + r * sin(a)) for a in (pi * (i + 0.5) / 4 for i in range(8))]
                self.prism("Tyre", ring(radius, SIDE - 1.4), ring(radius, SIDE + 0.12))
                hub = ring(radius * 0.45, SIDE + 0.18)
                self.face("Hub", *(hub if s < 0 else reversed(hub)))
        self.box("Black", -HALF + 0.6, HALF - 0.6, -2.6, 2.6, 0.8, FLOOR + 0.1)


def bonneted(m):
    """A cab with a short bonnet, and a windscreen of two panes."""
    m.cab([(FLOOR, CAB, HALF, SIDE), (4.6, CAB, HALF, SIDE), (5.4, CAB, 12.6, SIDE)])
    low, high = (5.4, CAB, 12.6, SIDE), (8.3, CAB, 11.2, 3.8)
    m.cab([low, high, (9.6, CAB + 0.4, 10.4, 2.7)])
    m.windscreen(low, high, [(-0.88, -0.1), (0.1, 0.88)])
    m.window(9.2, 11.1, 5.3, 7.8)


def flat_fronted(m):
    """A cab as long as its chassis, and a windscreen right across."""
    low, high = (4.4, CAB, HALF, SIDE), (7.9, CAB, 13.4, 3.9)
    m.cab([(FLOOR, CAB, HALF, SIDE), low, high, (9.6, CAB + 0.4, 12.2, 2.8)])
    m.windscreen(low, high, [(-0.85, 0.85)])
    m.window(11, 12.9, 4.3, 7.4)


def mail(cab):
    m = Vehicle()
    m.body(ARCH, "Roof")
    m.side("Livery dark", -HALF, -11.5, FLOOR, EAVES)
    for x in (-8, 6):
        m.side("Post", x, x + 1.4, FLOOR, EAVES)
        m.side("Livery bright", x - 2, x - 1, FLOOR, EAVES)
    m.side("Black", -2, 3, FLOOR + R, EAVES - R)
    cab(m)
    m.wheels()
    return m


def goods(cab):
    m = Vehicle()
    m.body(FLAT, "Canvas")
    # Ribbed: flanks too narrow to show by shading alone, as the goods van's.
    ribs = 8
    pitch = (CAB + HALF) / ribs
    for i in range(ribs):
        for s in (-1, 1):
            def at(d, out, z):
                x = i * pitch + d - HALF
                return (x if s < 0 else CAB - HALF - x, s * (SIDE + out), z)
            z0, z1 = FLOOR, 8.4
            m.face("Livery dark", at(0, 0, z0), at(pitch / 2, 0.35, z0), at(pitch / 2, 0.35, z1), at(0, 0, z1))
            m.face("Livery bright", at(pitch / 2, 0.35, z0), at(pitch, 0, z0), at(pitch, 0, z1), at(pitch / 2, 0.35, z1))
    cab(m)
    m.wheels()
    return m


def bus(cab):
    m = Vehicle()
    m.body(ARCH, "Livery roof")
    m.side("Livery bright", -HALF, CAB, EAVES - R, EAVES)
    m.side("Livery dark", -HALF, CAB, FLOOR, FLOOR + R)
    for x in (-12.2, -5.8, 0.8):
        m.window(x, x + 5, 3.4, EAVES - R, "Window", "Window shine")
    cab(m)
    m.wheels()
    return m


VEHICLES = [("MPS Mail Truck", lambda: mail(bonneted)), ("Reynard Mail Truck", lambda: mail(flat_fronted)),
            ("Balogh Goods Truck", lambda: goods(bonneted)), ("Craighead Goods Truck", lambda: goods(flat_fronted)),
            ("MPS Regal Bus", lambda: bus(bonneted)), ("Hereford Leopard Bus", lambda: bus(flat_fronted))]
# Direction N to NW: turn, and the vehicle's scale in that view, as the sprites
# are drawn shorter the more they point away.
END_ON, DIAGONAL, SIDE_ON = (0.72, 1, 1), (0.75, 0.95, 0.9), (1, 1, 1)
VIEWS = [(90 - 45 * i, (END_ON, DIAGONAL, SIDE_ON, DIAGONAL)[i % 4]) for i in range(8)]


def make_street(meshes, materials, pixels):
    scene = make_scene(PREFIX + " Street", 160, 96, pixels, False)
    ground = Model()
    ground.box("Grass", -260, 260, -260, 260, -2, -0.4)
    ground.box("Asphalt", -260, 260, -13, 13, -0.4, 0)
    for i in range(-20, 21):
        ground.box("Line", i * 12 - 3, i * 12 + 3, -0.5, 0.5, 0, 0.05)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0), 45)
    along, across = Vector((1, 1, 0)).normalized(), Vector((-1, 1, 0)).normalized()
    for i, (name, mesh) in enumerate(meshes.items()):
        # On the left of the road, as on the map.
        away = i % 2 == 0
        spot = along * ((i - 2.5) * 32) + across * (6.5 if away else -6.5)
        snap(place(scene, f"{PREFIX} {name}", mesh, spot, 45 if away else -135, DIAGONAL),
             scene.camera.rotation_euler.to_matrix())
    return scene


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    meshes = {name: model().mesh(name, PREFIX, materials) for name, model in VEHICLES}
    sheet = make_sheet(PREFIX + " Sheet", "trucks.png", (32, 32), meshes, VIEWS, pixels)
    return make_street(meshes, materials, pixels), sheet, triangles(meshes)


def export():
    return write_models("vehicles/roadmodels.js", "ROAD_VEHICLES", "build_road.py", "trucks and buses", LIGHT, MIDDLE,
                        MATERIALS, [model() for _, model in VEHICLES])
