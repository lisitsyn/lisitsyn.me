"""Build low-poly models of the map's aircraft in Blender, after their sprites
in assets/images/opengfx/aircraft.png and helicopter.png, with the look of
openttd_look.py.

build() makes three scenes: "Air Display", all of them on an apron, and "Air
Sheet" and "Air Helicopter Sheet", laid out as the two atlases are. export()
writes the models for the page's vehicle window. Run inside Blender 5.x.
"""
import sys
from math import cos, pi, sin
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (Model, clean, make_materials, make_scene, make_sheet, pixel_group, place,  # noqa: E402
                          snap, triangles, write_models)

PREFIX = "Air"
# Aircraft are lit from above, unlike the trains: right, up, towards the viewer.
LIGHT = (0.3, 0.75, 0.6)

# As in build_trains.py.
MATERIALS = {
    "Paint": ("Company Colour", 2.4, 4.6, 0.3, 0.4),
    "Fin": ("Company Colour", 2.2, 4.2, 0.0, 0.5),
    "White": ("White", 2.0, 4.6, 0.3, 0.3),
    "Wing": ("Metal", 1.4, 3.4, 0.6, 0.9),
    "White wing": ("White", 1.0, 2.9, 1.0, 0.3),
    "Belly": ("Metal", 1.6, 3.6, 0.0, 0.5),
    "Dark": ("Grey", 0.6, 1.2, 0.0, 0.0),
    "Intake": ("Grey", 1.8, 2.4, 0.0, 0.0),
    "Window": ("Grey", 0.5, 0.6, 0.0, 0.0),
    "Rotor": ("Metal", 2.0, 4.0, 0.0, 0.6),
    "Apron": ("Grey", 2.5, 0.0, 0.0, 1.2),
}

SIDES = 12                  # faces round a fuselage: 0 and 6 are its sides, 3 its top
UPPER = range(1, 6)
PROUD = 0.05                # how far flat details stand off the body


def split(sections, k):
    """`sections` with the stretch from section k in three, the middle one short."""
    def between(f):
        return tuple(a + (b - a) * f for a, b in zip(sections[k], sections[k + 1]))
    return [*sections[:k + 1], between(0.35), between(0.8), *sections[k + 1:]]


class Aircraft(Model):
    """Its middle at the origin, nose towards +x, in sprite pixels."""

    def fuselage(self, sections, top, side, belly, cockpit, special=None):
        """Through `sections`, (x, z, radius), back to front, the windscreen in
        the middle of the one from section `cockpit`. special(section, side) may
        name another material for a face."""
        if cockpit is not None:
            sections, windscreen = split(sections, cockpit), cockpit + 1

        def material(k, i):
            if cockpit is not None and k > cockpit:
                if k == windscreen and i in UPPER:
                    return "Dark"
                k = max(k - 2, cockpit)
            if special and special(k, i):
                return special(k, i)
            return top if i in UPPER else side if i % 6 == 0 else belly
        self.tube(sections, SIDES, material, (belly, side))

    def windows(self, x0, x1, radius, z=0, size=1.1):
        """A row of cabin windows down each side, a pixel wide and a pixel apart."""
        x, y = x0, radius + PROUD
        while x < x1:
            low, high = z - size / 2, z + size / 2
            self.face("Window", (x, -y, low), (x + 1, -y, low), (x + 1, -y, high), (x, -y, high))
            self.face("Window", (x + 1, y, low), (x, y, low), (x, y, high), (x + 1, y, high))
            x += 2

    def wing(self, material, *stations, tip=None):
        """On both sides, through `stations`, (leading edge x, trailing edge x, y,
        z, thickness), from the root out; the last stretch in `tip`, if given."""
        for s in (-1, 1):
            outlines = [[(lead, s * y, z - t / 2), (trail, s * y, z - t / 2), (trail, s * y, z + t / 2), (lead, s * y, z + t / 2)]
                        for lead, trail, y, z, t in stations]
            last = len(outlines) - 2
            for k, (a, b) in enumerate(zip(outlines, outlines[1:])):
                self.prism(tip if tip and k == last else material, a, b, (False, k == last))

    def fin(self, material, *stations, thickness=1.2):
        """Upright on the middle line, through (leading edge x, trailing edge x,
        z), from the bottom up."""
        t = thickness / 2
        outlines = [[(lead, -t, z), (lead, t, z), (trail, t, z), (trail, -t, z)] for lead, trail, z in stations]
        for k, (a, b) in enumerate(zip(outlines, outlines[1:])):
            self.prism(material, a, b, (False, k == len(outlines) - 2))

    def engine(self, material, back, front, y, z, radius):
        """A nacelle; off the middle line, one each side."""
        length = front - back
        for at in ((y, -y) if y else (0,)):
            self.tube([(back, z, radius * 0.65), (back + length * 0.4, z, radius), (front, z, radius * 0.9)],
                      8, lambda k, i: material, ("Dark", "Intake"), at)

    def pylon(self, material, x0, x1, y, z0, z1, width=0.6):
        for s in (-1, 1):
            a, b = ([(x, s * y + w, z) for x, w in ((x0, -width / 2), (x1, -width / 2), (x1, width / 2), (x0, width / 2))]
                    for z in (z0, z1))
            self.prism(material, a, b, (False, False))


