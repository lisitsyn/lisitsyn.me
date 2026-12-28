"""Build low-poly models of the map's cars in Blender, a saloon after BMW's and
a 4x4 after the Range Rover, with the look of openttd_look.py.

build() makes the scene "Cars Street", both in every colour. export() writes
the models for the page, which paints them (vehicles/cars.js). Run inside
Blender 5.x.
"""
import sys
from math import cos, pi, sin
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import RAMPS, Model, clean, make_materials, make_scene, pixel_group, place, snap, triangles, write_models  # noqa: E402

PREFIX = "Cars"
# From above, as the aircraft: right, up, towards the viewer.
LIGHT = (0.3, 0.75, 0.6)
MIDDLE = 2.8

RAMPS["Carmine"] = [0xB2, 0xB3, 0xB4, 0xB5, 0xB6, 0xB7, 0xA4]
# The colours come first: a face in the first is in whichever the car has.
COLOURS = {
    "Sapphire Blue": ("Dark blue", 1.7, 4.6, 0.3, 0.2),
    "Carmine Red": ("Carmine", 1.3, 3.9, 0.3, 0.2),
    "Racing Green": ("Dark green", 1.1, 2.7, 0.3, 0.2),
    "Alpine White": ("White", 2.2, 4.0, 0.3, 0.1),
    "Graphite": ("Grey", 0.7, 3.8, 0.3, 0.2),
    "Amber Gold": ("Gold", 1.5, 4.0, 0.3, 0.2),
}
PAINT = next(iter(COLOURS))
MATERIALS = COLOURS | {
    "Glass": ("Pane", 0.2, 2.4, 0.5, 0.0),
    "Trim": ("Grey", 0.2, 1.6, 0.0, 0.0),
    "Tyre": ("Grey", 0.2, 1.0, 0.0, 0.0),
    "Rim": ("Metal", 3.6, 4.0, 0.0, 0.0),
    "Chrome": ("White", 1.6, 4.0, 0.0, 0.0),
    "Headlamp": ("White", 4.6, 1.2, 0.0, 0.0),
    "Tail lamp": ("Red", 2.2, 2.4, 0.0, 0.0),
    "Plate": ("Yellow", 1.4, 2.0, 0.0, 0.0),
    "Asphalt": ("Grey", 3.0, 0.0, 0.0, 1.2),
}
PROUD = 0.05                # how far flat details stand off the body


