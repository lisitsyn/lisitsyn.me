"""Build low-poly models of the map's factories, power stations, oil refineries
and oil rigs in Blender, after the sprites factory.png, power.png, refinery.png
and oilrig.png in assets/images/opengfx, with the look of openttd_look.py.

build() makes the scene "Works Yard", each part once. export() writes the parts
for the page, which puts them together (assets/js/render/works.js). Run inside
Blender 5.x, or on their own:

    Blender --background --factory-startup --python models/build_industries.py

Each part is modelled in world units from its tile's north corner, the rig from
its own (see openttd_buildings.py). Chimneys, mouths and lamps are where the
page has their smoke and lights, in the sprites' pixels.
"""
import sys
from math import cos, pi, sin
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_buildings import HEADER, LIGHT, MATERIALS as BUILDINGS, Part  # noqa: E402
from openttd_look import (clean, make_materials, make_scene, pixel_group, place, triangles, write_models)  # noqa: E402

PREFIX = "Works"
# What an industry's colour is painted with: the page picks one of COLOURS.
COLOURS = {"red": "Bright red", "blue": "Sky blue", "yellow": "Gold", "cream": "Cream", "dark blue": "Dark blue", "dark green": "Dark green"}
PAINT, RIB = (1.2, 4.2, 0.0, 0.5), (2.2, 4.4, 0.0, 0.0)
MATERIALS = {
    **{name: BUILDINGS[name] for name in ("Wall", "Plinth", "Trim", "Rim", "Roof", "Dark", "Red", "White", "Mast", "Lamp")},
    "Colour": ("Bright red", *PAINT),
    "Rib": ("Bright red", *RIB),
    **{f"Colour {name}": (ramp, *PAINT) for name, ramp in COLOURS.items()},
    **{f"Rib {name}": (ramp, *RIB) for name, ramp in COLOURS.items()},
    "Glass": ("Slate", 0.8, 1.7, 0.0, 0.0),
    "Glass shade": ("Slate", 0.2, 1.5, 0.0, 0.0),
    "Drum": ("White", -0.4, 4.4, 0.0, 1.1),
    "Brick": ("Brick", 2.2, 3.2, 0.0, 1.6),
    "Stone": ("Stone", 0.5, 5.0, 0.0, 2.2),
    "Soot": ("Stone", 0.2, 1.6, 0.0, 1.4),
    "Sand": ("Stone", 3.8, 2.4, 0.0, 0.0),
    "Slates": ("Grey", 1.2, 2.6, 0.0, 1.2),
    "Steel": ("Metal", 2.4, 5.2, 0.0, 0.8),
    "Zinc": ("Zinc", 2.2, 3.4, 0.0, 0.8),
    "Cable": ("Grey", 0.6, 1.2, 0.0, 0.0),
    "Rust": ("Rust", 0.4, 2.8, 0.0, 0.0),
    "Clay": ("Rust", 1.2, 2.6, 0.0, 0.0),
    "Stripe": ("Orange", 1.6, 2.0, 0.0, 0.0),
    "Girder": ("Orange", 0.6, 3.2, 0.0, 0.8),
    "Teal": ("Teal", 0.6, 3.6, 0.0, 0.8),
    "Yellow": ("Yellow", 2.4, 1.6, 0.0, 0.0),
    "Flame": ("Flame", 0.4, 3.0, 0.0, 2.4),
    "Under": ("Grey", 7.0, 0.0, 0.0, 0.9),
    "Concrete": ("Metal", 2.2, 0.6, 0.0, 2.2),
}
# The power stations' towers and chimneys, as "Stone", "Slates" and "Steel" but round.
MATERIALS.update({"Shell": MATERIALS["Stone"], "Shell foot": MATERIALS["Slates"], "Flue": MATERIALS["Steel"]})

# The refineries' tanks and those are shaded as round, not side by side.
SMOOTH = ["Drum", "Plinth", "Colour", *(f"Colour {name}" for name in COLOURS), "Shell", "Shell foot", "Soot", "Flue"]


# The factory: one L of brick over three tiles, whose wings run on from each.
def wing_x(m, x0, x1, end):
    """Along x, across y 1.5 to 10.8."""
    m.walls("Brick", x0, x1, 1.5, 10.8, 0, 22)
    m.gable("Colour", x0, x1, 1.5, 10.8, 22, 27, "x", "Brick" if end else None, rib="Rib")