def yae46():
    """BAe 146: a high wing with four engines, a T-tail, white behind."""
    m = Aircraft()
    m.fuselage([(-18, 1.6, 0.8), (-13, 0.8, 2.2), (-7, 0, 3.6), (13, 0, 3.6), (16, -0.3, 3.1), (17.6, -0.7, 2.4), (20, -1.3, 1.2), (21, -1.5, 0.5)],
               "Paint", "Paint", "Paint", 4, lambda k, i: "White" if k < 2 and i in (2, 3, 4) else None)
    m.windows(-6, 12, 3.6, 0.3)
    m.wing("Wing", (8, 0.5, 0, 4.1, 1.2), (7.5, 0.5, 3, 4.1, 1.1), (1.5, -1.8, 20, 2.8, 0.5))
    for y in (6.8, 12):
        m.engine("White", 1.5, 8.5, y, 1.7, 1.5)
        m.pylon("White", 2, 6, y, 2.6, 3.6)
    m.fin("White", (-8, -15.5, 1.5), (-14, -18.5, 10.5))
    m.wing("Wing", (-13.8, -18.8, 0, 10.7, 0.6), (-16.8, -19.6, 7.5, 10.7, 0.4))
    return m


def dinger_100():
    """Fokker 100: engines at the back, a T-tail."""
    m = Aircraft()
    m.fuselage([(-23, 1, 0.7), (-17, 0.6, 2), (-11, 0, 3), (21, 0, 3), (23.4, -0.2, 2.6), (24.8, -0.5, 2), (27, -1, 0.8)],
               "Paint", "Paint", "Belly", 4)
    m.windows(-9, 20, 3)
    m.wing("Wing", (9.5, -1.5, 0, -1.9, 1.1), (8, -1.5, 3, -1.8, 1), (-5, -8.5, 19, -0.5, 0.4))
    m.engine("Paint", -16.5, -8.5, 4.7, 0.9, 1.6)
    m.pylon("Paint", -14.5, -10, 3, 0.4, 1.4, 2.4)
    m.fin("Fin", (-12.5, -21, 1.8), (-20.5, -25, 10.5))
    m.wing("Wing", (-20, -25, 0, 10.7, 0.6), (-24, -27, 7, 10.7, 0.4))
    return m


def luckett_lb11():
    """Lockheed L-1011: an engine under each wing, a third over the tail."""
    m = Aircraft()
    m.fuselage([(-28, 1.4, 0.9), (-20, 0.8, 2.9), (-14, 0, 4), (22, 0, 4), (25.4, -0.2, 3.5), (27.2, -0.6, 2.7), (29.4, -1.2, 1.5), (30.2, -1.4, 0.7)],
               "Paint", "Paint", "Belly", 4)
    m.windows(-15, 22, 4)
    m.wing("Wing", (11, -3, 0, -2.6, 1.5), (9.5, -3, 4, -2.5, 1.4), (1, -6.5, 12, -1.5, 0.9), (-11.5, -15.5, 27, 0.4, 0.4))
    m.engine("White", 3, 10.5, 10, -4, 2)
    m.pylon("Wing", 0, 6, 10, -2.4, -1.6)
    m.engine("Paint", -24.5, -14.5, 0, 5, 1.9)
    m.fin("Paint", (-14.5, -23, 2), (-16, -23.5, 4.4), thickness=1.8)
    m.fin("Fin", (-17, -25.5, 6.2), (-24, -29, 15))
    m.wing("Wing", (-18.5, -25.5, 0, 1.4, 0.8), (-25.5, -29.5, 13, 2.2, 0.4))
    return m


