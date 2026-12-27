"""Build low-poly models of the map's trains in Blender, after their sprites
in assets/images/opengfx/trains.png, with the look of openttd_look.py.

build() makes two scenes: "OTTD Trains", both trains on track, and "OTTD
Sheet", every vehicle in the four views laid out as trains.png is. export()
writes the models for the page's vehicle window. Run inside Blender 5.x.
"""
import sys
from math import cos, pi, sin
from pathlib import Path

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (ELEVATION, Model, clean, make_materials, make_scene, make_sheet, pixel_group,  # noqa: E402
                          place, snap, triangles, write_models)

PREFIX = "OTTD"
# Where the light comes from: right, up, and towards the viewer.
LIGHT = (0.5, -0.3, 0.75)
MIDDLE = 5

# name: (ramp, step facing away from the light, steps gained facing it,
#        steps gained from the left end to the right, dither in steps)
MATERIALS = {
    "Livery": ("Company Colour", 0.9, 1.9, 1.0, 0.5),
    "Livery light": ("Company Colour", 1.6, 2.9, 0.8, 0.3),
    "Livery dark": ("Company Colour", 0.3, 1.4, 0.8, 0.2),
    "Livery bright": ("Company Colour", 2.2, 3.6, 0.6, 0.0),
    "Roof": ("Grey", 0.7, 4.8, 1.4, 0.8),
    "Loco roof": ("Grey", 1.7, 3.0, 0.8, 1.2),
    "Underframe": ("Grey", 0.2, 1.4, 0.0, 0.5),
    "Wheel": ("Grey", 2.0, 2.6, 0.0, 0.3),
    "Black": ("Grey", 0.1, 0.4, 0.0, 0.0),
    "Grille": ("Grey", 2.0, 0.9, 0.0, 0.8),
    "Warning": ("Orange", 0.9, 2.0, 0.8, 0.6),
    "Windscreen": ("Slate", 1.0, 1.3, 0.4, 0.6),
    "Glass": ("Glass", 0.6, 0.9, 0.0, 0.0),
    "Glass shine": ("Glass", 1.6, 0.9, 0.0, 0.0),
    "Lamp": ("Lamp", 0.4, 0.0, 0.0, 0.0),
    "Grass": ("Company Colour", 2.4, 0.0, 0.0, 1.5),
    "Ballast": ("Grey", 2.5, 0.0, 0.0, 1.4),
    "Sleeper": ("Brown", 0.8, 1.2, 0.0, 0.6),
    "Rail": ("Grey", 6.2, 0.0, 0.0, 0.0),
}


# ---- Models: x along the vehicle, y across, z up from the rail top. ----

R = 1 / cos(ELEVATION)      # height that shows as one pixel row
HALF, SIDE = 13.5, 4.0      # half the length and width of a body
FLOOR, EAVES = 2 * R, 8.9
ROOF = [(-SIDE, EAVES), (-2.6, 9.8), (-0.9, 10.1), (0.9, 10.1), (2.6, 9.8), (SIDE, EAVES)]
PROUD = 0.06                # how far flat details stand off the body


class Vehicle(Model):
    def side(self, material, x0, x1, z0, z1, proud=PROUD):
        """A flat panel on both sides."""
        y = SIDE + proud
        self.face(material, (x0, -y, z0), (x1, -y, z0), (x1, -y, z1), (x0, -y, z1))
        self.face(material, (x1, y, z0), (x0, y, z0), (x0, y, z1), (x1, y, z1))

    def end(self, material, y0, y1, z0, z1, x=HALF, proud=PROUD):
        """A flat panel on both ends."""
        x += proud
        self.face(material, (x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1))
        self.face(material, (-x, -y0, z0), (-x, -y1, z0), (-x, -y1, z1), (-x, -y0, z1))

    def body(self, sides, ends, roof, half=HALF, floor=FLOOR):
        """The shell: two sides, an arched roof and, if `ends`, two end walls."""
        outline = [(-SIDE, floor), *ROOF, (SIDE, floor)]
        for i, (p, q) in enumerate(zip(outline, outline[1:])):
            material = sides if i in (0, len(outline) - 2) else roof
            self.face(material, (-half, *p), (half, *p), (half, *q), (-half, *q))
        if ends:
            self.face(ends, *((half, *p) for p in reversed(outline)))
            self.face(ends, *((-half, *p) for p in outline))

    def wheels(self, centres, radius=1.25):
        for x in centres:
            for s in (-1, 1):
                rim = [(x + s * -1 * radius * cos(a), s * (SIDE - 0.1), radius + radius * sin(a))
                       for a in (i * pi / 4 + pi / 8 for i in range(8))]
                self.face("Wheel", *rim)

    def buffers(self):
        for s in (-1, 1):
            for y in (-2.6, 2.6):
                x0, x1 = sorted((s * HALF, s * (HALF + 1)))
                self.box("Underframe", x0, x1, y - 0.5, y + 0.5, FLOOR - 0.5, FLOOR + 0.5)