class Car(Model):
    """Its front towards +x, on wheels standing at z 0, in sprite pixels."""

    def loft(self, material, outlines, ends=(None, None)):
        """What lies between `outlines`, back to front, each anticlockwise as
        seen from the front; the back's and the front's own faces in `ends`."""
        for a, b in zip(outlines, outlines[1:]):
            for i in range(len(a)):
                j = (i + 1) % len(a)
                self.quad(material, a[i], a[j], b[j], b[i])
        if ends[0]:
            self.face(ends[0], *reversed(outlines[0]))
        if ends[1]:
            self.face(ends[1], *outlines[-1])

    def body(self, *stations):
        """Through `stations`, (x, half the width, sill z, waist z, top z, half the top's width), back to front."""
        self.loft(PAINT, [[(x, y, z) for y, z in ((-w + 0.25, low), (w - 0.25, low), (w, low + 0.6), (w, waist), (top_w, top),
                                                  (-top_w, top), (-w, waist), (-w, low + 0.6))]
                          for x, w, low, waist, top, top_w in stations], (PAINT, PAINT))

    def cabin(self, base, roof, width, roof_width, z0, z1, crown):
        """All glass from `base`, (back x, front x), at z0 up to `roof` at z1;
        over it the roof, painted, rising to `crown` in the middle."""
        low = [(base[0], -width, z0), (base[1], -width, z0), (base[1], width, z0), (base[0], width, z0)]
        high = [(roof[0], -roof_width, z1), (roof[1], -roof_width, z1), (roof[1], roof_width, z1), (roof[0], roof_width, z1)]
        for i in range(4):
            j = (i + 1) % 4
            self.quad("Glass", low[i], low[j], high[j], high[i])
        inner = [(roof[0] + 0.5, -roof_width + 0.5, crown), (roof[1] - 0.6, -roof_width + 0.5, crown),
                 (roof[1] - 0.6, roof_width - 0.5, crown), (roof[0] + 0.5, roof_width - 0.5, crown)]
        for i in range(4):
            j = (i + 1) % 4
            self.quad(PAINT, high[i], high[j], inner[j], inner[i])
        self.face(PAINT, *inner)

        def on_side(x, v):
            """The point of the side's glass at x along its foot, `v` of the way up."""
            f = (x - base[0]) / (base[1] - base[0])
            top = roof[0] + (roof[1] - roof[0]) * f
            return (x + (top - x) * v, width + (roof_width - width) * v + PROUD, z0 + (z1 - z0) * v)
        return on_side

    def pillar(self, material, on_side, *spans):
        """On both sides of the glass, from (x, x) at its foot to (x, x) at the roof, in on_side()'s x."""
        for (a, b), (c, d) in spans:
            points = [on_side(b, 0), on_side(a, 0), on_side(c, 1), on_side(d, 1)]
            self.face(material, *points)
            self.face(material, *((x, -y, z) for x, y, z in reversed(points)))

    def side(self, material, y, x0, x1, z0, z1):
        """A flat panel on both sides."""
        y += PROUD
        self.face(material, (x0, -y, z0), (x1, -y, z0), (x1, -y, z1), (x0, -y, z1))
        self.face(material, (x1, y, z0), (x0, y, z0), (x0, y, z1), (x1, y, z1))

    def end(self, material, x, y0, y1, z0, z1, out=PROUD):
        """A panel on the front, or for x below 0 the back, on both halves; one across from y0 to -y0 with y1 None."""
        for a, b in (((y0, y1), (-y1, -y0)) if y1 is not None else ((-y0, y0),)):
            at = x + (out if x > 0 else -out)
            points = [(at, a, z0), (at, b, z0), (at, b, z1), (at, a, z1)]
            self.face(material, *(points if x > 0 else reversed(points)))

    def wheels(self, xs, y, radius, arch, sides=12):
        def ring(x, r, at):
            return [(x + r * cos(a), at, radius + r * sin(a)) for a in (2 * pi * (i + 0.5) / sides for i in range(sides))]
        for x in xs:
            for s in (-1, 1):
                def out(material, points):
                    self.face(material, *(points if s < 0 else reversed(points)))
                out("Trim", [(px, py, max(pz, 0.45)) for px, py, pz in ring(x, radius + arch, s * (y + 0.03)) if pz > 0.2])
                self.prism("Tyre", ring(x, radius, s * (y - 1.1)), ring(x, radius, s * (y + 0.1)))
                out("Rim", ring(x, radius * 0.7, s * (y + 0.14)))
                # Five spokes' gaps, dark.
                for k in range(5):
                    a = 2 * pi * (k + 0.25) / 5
                    out("Tyre", [(x + r * cos(a + d), s * (y + 0.17), radius + r * sin(a + d)) for r, d in ((radius * 0.22, 0), (radius * 0.6, -0.3), (radius * 0.6, 0.3))])


def saloon():
    """After the BMW 5 Series: a long bonnet, the cabin set back, two kidneys in front."""
    m = Car()
    m.body((-8.6, 2.75, 0.9, 2.6, 3.5, 2.3), (-7.6, 3.05, 0.6, 2.8, 3.75, 2.5), (-4.6, 3.1, 0.55, 2.9, 3.75, 2.7), (3, 3.1, 0.55, 2.8, 3.6, 2.7),
           (6.8, 3.0, 0.55, 2.6, 3.2, 2.4), (8.1, 2.8, 0.6, 2.4, 2.9, 2.1), (8.6, 2.45, 0.8, 2.2, 2.65, 1.9))
    at = m.cabin((-6, 3.6), (-3.6, 0.9), 2.68, 2.1, 3.62, 5.15, 5.4)
    # The one at the back runs forward at its foot, as BMW's do.
    m.pillar(PAINT, at, ((-6, -4.3), (-6, -5.0)), ((3.1, 3.6), (2.9, 3.6)))
    m.pillar("Trim", at, ((-1.3, -0.8), (-1.3, -0.8)))
    m.side("Chrome", 2.72, -4.4, 3.1, 3.6, 3.72)
    m.side("Trim", 3.1, -4, 3.6, 0.7, 1.05)
    m.wheels((-5.3, 5.4), 3.04, 1.4, 0.28)
    m.end("Chrome", 8.6, 0.1, 1.0, 1.55, 2.5)
    m.end("Trim", 8.6, 0.2, 0.9, 1.65, 2.4, 0.09)
    m.end("Headlamp", 8.6, 1.25, 2.3, 1.85, 2.4)
    m.end("Trim", 8.6, 2.0, None, 0.9, 1.35)
    m.end("Tail lamp", -8.6, 1.3, 2.6, 2.3, 3.0)
    m.end("Plate", -8.6, 0.8, None, 1.7, 2.2)
    m.end("Trim", -8.6, 2.2, None, 0.9, 1.3)
    m.box("Trim", -8, 8, -2.4, 2.4, 0.4, 0.62)
    return m