def wing_y(m, y0, y1):
    """Along y, across x 0.4 to 7.9."""
    m.walls("Brick", 0.4, 7.9, y0, y1, 0, 22)
    m.gable("Colour", 0.4, 7.9, y0, y1, 22, 27, "y", rib="Rib", over=0.2)


def storeys_of(m, side, wall, places, wide=2.4):
    for z in (6, 15.5):
        m.lights(side, wall, places, z, z + 4.6, wide)


def mill():
    m = Part()
    wing_x(m, 0.4, 18, False)
    wing_y(m, 1.5, 18)
    storeys_of(m, "+y", 10.8, (8.4, 11.5, 14.6))
    storeys_of(m, "+x", 7.9, (11.6, 14.6))
    storeys_of(m, "-y", 1.5, (2, 5.5, 9, 12.5))
    storeys_of(m, "-x", 0.4, (3, 6.5, 10, 13.5))
    m.walls("Rim", 8, 18, 1.45, 10.86, 12.6, 13.4)
    for x, y, top in ((1.5, 7.0, 44), (5.25, 3.5, 40), (5.5, 6.75, 33.8)):
        m.rounds(x, y, [("Brick", 1.15, 14, 1.1, top - 1), ("Rib cream", 1.15, top - 1, 1.15, top), ("Dark", 1.0, top)], 8)
    return m


def mill_tower():
    m = Part()
    wing_y(m, -5, 7.3)
    storeys_of(m, "+x", 7.9, (-1.4, 1.3, 4.2))
    storeys_of(m, "-x", 0.4, (0.5, 4))
    x0, x1, y0, y1, top = 0.3, 8.0, 7.2, 10.9, 45
    m.walls("Brick", x0, x1, y0, y1, 0, top)
    m.slab("Rib cream", x0, x1, y0, y1, top)
    m.slab("Slates", x0 + 0.6, x1 - 0.6, y0 + 0.6, y1 - 0.6, top + 0.05)
    for z in (9, 16, 23, 30, 37):
        m.lights("+x", x1, (8.0,), z, z + 4.4, 1.9)
        m.lights("-x", x0, (8.0,), z, z + 4.4, 1.9)
    for z in (31, 38):
        m.lights("+y", y1, (1.6,), z, z + 4, 3.2)
        m.lights("-y", y0, (4.0,), z, z + 4, 2.4)
    m.face("Clay", (1.6, y1 + 0.05, 0), (1.6, y1 + 0.05, 13), (5.6, y1 + 0.05, 13), (5.6, y1 + 0.05, 0))
    # Drums in front.
    for y in (3.0, 6.1, 9.1):
        ring = [(1.35 * cos(2 * pi * (i + 0.5) / 8), 3.4 * sin(2 * pi * (i + 0.5) / 8) + 3.4) for i in range(8)]
        m.prism("Steel", [(9.6, y + a, z) for a, z in ring], [(12.2, y + a, z) for a, z in ring], (True, False))
        m.face("Sand", *((12.2, y + a, z) for a, z in ring))
        m.face("Dark", *((12.25, y + a * 0.5, 3.4 + (z - 3.4) * 0.5) for a, z in ring))
    return m


def mill_hall():
    m = Part()
    wing_x(m, -7.9, 13.5, True)
    m.walls("Rim", -7.9, 13.56, 1.45, 10.86, 12.6, 13.4)
    storeys_of(m, "+y", 10.8, (-1.4, 1.7, 4.8, 7.9, 10.8))
    storeys_of(m, "-y", 1.5, (0.4, 3.6, 6.8, 10.0))
    storeys_of(m, "+x", 13.5, (2.2, 5.0, 7.8), 2.0)
    return m


def yard():
    """What lies about on the fourth tile."""
    m = Part()
    for x, y, a, b, z in ((5.2, 3.2, 3.2, 2.2, 1.6), (8.4, 5.2, 3, 2, 1.2), (4.2, 7.6, 2.4, 2.4, 2.4)):
        m.box("Trim", x, x + a, y, y + b, 0, z, "Rim")
    for x in (9, 10.4, 11.8):
        m.box("Cable", x, x + 0.8, 8.4, 12.4, 0, 0.9)
    m.shaft(4.4, 11.8, [("Yellow", 1.5, 1), ("Steel", 1.1, 3), ("Yellow", 1.5, 3.8)], 8)
    return m


