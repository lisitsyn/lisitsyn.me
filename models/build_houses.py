"""Build low-poly models of the towns' buildings in Blender, after OpenGFX's
sprites of them in assets/images/opengfx/town.png, with the look of
openttd_look.py.

build() makes the scene "Houses Street", each building once. export() writes
them for the page (assets/js/render/houses.js). Run inside Blender 5.x, or on
their own:

    Blender --background --factory-startup --python models/build_houses.py

Measures are in world units from the tile's north corner, 16 to a tile, and z
in sprite pixels up. The viewer sees the walls that look to +x and to +y; the
others are for the window that turns the building round.
"""
import sys
from math import cos, pi, radians, sin
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_buildings import HEADER, LIGHT, MATERIALS as BUILDINGS, Part  # noqa: E402
from openttd_look import (clean, make_materials, make_scene, pixel_group, place, triangles, write_models)  # noqa: E402

PREFIX = "Houses"


def tone(ramp, left, right, dither=0.0):
    """A material by the steps of its ramp on the walls the viewer sees, the
    dark one on the left and the right one: 0.08 and 0.86 of the light reach
    them, and 0.51 a flat roof."""
    gain = (right - left) / 0.78
    return (ramp, left - 0.08 * gain, gain, 0.0, dither)


# What a building of several colours is painted with: the page picks one.
COLOURS = {
    "red": ("Brick", 2.9, 5.4, 1.6), "white": ("Ash", 6.4, 7.9, 1.2), "blue": ("Zinc", 2.5, 4.6, 1.2), "brown": ("Umber", 2.3, 4, 1.8),
    "orange": ("Umber", 2.6, 6.2, 1.4), "bright": ("Bright red", 1.5, 3.2, 0.6), "stone": ("Stone", 3.4, 5.1, 1.4),
}
MATERIALS = {
    **{name: BUILDINGS[name] for name in ("Glass", "Glass shade", "Dark", "Grass", "Earth")},
    "Wall": tone(*COLOURS["red"]),
    "Ledge": tone("Brick", 4.2, 6.5),
    **{f"Wall {name}": tone(*look) for name, look in COLOURS.items()},
    **{f"Ledge {name}": tone(ramp, left + 1.3, right + 1.3) for name, (ramp, left, right, _) in COLOURS.items()},
    "Brick": tone(*COLOURS["red"]),
    "Brick edge": tone("Brick", 4, 6),
    "Brown brick": tone(*COLOURS["brown"]),
    "Rust": tone("Brick", 2.6, 4.2, 0.6),
    "Render": tone("Plaster", 2.8, 3.9, 1.4),
    "Sandstone": tone(*COLOURS["stone"]),
    "Grey stone": tone("Ash", 3.2, 4.9, 1.8),
    "Boards": tone("Timber", 2.5, 4.5, 1),
    "Tiles": ("Clay", 2, 2, 0.0, 2.8),
    "Red tiles": ("Maroon", 3.6, 1.8, 0.0, 4.6),
    "Red roof": tone("Maroon", 7, 8.4, 3.6),
    "Straw": ("Straw", 2, 1.8, 0.0, 3.6),
    "Slates": ("Ash", 1.7, 1.4, 0.0, 2.2),
    "White wall": tone(*COLOURS["white"]),
    "Arch": tone("Ash", 3, 4.6, 0.8),
    "White": ("White", 0.8, 4.6, 0.0, 0.0),
    "Coping": tone("Ash", 5.4, 7),
    "Sill": tone("Stone", 4.4, 6),
    "Felt": ("Grey", 2.0, 1.4, 0.0, 1.8),
    "Gravel": tone("Ash", 3.4, 3.8, 1.4),
    "Asphalt": tone("Ash", 2.4, 2.6, 1),
    "Door": ("Brown", 0.6, 2.2, 0.0, 0.0),
    "Lamp": BUILDINGS["Edge light"],
    "Water": ("Pool", 0.6, 2.4, 0.0, 3.2),
    "Spray": ("Pool", 3.4, 2.4, 0.0, 2.0),
    "Paving": ("Metal", 2.4, 2.0, 0.0, 1.8),
    "Joint": tone("Quay", 0.5, 1.7, 0.8),
    **{f"Quay {i}": tone("Quay", 2 + i * 0.6, 4.2 + i * 0.7, 1) for i in range(3)},
    "Quay coping": tone("Quay", 4.1, 6.4, 0.8),
    "Panel": tone("Ash", 5.9, 9, 0.1),
    "Moulding": tone("Quay", 2.2, 4.5),
    "Helipad": tone("Ash", 3.2, 3.6, 1.4),
    "Helipad edge": tone("Ash", 5, 7),
    "Helipad rim": tone("Ash", 1, 1.4, 1.2),
    "Forecourt": tone("Ash", 3, 3.4, 1.4),
    "Lawn": ("Grass", 2.6, 1.8, 0.0, 1.6),
    "Hill": ("Grass", 0.0, 6.2, 0.0, 2.0),
    "Bank": ("Grass", 0.2, 1.6, 0.0, 1.4),
    "Path": tone("Ash", 0.8, 1.2, 1.2),
    "Pond": ("Pool", 0.6, 2.4, 0.0, 3.2),
    "Bench": ("Clay", 0.8, 3.0, 0.0, 0.0),
}
SIDES = ("+x", "+y", "-x", "-y")