def darwin_400():
    """An airliner of two engines, white, with green tips and tail."""
    m = Aircraft()
    m.fuselage([(-31, 1.5, 0.8), (-23, 0.9, 2.7), (-15, 0, 4), (24, 0, 4), (27.4, -0.2, 3.5), (29.2, -0.6, 2.7), (31.4, -1.2, 1.5), (32.2, -1.4, 0.7)],
               "White", "Fin", "Belly", 4, lambda k, i: "White" if i % 6 == 0 and k > 2 else None)
    m.windows(-16, 24, 4)
    m.wing("Wing", (7, -8, 0, -2.6, 1.6), (6, -8, 4, -2.5, 1.5), (-2.5, -9.5, 13, -1.4, 0.9), (-11.5, -15, 30, 0.6, 0.4),
           (-14.5, -16.5, 33, 3, 0.3), tip="Paint")
    m.engine("Paint", 5.5, 13, 10.5, -4, 2)
    m.pylon("Wing", 0, 8, 10.5, -2.5, -1.7)
    m.fin("Fin", (-17, -28.5, 2.6), (-27.5, -32.5, 14))
    m.wing("Paint", (-22, -28.5, 0, 1.5, 0.8), (-28.5, -32, 11, 2.2, 0.4))
    return m


def darwin_300():
    """Boeing 747: four engines and the upper deck's hump."""
    m = Aircraft()
    m.fuselage([(-33, 1.6, 0.9), (-24, 1, 2.9), (-15, 0, 4.2), (24, 0, 4.2), (28.6, -0.2, 3.7), (31.2, -0.8, 2.7), (33.4, -1.4, 1.5), (34, -1.5, 0.8)],
               "Paint", "White", "Belly", None, lambda k, i: "Paint" if k > 4 else None)
    m.windows(-18, 26, 4.2, 0.4)
    m.tube([(4, 2.2, 0.8), (10, 2.6, 2.9), (25.5, 2.6, 2.9), (26.8, 2.4, 2.6), (28.2, 2.1, 2.2), (30.4, 1, 1.2)], SIDES,
           lambda k, i: "Dark" if k == 3 and i in UPPER else "Paint", ("Paint", "Paint"))
    m.wing("Wing", (9, -11, 0, -2.7, 1.8), (7, -11, 4, -2.6, 1.7), (-1, -11, 13, -1.6, 1), (-12, -16.5, 30, 0.6, 0.4),
           (-15, -17.5, 33, 3.2, 0.3), tip="Paint")
    for x, y, z in ((14, 11.5, -4), (5, 20.5, -3)):
        m.engine("Paint", x - 7, x, y, z, 1.8)
        m.pylon("Wing", x - 11, x - 4, y, z + 1.4, z + 2.6)
    m.fin("Fin", (-18, -30, 2.8), (-29, -34, 14.5))
    m.wing("Wing", (-22, -29.5, 0, 1.8, 0.9), (-29.5, -33, 13, 2.6, 0.4))
    return m


def yate_haugan():
    """Concorde: a delta wing, a needle nose, engines under the wing."""
    m = Aircraft()
    m.fuselage([(-37, 1, 0.3), (-28, 0.6, 1.5), (-18, 0, 2.3), (22, 0, 2.3), (26, -0.1, 2), (28, -0.3, 1.5), (37, -1.4, 0.25)],
               "White", "Fin", "White wing", 4, lambda k, i: "Paint" if k > 4 else None)
    m.windows(-14, 22, 2.3, size=0.7)
    m.wing("White wing", (17, -21, 0, -1.2, 1), (14, -21, 2.3, -1.2, 1), (1, -21, 6.5, -1.1, 0.8), (-9, -21.5, 12, -1, 0.6), (-17.5, -21, 18, -0.9, 0.3))
    for s in (-1, 1):
        a, b = ([(x, s * y, z) for y, z in ((5.4, -1.4), (9.4, -1.4), (9.4, -3.2), (5.4, -3.2))] for x in (-23, -11))
        m.prism("Belly", a, b, (False, False))
        for outline, outward in ((a, -1), (b, 1)):
            m.face("Dark", *(outline if s * outward < 0 else reversed(outline)))
    m.fin("Fin", (-17, -30, 1.4), (-24, -30.5, 6), (-27, -31.5, 11), thickness=0.7)
    return m