# The power station.
def cooling_tower():
    m = Part()
    x, y, sides = 6.4, 6.2, 16
    sections = [(7.4, 0), (7.1, 3), (6.5, 9), (5.8, 16), (5.2, 24), (5.15, 30), (5.5, 34), (5.8, 37)]
    m.rounds(x, y, [("Shell foot" if low == 0 else "Shell", r, low, s, high) for (r, low), (s, high) in zip(sections, sections[1:])], sides)

    def ring(r, z):
        return [(x + r * cos(2 * pi * (i + 0.5) / sides), y + r * sin(2 * pi * (i + 0.5) / sides), z) for i in range(sides)]
    a, b, c = ring(5.8, 37), ring(5.35, 37), ring(4.8, 28)
    for i in range(sides):
        j = (i + 1) % sides
        m.face("Sand", a[i], a[j], b[j], b[i])
        m.face("Soot", b[i], b[j], c[j], c[i])
    m.face("Cable", *c)
    return m


def power_house():
    m = Part()
    x0, x1, y0, y1 = 0.5, 11.5, 2.6, 10.6
    m.walls("Stone", x0, x1, y0, y1, 0, 20)
    m.gable("Slates", x0, x1, y0, y1, 20, 25, "x", "Stone", over=0.3)
    for s in (1.4, 3.1, 4.8, 6.5, 8.2):
        m.lights("+y", y1, (s,), 6, 15, 0.8)
        m.lights("-y", y0, (s,), 6, 15, 0.8)
    m.walls("Stone", 10.5, 15.6, 2.9, 9.2, 0, 12)
    m.gable("Slates", 10.5, 15.6, 2.9, 9.2, 12, 15, "x", "Stone", over=0.2)
    m.lights("+x", 15.6, (4, 6.5), 4, 8, 1.4)
    # The chimney, its mouth where the smoke comes out.
    x, y = 12.6, 10.85
    m.rounds(x, y, [("Shell", 1.95, 0, 1.85, 41), ("Flue", 1.95, 41, 1.95, 52), ("Rim", 1.95, 52), ("Dark", 1.45, 52.05)], 12)
    return m


def insulator(m, x, y, high=12, r=0.85):
    z = 0
    while z < high:
        m.rounds(x, y, [("Clay", r, z, r, z + 1.5), ("Dark", r * 0.8, z + 1.5, r * 0.8, z + 2.4)], 6)
        z += 2.4
    m.rounds(x, y, [("Clay", r * 0.7, high, r * 1.1, high + 1.4), ("Clay", r * 1.1, high + 1.4, r * 0.4, high + 3.4), ("Clay", r * 0.4, high + 3.4)], 6)


def transformer():
    m = Part()
    m.walls("Stone", 3, 8.4, 1.6, 9, 0, 13)
    m.gable("Slates", 3, 8.4, 1.6, 9, 13, 17, "y", "Stone", over=0.3)
    m.face("Clay", (8.45, 3.4, 0), (8.45, 7, 0), (8.45, 7, 9), (8.45, 3.4, 9))
    # A round-topped transformer with its insulators before it.
    x0, x1, y0, y1 = 4.2, 11.2, 9.6, 12.9
    m.walls("Steel", x0, x1, y0, y1, 0, 10)
    arch = [(y0, 10), (y0 + 0.7, 12.4), ((y0 + y1) / 2, 13.4), (y1 - 0.7, 12.4), (y1, 10)]
    for (a, za), (b, zb) in zip(arch, arch[1:]):
        m.face("Steel", (x0, a, za), (x1, a, za), (x1, b, zb), (x0, b, zb))
    m.face("Steel", *((x1, a, z) for a, z in arch))
    m.face("Steel", *((x0, a, z) for a, z in reversed(arch)))
    for x in (6, 8, 10):
        insulator(m, x, 13.9, 10, 0.8)
        for (a, za), (b, zb) in zip(arch, arch[1:]):
            m.face("Cable", (x - 0.3, a, za + 0.1), (x + 0.3, a, za + 0.1), (x + 0.3, b, zb + 0.1), (x - 0.3, b, zb + 0.1))
    return m