class House(Part):
    def ring(self, material, outline, z0, z1, inner=None):
        """Walls up from `outline`, points anticlockwise from above as (x, y), or
        a roof's slopes up to `inner`, as many points."""
        inner = inner or outline
        for i, (p, q) in enumerate(zip(outline, outline[1:] + outline[:1])):
            a, b = inner[i], inner[(i + 1) % len(inner)]
            self.quad(material, (*p, z0), (*q, z0), (*b, z1), (*a, z1))

    def on(self, side, wall, material, a, b, z0, z1, out=0.05):
        """A plate on a wall as lights() has them, from a to b along it."""
        at = wall + (out if side[0] == "+" else -out)
        points = [(at, p, z) if side[1] == "x" else (p, at, z) for p, z in ((a, z0), (b, z0), (b, z1), (a, z1))]
        self.face(material, *(points if side in ("+x", "-y") else reversed(points)))

    def windows(self, side, wall, places, floors, wide=1.3, tall=3.4, sill="Sill"):
        """Rows of windows with sills, their feet at each of `floors`."""
        for z in floors:
            for s in places:
                if sill:
                    self.on(side, wall, sill, s - 0.15, s + wide + 0.15, z - 0.9, z, 0.08)
            self.lights(side, wall, places, z, z + tall, wide)

    def row(self, side, wall, a, b, floors, every=2.0, wide=1.1, tall=3.4, sill="Coping"):
        """Windows spread evenly along a wall from a to b, about one to `every`."""
        n = max(1, round((b - a) / every))
        step = (b - a) / n
        self.windows(side, wall, [a + (i + 0.5) * step - wide / 2 for i in range(n)], floors, wide, tall, sill)

    def around(self, box, floors, sides=SIDES, **how):
        """Rows of windows on the walls of `box`, (x0, x1, y0, y1)."""
        x0, x1, y0, y1 = box
        for side in sides:
            along = (y0, y1) if side[1] == "x" else (x0, x1)
            self.row(side, {"+x": x1, "-x": x0, "+y": y1, "-y": y0}[side], along[0] + 0.3, along[1] - 0.3, floors, **how)

    def rib(self, material, side, wall, s, z0, z1, half=0.3, out=0.3):
        """An upright strip `out` from a wall, at s along it."""
        near, far = sorted((wall, wall + (out if side[0] == "+" else -out)))
        self.box(material, *((near, far, s - half, s + half) if side[1] == "x" else (s - half, s + half, near, far)), z0, z1)

    def band(self, material, box, z0, z1, out=0.25):
        """A moulding round the walls of `box`."""
        x0, x1, y0, y1 = box
        self.box(material, x0 - out, x1 + out, y0 - out, y1 + out, z0, z1)
        self.face(material, *((x, y, z0) for x, y in ((x0 - out, y0 - out), (x0 - out, y1 + out), (x1 + out, y1 + out), (x1 + out, y0 - out))))

    def flat_roof(self, box, z, coping, roof, high=1.6, inset=0.45):
        """A flat roof sunk behind a coping, whose top is `high` over the walls."""
        x0, x1, y0, y1 = box

        def corners(o):
            return [(x0 + o, y0 + o), (x1 - o, y0 + o), (x1 - o, y1 - o), (x0 + o, y1 - o)]
        self.ring(coping, corners(0), z, z + high)
        self.ring(coping, corners(0), z + high, z + high, corners(inset))
        self.ring(coping, corners(inset)[::-1], z + 0.1, z + high)
        self.slab(roof, x0 + inset, x1 - inset, y0 + inset, y1 - inset, z + 0.1)

    def mansard(self, box, z0, z1, tiles, coping, roof, inset=1.5):
        """Steep tiles up to a flat roof."""
        x0, x1, y0, y1 = box
        inner = (x0 + inset, x1 - inset, y0 + inset, y1 - inset)

        def corners(a, b, c, d):
            return [(a, c), (b, c), (b, d), (a, d)]
        self.ring(tiles, corners(x0, x1, y0, y1), z0, z1, corners(*inner))
        self.flat_roof(inner, z1, coping, roof, 0.9, 0.5)

    def hipped(self, material, x0, x1, y0, y1, eave, ridge):
        """A roof that slopes to all four sides from a short ridge along x."""
        y, a, b = (y0 + y1) / 2, x0 + 0.4 * (x1 - x0), x1 - 0.4 * (x1 - x0)
        self.quad(material, (x1, y1, eave), (x0, y1, eave), (a, y, ridge), (b, y, ridge))
        self.quad(material, (x0, y0, eave), (x1, y0, eave), (b, y, ridge), (a, y, ridge))
        self.face(material, (x1, y0, eave), (x1, y1, eave), (b, y, ridge))
        self.face(material, (x0, y1, eave), (x0, y0, eave), (a, y, ridge))

    def chimney(self, x, y, z0, z1, material="Brick edge", half=0.55):
        self.box(material, x - half, x + half, y - half, y + half, z0, z1, "Coping" if material == "Grey stone" else material)

    def moved(self, dx, dy):
        self.vertices = [(x + dx, y + dy, z) for x, y, z in self.vertices]
        return self

    def mirrored(self):
        """With x and y changed about."""
        self.vertices = [(y, x, z) for x, y, z in self.vertices]
        self.faces = [tuple(reversed(f)) for f in self.faces]
        return self


def garden(m, *paths):
    m.box("Earth", 0, 16, 0, 16, -1.6, 0, "Grass")
    for path in paths:
        m.slab("Paving", *path, 0.05)
    return m


# The small houses.
def gabled(m, box, eave, ridge, along, wall, roof, end=None, door=None, floors=(1.9, 7.4), sill="Sill"):
    """A house under a ridge along x or y, its walls at the ends of it faced
    with `end` between quoins; `door`: (side, where along it)."""
    x0, x1, y0, y1 = box
    m.walls(wall, x0, x1, y0, y1, 0, eave)
    m.gable(roof, x0, x1, y0, y1, eave, ridge, along, ends=wall, over=0.2)
    if end:
        for side in SIDES:
            if side[1] != along:
                continue
            at = {"+x": x1, "-x": x0, "+y": y1, "-y": y0}[side]
            a, b = (y0, y1) if along == "x" else (x0, x1)
            m.on(side, at, end, a + 0.6, b - 0.6, 0.6, eave, 0.03)
            at += 0.03 if side[0] == "+" else -0.03
            points = [(a + 0.6, eave), (b - 0.6, eave), ((a + b) / 2, ridge - 1.9)]
            points = [(at, s, z) if along == "x" else (s, at, z) for s, z in points]
            m.face(end, *(points if side in ("+x", "-y") else reversed(points)))
    m.around(box, floors, every=2.4, wide=1.2, tall=3, sill=sill)
    if door:
        side, s = door
        at = {"+x": x1, "-x": x0, "+y": y1, "-y": y0}[side]
        m.on(side, at, wall, s - 1.1, s + 1.1, 0, 5.2, 0.09)
        m.on(side, at, "Door", s - 0.55, s + 0.55, 0, 4.8, 0.12)


def annexe(m, box, high, wall, roof="Felt", coping=None):
    """A low, flat-roofed one."""
    x0, x1, y0, y1 = box
    m.walls(wall, x0, x1, y0, y1, 0, high)
    m.flat_roof(box, high, coping or wall, roof, 0.7, 0.45)
    m.around(box, (1.9,), every=2.6, wide=1.3, tall=3, sill=None)


def lean_to(m, x0, x1, y0, y1, low, high, wall, roof):
    """Against the wall at y0, its roof down to the front."""
    m.walls(wall, x0, x1, y0, y1, 0, low)
    m.face(roof, (x1 + 0.2, y1 + 0.3, low), (x0 - 0.2, y1 + 0.3, low), (x0 - 0.2, y0, high), (x1 + 0.2, y0, high))
    m.face(wall, (x1, y0, low), (x1, y1, low), (x1, y0, high))
    m.face(wall, (x0, y1, low), (x0, y0, low), (x0, y0, high))
    m.row("+y", y1, x0, x1, (1.7,), 2.4, 1.2, 2.8, None)


def cottage(wall="Brown brick", end="Render", roof="Tiles", pot="Brick edge"):
    m = House()
    gabled(m, (3.4, 11, 3.8, 8.6), 11.6, 18, "x", wall, roof, end, ("+y", 7.2))
    m.chimney(4.3, 6.2, 14.5, 18.4, pot)
    return m


def town_house():
    m = House()
    gabled(m, (7.4, 11.2, 4.4, 12.2), 12, 17.4, "y", "Brown brick", "Tiles", "Render", ("+x", 8.2))
    m.chimney(9.3, 5.2, 14.5, 18)
    return m


def bungalow(wall="Sandstone", roof="Slates", pot="Sandstone"):
    m = House()
    m.walls(wall, 8, 13, 4.8, 9.2, 0, 5.6)
    m.gable(roof, 8, 13, 4.8, 9.2, 5.6, 10.4, "x", ends=wall)
    m.walls(wall, 3, 10.2, 6.2, 13, 0, 5.6)
    m.hipped(roof, 3, 10.2, 6.2, 13, 5.6, 11.8)
    m.row("+x", 13, 5, 9, (1.5,), 2, 1.2, 2.8, None)
    m.row("+y", 13, 3.2, 10, (1.5,), 2.2, 1.3, 2.8, None)
    m.row("-x", 3, 6.4, 12.8, (1.5,), 2.4, 1.2, 2.8, None)
    m.row("-y", 6.2, 3.2, 8, (1.5,), 2.4, 1.2, 2.8, None)
    m.on("+x", 10.2, "Door", 10, 11.2, 0, 4.6)
    m.chimney(4.4, 9.6, 6.5, 14, pot)
    return m