def four_by_four():
    """After the Range Rover: tall and square, its roof afloat on black pillars."""
    m = Car()
    m.body((-8.7, 3.1, 1.2, 3.6, 4.6, 2.9), (-8.1, 3.35, 0.95, 3.8, 4.85, 3.0), (-4, 3.4, 0.9, 3.9, 4.85, 3.05), (3.4, 3.4, 0.9, 3.9, 4.8, 3.05),
           (7.6, 3.3, 0.95, 3.8, 4.55, 2.95), (8.5, 3.1, 1.0, 3.6, 4.2, 2.8), (8.7, 2.95, 1.2, 3.4, 4.0, 2.7))
    at = m.cabin((-8.0, 4.1), (-7.2, 2.0), 3.02, 2.6, 4.75, 6.95, 7.2)
    m.pillar("Trim", at, ((-7.9, -7.4), (-7.9, -7.4)), ((-4.1, -3.6), (-4.1, -3.6)), ((-0.4, 0.1), (-0.4, 0.1)), ((3.6, 4.1), (3.5, 4.1)))
    m.side("Trim", 3.4, -4, 3.9, 1.0, 1.5)
    # The vents behind the front wheels.
    m.side("Chrome", 3.4, 2.7, 3.1, 2.5, 3.7)
    m.wheels((-5.4, 5.6), 3.36, 1.75, 0.3)
    m.end("Trim", 8.7, 1.45, None, 2.7, 3.55)
    m.end("Chrome", 8.7, 1.35, None, 3.0, 3.2, 0.08)
    m.end("Headlamp", 8.7, 1.6, 2.75, 2.75, 3.5)
    m.end("Trim", 8.7, 2.4, None, 1.3, 1.9)
    m.end("Tail lamp", -8.7, 2.4, 2.98, 2.3, 4.1)
    m.end("Trim", -8.7, 2.2, None, 3.1, 3.4)
    m.end("Plate", -8.7, 0.85, None, 2.3, 2.85)
    m.end("Trim", -8.7, 2.6, None, 1.3, 1.8)
    m.box("Trim", -8, 8, -2.7, 2.7, 0.7, 0.95)
    return m


CARS = [("Saloon", saloon), ("Four by four", four_by_four)]


def painted(model, colour):
    """`model` in `colour`."""
    model.names = [colour if name == PAINT else name for name in model.names]
    return model


def make_street(meshes, materials, pixels):
    scene = make_scene(PREFIX + " Street", 150, 90, pixels, False)
    ground = Model()
    ground.box("Asphalt", -200, 200, -200, 200, -1, 0)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0))
    for i, (name, mesh) in enumerate(meshes.items()):
        column, row = i % len(COLOURS), i // len(COLOURS)
        snap(place(scene, f"{PREFIX} {name}", mesh, ((column - 2.5) * 23, (0.5 - row) * 60, 0), (-35, 145)[column % 2]),
             scene.camera.rotation_euler.to_matrix())
    return scene


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    meshes = {f"{name} {colour}": painted(model(), colour).mesh(f"{name} {colour}", PREFIX, materials) for name, model in CARS for colour in COLOURS}
    return make_street(meshes, materials, pixels), triangles(meshes)


HEADER = """/*
 * Generated by export() in models/%s: low-poly models of the
 * %s, for vehicles/cars.js, which paints them.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* As roadmodels.js; the cars' colours are the first materials, and what is
 * painted is in the first of them. */
"""


def export():
    return write_models("vehicles/carmodels.js", "CAR_MODELS", "build_cars.py", "cars", LIGHT, MIDDLE,
                        MATERIALS, [model() for _, model in CARS], header=HEADER)