def switchyard():
    m = Part()
    x0, x1, y0, y1, low, top = 2.2, 12.8, 3.9, 12.6, 19, 27
    for i in range(4):
        insulator(m, x1, y0 + i * (y1 - y0) / 3)
    for x, y in ((x0, y0), (x0, y1), (5.8, y1), (9.4, y1), (x0, 8.4)):
        insulator(m, x, y)
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    for i, (a, b) in enumerate(zip(corners, corners[1:] + corners[:1])):
        m.frame("Mast", (*a, 15), (*a, top))
        m.frame("Mast", (*a, top), (*b, top))
        m.frame("Mast", (*a, low), (*b, low), 0.25)
        for k in range(3):
            s, e = ((a[0] + (b[0] - a[0]) * t / 3, a[1] + (b[1] - a[1]) * t / 3) for t in (k, k + 1))
            m.frame("Mast", (*s, low if k % 2 else top), (*e, top if k % 2 else low), 0.25)
    for y in (6.9, 9.9):
        m.frame("Mast", (x0, y, top), (x1, y, top), 0.25)
        for a, b in (((x1, y, 18), (x1 - 2, y, 30)), ((x1 - 2, y, 30), (x0 + 2, y, 30)), ((x0 + 2, y, 30), (x0, y, 18))):
            m.frame("Cable", a, b, 0.35)
    for x, y in ((9.6, 6.0), (6.6, 9.6)):
        m.box("Stone", x - 1.4, x + 1.4, y - 1.2, y + 1.2, 0, 9)
    return m


# The refinery.
def sign(m, x, y, r, z, sides):
    """A black and yellow plate on the side of a round tank towards the viewer."""
    c = r * cos(pi / sides) * cos(pi / 4) + 0.06
    for i in (0, 1):
        for j in (0, 1):
            a, b = (i - 1) * 0.8, i * 0.8
            low = z + j * 2.4
            m.face("Dark" if i == j else "Lamp", (x + c - a, y + c + a, low), (x + c - b, y + c + b, low), (x + c - b, y + c + b, low + 2.4), (x + c - a, y + c + a, low + 2.4))


def tank():
    m = Part()
    x, y, r = 6.3, 6.1, 7.2
    m.rounds(x, y, [("Colour", r, 0, r, 9), ("Rim", r, 9), ("Drum", 6.9, 9, 6.9, 21), ("Rim", 6.9, 21), ("Drum", 6.5, 21, 6.3, 23.5),
                    ("Plinth", 6.3, 23.5, 3, 25), ("Plinth", 3, 25)], 16)
    sign(m, x, y, 6.9, 12, 16)
    return m


def tall_tank():
    m = Part()
    x, y, r = 6.1, 4.9, 3.95
    bands = [("Drum", 9), ("Colour", 15), ("Drum", 22.5), ("Colour", 29), ("Drum", 36.5), ("Colour", 43), ("Drum", 49), ("Colour", 55)]
    m.shaft(x, y, [(material, r, z) for material, z in bands], 16)
    for i in range(16):
        a = 2 * pi * i / 16
        m.box("Dark", x + r * cos(a) - 0.12, x + r * cos(a) + 0.12, y + r * sin(a) - 0.12, y + r * sin(a) + 0.12, 55, 56.6)
    m.rounds(x - 1, y - 0.2, [("Rim", 0.6, 55, 0.6, 56), ("Dark", 0.6, 56)], 6)
    sign(m, x, y, r, 2, 16)
    m.striped(5.9, 9.6, 0, 41)
    m.box("Red", 5.55, 6.25, 8.2, 9.95, 41, 42.2)
    return m