def with_annexe(wall="Brick", roof="Straw", flat="Felt", pot="Brick edge"):
    m = House()
    gabled(m, (1.9, 6, 4.6, 13), 10.4, 16.6, "y", wall, roof, None, ("+x", 11.2))
    annexe(m, (6, 8.6, 2.4, 9.8), 7, wall, flat, pot if pot != "Brick edge" else "Brick edge")
    m.chimney(3.95, 5.4, 12.5, 16.2, pot)
    return m


def tall_gabled():
    m = House()
    gabled(m, (2.2, 6.6, 1.2, 8.8), 12.4, 17, "y", "Brick", "Slates", None, ("+x", 6.9))
    annexe(m, (6.6, 10.6, 2, 4.8), 6.4, "Brick", "Brick edge", "Brick edge")
    m.chimney(4.4, 5, 15.5, 18.6)
    return m


def red_roofed():
    m = House()
    gabled(m, (4, 12, 3.6, 8), 11.6, 17.6, "x", "Brick", "Red tiles", None, ("+y", 10.6))
    annexe(m, (2.2, 9, 8, 10.4), 7.2, "Brick", "Red tiles", "Brick edge")
    m.chimney(5, 5.8, 15, 18)
    return m


def with_garage():
    m = House()
    gabled(m, (2, 9.5, 3.2, 8.2), 11.6, 17, "x", "Brick", "Tiles", None, ("+y", 8.2))
    annexe(m, (2.2, 4.8, 8.2, 11.8), 6.4, "Brick", "Brick edge", "Brick edge")
    m.chimney(6.6, 5.7, 15.5, 18.6)
    return m


def old_house(wall="Brown brick", roof="Red tiles", low="Red tiles", pot="Brick edge"):
    m = House()
    gabled(m, (6.2, 10.7, 2.2, 9.6), 10.8, 16.4, "y", wall, roof, None, ("+x", 7.2), (1.7, 6.8))
    lean_to(m, 6.4, 10.6, 9.6, 12.2, 5.4, 8.4, wall, low)
    m.chimney(8.4, 9.3, 8, 18.4, pot)
    return m


def stone_house(box, roof, chimney):
    """Its end towards the viewer bowed out."""
    m = House()
    x0, x1, y0, y1 = box
    gabled(m, (x0, x1 - 1, y0, y1), 11.4, 16.6, "x", "Grey stone", roof, None, None, sill="Coping")
    bow = [(x1 - 1, y0), (x1, y0 + 1.3), (x1, y1 - 1.3), (x1 - 1, y1)]
    for (ax, ay), (bx, by) in zip(bow, bow[1:]):
        m.face("Grey stone", (ax, ay, 0), (bx, by, 0), (bx, by, 11), (ax, ay, 11))
        m.face("Grey stone", (ax, ay, 11), (bx, by, 11), (x1 - 1, (y0 + y1) / 2, 15))
    m.windows("+x", x1, ((y0 + y1) / 2 - 0.6,), (2, 7), 1.2, 2.8, None)
    m.chimney(*chimney, 13, 16.4, "Grey stone")
    return m


def plain_house():
    m = House()
    gabled(m, (7.4, 11.8, 3, 10.8), 11.4, 16.6, "y", "Brick", "Red tiles", None, ("+x", 6.8))
    m.chimney(9.6, 3.9, 14, 17)
    return m


def tall_chimney():
    m = House()
    gabled(m, (2.5, 6.2, 2.4, 12), 11.6, 16, "y", "Brick", "Red tiles", None, ("+x", 6.8))
    m.box("Brick edge", 3.7, 5, 12, 12.9, 0, 18)
    return m


def manor(shift, wall, roof, pot):
    """Two wings at a right angle, a dormer over the door between them."""
    m = House()
    dx, dy = shift
    x0, x1, y0, y1 = 3.6 + dx, 11 + dx, 2.8 + dy, 12.2 + dy
    for box, along in (((x0, x1, y0, y0 + 4.6), "x"), ((x0, x0 + 4.7, y0, y1), "y")):
        m.walls(wall, *box, 0, 8.6)
        m.gable(roof, *box, 8.6, 12.6, along, ends=wall)
    m.windows("+x", x1, (y0 + 0.8, y0 + 2.7), (1.6, 7), 1.2, 2.9, None)
    m.windows("+y", y1, (x0 + 0.8, x0 + 2.8), (1.6, 7), 1.2, 2.9, None)
    m.windows("+x", x0 + 4.7, (y0 + 5.2, y0 + 8), (1.6,), 1.3, 2.9, None)
    m.windows("+y", y0 + 4.6, (x0 + 6.5,), (1.6,), 1.3, 2.9, None)
    m.on("+y", y0 + 4.6, "Door", x0 + 5, x0 + 6.1, 0, 4.8)
    m.row("-x", x0, y0, y1, (1.6,), 2.6, 1.2, 2.9, None)
    m.row("-y", y0, x0, x1, (1.6,), 2.6, 1.2, 2.9, None)
    m.chimney(x0 + 2.4, y0 + 2.4, 11, 14.6, pot)
    return m


# The towns' blocks.
def flats():
    m = House()
    a, b, c, eave, top = 1.9, 10.1, 11.7, 15.6, 19.8

    def outline(out):
        """The L of its walls, a step at the corner towards the viewer."""
        return [(a - out, a - out), (c + out, a - out), (c + out, b + out), (b + out, b + out), (b + out, c + out), (a - out, c + out)]
    m.ring("Brick", outline(0), 0, eave)
    m.ring("Tiles", outline(0.2), eave - 0.4, top, outline(-1.6))
    # A brick coping round the roof, which sinks behind it.
    m.ring("Brick edge", outline(-1.6), top, top + 1.2)
    m.ring("Brick edge", outline(-1.6), top + 1.2, top + 1.2, outline(-2.1))
    m.ring("Brick", outline(-2.1)[::-1], top + 0.2, top + 1.2)
    inner = outline(-2.1)
    for x1, y0, y1 in ((inner[1][0], inner[0][1], inner[2][1]), (inner[3][0], inner[2][1], inner[4][1])):
        m.slab("Tiles", inner[0][0], x1, y0, y1, top + 0.2)
    floors = (1.2, 6.2, 11.2)
    for side in ("+x", "+y"):
        m.windows(side, c, (2.5, 4.35, 6.2, 8.05), floors, 1.2, 3.2, "Brick edge")
    for side in ("-x", "-y"):
        m.windows(side, a, (2.8, 5, 7.2, 9.4), floors, 1.2, 3.2, "Brick edge")
    m.windows("+y", b, (b + 0.2,), floors[1:], 1.1, 3.2, "Brick edge")
    m.on("+y", b, "Door", b + 0.2, c - 0.2, 0, 4.6)
    return m


