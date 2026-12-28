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

from mathutils import Vector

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
    "Glass": ("Slate", 0.2, 2.6, 0.0, 0.0),
    "Lip": ("Metal", 3.6, 4.2, 0.0, 0.2),
    "Nozzle": ("Grey", 1.4, 3.0, 0.0, 0.3),
    "Window": ("Grey", 0.5, 0.6, 0.0, 0.0),
    "Rotor": ("Metal", 2.0, 4.0, 0.0, 0.6),
    "Apron": ("Grey", 2.5, 0.0, 0.0, 1.2),
}

SIDES = 16                  # faces round a fuselage: 0 and 8 are its sides, 4 its top
UPPER = range(1, 8)
PROUD = 0.05                # how far flat details stand off the body


def nose(x0, x1, radius, droop, steps=5, z=0):
    """Sections, (x, z, radius), of a rounded nose from x0 to x1."""
    out = []
    for k in range(steps + 1):
        a = pi / 2 * (k / steps) * 0.94
        out.append((x0 + (x1 - x0) * sin(a) / sin(pi / 2 * 0.94), z - droop * (1 - cos(a)) ** 1.2, radius * cos(a) ** 0.8))
    return out


def tail(x0, x1, radius, end, rise, steps=4):
    """Sections of a tail cone narrowing back from x1 to `end` at x0, its
    middle rising by `rise`, so its top stays nearly level."""
    out = []
    for k in range(steps):
        f = 1 - k / steps
        g = f ** 1.6
        out.append((x1 + (x0 - x1) * f, rise * g, radius + (end - radius) * g))
    return out