def column():
    m = Part()
    x, y = 7.2, 7.0
    m.shaft(x, y, [("Steel", 1.95, 61)], 10)
    m.box("Mast", x - 0.2, x + 0.2, y - 0.2, y + 0.2, 61, 81)
    m.box("Dark", x - 0.5, x + 0.5, y - 0.5, y + 0.5, 81, 82)
    # The riser, and what joins it to the top.
    m.box("Mast", 9.3, 9.8, 5.0, 5.5, 0, 63)
    m.frame("Mast", (9.5, 5.2, 63), (x, y, 66), 0.4)
    for z in (10, 23.3, 36.6, 50):
        m.box("Mast", 4.9, 9.9, 5.0, 10.4, z, z + 0.9, "Steel")
        for a, b in (((9.9, 10.4), (4.9, 10.4)), ((9.9, 7.4), (9.9, 10.4)), ((4.9, 10.4), (4.9, 5.0))):
            m.frame("Mast", (*a, z + 4), (*b, z + 4), 0.2)
            for k in range(4):
                p = [a[i] + (b[i] - a[i]) * k / 4 for i in (0, 1)]
                m.box("Dark", p[0] - 0.12, p[0] + 0.12, p[1] - 0.12, p[1] + 0.12, z + 0.9, z + 4.4)
    return m


def plant():
    m = Part()
    x0, x1, y0, y1, top = 0.7, 10.3, -0.9, 12.4, 45.5
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    for x, y in corners:
        m.box("Rust", x - 0.45, x + 0.45, y - 0.45, y + 0.45, 0, top)
    for a, b in zip(corners, corners[1:] + corners[:1]):
        for z in (13.5, 36.5):
            m.frame("Rust", (*a, z), (*b, z), 0.7)
        m.frame("Mast", (*a, 41), (*b, 41), 0.25)
    for material, x, y in (("Colour", 7.6, 1.6), ("Drum", 7.4, 5.4), ("Colour", 7.8, 9.4), ("Drum", 3.6, 10.0), ("Drum", 3.2, 3.0)):
        m.shaft(x, y, [(material, 1.6, 30)], 10, 13.5)
        m.frame("Mast", (x, y, 30), (x, y, 41), 0.3)
    m.striped(9.4, 0.4, 0, 38)
    m.striped(8.6, 12.6, 0, 38)
    m.box("Red", 6.4, 8.95, 12.25, 12.95, 38, 39.2)
    for i in range(3):
        m.box("Mast", 11.2 + i * 1.3, 11.6 + i * 1.3, 0.4 + i, 14.8 - i * 0.6, 3.4, 4.2)
        m.box("Mast", 11.2 + i * 1.3, 11.6 + i * 1.3, 14.4 - i * 0.6, 14.8 - i * 0.6, 0, 3.4)
    return m


def pipes():
    m = Part()
    for x in (5, 10.4):
        for y in (5, 10.4):
            m.box("Rust", x - 0.45, x + 0.45, y - 0.45, y + 0.45, 0, 25)
    for a, b in (((5, 5), (10.4, 5)), ((10.4, 5), (10.4, 10.4)), ((10.4, 10.4), (5, 10.4)), ((5, 10.4), (5, 5))):
        for z in (12, 24):
            m.frame("Rust", (*a, z), (*b, z), 0.6)
    m.shaft(7.6, 7.4, [("Drum", 3.6, 25), ("Colour", 3.9, 33.5)], 12, 14)
    for i in range(4):
        m.box("Mast", 12.6, 13.1, 2.2, 8.4, 21 + i * 3, 22 + i * 3)
    for y in (2.4, 8.0):
        m.box("Mast", 12.7, 13.0, y - 0.15, y + 0.15, 0, 31)
    for material, x, y in (("Drum", 12, 2.4), ("Colour", 12.7, 5.6), ("Drum", 6.6, 12.4)):
        m.shaft(x, y, [(material, 1.95, 14.5)], 10)
        m.frame("Mast", (x, y, 14.5), (x, y, 19), 0.35)
    m.frame("Mast", (12, 2.4, 19), (12.7, 5.6, 19), 0.35)
    m.striped(11.6, 10.2, 0, 42)
    m.striped(5.9, 10.9, 14, 34)
    m.box("Red", 11.25, 11.95, 10.2, 12, 42, 43.2)
    m.box("Mast", 10.0, 10.5, 12.6, 13.1, 0, 43)
    for i in range(4):
        m.box("Mast", 1.4 + i * 1.1, 1.9 + i * 1.1, 10.5, 15.6, 6.4 - i, 7.2 - i)
        m.box("Mast", 1.4 + i * 1.1, 1.9 + i * 1.1, 15.1, 15.6, 0, 6.4 - i)
    return m