def flats_corner():
    """Two wings of four floors, the way in where they meet."""
    m = House()
    a, b, c, high = 3.3, 7.6, 12.5, 23.6

    def outline(out):
        return [(a - out, a - out), (c + out, a - out), (c + out, b + out), (b + out, b + out), (b + out, c + out), (a - out, c + out)]
    m.ring("Brick", outline(0), 0, high)
    m.ring("Brick edge", outline(0.1), high, high + 1.2)
    m.ring("Brick edge", outline(0.1), high + 1.2, high + 1.2, outline(-0.5))
    inner = outline(-0.5)
    m.slab("Gravel", inner[0][0], inner[1][0], inner[0][1], inner[2][1], high + 0.9)
    m.slab("Gravel", inner[0][0], inner[3][0], inner[2][1], inner[4][1], high + 0.9)
    m.ring("Brick", outline(-0.5)[::-1], high + 0.9, high + 1.2)
    floors = [1.4 + 5.7 * k for k in range(4)]
    for side in ("+x", "+y"):
        m.row(side, c, a + 0.2, b - 0.2, floors, 2, 1.2, 3.4, "Brick edge")
        m.row(side, b, b + 0.4, c - 0.2, floors[1:] if side == "+y" else floors, 2.2, 1.2, 3.4, "Brick edge")
    for side in ("-x", "-y"):
        m.row(side, a, a + 0.2, c - 0.2, floors, 2.1, 1.2, 3.4, "Brick edge")
    m.on("+y", b, "Door", b + 0.5, b + 2, 0, 5)
    return m


def flats_rendered():
    """One block, rendered at the front between its brick ends."""
    m = House()
    box = x0, x1, y0, y1 = 2.2, 13.2, 1.8, 12.2
    high, floors = 22.4, [1.4 + 5.4 * k for k in range(4)]
    m.walls("Brown brick", *box, 0, high)
    m.flat_roof(box, high, "Brick edge", "Red roof")
    m.on("+y", y1, "Render", 4.6, 10.8, 0, high, 0.03)
    m.around(box, floors, every=1.9, wide=1.2, tall=3.4, sill=None)
    m.on("+y", y1, "Door", 7, 8.4, 0, 4.8, 0.09)
    hut = (2.2, 4.8, 1.8, 8)
    m.walls("Brown brick", *hut, high, high + 3.4)
    m.flat_roof(hut, high + 3.4, "Brick edge", "Red roof", 1)
    m.rounds(7.6, 7.6, [("Brown brick", 1.7, high, 1.7, high + 5), ("Brick edge", 1.7, high + 5), ("Dark", 0.9, high + 5.05)], 10)
    return m


def tower():
    m = House()
    x0, x1, y0, y1, low, high = 0.9, 14.9, 3.2, 15.2, 23, 71
    # Set back a little under the floors above: two of them over an arcade.
    a0, a1, b0, b1 = x0 + 0.5, x1 - 0.5, y0 + 0.5, y1 - 0.5
    m.walls("White wall", a0, a1, b0, b1, 0, low)
    m.face("Dark", (x0, y0, low), (x0, y1, low), (x1, y1, low), (x1, y0, low))
    m.walls("White wall", x0, x1, y0, y1, low, high)
    # A bay is 2 units, 4 pixels, so all look alike.
    for side, foot, wall, start, end in (("+x", a1, x1, y0, y1), ("-x", a0, x0, y0, y1), ("+y", b1, y1, x0, x1), ("-y", b0, y0, x0, x1)):
        bays = [start + 2 * i for i in range(round((end - start) / 2))]
        for i in range(1, len(bays) - 1, 2):
            m.on(side, foot, "Dark" if i == 3 else "Arch", bays[i], bays[i] + 1.5, 0, 6.6)
        m.windows(side, foot, [s + 0.6 for s in bays], (10, 16.4), 1, 3.4, None)
        m.windows(side, wall, [s + 0.5 for s in bays], [low + 1.4 + 5.8 * k for k in range(8)], 1.1, 3.6, None)
        for s in bays[1:]:
            m.rib("Rust", side, wall, s, low, high)
    m.flat_roof((x0 - 0.3, x1 + 0.3, y0 - 0.3, y1 + 0.3), high, "White", "Felt", 1.6, 0.7)
    return m


def glass_tower():
    m = House()
    podium, box = (1, 12.4, 0.2, 14.4), (1.5, 11.9, 0.5, 14)
    low, high = 15, 75
    m.walls("White wall", *podium, 0, low)
    m.band("White", podium, 9, 9.8, 0.1)
    m.flat_roof(podium, low, "White", "Gravel", 0.8, 0.3)
    m.on("+y", podium[3], "Dark", 4.4, 7.4, 0, 6.6)
    x0, x1, y0, y1 = box
    m.walls("Glass", *box, low, high)
    floors = 6
    storey = (high - low) / floors
    for side, wall, a, b in (("+x", x1, y0, y1), ("-x", x0, y0, y1), ("+y", y1, x0, x1), ("-y", y0, x0, x1)):
        n = round((b - a) / 2)
        step = (b - a) / n
        for i in range(n):
            m.on(side, wall, "Glass shade", a + i * step, a + (i + 0.5) * step, low, high, 0.04)
        for i in range(n + 1):
            m.rib("Arch", side, wall, min(max(a + i * step, a + 0.2), b - 0.2), low, high, 0.2, 0.15)
        for k in range(1, floors + 1):
            m.on(side, wall, "Gravel", a, b, low + k * storey - 1, low + k * storey, 0.2)
    m.flat_roof((x0 - 0.15, x1 + 0.15, y0 - 0.15, y1 + 0.15), high, "Arch", "Felt", 1.2)
    # The red arch before it, on two drums, with its spikes.
    x, a, b, top = 14, 4, 10.2, 62
    for y in (a, b):
        m.rounds(x, y, [("Felt", 1.35, 0, 1.35, 15), ("Dark", 1.35, 15)], 8)
        m.box("Rust", x - 0.6, x + 0.6, y - 0.75, y + 0.75, 15, top)
    mid = (a + b) / 2
    arc = [(a, top), (a + 0.6, top + 5), (mid - 1, top + 8.4), (mid + 1, top + 8.4), (b - 0.6, top + 5), (b, top)]
    for (p, z), (q, w) in zip(arc, arc[1:]):
        m.frame("Rust", (x, p, z), (x, q, w), 1.5)
    for k in range(4):
        z = 24 + 10 * k
        m.frame("Rust", (x, a, z + 2), (x, b, z + 2), 1)
        for y, way in ((a, -1), (b, 1)):
            foot = [(x + a, y + way * 0.7, z + b) for a, b in ((-0.8, -1.5), (0.8, -1.5), (0.8, 3), (-0.8, 3))]
            tip = (x, y + way * 3.2, z + 2)
            for i in range(4):
                p, q = foot[i], foot[(i + 1) % 4]
                m.face("Brick edge", *((p, q, tip) if way < 0 else (q, p, tip)))
    return m