def tricario():
    """Sikorsky S-61: a boat hull with floats at its sides, five blades."""
    m = Aircraft()
    m.fuselage([(-20.5, 1.8, 0.7), (-10, 0.7, 2.2), (-6, 0, 3.4), (7, 0, 3.4), (9.6, -0.4, 2.8), (11.2, -1, 1.9), (12, -1.3, 0.9)],
               "White", "White", "Paint", 3, lambda k, i: "Paint" if k > 3 else None)
    m.windows(-5, 5, 3.4, 0.4)
    m.prism("Paint", [(x, y, 2.8) for x, y in ((-5, -2.2), (8, -2.2), (8, 2.2), (-5, 2.2))],
            [(x, y, 5.4) for x, y in ((-2, -1.5), (6.5, -1.5), (6.5, 1.5), (-2, 1.5))], (False, True))
    m.engine("Paint", -2, 4.5, 5.6, -2.4, 1.3)
    m.pylon("White", 0, 2.6, 4, -2.4, -1.2, 2.6)
    m.fin("White", (-17.5, -20.5, 1.8), (-19.5, -21.5, 7.5))
    m.wing("Paint", (-19, -21, 0, 6.6, 0.4), (-19.4, -21, 3, 6.6, 0.3))
    m.box("Dark", 1.4, 2.6, -0.6, 0.6, 5.4, 6.8)
    blade = [(1.5, -0.45), (15, -0.45), (15, 0.45), (1.5, 0.45)]
    for k in range(5):
        a = 2 * pi * k / 5 + 0.3
        low, high = ([(2 + x * cos(a) - y * sin(a), x * sin(a) + y * cos(a), z) for x, y in blade] for z in (6.6, 6.9))
        m.prism("Rotor", low, high)
    for k in range(4):
        a = pi * k / 2 + 0.4
        low, high = ([(-20.6 + x * cos(a) - z * sin(a), y, 6.2 + x * sin(a) + z * cos(a)) for x, z in ((0, -0.3), (2.8, -0.3), (2.8, 0.3), (0, 0.3))] for y in (-1, -0.7))
        m.prism("Rotor", low, high)
    return m


# In the order of aircraft.png, then the helicopter.
AIRCRAFT = [("YAe46", yae46), ("Dinger 100", dinger_100), ("Luckett LB-11", luckett_lb11),
            ("Darwin 400", darwin_400), ("Darwin 300", darwin_300), ("Yate Haugan", yate_haugan)]
HELICOPTER = ("Tricario", tricario)
# Direction N, NE, E, SE, S, SW, W, NW.
VIEWS = [(90 - 45 * i, (1, 1, 1)) for i in range(8)]


def make_display(meshes, materials, pixels):
    scene = make_scene(PREFIX + " Display", 280, 170, pixels, False)
    ground = Model()
    ground.box("Apron", -400, 400, -400, 400, -31, -30)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0))
    spots = [(-100, 60), (-33, 60), (34, 60), (104, 60), (-90, -70), (0, -70), (85, -70)]
    for (name, mesh), (x, y) in zip(meshes.items(), spots):
        item = place(scene, f"{PREFIX} {name}", mesh, (x, y, 0), -45)
        snap(item, scene.camera.rotation_euler.to_matrix())
    return scene


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    meshes = {name: model().mesh(name, PREFIX, materials) for name, model in [*AIRCRAFT, HELICOPTER]}
    planes = {name: meshes[name] for name, _ in AIRCRAFT}
    sheet = make_sheet(PREFIX + " Sheet", "aircraft.png", (80, 48), planes, VIEWS, pixels)
    helicopter = make_sheet(PREFIX + " Helicopter Sheet", "helicopter.png", (40, 32), {HELICOPTER[0]: meshes[HELICOPTER[0]]}, VIEWS, pixels)
    return make_display(meshes, materials, pixels), sheet, helicopter, triangles(meshes)


def export():
    return write_models("vehicles/aircraftmodels.js", "AIRCRAFT", "build_aircraft.py", "aircraft", LIGHT, 0,
                        MATERIALS, [model() for _, model in [*AIRCRAFT, HELICOPTER]])