def office():
    m = Part()
    # Without its corner at the back.
    m.storeys(4.7, 9.9, 1.0, 9.6, 1)
    z = m.storeys(1.2, 9.9, 3.7, 9.6, 1)
    m.walls("Colour", 4.6, 7.8, 4.8, 8.0, z, z + 2.4)
    m.slab("Roof", 4.6, 7.8, 4.8, 8.0, z + 2.4)
    m.face("Dark", (5.2, 9.7, 0), (3.4, 9.7, 0), (3.4, 9.7, 5.4), (5.2, 9.7, 5.4))
    return m


def oil_rig():
    """The whole rig, over the three tiles that show it, z up from the sea."""
    m = Part()
    # Legs, where the page has the foam round them.
    for x in (10.5, 23):
        for y in (10.5, 23):
            m.rounds(x, y, [("Stone", 1.3, -0.5, 1.2, 15)], 10)
    x0, x1, y0, y1, low, deck = 6.5, 24.5, 7, 24.5, 14.5, 22

    def truss(corners, z0, z1, bays, material="Girder"):
        for a, b in zip(corners, corners[1:]):
            m.frame(material, (*a, z0), (*b, z0), 0.4)
            m.frame(material, (*a, z1), (*b, z1), 0.4)
            for k in range(bays):
                p, q = ([a[i] + (b[i] - a[i]) * t / bays for i in (0, 1)] for t in (k, k + 1))
                m.frame(material, (*p, z0 if k % 2 else z1), (*q, z1 if k % 2 else z0), 0.3)
                m.frame(material, (*p, z0), (*p, z1), 0.3)
    m.walls("Dark", x0 + 0.6, x1 - 0.6, y0 + 0.6, y1 - 0.6, low, deck)
    m.slab("Plinth", x0, x1, y0, y1, deck)
    # Its underside, on beams from leg to leg: the water shows it.
    m.face("Under", (x0, y0, low), (x0, y1, low), (x1, y1, low), (x1, y0, low))
    for s in (10.5, 14.7, 18.8, 23):
        m.frame("Girder", (s, y0, low - 0.4), (s, y1, low - 0.4), 0.8)
        m.frame("Girder", (x0, s, low - 0.4), (x1, s, low - 0.4), 0.8)
    truss([(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)], low, deck, 7)
    # The quarters, four floors of windows.
    qx, qy = 18.8, 8.2
    m.walls("Wall", qx, x1, qy, y1, deck, 45)
    m.slab("White", qx, x1, qy, y1, 45)
    for z in (24.5, 29.5, 34.5, 39.5):
        m.lights("+x", x1, [9.4 + i * 2.1 for i in range(7)], z, z + 2.2, 1.1)
        m.lights("-x", qx, [9.4 + i * 2.1 for i in range(7)], z, z + 2.2, 1.1)
        m.lights("+y", y1, (19.6, 21.8), z, z + 2.2, 1.1)
        m.lights("-y", qy, (19.6, 21.8), z, z + 2.2, 1.1)
        m.walls("Rim", qx - 0.03, x1 + 0.03, qy - 0.03, y1 + 0.03, z + 3.4, z + 4)
    for x, y, a in ((20, 14, 1.4), (21.6, 18, 1.6), (22.4, 11.5, 1.0)):
        m.box("Rim", x, x + a, y, y + a, 45, 47)
    # The helideck, its middle at RIG_PAD (world/oilrigs.js).
    x, y, z = 31.25, 7.75, 54
    m.rounds(x, y, [("Plinth", 5.2, z - 2, 5.9, z), ("Wall", 5.9, z)], 8)
    m.face("Under", *reversed([(x + 5.2 * cos(2 * pi * (i + 0.5) / 8), y + 5.2 * sin(2 * pi * (i + 0.5) / 8), z - 2) for i in range(8)]))
    outer, inner = ([(x + r * cos(2 * pi * i / 16), y + r * sin(2 * pi * i / 16)) for i in range(16)] for r in (4.0, 3.4))
    for i in range(16):
        j = (i + 1) % 16
        m.flat("Yellow", z + 0.05, outer[i], outer[j], inner[j], inner[i])
    m.slab("White", x - 1.5, x + 1.5, y - 1.5, y - 0.9, z + 0.05)
    m.slab("White", x - 1.5, x + 1.5, y + 0.9, y + 1.5, z + 0.05)
    m.slab("White", x - 0.3, x + 0.3, y - 0.9, y + 0.9, z + 0.05)
    for i in range(8):
        a, b = (2 * pi * (k + 0.5) / 8 for k in (i, i + 1))
        m.frame("Rust", (x + 6.3 * cos(a), y + 6.3 * sin(a), z - 0.5), (x + 6.3 * cos(b), y + 6.3 * sin(b), z - 0.5), 0.35)
    for a, b in (((25, 9, 44), (29, 8, 52)), ((24, 12, 44), (30, 10.5, 52)), ((24, 9.5, 34), (29, 8, 52))):
        m.frame("Zinc", a, b, 0.6)
    # Behind them, a sandy block with the crane on it, and a pump house.
    m.walls("Rib cream", 11, 18.4, 13, 23.6, deck, 46)
    m.slab("Stone", 11, 18.4, 13, 23.6, 46)
    for i in range(4):
        m.box("Clay", 11.6 + i * 1.8, 12 + i * 1.8, 23.6, 23.8, deck, 46)
    m.box("Zinc", 11.4, 18.2, 7.6, 12.8, deck, 52, "Rim")
    for i in range(3):
        m.box("Girder", 12, 17.6, 8.2 + i * 1.5, 8.9 + i * 1.5, 52, 53.4)
    # The flare and its flame, where the page has it glow.
    a, b = (11.4, 8.4, 52), (10.6, 0.4, 60)
    for dx, dz in ((0, 1.6), (-0.7, 0), (0.7, 0)):
        m.frame("Red", (a[0] + dx, a[1], a[2] + dz), (b[0] + dx * 0.3, b[1], b[2] + dz * 0.3), 0.3)
    for k in range(5):
        s, e = ([a[i] + (b[i] - a[i]) * t / 5 for i in range(3)] for t in (k, k + 1))
        m.frame("Red", s, (e[0], e[1], e[2] + 1.2), 0.25)
    m.rounds(10.6, 0.1, [("Flame", 0.5, 60, 1.0, 63), ("Flame", 1.0, 63, 0.6, 66)], 6)
    m.prism("Flame", [(10.2, -0.5, 65), (11.2, -0.5, 65), (11.2, 0.4, 65), (10.2, 0.4, 65)], [(10.8, -1.7, 70), (11, -1.7, 70), (11, -1.5, 70), (10.8, -1.5, 70)])
    # The derrick, a red light on top.
    x, y, foot, top = 9.3, 14.2, 46, 74
    m.walls("Zinc", 7.2, 11, 12.2, 16.2, deck, foot)
    m.slab("Rim", 7.2, 11, 12.2, 16.2, foot)

    def leg(i, j, z):
        half = 2.2 - 1.3 * (z - foot) / (top - foot)
        return (x + i * half, y + j * half, z)
    around = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    for p, q in zip(around, around[1:] + around[:1]):
        m.frame("Girder", leg(*p, foot), leg(*p, top), 0.4)
        for z in (foot + 7, foot + 14, top):
            m.frame("Girder", leg(*p, z), leg(*q, z), 0.35)
        for z0, z1 in ((foot, foot + 7), (foot + 7, foot + 14)):
            m.frame("Girder", leg(*p, z0), leg(*q, z1), 0.25)
    m.box("Steel", x - 1.25, x + 1.25, y - 1.25, y + 1.25, foot + 15, foot + 23)
    m.box("Red", x - 0.2, x + 0.2, y - 0.2, y + 0.2, foot, top)
    m.box("Girder", x - 0.8, x + 0.8, y - 0.8, y + 0.8, top - 2, top + 3)
    m.box("Rust", x - 0.18, x + 0.18, y - 0.18, y + 0.18, top + 3, top + 17)
    m.box("Red", x - 0.18, x + 0.18, y - 0.18, y + 0.18, top + 17, top + 18.2)
    # The crane on the block.
    m.box("Red", 14.4, 16.4, 18, 20, 46, 55)
    m.box("Red", 13.8, 17, 17.2, 20.6, 55, 60)
    m.lights("+x", 17, (18,), 56.5, 59, 1.6)
    m.frame("Red", (15.4, 19.4, 59), (8.6, 19.8, 75), 0.45)
    m.frame("Cable", (8.6, 19.8, 75), (8.6, 19.8, 69), 0.2)
    m.box("Yellow", 8.2, 9, 19.4, 20.2, 67.5, 69)
    # Stores, the stack of drill pipes, and the second crane.
    m.box("Zinc", 7, 10.6, 17.2, 21.4, deck, 47, "Rim")
    m.box("Rim", 7.4, 10.2, 17.8, 20.6, 47, 48)
    for i in range(7):
        m.box("Red" if i % 2 else "White", 7, 9, 22, 24, deck + i * 3.4, deck + (i + 1) * 3.4)
    m.box("Dark", 5.8, 6.8, 23, 24, deck, 47)
    m.frame("Red", (6.3, 23.6, 46), (4.4, 28.4, 45), 0.45)
    m.frame("Cable", (4.4, 28.4, 45), (4.4, 28.4, 40), 0.2)
    m.box("Yellow", 4.1, 4.7, 28.1, 28.7, 38.8, 40)
    # A lower deck on the near side, railed, with a lifeboat under it.
    px0, px1, py0, py1 = 6.8, 18.4, 24.5, 28.6
    m.slab("Rim", px0, px1, py0, py1, 26)
    m.face("Under", (px0, py0, 25.8), (px0, py1, 25.8), (px1, py1, 25.8), (px1, py0, 25.8))
    truss([(px1, py0), (px1, py1), (px0, py1), (px0, py0)], 19.5, 26, 4)
    for z in (28.2, 30.4):
        for a, b in (((px1, py0), (px1, py1)), ((px1, py1), (px0, py1)), ((px0, py1), (px0, py0))):
            m.frame("Red" if z < 30 else "Yellow", (*a, z), (*b, z), 0.3)
    m.box("Steel", 12.2, 17.4, 25, 27.4, 26, 31, "Rim")
    hull = [(28.8, 14.6), (30.6, 14.6), (31.0, 19), (28.4, 19)]
    m.prism("Red", [(17.4, y, z) for y, z in hull], [(9.0, y, z) for y, z in hull])
    m.prism("Teal", [(17, 28.7, 19), (17, 30.7, 19), (16.4, 30.2, 22), (16.4, 29.2, 22)], [(9.4, 28.7, 19), (9.4, 30.7, 19), (10, 30.2, 22), (10, 29.2, 22)])
    for x in (10.4, 16):
        m.frame("Yellow", (x, 28.6, 26), (x, 29.7, 26), 0.3)
        m.frame("Cable", (x, 29.7, 26), (x, 29.7, 22), 0.2)
    return m