def blocks_joined():
    """A block of brick piers before a grey one under red tiles."""
    m = House()
    back, front = (0.1, 7.6, 0.1, 15.6), (7.6, 15.6, -0.2, 15.8)
    m.walls("Grey stone", *back, 0, 39)
    m.mansard(back, 39, 46, "Red tiles", "Coping", "Red roof")
    m.around(back, [1.6 + 5.9 * k for k in range(6)], ("-x", "+y", "-y"), every=2.6, wide=1.3, sill="Gravel")
    m.walls("Brick", *front, 0, 42.4)
    m.flat_roof(front, 42.4, "Brick edge", "Gravel")
    for side, wall, a, b in (("+x", 15.6, -0.2, 15.8), ("+y", 15.8, 7.6, 15.6), ("-y", -0.2, 7.6, 15.6)):
        n = round((b - a) / 2)
        step = (b - a) / n
        m.windows(side, wall, [a + i * step + 0.45 for i in range(n)], [3 + 5.6 * k for k in range(7)], 1.1, 3.6, "Rust")
        for i in range(n + 1):
            m.rib("Rust", side, wall, min(max(a + i * step, a + 0.25), b - 0.25), 0, 42.4, 0.25, 0.2)
    return m


def blocks_gabled():
    """A painted block under red tiles before a grey one with a brown roof."""
    m = House()
    back, front = (0.1, 8, 0.1, 15.8), (8, 15.8, 0.1, 15.8)
    m.walls("Grey stone", *back, 0, 33)
    m.gable("Tiles", *back, 33, 43, "y", ends="Grey stone", over=0.1)
    m.around(back, [1.6 + 5.8 * k for k in range(5)], ("-x", "+y", "-y"), every=2.6, wide=1.3, sill="Gravel")
    m.windows("+y", 15.8, (2.6, 4.6), (32,), 1.1, 3.4, None)
    m.walls("Wall", *front, 0, 38.6)
    m.mansard(front, 38.6, 44.6, "Red tiles", "Brick edge", "Red roof")
    m.around(front, [2 + 6 * k for k in range(6)], ("+x", "+y", "-y"), every=2.6, wide=1.4, tall=3.6, sill="Ledge")
    return m


def blocks_dormered():
    """A sandstone block behind a painted one of steep gables."""
    m = House()
    back = (0.1, 15.8, 0.1, 8)
    m.walls("Sandstone", *back, 0, 51)
    m.mansard(back, 51, 58.6, "Slates", "Sandstone", "Gravel")
    m.around(back, [1.8 + 6.2 * k for k in range(8)], ("+x", "-x", "-y"), every=2.6, wide=1.3, sill="Sill")
    m.around(back, [32.8 + 6.2 * k for k in range(3)], ("+y",), every=2.6, wide=1.3, sill="Sill")
    m.band("Sandstone", back, 14.2, 15, 0.2)
    x0, x1, y0, y1, eave = 0.1, 15.8, 8, 15.8, 27.4
    m.walls("Wall", x0, x1, y0, y1, 0, eave)
    m.gable("Slates", x0, x1, y0, y1, eave, 40, "x", ends="Wall", over=0.1)
    m.around((x0, x1, y0, y1), [2 + 6.6 * k for k in range(4)], ("+x", "+y", "-x"), every=2.6, wide=1.4, tall=3.6, sill="Ledge")
    m.windows("+x", x1, (11.3,), (29,), 1.2, 3.6, "Ledge")
    m.band("Ledge", (x0, x1, y0 + 0.5, y1), 13.4, 14.2, 0.15)
    # Two gables over the front.
    for s in (3.9, 11.8):
        m.face("Wall", (s + 2.7, y1 + 0.04, eave), (s - 2.7, y1 + 0.04, eave), (s, y1 + 0.04, eave + 9.6))
        back_y = y1 - 9.6 * 3.9 / 12.6
        m.face("Slates", (s + 2.9, y1 + 0.1, eave - 0.7), (s, y1 + 0.1, eave + 9.8), (s, back_y, eave + 9.8))
        m.face("Slates", (s, y1 + 0.1, eave + 9.8), (s - 2.9, y1 + 0.1, eave - 0.7), (s, back_y, eave + 9.8))
        m.windows("+y", y1 + 0.05, (s - 0.6,), (29,), 1.2, 3.6, "Ledge")
    return m


def blocks_white():
    """White offices with a brown attic before a brick block."""
    m = House()
    back, front = (-0.3, 6.4, 0.2, 15.4), (6.4, 14.6, 0.6, 15)
    m.walls("Brick", *back, 0, 39)
    m.mansard(back, 39, 48, "Red tiles", "Brick edge", "Red roof")
    m.around(back, [2 + 5.9 * k for k in range(6)], ("-x", "+y", "-y"), wide=1.2, sill="Brick edge")
    m.walls("White wall", *front, 0, 29.4)
    m.mansard(front, 29.4, 35, "Tiles", "Coping", "Tiles", 1.2)
    m.around(front, (1.8, 10, 17, 23.6), ("+x", "+y", "-y"), every=2.6, wide=1.4, tall=3.8)
    m.band("White", front, 7.6, 8.5, 0.2)
    for a, b in ((4, 6), (10.4, 12.4)):  # its recessed bays
        m.on("+x", 14.6, "Arch", a - 0.3, b + 0.3, 9, 28, 0.02)
        m.on("+x", 14.6, "Glass", a + 0.1, b - 0.1, 10, 27, 0.1)
    for a, b in ((2, 4), (6, 11), (12.4, 14.4)):  # the attic's windows
        m.box("Coping", 13.4, 14.4, a, b, 30, 33.8)
        m.on("+x", 14.4, "Glass shade", a + 0.35, b - 0.35, 30.8, 33.2)
    return m


def offices():
    """Three floors of painted panels in a grey frame."""
    m = House()
    box = x0, x1, y0, y1 = 2.1, 14.1, 2.1, 14.1
    m.walls("Gravel", *box, 0, 30)
    for k in range(6):  # the cornice's mouldings
        m.band("Arch" if k % 3 == 2 else "Coping", box, 30 + k, 31 + k, 0.25)
    m.flat_roof((x0 - 0.25, x1 + 0.25, y0 - 0.25, y1 + 0.25), 36, "Coping", "Asphalt", 1)
    for side, wall in (("+x", x1), ("-x", x0), ("+y", y1), ("-y", y0)):
        for a in (3.2, 9.2):
            for z in (2, 12, 22):
                m.on(side, wall, "Wall", a, a + 4, z, z + 7.8)
                for s in (a + 0.7, a + 2.1):
                    m.on(side, wall, "Ledge", s - 0.1, s + 1.3, z + 1.8, z + 6, 0.07)
                    m.lights(side, wall + (0.05 if side[0] == "+" else -0.05), (s,), z + 2.1, z + 5.8, 1.2)
        for s in (2.6, 8.2, 13.8):
            m.rib("Coping", side, wall, s, 0, 30, 0.35, 0.2)
    return m


def warehouse():
    m = House()
    x0, x1, y0, y1, eave = 0.1, 12.2, 1, 11.7, 19.6
    mid = (y0 + y1) / 2
    m.walls("Boards", x0, x1, y0, y1, 0, eave)
    for a, b in ((y0, mid), (mid, y1)):
        m.gable("Felt", x0, x1, a, b, eave, eave + 4, "x", ends="Boards", over=0.15)
    for side, wall, a, b in (("+x", x1, y0, y1), ("-x", x0, y0, y1), ("+y", y1, x0, x1), ("-y", y0, x0, x1)):
        m.on(side, wall, "Sill", a + 0.8, b - 0.8, 13.4, 18.4)
        m.row(side, wall + (0.03 if side[0] == "+" else -0.03), a + 0.9, b - 0.9, (14.4,), 1.4, 1.1, 3.4, None)
    m.on("+x", x1, "Dark", 6.6, 10.6, 0, 6.6)
    m.on("+y", y1, "Dark", 4.6, 6.2, 0, 5.4)
    for i in range(5):
        m.rib("Door", "+y", y1, 7.6 + i * 0.9, 0, 11, 0.15, 0.12)
    return m