class Aircraft(Model):
    """Its middle at the origin, nose towards +x, in sprite pixels."""

    def face(self, material, *points):
        """A face without the corners that make none: too close to the one
        before, or on the line between their neighbours; none if too few are left."""
        kept = [Vector([round(c, 2) for c in p]) for p in points]
        k = 0
        while len(kept) > 2 and k < len(kept):
            a, b, c = kept[k - 1], kept[k], kept[(k + 1) % len(kept)]
            if (b - a).length < 0.06 or (b - a).cross(c - b).length < 0.03 * (c - a).length:
                del kept[k]
                k = 0
            else:
                k += 1
        if len(kept) > 2:
            super().face(material, *(tuple(p) for p in kept))

    def fuselage(self, sections, top, side, belly, special=None, caps=None):
        """Through `sections`, (x, z, radius), back to front. special(x, side)
        may name another material for a face whose middle is at x. Returns
        its faces, for detail()."""
        def material(k, i):
            x = (sections[k][0] + sections[k + 1][0]) / 2
            if special and special(x, i):
                return special(x, i)
            return top if i in UPPER else side if i % 8 == 0 else belly
        first = len(self.faces)
        self.tube(sections, SIDES, material, caps or (belly, top))
        return [[self.vertices[i] for i in face] for face in self.faces[first:]]

    def detail(self, material, body, x, y, z):
        """What of the faces of `body` is within `x`, `z` and, on both sides,
        `y`, each (from, to), painted `material`, a little proud of them."""
        for s in (-1, 1):
            for face in body:
                points = [Vector(p) for p in face]
                normal = (points[1] - points[0]).cross(points[2] - points[0])
                if normal.length < 1e-6:
                    continue
                normal.normalize()
                for way, (low, high) in (((1, 0, 0), x), ((0, s, 0), y), ((0, 0, 1), z)):
                    points = cut(cut(points, Vector(way), low), -Vector(way), -high)
                area = sum(((points[i - 1] - points[0]).cross(points[i] - points[0]) for i in range(2, len(points))), Vector())
                if area.length > 0.04:
                    self.face(material, *(tuple(p + normal * PROUD) for p in points))

    def windows(self, body, x0, x1, z=0, size=1.1):
        """A row of cabin windows down each side of `body`, a pixel wide and a pixel apart."""
        x = x0
        while x < x1:
            self.detail("Window", body, (x, x + 1), (0.5, 99), (z - size / 2, z + size / 2))
            x += 2

    def windscreen(self, body, x, z, height, back=1.4, middle=0.12):
        """Two panes in front, and one down each side, over `x`, (from, to)."""
        low, high = z, z + height
        self.detail("Glass", body, (x[0] + back, x[1]), (middle, 9), (low, high))
        self.detail("Glass", body, (x[0], x[0] + back - 0.3), (0.8, 9), (low, high - 0.15))

    def loft(self, material, outlines, end=True, flip=False):
        """What lies between `outlines`, one after another, of as many corners
        each; its last one closed if `end`. material(stretch, side) names each face's."""
        for k, (a, b) in enumerate(zip(outlines, outlines[1:])):
            for i in range(len(a)):
                j = (i + 1) % len(a)
                points = (a[i], b[i], b[j], a[j])
                self.quad(material(k, i), *(reversed(points) if flip else points))
        if end:
            last = outlines[-1]
            self.face(material(len(outlines) - 2, 0), *(reversed(last) if flip else last))

    def wing(self, material, *stations, tip=None):
        """On both sides, through `stations`, (leading edge x, trailing edge x, y,
        z, thickness, how far it leans up from level, in radians, or 0), from the
        root out, thickest a third of the way back; the last stretch in `tip`, if given."""
        for s in (-1, 1):
            outlines = []
            for lead, trail, y, z, t, *lean in stations:
                c, up, over = trail - lead, cos(lean[0] if lean else 0) * t, -sin(lean[0] if lean else 0) * t
                outlines.append([(lead + c * f, s * (y + over * h), z + up * h)
                                 for f, h in ((0, 0), (0.12, 0.38), (0.4, 0.5), (1, 0.04), (1, -0.04), (0.4, -0.4), (0.1, -0.3))])
            last = len(outlines) - 2
            self.loft(lambda k, i: tip if tip and k == last else material, outlines, flip=s > 0)

    def flaps(self, *spots, material="Wing"):
        """The fairings of the flaps' tracks, under the wing and out behind it: (x, y, z, length)."""
        for x, y, z, length in spots:
            for s in (-1, 1):
                middle = [(x + length * 0.4, s * y + w, z + h) for w, h in ((-0.35, 0.3), (0.35, 0.3), (0.2, -0.45), (-0.2, -0.45))]
                self.loft(lambda k, i: material, [[(x + length, s * y, z + 0.3)] * 4, middle, [(x, s * y, z + 0.25)] * 4], end=False)

    def fin(self, material, *stations, thickness=1.2):
        """Upright on the middle line, through (leading edge x, trailing edge x,
        z), from the bottom up."""
        top, bottom = stations[-1][2], stations[0][2]
        outlines = []
        for lead, trail, z in stations:
            c, t = trail - lead, thickness * (1 - 0.55 * (z - bottom) / (top - bottom))
            outlines.append([(lead + c * f, h * t, z) for f, h in ((0, 0), (0.15, 0.35), (0.4, 0.5), (1, 0.06), (1, -0.06), (0.4, -0.5), (0.15, -0.35))])
        self.loft(lambda k, i: material, outlines, flip=True)

    def engine(self, material, back, front, y, z, radius, sides=12, core=True):
        """A nacelle, open in front, with a fan and its spinner in it, and the
        nozzle's cone behind; off the middle line, one each side."""
        length = front - back
        half = pi / sides

        def ring(at, x, r):
            return [(x, at + r * cos((2 * i - 1) * half), z + r * sin((2 * i - 1) * half)) for i in range(sides)]
        for at in ((y, -y) if y else (0,)):
            cowl = [(back, radius * 0.72), (back + length * 0.35, radius * 0.96), (front - length * 0.3, radius), (front - length * 0.1, radius * 0.97), (front, radius * 0.86)]
            self.loft(lambda k, i: "Lip" if k == 3 else material, [ring(at, *c) for c in cowl], end=False, flip=True)
            deep = ring(at, front - length * 0.18, radius * 0.76)
            self.loft(lambda k, i: "Dark", [ring(at, front, radius * 0.86), deep], end=False)
            self.face("Intake", *deep)
            spinner = ring(at, front - length * 0.18 + 0.02, radius * 0.27)
            for i in range(0, sides, 2):
                j = (i + 2) % sides
                self.face("Lip", spinner[i], spinner[j], (front - length * 0.02, at, z))
            self.face("Dark", *reversed(ring(at, back, radius * 0.72)))
            if core:
                nozzle = [ring(at, back + 0.02, radius * 0.5)[::2], ring(at, back - length * 0.12, radius * 0.4)[::2]]
                for i in range(sides // 2):
                    j = (i + 1) % (sides // 2)
                    self.face("Nozzle", nozzle[0][j], nozzle[0][i], nozzle[1][i], nozzle[1][j])
                    self.face("Nozzle", nozzle[1][j], nozzle[1][i], (back - length * 0.3, at, z))

    def pylon(self, material, low, high, y, z0, z1, width=0.6):
        """From the nacelle's top, over `low`, (back x, front x), at z0, up to the wing over `high`, at z1."""
        for s in (-1, 1):
            a, b = ([(x0, s * y - width / 2, z), (x1, s * y, z), (x0, s * y + width / 2, z)] for (x0, x1), z in ((low, z0), (high, z1)))
            self.loft(lambda k, i: material, [a, b], end=False, flip=True)

    def fairing(self, material, x0, x1, z, wide, high, sides=8, y=0):
        """A smooth bulge from x0 to x1, off the middle line one each side."""
        for at in ((y, -y) if y else (0,)):
            outlines = []
            for f, r in ((0, 0.05), (0.15, 0.65), (0.35, 1), (0.7, 1), (0.88, 0.7), (1, 0.05)):
                outlines.append([(x0 + (x1 - x0) * f, at + wide * r * cos(2 * pi * (i + 0.5) / sides), z + high * r * sin(2 * pi * (i + 0.5) / sides)) for i in range(sides)])
            self.loft(lambda k, i: material, outlines, end=False, flip=True)


def cut(points, way, least):
    """What of the convex polygon `points` is at least `least` along `way`."""
    out = []
    for i, p in enumerate(points):
        q = points[(i + 1) % len(points)]
        a, b = way.dot(p) - least, way.dot(q) - least
        if a >= 0:
            out.append(p)
        if a * b < 0:
            out.append(p + (q - p) * (a / (a - b)))
    return out


def yae46():
    """BAe 146: a high wing, drooping, with four engines, a T-tail, white behind."""
    m = Aircraft()
    body = m.fuselage([*tail(-19, -6, 3.6, 0.7, 2.1), *nose(12.5, 21, 3.6, 1.3)],
                      "Paint", "Paint", "Paint", lambda x, i: "White" if x < -9 and i in range(2, 7) else None)
    m.windscreen(body, (15, 19.5), 0.6, 1.4)
    m.windows(body, -6, 12, 0.3)
    m.fairing("Paint", -4.5, 10.5, 3.2, 2.2, 1.6)
    m.fairing("Paint", -5, 5, -2.6, 3.7, 1.5)
    m.wing("Wing", (8.2, -0.6, 0, 4.3, 1.3), (7.6, -0.6, 3, 4.2, 1.2), (4.4, -1.4, 12, 3.4, 0.8), (1.5, -2, 20, 2.7, 0.4))
    m.flaps((-2.6, 5, 3.6, 4), (-2.9, 9.4, 3.2, 4), (-3, 14.5, 2.8, 3.4))
    for y, x, z in ((6.8, 9.6, 1.9), (12, 7.8, 1.5)):
        m.engine("White", x - 6.6, x, y, z, 1.5)
        m.pylon("White", (x - 5.5, x - 1.2), (x - 7, x - 3), y, z + 1.2, z + 2.2)
    m.fin("White", (-7, -17.5, 2.2), (-9.5, -17.6, 4), (-14, -19, 10.6), thickness=1.5)
    m.fairing("White", -19.6, -13, 10.7, 0.6, 0.55, 6)
    m.wing("Wing", (-13.8, -18.6, 0, 10.9, 0.7), (-16.6, -19.6, 7.5, 10.8, 0.35))
    return m


def dinger_100():
    """Fokker 100: engines at the back, a T-tail."""
    m = Aircraft()
    body = m.fuselage([*tail(-24, -9, 3, 0.6, 1.7), *nose(19.5, 27, 3, 1.1)], "Paint", "Paint", "Belly")
    m.windscreen(body, (21.6, 25.7), 0.5, 1.2)
    m.windows(body, -8, 20, 0.1)
    m.fairing("Belly", -5, 13, -2, 3, 1.4)
    m.wing("Wing", (10, -2, 0, -2, 1.3), (8.2, -2, 3, -1.9, 1.2), (4, -3, 7, -1.5, 0.9), (-5, -8.6, 19, -0.3, 0.35))
    m.flaps((-4.4, 5.5, -2, 4), (-6.4, 10.5, -1.5, 3.6))
    m.engine("Paint", -17, -8.5, 4.9, 1.1, 1.65)
    m.pylon("Paint", (-15, -10), (-15, -10), 3.2, 0.8, 1.5, 1.6)
    m.fin("Fin", (-10, -21, 2.2), (-13.5, -22, 4), (-20.5, -25, 10.6), thickness=1.4)
    m.fairing("Fin", -26, -19.4, 10.8, 0.55, 0.5, 6)
    m.wing("Wing", (-19.8, -24.6, 0, 11, 0.7), (-23.6, -26.8, 7, 10.9, 0.35))
    return m


def luckett_lb11():
    """Lockheed L-1011: an engine under each wing, and a third with its
    intake over the tail and its nozzle at the end of it."""
    m = Aircraft()
    body = m.fuselage([*tail(-28, -12, 4, 1.5, 1.9), *nose(21.5, 30, 4, 1.4)], "Paint", "Paint", "Belly", caps=("Dark", "Paint"))
    m.windscreen(body, (24, 28.6), 0.8, 1.5)
    m.windows(body, -15, 22, 0.1)
    m.fairing("Belly", -9, 14, -2.6, 3.9, 1.9)
    m.wing("Wing", (13, -5, 0, -2.6, 1.9), (10, -5, 4, -2.5, 1.7), (2.2, -6.6, 12, -1.6, 1.1), (-11.5, -15.3, 27, 0.6, 0.35))
    m.flaps((-8.2, 7, -2.6, 5), (-10, 13, -1.8, 4.6), (-13, 18.5, -1, 4))
    m.engine("White", 2.4, 10.4, 10, -4.1, 2)
    m.pylon("Wing", (3.4, 8), (-0.5, 3.8), 10, -2.6, -1.8, 0.8)
    # The third: its intake on a duct that runs down into the tail.
    m.engine("Paint", -20.5, -13, 0, 5.6, 1.9, core=False)
    m.fairing("Paint", -30, -14.5, 4, 1.7, 2.5)
    m.fin("Fin", (-15.5, -26, 6.6), (-19, -27, 9), (-24, -29, 15), thickness=1.6)
    m.wing("Wing", (-18, -25, 0, 1.6, 1.1), (-25.5, -29.4, 13, 2.8, 0.35))
    return m


def darwin_400():
    """An airliner of two engines, white, with green tips and tail."""
    m = Aircraft()
    body = m.fuselage([*tail(-32, -13, 4, 0.6, 2.4), *nose(23.5, 32, 4, 1.4)], "White", "Fin", "Belly",
                      lambda x, i: "White" if i % 8 == 0 and x > 23 else None)
    m.windscreen(body, (26, 30.6), 0.8, 1.5)
    m.windows(body, -16, 24, 0.1)
    m.fairing("Belly", -13, 11, -2.7, 3.9, 1.9)
    m.wing("Wing", (9.5, -9, 0, -2.6, 2), (6.5, -9, 4, -2.5, 1.8), (-0.6, -9.6, 12, -1.5, 1.1), (-11.5, -15, 29.5, 0.9, 0.4),
           (-13.2, -15.9, 31.8, 1.7, 0.35, 0.6), (-15.2, -17.2, 33, 4, 0.3, 1.2), tip="Paint")
    m.flaps((-11.4, 7, -2.5, 5), (-12.4, 13.5, -1.7, 4.6), (-14.4, 20, -0.7, 4))
    m.engine("Paint", 0.6, 9.4, 10.5, -4.3, 2.2)
    m.pylon("Wing", (1.6, 6.6), (-4, 0.4), 10.5, -2.6, -1.75, 0.8)
    m.fin("Fin", (-13.5, -27, 3.2), (-18, -28.8, 5.4), (-27.5, -32.5, 14.4), thickness=1.5)
    m.wing("Paint", (-21, -28.5, 0, 2, 1.1), (-28.3, -31.8, 11.5, 3, 0.35))
    return m


def darwin_300():
    """Boeing 747: four engines and the upper deck's hump."""
    m = Aircraft()
    body = m.fuselage([*tail(-34, -13, 4.2, 0.7, 2.5), *nose(23, 34, 4.2, 1.5, 6)], "Paint", "White", "Belly",
                      lambda x, i: "Paint" if x > 28 else None)
    m.windows(body, -18, 27, 0.1)
    hump = m.fuselage([(0, 1.6, 2.1), (4, 2.1, 2.5), (8.5, 2.55, 2.85), (24, 2.7, 2.95), (26.6, 2.5, 2.75), (28.8, 2, 2.4), (30.6, 1.2, 1.9), (31.8, 0.4, 1.3)],
                      "Paint", "Paint", "Paint")
    m.windscreen(hump, (26, 30.4), 3.1, 1.3)
    m.windows(hump, 9, 25, 3.9, 0.9)
    m.fairing("Belly", -14, 13, -2.8, 4.2, 2.1)
    m.wing("Wing", (12, -11, 0, -2.7, 2.2), (8, -11, 4, -2.6, 2), (0.2, -10.4, 12, -1.7, 1.3), (-12, -16.2, 30, 0.9, 0.4),
           (-13.6, -17, 32, 1.8, 0.35, 0.6), (-15.8, -18, 33, 4.2, 0.3, 1.2), tip="Paint")
    m.flaps((-13.6, 7, -2.6, 5), (-13.2, 13.5, -1.8, 4.6), (-15, 19.5, -0.9, 4))
    for x, y, z in ((8.6, 11.5, -4.2), (0.6, 20.5, -2.9)):
        m.engine("Paint", x - 7.6, x, y, z, 1.8, 10)
        m.pylon("Wing", (x - 6.6, x - 2.4), (x - 11, x - 8.2 if y < 12 else x - 6.2), y, z + 1.4, z + 2.4 if y < 12 else z + 1.75, 0.7)
    m.fin("Fin", (-14, -28.5, 3.4), (-19, -30, 5.6), (-29, -34, 15), thickness=1.6)
    m.wing("Wing", (-22, -30, 0, 2.2, 1.2), (-29.8, -33.4, 13, 3.4, 0.35))
    return m


def yate_haugan():
    """Concorde: an ogee delta wing, a needle nose, engines in pairs under the wing."""
    m = Aircraft()
    body = m.fuselage([(-37, 1.5, 0.15), (-32, 1.1, 0.9), (-26, 0.5, 1.7), (-18, 0, 2.3), (22, 0, 2.3), (25, -0.08, 2.1), (27.4, -0.25, 1.7),
                       (30, -0.55, 1.15), (33.6, -1, 0.6), (37, -1.4, 0.12)],
                      "White", "Fin", "White wing", lambda x, i: "Paint" if x > 28.4 else None)
    m.windscreen(body, (24.4, 28.2), 0.5, 1, 1.1)
    m.windows(body, -14, 22, 0, 0.7)
    m.wing("White wing", (20, -22, 0, -1.2, 1.1), (15, -22, 2.3, -1.2, 1.1), (7, -22.2, 4.2, -1.15, 1), (0, -22.4, 6.4, -1.1, 0.9), (-6, -22.6, 9.4, -1.05, 0.8),
           (-11.5, -22.8, 13, -1, 0.6), (-16.5, -22.6, 16.4, -0.95, 0.4), (-20, -22, 18, -0.95, 0.2))
    # Each pair in a box with two intakes in front and two nozzles behind.
    for s in (-1, 1):
        def square(x, y0, y1, z0, z1):
            return [(x, s * y, z) for y, z in ((y0, z0), (y1, z0), (y1, z1), (y0, z1))]
        front, back = square(-9, 4.9, 9.3, -3.3, -1.5), square(-22.3, 4.9, 9.3, -3.2, -1.2)
        m.loft(lambda k, i: "Belly", [front, back], end=False, flip=s < 0)
        for y in (5, 7.2):
            face = square(-8.97, y, y + 2, -3.15, -1.7)
            m.face("Dark", *(face if s > 0 else reversed(face)))
        for y in (6, 8.2):
            rings = [[(x, s * y + r * cos(2 * pi * i / 8), -2.2 + r * sin(2 * pi * i / 8)) for i in range(8)] for x, r in ((-25, 0.85), (-22.5, 1.05))]
            m.loft(lambda k, i: "Nozzle", rings, end=False, flip=True)
            m.face("Dark", *reversed(rings[0]))
        end = list(back)
        m.face("Belly", *(reversed(end) if s > 0 else end))
    m.fin("Fin", (-13, -30, 1.6), (-19, -30.6, 3.6), (-23.4, -31, 7), (-27, -31.6, 11.2), thickness=0.9)
    return m


def tricario():
    """Sikorsky S-61: a boat hull with floats at its sides, five blades."""
    m = Aircraft()
    body = m.fuselage([(-20.8, 2, 0.6), (-15, 1.6, 1.2), (-10.5, 0.9, 2.1), (-6.5, 0.2, 3.1), (-4, 0, 3.4), *nose(5.5, 12, 3.4, 1.3)],
                      "White", "White", "Paint", lambda x, i: "Paint" if x > 10.6 else None, caps=("White", "Paint"))
    m.windscreen(body, (6.6, 11.6), 0.1, 2.1, 1.7)
    m.windows(body, -5, 5, 0.4)
    # The keel, a boat's.
    m.loft(lambda k, i: "Paint", [[(x, w, z0), (x, 0, z1), (x, -w, z0)] for x, w, z0, z1 in ((-11, 0.4, -0.6, -1.2), (-5, 1.9, -2.4, -3.9), (6, 1.9, -2.5, -4), (11, 0.4, -2, -2.4))], end=False)
    # The engines, side by side over the cabin, under one cowling.
    m.fairing("Paint", -5.5, 6.6, 3.7, 2.3, 1.9)
    m.engine("Paint", 0, 7.6, 1.15, 4.1, 0.95, 8, core=False)
    m.fairing("Paint", -3, 5, -2.4, 1.25, 1.2, y=5.6)
    m.pylon("White", (-0.4, 2.8), (-0.4, 2.8), 4.2, -2.4, -1.2, 2.4)
    m.fin("White", (-15.5, -20.8, 1.8), (-18.2, -21, 4), (-19.8, -21.8, 7.6), thickness=1.1)
    m.wing("Paint", (-19, -21, 0, 6.6, 0.4), (-19.6, -21, 3, 6.7, 0.3))
    m.post("Dark", 2, 0, 5.2, 6.9, 0.7)
    m.post("Belly", 2, 0, 6.9, 7.2, 0.45)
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