# By the names works.js knows them by.
PARTS = {
    "mill": mill, "millTower": mill_tower, "millHall": mill_hall, "yard": yard,
    "coolingTower": cooling_tower, "powerHouse": power_house, "transformer": transformer, "switchyard": switchyard,
    "tank": tank, "tallTank": tall_tank, "column": column, "plant": plant, "pipes": pipes, "office": office,
    "rig": oil_rig,
}


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    scene, meshes = make_scene(PREFIX + " Yard", 440, 260, pixels, False), {}
    for i, (name, make) in enumerate(PARTS.items()):
        meshes[name] = make().finish().mesh(name, PREFIX, materials, SMOOTH)
        spot = (170, -40, 0) if name == "rig" else (-180 + i % 5 * 70, 190 - i // 5 * 170, 0)
        place(scene, f"{PREFIX} {name}", meshes[name], spot)
    return scene, triangles(meshes)


def export():
    return write_models("render/industrymodels.js", "INDUSTRY_MODELS", "build_industries.py", "factories', power stations', refineries' and oil rigs' parts",
                        LIGHT, 0, MATERIALS, [make().finish() for make in PARTS.values()], list(PARTS), HEADER % ("%s", "%s", "works.js"), SMOOTH)


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    made, counts = build()
    made.render.filepath = str(here / "industries.png")
    bpy.ops.render.render(write_still=True, scene=made.name)
    for other in [s for s in bpy.data.scenes if s != made]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "industries.blend"), compress=True)
    print("triangles", sum(counts.values()), counts, "bytes", export())