def shops():
    """Offices that swell out over the shops, ribbed all the way up."""
    m = House()
    a, b, out = 1.2, 14, 1.1

    def square(o):
        return [(a - o, a - o), (b + o, a - o), (b + o, b + o), (a - o, b + o)]
    m.ring("Sandstone", square(0), 0, 13)
    m.ring("Glass shade", square(0), 13, 17, square(out))
    m.ring("Glass", square(out), 17, 40)
    m.ring("Glass", square(out), 40, 46, square(0))
    m.ring("Sandstone", square(0), 46, 54)
    m.flat_roof((a, b, a, b), 54, "White", "Gravel", 1.2, 0.7)
    n = 7
    for side, lo, hi in (("+x", b, b + out), ("-x", a, a - out), ("+y", b, b + out), ("-y", a, a - out)):
        for k in range(4):
            m.on(side, hi, "Coping", a - out, b + out, 21.6 + 5 * k, 23 + 5 * k, 0.08)
        for i in range(n + 1):
            p, q = a + 0.25 + (b - a - 0.5) * i / n, a - out + 0.25 + (b - a + 2 * out - 0.5) * i / n
            m.rib("Sill", side, lo, p, 0, 13, 0.25, 0.2)
            m.rib("Sill", side, hi, q, 17, 40, 0.25, 0.2)
            m.rib("Sill", side, lo, p, 46, 54, 0.25, 0.2)
            for z0, z1, s0, s1, w0, w1 in ((13, 17, p, q, lo, hi), (40, 46, q, p, hi, lo)):
                w0, w1 = (w + (0.2 if side[0] == "+" else -0.2) for w in (w0, w1))
                points = [(w0, s0 - 0.25, z0), (w0, s0 + 0.25, z0), (w1, s1 + 0.25, z1), (w1, s1 - 0.25, z1)]
                points = points if side[1] == "x" else [(y, x, z) for x, y, z in points]
                m.quad("Sill", *(points if side in ("+x", "-y") else reversed(points)))
    return m


def theatre():
    m = House()
    x0, x1, y0, y1 = 0.8, 13, 1.8, 14.5
    m.walls("Brick", x0, x1, y0, y1, 0, 19.6)
    m.flat_roof((x0, x1, y0, y1), 19.6, "Brick edge", "Felt")
    hall = (x0, 12.6, y0, 8.6)
    m.walls("Brick", *hall, 19.6, 25.6)
    m.flat_roof(hall, 25.6, "Brick edge", "Felt")
    m.windows("+y", 8.6, (2.6, 5.6, 8.6), (21.2,), 1.5, 3.6, None)
    m.windows("+y", y1, (2,), (13,), 1.5, 3.4, None)
    m.on("+y", y1, "Glass", 9, 10.4, 0, 6)
    m.row("-x", x0, y0, y1, (4, 12), 3, 1.4, 3.6, None)
    # The foyer with its lit canopy, and the sign over it.
    m.walls("Brick", x1, 14.4, y0, y1, 0, 4)
    m.on("+x", 14.4, "Dark", 4.4, 11.8, 0, 3.6)
    m.box("White", x1, 14.9, y0 - 0.2, y1 + 0.1, 4, 8.6, "Felt")
    for i in range(9):
        m.on("+x", 14.9, "Lamp", 2.2 + i * 1.4, 2.7 + i * 1.4, 4.4 if i % 2 else 7.4, 5.2 if i % 2 else 8.2)
    m.box("White", x1, 13.5, 6.4, 7.6, 12, 24.6)
    for k in range(6):
        m.on("+x", 13.5, "Lamp", 6.5, 7, 12.8 + 2 * k, 13.7 + 2 * k)
    return m


def cinema():
    m = House()
    box = x0, x1, y0, y1 = 2.6, 14.1, 0.6, 12.2
    m.walls("White wall", *box, 0, 20)
    m.flat_roof(box, 20, "Coping", "Asphalt", 1.6, 0.8)
    m.band("Coping", box, 8.8, 9.8, 0.2)
    m.windows("+x", x1, (2, 4, 6, 8, 10), (11.6,), 0.7, 5.4, None)
    m.windows("-x", x0, (2, 4, 6, 8, 10), (11.6,), 0.7, 5.4, None)
    m.on("+y", y1, "Gravel", 2.8, 10.8, 5.6, 19, 0.24)
    for i in range(9):
        m.rib("White", "+y", y1 + 0.2, 3 + i * 0.95, 5.6, 19.4, 0.2, 0.3)
    # The doors, under the lights.
    m.on("+y", y1, "Glass shade", 2.8, 11, 0, 3.2, 0.24)
    m.box("Coping", 2.7, 11.2, y1, y1 + 0.7, 3.2, 5.6)
    for i in range(6):
        m.on("+y", y1 + 0.7, "Lamp", 3.2 + i * 1.35, 3.7 + i * 1.35, 3.8 if i % 2 else 4.5, 4.6 if i % 2 else 5.3)
    for a in (3.6, 6.4, 9.2):  # its skylights
        m.rounds(a + 1, 3, [("Glass", 1.2, 20.1, 1.1, 22.2), ("Glass", 1.1, 22.2, 0.5, 23.4), ("Glass", 0.5, 23.4)], 6)
    return m


def church():
    m = House()
    for box, eave, ridge, along, roof in (
            ((5.6, 9.6, 0.6, 9), 7.6, 13.4, "y", "Slates"), ((1.4, 6, 7.4, 10.6), 7, 12.4, "x", "Slates"),
            ((8.4, 12, 6.2, 10), 7, 12.4, "x", "Slates"), ((4.6, 8.8, 9, 13.2), 7, 12.6, "y", "Slates")):
        m.walls("Wall", *box, 0, eave)
        m.gable(roof, *box, eave, ridge, along, ends="Wall", over=0.1)
    m.windows("+x", 9.6, (1.6, 3.8), (2, ), 1.1, 4, None)
    m.windows("-x", 5.6, (1.6, 4), (2, ), 1.1, 4, None)
    m.windows("+x", 12, (7.4,), (2, ), 1.4, 4.6, None)
    m.windows("+y", 13.2, (6,), (2, ), 1.4, 4.6, None)
    m.windows("+x", 8.8, (11,), (2, ), 1.1, 4, None)
    m.windows("+y", 10.2, (9.7,), (2, ), 1.1, 4, None)
    m.on("-y", 0.6, "Door", 6.9, 8.3, 0, 5)
    t = 1.45
    x, y = 6.9, 7.5
    m.walls("Wall", x - t, x + t, y - t, y + t, 0, 17.6)
    for side, wall, s in (("+x", x + t, y), ("-x", x - t, y), ("+y", y + t, x), ("-y", y - t, x)):
        m.on(side, wall, "Dark", s - 0.5, s + 0.5, 13, 16.4)
    foot = [(x - t - 0.2, y - t - 0.2), (x + t + 0.2, y - t - 0.2), (x + t + 0.2, y + t + 0.2), (x - t - 0.2, y + t + 0.2)]
    for p, q in zip(foot, foot[1:] + foot[:1]):
        m.face("Slates", (*p, 17.6), (*q, 17.6), (x, y, 28))
    return m