def loco_underframe(m):
    for s in (-1, 1):
        m.box("Underframe", s * 8.5 - 4.6, s * 8.5 + 4.6, -3.4, 3.4, 0.6, FLOOR)
        m.wheels([s * 8.5 + d for d in (-3, 0, 3)])
    m.box("Grille", -3, 3, -3.6, 3.6, 0.5, FLOOR)
    # Up behind the wall a little: a tapered nose leaves a gap above it otherwise.
    m.side("Underframe", -HALF, HALF, R, FLOOR + 0.3, -0.05)
    m.end("Underframe", -SIDE, SIDE, 0.6, FLOOR, proud=-0.05)
    m.buffers()


def grilles_and_line(m, x, line):
    for s in (-1, 1):
        m.side("Grille", s * x - 1, s * x + 1, 3 * R, 6 * R)
    m.side("Warning", -line, line, EAVES - R, EAVES)


def uu_37():
    """English Electric Type 3: a nose at each end, below the windscreen."""
    m = Vehicle()
    nose, cab, roof = 7.0, 10.6, 10.0
    m.body("Livery", None, "Loco roof", half=roof)
    for s in (-1, 1):
        def at(x, y, z):
            return (s * x, s * y, z)
        for t in (-1, 1):
            wall = [at(roof, t * SIDE, FLOOR), at(HALF, t * 3.7, FLOOR), at(HALF, t * 3.7, nose), at(roof, t * SIDE, nose)]
            post = [at(roof, t * SIDE, nose), at(cab, t * SIDE, nose), at(roof, t * SIDE, EAVES)]
            for corners in (wall, post):
                m.face("Livery", *(corners if t < 0 else reversed(corners)))
        m.face("Livery", at(cab, -SIDE, nose), at(HALF, -3.7, nose), at(HALF, 3.7, nose), at(cab, SIDE, nose))
        m.face("Warning", at(HALF, -3.7, FLOOR), at(HALF, 3.7, FLOOR), at(HALF, 3.7, nose), at(HALF, -3.7, nose))
        m.face("Windscreen", at(cab, -SIDE, nose), at(cab, SIDE, nose), at(roof, SIDE, EAVES), at(roof, -SIDE, EAVES))
        m.face("Windscreen", *(at(roof, -y, z) for y, z in ROOF))
        x0, x1 = sorted((s * (roof - 2), s * roof))
        m.side("Windscreen", x0, x1, nose, EAVES)
        x0, x1 = sorted((s * (HALF - 0.9), s * HALF))
        m.side("Warning", x0, x1, FLOOR, nose, -0.2)
    for y in (-2.9, 2.9):
        m.end("Lamp", y - 0.6, y + 0.6, FLOOR + 0.2, FLOOR + R + 0.2)
    m.end("Lamp", -0.9, 0.9, nose - 0.9, nose)
    grilles_and_line(m, 7, 7.5)
    for x in (-5, 5):
        m.box("Grille", x - 1.5, x + 1.5, -1.4, 1.4, 10, 10.5, "Black")
    loco_underframe(m)
    return m


def floss_47():
    """Brush Type 4: flat ends, the windscreen wrapped round the cab."""
    m = Vehicle()
    m.body("Livery", "Warning", "Loco roof")
    m.end("Windscreen", -3.6, 3.6, 5.6, 5.6 + 2 * R)
    for s in (-1, 1):
        x0, x1 = sorted((s * (HALF - 3.2), s * (HALF - 0.1)))
        m.side("Windscreen", x0, x1, 5.6, 5.6 + 2 * R)
        x0, x1 = sorted((s * (HALF - 1), s * HALF))
        m.side("Warning", x0, x1, FLOOR, 5.6)
    for y in (-2.9, 2.9):
        m.end("Lamp", y - 0.6, y + 0.6, FLOOR + 0.2, FLOOR + R + 0.2)
    grilles_and_line(m, 5.8, HALF)
    for x in (-9.5, 9.5):
        m.box("Grille", x - 1.5, x + 1.5, -1.4, 1.4, 10, 10.5, "Black")
    loco_underframe(m)
    return m


def wagon_underframe(m):
    m.side("Underframe", -HALF, HALF, R, FLOOR, -0.02)
    m.end("Underframe", -SIDE, SIDE, R, FLOOR, proud=-0.02)
    for s in (-1, 1):
        m.box("Black", s * 9 - 3, s * 9 + 3, -3.4, 3.4, 0.3, FLOOR)
        m.wheels([s * 9 - 1.9, s * 9 + 1.9])


def passenger():
    m = Vehicle()
    m.body("Livery light", "Livery light", "Roof")
    m.side("Livery dark", -HALF, HALF, FLOOR, 3 * R)
    m.side("Black", -HALF, HALF, 4 * R, 7 * R)
    y, z0, z1 = SIDE + 2 * PROUD, 4 * R, 7 * R
    for i in range(6):
        x0 = i * 4 - 11.1
        x1 = x0 + 2.2
        # Each window is two triangles: dark, and the sky shining in it.
        m.face("Glass", (x0, -y, z0), (x1, -y, z1), (x0, -y, z1))
        m.face("Glass shine", (x0, -y, z0), (x1, -y, z0), (x1, -y, z1))
        m.face("Glass", (x1, y, z0), (x0, y, z1), (x1, y, z1))
        m.face("Glass shine", (x1, y, z0), (x0, y, z0), (x0, y, z1))
    for s in (-1, 1):
        x0, x1 = sorted((s * HALF, s * (HALF + 1)))
        m.box("Black", x0, x1, -2, 2, FLOOR, 8.6)
    m.end("Glass shine", -1, 1, 5, 7.2, HALF + 1)
    wagon_underframe(m)
    return m