def statue():
    """A rider on his horse, on a plinth."""
    m = House()
    x0, x1, y0, y1 = -0.8, 3.6, 1.6, 5.2
    m.box("Sandstone", x0, x1, y0, y1, 0, 6.6, "Brown brick")
    y = (y0 + y1) / 2
    for x in (0.2, 2.5):
        for dy in (-0.45, 0.45):
            m.box("Dark", x - 0.2, x + 0.2, y + dy - 0.2, y + dy + 0.2, 6.6, 10)
    m.box("Dark", -0.1, 2.9, y - 0.65, y + 0.65, 9.8, 12.6)
    m.frame("Dark", (2.6, y, 12), (3.4, y, 15), 0.65)
    m.frame("Dark", (3.3, y, 14.9), (4, y, 13.9), 0.55)
    m.frame("Dark", (0, y, 12), (-0.6, y, 9.4), 0.35)
    m.box("Dark", 0.9, 1.8, y - 0.5, y + 0.5, 12.6, 16.4)
    m.box("Dark", 1.05, 1.65, y - 0.3, y + 0.3, 16.4, 18.2)
    return m


def fountain():
    m = House()
    x, y = 4.6, 5.4
    m.rounds(x, y, [("Sandstone", 4.75, 0, 4.75, 2.4), ("Brick edge", 4.75, 2.4), ("Water", 4.3, 2.45)], 16)
    m.rounds(x, y, [("Sandstone", 0.7, 2.4, 0.5, 4.4), ("Brick edge", 0.5, 4.4)], 8)
    m.rounds(x, y, [("Water", 0.35, 4.4, 0.15, 24), ("Spray", 0.15, 24)], 5)
    for i in range(8):
        a = 2 * pi * (i + 0.5) / 8
        p = [(x + r * cos(a), y + r * sin(a), z) for r, z in ((3.6, 2.6), (2.9, 7.2), (1.8, 7.8), (0.9, 3.4))]
        for q, r in zip(p, p[1:]):
            m.beam("Spray", q, r, 0.09)
    return m


# The parks, but their trees, which the page has (assets/js/render/parks.js).
def round_patch(m, material, x, y, radii, z):
    n = len(radii)
    m.face(material, *((x + r * cos(2 * pi * i / n), y + r * sin(2 * pi * i / n), z) for i, r in enumerate(radii)))


def bench(m, x, y):
    m.box("Bench", x, x + 2.6, y, y + 0.7, 0.9, 1.3)
    m.box("Bench", x, x + 2.6, y - 0.1, y + 0.1, 1.6, 2.6)
    for s in (x + 0.2, x + 2.1):
        m.box("Path", s, s + 0.3, y + 0.1, y + 0.5, 0, 0.9)


def park_pond():
    m = House()
    m.slab("Path", 0.4, 15.6, 12.9, 14.3, 0.05)
    radii = (5.6, 5.2, 5.5, 6.0, 5.7, 5.0, 5.2, 5.8, 6.1, 5.9)
    round_patch(m, "Bank", 7.8, 6.6, [r + 0.55 for r in radii], 0.06)
    round_patch(m, "Pond", 7.8, 6.6, radii, 0.1)
    # Reeds along its far bank.
    for i in range(16):
        a = radians(150 + i * 9)
        x, y, high = 7.8 + 6.1 * cos(a), 6.6 + 6.1 * sin(a), 1.6 + (i * 7 % 5) * 0.45
        m.box("Bank", x - 0.16, x + 0.16, y - 0.16, y + 0.16, 0, high)
    bench(m, 9.6, 14.6)
    return m


def park_hill():
    m = House()
    m.slab("Path", 1.6, 15.6, 13, 14.3, 0.05)
    m.slab("Path", 1.6, 2.9, 14.3, 15.6, 0.05)
    outline = ((6.4, 0), (6.0, 3.2), (4.9, 7), (3.2, 10), (1.4, 11.8), (0.3, 12.3))
    n = 14
    rings = [[(7.6 + r * cos(2 * pi * i / n), 6.4 + r * sin(2 * pi * i / n), z) for i in range(n)] for r, z in outline]
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            m.quad("Hill", a[i], a[(i + 1) % n], b[(i + 1) % n], b[i])
    m.face("Hill", *rings[-1])
    bench(m, 8.4, 14.6)
    return m


# A quay under a house by the water: walls of cut stone up to a level tile,
# QUAY_TOP above its lowest corner (and a pixel, where the lawn on it starts),
# from ground that is that high too at the corners its slope says: the west one 1, the south 2, the east 4, the north
# 8, as OpenTTD has them. Its foot goes a little under the ground, so no gap
# shows, and a kerb runs along the back.
QUAY_TOP, COPING, COURSES, BLOCK = 8, 1.6, 2, 4


def above(points, foot0, foot1):
    """What of a face on a wall, points (s, z), is over the line of the
    ground from foot0 at s 0 to foot1 at s 16."""
    out, over = [], [z - foot0 - (foot1 - foot0) * s / 16 for s, z in points]
    for i, (p, d) in enumerate(zip(points, over)):
        q, e = points[i - 1], over[i - 1]
        if (d > 0) != (e > 0):
            t = e / (e - d)
            out.append((q[0] + t * (p[0] - q[0]), q[1] + t * (p[1] - q[1])))
        if d > 0:
            out.append(p)
    return out


def quay(slope):
    m = House()
    west, south, east = (QUAY_TOP * bool(slope & bit) - 0.7 for bit in (1, 2, 4))
    for side, foot0, foot1 in (("+x", west, south), ("+y", east, south)):
        def plate(material, a, b, z0, z1, out):
            points = above([(a, z0), (b, z0), (b, z1), (a, z1)], foot0, foot1)
            if len(points) > 2:
                points = [(16 + out, s, z) if side == "+x" else (s, 16 + out, z) for s, z in points]
                m.face(material, *(points if side == "+x" else reversed(points)))
        if min(foot0, foot1) > 0:
            continue
        high = QUAY_TOP + 1 - COPING
        plate("Joint", 0, 16, -0.7, high, 0)
        for k in range(COURSES):
            z0, z1 = high * k / COURSES, high * (k + 1) / COURSES - 0.9
            # Each course's joints fall between those of the one under it.
            for i in range(-1, 16 // BLOCK):
                a = (i + k / 2) * BLOCK
                if a + BLOCK > 0 and a < 16:
                    plate(f"Quay {(i * 5 + k * 2 + slope + (side == '+x')) % 3}", max(a, 0), min(a + BLOCK - 0.5, 16), z0 if k else -0.7, z1, 0.05)
        plate("Quay coping", 0, 16, high, QUAY_TOP + 1, 0.1)
    m.quad("Quay 0", (0, 0, QUAY_TOP), (0, 16, QUAY_TOP), (0, 16, QUAY_TOP + 2), (0, 0, QUAY_TOP + 2))
    m.quad("Quay 0", (16, 0, QUAY_TOP), (0, 0, QUAY_TOP), (0, 0, QUAY_TOP + 2), (16, 0, QUAY_TOP + 2))
    return m


def heliport():
    """The heliport's tower, on its tile: glass over a plinth, a wing half as
    high along its front, and on top, its corners cut off, the helipad."""
    m = House()
    m.slab("Forecourt", 0, 15.49, 0, 15.49, 0)
    m.slab("Lawn", 13.4, 15.4, 3.4, 10.4, 0.05)
    x0, x1, y0, y1, front = -1.2, 10.4, 0.7, 13.1, 12.8
    foot = (x0, front + 0.3, y0 - 0.3, y1 + 0.3)
    m.walls("Panel", *foot, 0, 5.5)
    m.walls("Moulding", *foot, 5.5, 7)
    m.on("+y", y1 + 0.3, "Dark", 3.2, 4.8, 0, 4.4)
    m.on("+y", y1 + 0.3, "Dark", 5.1, 6.7, 0, 4.4)
    tower, wing, low, high, cut = (x0, x1, y0, y1), (x0, front, y0, y1), 27, 58, 2.5

    def storey(box, z, top, sides=SIDES):
        for side in sides:
            wall = {"+x": box[1], "-x": box[0], "+y": box[3], "-y": box[2]}[side]
            a, b = (2, 11.4) if side[1] == "x" else (0.2, 8.8)
            n = round((b - a) / 2)
            for i in range(n):
                s = a + i * (b - a) / n
                m.on(side, wall, "Glass", s, s + 1.5, z, top)
                m.on(side, wall, "Glass shade", s + 1.5, s + (b - a) / n, z, top)
    m.walls("Panel", *wing, 7, low)
    for z in (7, 14, 21):
        if z > 7:
            m.band("Moulding", wing, z - 1.4, z, 0.08)
        storey(wing, z, min(z + 5.6, low - 0.6))
    m.flat_roof(wing, low, "Helipad edge", "Felt", 1, 0.35)
    m.walls("Panel", *tower, low, 49.4)
    for z in (35, 42, 49.4):
        m.band("Moulding", tower, z - 1.4, z, 0.08)
    for side, wall, a, b in (("+y", y1, x0, x1), ("-y", y0, x0, x1), ("-x", x0, y0, y1)):
        m.on(side, wall, "Moulding", a, b, 27, 28.4, 0.08)
    storey(tower, 28.4, 33.6, ("+y", "-x", "-y"))
    storey(tower, 35, 40.6)
    storey(tower, 42, 48)

    def octagon(c, o=0.0):
        a, b, d, e = x0 - o, x1 + o, y0 - o, y1 + o
        return [(a + c, d), (b - c, d), (b, d + c), (b, e - c), (b - c, e), (a + c, e), (a, e - c), (a, d + c)]
    m.ring("Panel", octagon(0), 49.4, high - 2.2, octagon(cut))
    for side, wall in (("+x", x1), ("-x", x0), ("+y", y1), ("-y", y0)):
        a, b = (y0 + cut, y1 - cut) if side[1] == "x" else (x0 + cut, x1 - cut)
        for i in range(4):
            s = a + i * (b - a) / 4
            m.on(side, wall, "Glass", s, s + (b - a) / 4 - 0.45, 49.8, high - 3)
            m.on(side, wall, "Glass shade", s + (b - a) / 4 - 0.45, s + (b - a) / 4, 49.8, high - 3)
    m.ring("Moulding", octagon(cut, 0.1), high - 2.8, high - 1.4)
    m.ring("Helipad edge", octagon(cut, 0.2), high - 1.4, high)
    m.face("Helipad rim", *((*p, high) for p in octagon(cut, 0.2)))
    m.face("Helipad", *((*p, high + 0.03) for p in octagon(cut, -0.6)))
    # Its circle, and the lamps round it and on its edge.
    x, y = (x0 + x1) / 2, (y0 + y1) / 2
    m.ring("White", [(x + 4.5 * cos(a), y + 4.5 * sin(a)) for a in (2 * pi * i / 16 for i in range(16))], high + 0.05, high + 0.05,
           [(x + 3.9 * cos(a), y + 3.9 * sin(a)) for a in (2 * pi * i / 16 for i in range(16))])
    for i in range(8):
        a = 2 * pi * (i + 0.5) / 8
        px, py = x + 2.1 * cos(a), y + 2.1 * sin(a)
        m.slab("Lamp", px - 0.25, px + 0.25, py - 0.25, py + 0.25, high + 0.06)
        px, py = octagon(cut, -0.5)[i]
        m.slab("Lamp", px - 0.25, px + 0.25, py - 0.25, py + 0.25, high + 0.06)
    return m


# By the names houses.js knows them by.
PARTS = {
    "cottage": cottage, "slate cottage": lambda: cottage("Sandstone", "Render", "Slates", "Sandstone"), "town house": town_house,
    "bungalow": bungalow, "brick bungalow": lambda: bungalow("Brick", "Slates", "Brick edge").mirrored().moved(-1.6, -0.5),
    "straw house": with_annexe, "stone annexe": lambda: with_annexe("Grey stone", "Red tiles", "Red tiles", "Grey stone"),
    "tall house": tall_gabled, "red house": red_roofed, "garage house": with_garage,
    "old house": old_house, "pale house": lambda: old_house("Sandstone", "Tiles", "Tiles", "Sandstone").mirrored().moved(0, 1.8),
    "stone house": lambda: stone_house((3.2, 11.6, 4.2, 9), "Tiles", (10.2, 6.6)),
    "stone lodge": lambda: stone_house((3.4, 12, 6.8, 11.2), "Red tiles", (4.3, 9)),
    "plain house": plain_house, "chimney house": tall_chimney,
    "manor": lambda: manor((0, 0), "Sandstone", "Straw", "Sandstone"), "brick manor": lambda: manor((0.7, 1.6), "Brown brick", "Red tiles", "Brick edge"),
    "flats": flats, "corner flats": flats_corner, "rendered flats": flats_rendered,
    "tower": tower, "glass tower": glass_tower, "joined blocks": blocks_joined, "gabled blocks": blocks_gabled,
    "dormered blocks": blocks_dormered, "white blocks": blocks_white, "offices": offices, "warehouse": warehouse, "shops": shops,
    "theatre": theatre, "cinema": cinema, "church": church, "statue": statue, "fountain": fountain, "park pond": park_pond, "park hill": park_hill,
    "heliport": heliport, "garden": lambda: garden(House()), "square": lambda: garden(House(), (0, 16, 0, 16)),
    **{f"quay {slope}": lambda slope=slope: quay(slope) for slope in range(1, 15)},
}


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    scene, meshes = make_scene(PREFIX + " Street", 640, 560, pixels, False), {}
    for i, (name, make) in enumerate(PARTS.items()):
        meshes[name] = make().finish().mesh(name, PREFIX, materials)
        place(scene, f"{PREFIX} {name}", meshes[name], (-280 + i % 8 * 80, 400 - i // 8 * 200, 0))
    return scene, triangles(meshes)


def export():
    return write_models("render/housemodels.js", "HOUSE_MODELS", "build_houses.py", "towns' buildings",
                        LIGHT, 0, MATERIALS, [make().finish() for make in PARTS.values()], list(PARTS), HEADER % ("%s", "%s", "houses.js"))


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    street, counts = build()
    street.render.filepath = str(here / "houses.png")
    bpy.ops.render.render(write_still=True, scene=street.name)
    for other in [s for s in bpy.data.scenes if s != street]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "houses.blend"), compress=True)
    print("triangles", sum(counts.values()), counts, "bytes", export())