def mail():
    m = Vehicle()
    m.body("Livery light", "Livery light", "Roof")
    m.side("Livery dark", -HALF, HALF, FLOOR, 3 * R)
    for s in (-1, 1):
        m.side("Livery dark", *sorted((s * 9.5, s * 10.5)), 3 * R, EAVES)
        m.side("Grille", *sorted((s * 2.5, s * 3.5)), FLOOR, EAVES - R)
    m.side("Livery", -2.5, 2.5, FLOOR, EAVES)
    m.side("Glass shine", -2, 2, 5 * R, 7 * R, 2 * PROUD)
    m.side("Livery light", -1.5, 1.5, 3 * R, 5 * R, 2 * PROUD)
    wagon_underframe(m)
    m.buffers()
    return m


def goods():
    m = Vehicle()
    m.body("Livery light", "Livery light", "Roof")
    m.side("Livery dark", -HALF, HALF, R, 3 * R)
    # Corrugated: seven ribs, as the diagonal sprites have. Their flanks are
    # too narrow there to show by shading alone, so each has its own material.
    pitch = 2 * HALF / 7
    for i in range(7):
        x0 = i * pitch - HALF
        for s in (-1, 1):
            def at(x, out, z):
                return (-s * x, s * (SIDE + out), z)
            a, b, c, z0, z1 = x0, x0 + pitch / 2, x0 + pitch, 3 * R, 7 * R
            m.face("Livery dark", at(a, 0, z0), at(b, 0.35, z0), at(b, 0.35, z1), at(a, 0, z1))
            m.face("Livery bright", at(b, 0.35, z0), at(c, 0, z0), at(c, 0, z1), at(b, 0.35, z1))
    wagon_underframe(m)
    m.buffers()
    return m


VEHICLES = [("UU 37", uu_37), ("Floss 47", floss_47), ("Passenger Carriage", passenger),
            ("Mail Van", mail), ("Goods Van", goods)]
# OpenTTD's four drawn directions: turn, and the vehicle's scale in that view.
# The sprites of the diagonal ones are drawn shorter and lower than the rest.
DIAGONAL = (0.75, 0.95, 0.86)
VIEWS = [(90, (1, 1, 1)), (45, DIAGONAL), (0, (1, 1, 1)), (-45, DIAGONAL)]


def make_trains(meshes, materials, pixels):
    scene = make_scene(PREFIX + " Trains", 200, 120, pixels, False)
    ground = Model()
    ground.box("Grass", -260, 260, -260, 260, -2, -1.2)
    place(scene, PREFIX + " Ground", ground.mesh("Ground", PREFIX, materials), (0, 0, 0))
    track = Model()
    track.box("Ballast", -170, 170, -5.6, 5.6, -1.4, -0.9)
    for i in range(-42, 43):
        track.box("Sleeper", i * 4 - 0.8, i * 4 + 0.8, -4.6, 4.6, -0.9, -0.5)
    for y in (-2.9, 2.9):
        track.box("Rail", -170, 170, y - 0.45, y + 0.45, -0.5, 0)
    track = track.mesh("Track", PREFIX, materials)
    along, across = Vector((1, 1, 0)).normalized(), Vector((1, -1, 0)).normalized()
    # Eight world units a vehicle: 16 pixels across the screen.
    gap = 16 / cos(pi / 4)
    trains = [(-20, 1.6, ["UU 37"] + ["Passenger Carriage"] * 6),
              (20, 2.4, ["Floss 47"] + ["Mail Van"] * 2 + ["Goods Van"] * 4)]
    for number, (shift, lead, consist) in enumerate(trains, 1):
        place(scene, f"{PREFIX} Track {number}", track, across * shift, 45)
        for i, name in enumerate(consist):
            car = place(scene, f"{PREFIX} Train {number} {i} {name}", meshes[name],
                        across * shift + along * gap * (i - lead), 45, DIAGONAL)
            snap(car, scene.camera.rotation_euler.to_matrix())
    return scene


def build():
    clean(PREFIX)
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    meshes = {name: model().mesh(name, PREFIX, materials) for name, model in VEHICLES}
    sheet = make_sheet(PREFIX + " Sheet", "trains.png", (32, 32), meshes, VIEWS, pixels)
    return make_trains(meshes, materials, pixels), sheet, triangles(meshes)


def export():
    return write_models("vehicles/trainmodels.js", "TRAINS", "build_trains.py", "trains", LIGHT, MIDDLE,
                        MATERIALS, [model() for _, model in VEHICLES])
