"""Build low-poly models of the map's stations in Blender, after OpenGFX's
sprites of them in assets/images/opengfx/stops.png and rail.png, with the look
of openttd_look.py: the bus and truck stations, the towns' bus stops and the
railway stations' platforms and buildings.

build() makes the scene "Stations Yard", each part once. export() writes the
parts for the page, which puts them together (assets/js/render/stations.js).
Run inside Blender 5.x, or on their own:

    Blender --background --factory-startup --python models/build_stations.py

Every part stands along one edge of its tile, and is modelled along y 0, x
along the edge and y into the tile; the page puts it on the edges it is on,
turned or mirrored, for the sprites it is drawn for. "yard", "road" and
"track" are the ground under them, for the window that shows a station whole.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_buildings import HEADER, LIGHT, RISE, MATERIALS as BUILDINGS, Part  # noqa: E402
from openttd_look import (Model, clean, make_materials, make_scene, pixel_group, place, triangles, write_models)  # noqa: E402

PREFIX = "Stations"
MATERIALS = {
    **{name: BUILDINGS[name] for name in ("Glass", "Glass shade", "Rim", "Roof", "Mast", "Dark", "White", "Trim", "Paint", "Grass", "Earth")},
    "Lamp": BUILDINGS["Edge light"],
    "Slate": ("Metal", 0.2, 0.9, 0.0, 1.7),
    "Green": ("Company Colour", 2.7, 4.6, 0.0, 0.0),
    "Green shade": ("Company Colour", 0.9, 4.2, 0.0, 0.0),
    "Under": ("Grey", 1.0, 1.6, 0.0, 0.0),
    "Wood": ("Stone", 0.4, 3.0, 0.0, 0.8),
    "Timber": ("Brown", 0.2, 1.4, 0.0, 0.0),
    "Mesh": ("Metal", 2.6, 2.2, 0.0, 0.0),
    "Brick": ("Brick", 0.3, 4.4, 0.0, 1.5),
    "Crate": ("Sand", 1.6, 4.4, 0.0, 0.0),
    "Crate top": ("Sand", 5.6, 1.4, 0.0, 0.6),
    "Paving": ("Metal", 3.2, 2.4, 0.0, 1.6),
    "Kerb": ("Metal", 0.8, 3.4, 0.0, 1.2),
    "Edge": ("White", 2.0, 3.0, 0.0, 0.0),
    "Tarmac": ("Grey", 1.7, 1.2, 0.0, 1.5),
    "Iron": ("Metal", 2.4, 3.0, 0.0, 0.0),
    "Rust": ("Rust", 0.4, 2.8, 0.0, 0.0),
    "Post": ("Slate", 2.6, 2.4, 0.0, 0.0),
    "Lantern": ("Trim", 4.4, 1.6, 0.0, 0.0),
    "Case": ("Grey", 0.2, 1.0, 0.0, 0.0),
    "Case back": ("Slate", 0.0, 1.2, 0.0, 0.0),
    "Plate red": ("Red", 3.6, 1.2, 0.0, 0.0),
    # A signal's lamps: the page picks which are lit (signals.js).
    "Red lamp": ("Red", 0.4, 0.4, 0.0, 0.0), "Red lamp lit": ("Red", 3.8, 0.6, 0.0, 0.0),
    "Green lamp": ("Dark green", 0.8, 0.4, 0.0, 0.0), "Green lamp lit": ("Company Colour", 6.6, 0.6, 0.0, 0.0),
}

PLATFORM = 3  # how high the railway's are


class Edge(Part):
    def both(self, material, *points):
        self.face(material, *points)
        self.face(material, *reversed(points))

    def lean_to(self, s0, s1, d0, d1, z0, z1, panes):
        """A roof of green panes from (d0, z0) at the back up to (d1, z1)."""
        step = (s1 - s0) / panes
        for i in range(panes):
            a, b = s0 + i * step, s0 + (i + 1) * step
            self.face("Green shade" if i % 2 else "Green", (a, d0, z0), (b, d0, z0), (b, d1, z1), (a, d1, z1))
        self.face("Under", (s0, d1, z1 - 0.6), (s1, d1, z1 - 0.6), (s1, d0, z0 - 0.6), (s0, d0, z0 - 0.6))
        self.face("Rim", (s1, d1, z1 - 0.9), (s0, d1, z1 - 0.9), (s0, d1, z1 + 0.1), (s1, d1, z1 + 0.1))
        self.face("Rim", (s0, d0, z0 - 0.9), (s1, d0, z0 - 0.9), (s1, d0, z0), (s0, d0, z0))
        for s, order in ((s0, -1), (s1, 1)):
            self.face("Rim", *[(s, d0, z0 - 0.9), (s, d1, z1 - 0.9), (s, d1, z1), (s, d0, z0)][::order])

    def bench(self, s0, s1, d, z=0):
        self.box("Wood", s0, s1, d, d + 0.8, z + 1.5, z + 2.1)
        self.box("Wood", s0, s1, d, d + 0.2, z + 2.6, z + 3.9)
        for s in (s0 + 0.3, s1 - 0.6):
            self.box("Timber", s, s + 0.3, d + 0.1, d + 0.7, z, z + 1.5)

    def shelter(self, s, long=9.4):
        """A bus shelter: a glazed roof on white posts, over a bench."""
        for a in (s + 0.25, s + long - 0.25):
            for d, high in ((0.45, 7.2), (2.55, 9.2)):
                self.box("Edge", a - 0.14, a + 0.14, d - 0.14, d + 0.14, 0, high)
        self.lean_to(s, s + long, 0.1, 2.9, 7.6, 9.9, 5)
        middle = s + long / 2
        self.bench(s + 0.9, middle - 0.3, 0.5)
        self.bench(middle + 0.3, s + long - 0.9, 0.5)

    def stop_sign(self, s, d=1.4):
        self.box("Edge", s - 0.17, s + 0.17, d - 0.17, d + 0.17, 0, 10)
        self.box("Green", s - 0.85, s + 0.85, d - 0.25, d + 0.25, 6.9, 9.9)

    def bin(self, s, d=1):
        self.post("Dark", s, d, 0, 2, 0.45, 6, "Under")
        self.post("Green shade", s, d, 2, 2.7, 0.5, 6)

    def palings(self, s0, s1):
        """The bus stations' low green fence."""
        n = round((s1 - s0) / 1.1)
        for i in range(n + 1):
            s = s0 + i * (s1 - s0) / n
            self.box("Green shade", s - 0.2, s + 0.2, 0.2, 0.6, 0, 2.8)
        self.box("Green shade", s0, s1, 0.33, 0.47, 1.4, 1.9)

    def netting(self, s0, s1, d=0.4, high=5.4):
        """Chain-link on timber posts."""
        n = max(1, round((s1 - s0) / 3.6))
        for i in range(n + 1):
            s = s0 + i * (s1 - s0) / n
            self.box("Timber", s - 0.15, s + 0.15, d - 0.15, d + 0.15, 0, high + 0.8)
        count = round((s1 - s0) / 1.1)
        step = (s1 - s0) / count
        for i in range(count):
            for a, b in ((i, i + 1), (i + 1, i)):
                p, q = s0 + a * step, s0 + b * step
                self.both("Mesh", (p - 0.2, d, 0.4), (p + 0.2, d, 0.4), (q + 0.2, d, high), (q - 0.2, d, high))
        self.box("Mesh", s0, s1, d - 0.1, d + 0.1, high - 0.3, high + 0.2)

    def board(self, s, d=0.6):
        """A sign on two legs."""
        for a in (s - 0.7, s + 0.7):
            self.box("Green shade", a - 0.15, a + 0.15, d - 0.15, d + 0.15, 0, 2.4)
        self.box("Green", s - 1, s + 1, d - 0.22, d + 0.22, 2.2, 5)

    def yard_lamp(self, s, d=0.9):
        """Two heads on a green post, over the yard and along the fence."""
        self.box("Green shade", s - 0.14, s + 0.14, d - 0.14, d + 0.14, 0, 13.4)
        self.box("Green", s - 1.3, s + 1.3, d - 0.15, d + 0.15, 13.4, 14)
        for a in (s - 1.5, s + 1.5):
            self.box("Lamp", a - 0.55, a + 0.55, d - 0.35, d + 0.35, 12.9, 13.8)

    def crates(self, s, d=0.7):
        for a, b, z, size in ((0, 0, 0, 1.7), (1.9, 0.1, 0, 1.6), (0.9, 0.3, 3.2, 1.4), (3.7, 0.2, 0, 1.2)):
            self.box("Crate", s + a, s + a + size, d + b, d + b + size, z, z + size * 1.9, "Crate top")

    def depot(self):
        """The truck stations' loading bay and office."""
        a, b, c = 1.4, 10.2, 15
        self.walls("Brick", a, b, 0.1, 0.5, 0, 8)
        self.walls("Brick", a, a + 0.4, 0.5, 2.5, 0, 8)
        self.box("Kerb", a + 0.4, b, 0.5, 2.6, 0, 1.3, "Paving")
        self.lean_to(a - 0.2, b, 0, 3, 8.4, 10.6, 5)
        for s, size, z in ((3.2, 1.5, 1.3), (5, 1.6, 1.3), (5.2, 1.2, 4.3), (7.8, 1.3, 1.3)):
            self.box("Crate", s, s + size, 0.7, 0.7 + size, z, z + size * 1.9, "Crate top")
        for s in (3.6, 5.8):  # posters on the back wall
            self.face("White", (s, 0.05, 3.2), (s + 1.4, 0.05, 3.2), (s + 1.4, 0.05, 6), (s, 0.05, 6))
        self.walls("Brick", b, c, 0.1, 2.8, 0, 10.6)
        self.walls("Rim", b - 0.15, c + 0.15, -0.05, 2.95, 10.6, 11.3)
        self.slab("Rim", b - 0.15, c + 0.15, -0.05, 2.95, 11.3)
        self.slab("Roof", b + 0.3, c - 0.3, 0.4, 2.5, 11.33)
        self.framed("+y", 2.8, 11, 13.2, 4.4, 8)
        self.framed("-y", 0.1, 11.4, 13.8, 4.4, 8)
        self.framed("+x", c, 0.8, 2.1, 4.4, 8)
        self.face("Green shade", (14.7, 2.85, 0), (13.6, 2.85, 0), (13.6, 2.85, 6.6), (14.7, 2.85, 6.6))

    def framed(self, side, wall, a, b, z0, z1, frame="Green"):
        """A window from a to b along a wall, in a frame."""
        out = 0.04 if side[0] == "+" else -0.04
        points = [(a - 0.35, z0 - 0.7), (b + 0.35, z0 - 0.7), (b + 0.35, z1 + 0.7), (a - 0.35, z1 + 0.7)]
        points = [(wall + out, p, z) if side[1] == "x" else (p, wall + out, z) for p, z in points]
        self.face(frame, *(points if side in ("+x", "-y") else reversed(points)))
        self.lights(side, wall + out, [a], z0, z1, b - a)

    def platform(self, lamp):
        """16 along and 5 deep; its lamp's post at (4, `lamp`), PLATFORM_LAMP
        up (render/citylights.js), or none."""
        self.box("Kerb", 0, 16, 0, 5, 0, PLATFORM, "Paving")
        self.slab("Edge", 0, 16, 4.1, 5, PLATFORM + 0.03)
        if lamp is not None:
            self.box("Mast", 3.85, 4.15, lamp - 0.15, lamp + 0.15, PLATFORM, 9.4)
            self.box("Lamp", 3.55, 4.45, lamp - 0.35, lamp + 0.35, 9.4, 10.4)

    def furniture(self, back):
        """Two benches and the station's name between them, `back` from the edge."""
        self.bench(1 if back > 1 else 0.6, 3.3, back, PLATFORM)
        self.bench(11.6, 14.6, back, PLATFORM)
        for s in (6.4, 9.6):
            self.box("Dark", s - 0.17, s + 0.17, back + 0.1, back + 0.44, PLATFORM, PLATFORM + 6)
        self.box("Green", 6.2, 9.8, back + 0.12, back + 0.42, PLATFORM + 3, PLATFORM + 6)
        for d, order in ((back + 0.1, 1), (back + 0.44, -1)):
            self.face("Edge", *[(6.8, d, PLATFORM + 4.2), (9.2, d, PLATFORM + 4.2), (9.2, d, PLATFORM + 4.9), (6.8, d, PLATFORM + 4.9)][::order])

    def station_house(self):
        """Brick under slate, with a canopy over the platform."""
        z, eave, ridge = PLATFORM, 12.6, 18
        s0, s1, d0, d1 = 1.2, 14.8, 0.2, 3.3
        self.walls("Brick", s0, s1, d0, d1, z, eave)
        self.walls("Trim", s0 - 0.05, s1 + 0.05, d0 - 0.05, d1 + 0.05, z, z + 0.8)
        self.gable("Slate", s0, s1, d0, d1, eave, ridge, ends="Brick", over=0.35)
        self.box("Rim", s0 - 0.35, s1 + 0.35, 1.6, 1.9, ridge - 0.35, ridge + 0.25)
        for s, wide in ((2.2, 1.6), (4.8, 1.6), (9.6, 1.6), (12.2, 1.6)):
            self.framed("+y", d1, s, s + wide, z + 2, z + 5, "Trim")
            self.framed("-y", d0, s, s + wide, z + 3, z + 7, "Trim")
        self.face("Green shade", (9, d1 + 0.05, z), (7.2, d1 + 0.05, z), (7.2, d1 + 0.05, z + 5.6), (9, d1 + 0.05, z + 5.6))
        for side, wall in (("+x", s1), ("-x", s0)):
            self.framed(side, wall, 1.1, 2.4, z + 3, z + 7, "Trim")
        # The canopy, its valance and its posts.
        a, b, c = 1.6, 14.4, 4.7
        n = 8
        for i in range(n):
            p, q = a + i * (b - a) / n, a + (i + 1) * (b - a) / n
            self.face("Green shade" if i % 2 else "Green", (q, c, z + 6.6), (p, c, z + 6.6), (p, d1, z + 8.6), (q, d1, z + 8.6))
        self.both("Edge", (b, c, z + 5.7), (a, c, z + 5.7), (a, c, z + 6.6), (b, c, z + 6.6))
        self.face("Under", (a, d1, z + 7.8), (b, d1, z + 7.8), (b, c, z + 6.2), (a, c, z + 6.2))
        for s, order in ((a, 1), (b, -1)):
            self.face("Edge", *[(s, c, z + 5.7), (s, d1, z + 7.6), (s, d1, z + 8.6), (s, c, z + 6.6)][::order])
        for s in (2, 6, 10, 14):
            self.box("Iron", s - 0.16, s + 0.16, 4.35, 4.65, z, z + 6)
        # Chimneys, with their pots.
        for s in (2.4, 13.6):
            self.box("Brick", s - 0.55, s + 0.55, 1.25, 2.25, ridge - 2.5, ridge + 2.4, "Dark")
            self.box("Rust", s - 0.25, s + 0.25, 1.5, 2, ridge + 2.4, ridge + 3.4, "Dark")


def made(*steps):
    """A part made by `steps`, each (what it does, with what)."""
    m = Edge()
    for step, *how in steps:
        getattr(m, step)(*how)
    return m


def ground(material, *slabs, side="Kerb"):
    m = Edge()
    m.box(side, 0, 16, 0, 16, -1.6, 0, material)
    for name, *at in slabs:
        m.slab(name, *at, 0.03 if name != "Paint" else 0.06)
    return m


def yard():
    """Come into over x 0, its bays between the lines (YARDS in vehicles/parking.js)."""
    return ground("Tarmac", ("Paving", 13, 16, 0, 16), ("Paving", 0, 13, 13, 16),
                  ("Paint", 4, 4.4, 4.6, 12.2), ("Paint", 7.8, 8.2, 4.6, 12.2))


def road():
    return ground("Tarmac", ("Paving", 0, 16, 0, 3), ("Paving", 0, 16, 12, 16),
                  ("Paint", 2, 6, 7.2, 7.8), ("Paint", 10, 14, 7.2, 7.8))


def track():
    m = ground("Grass", ("Earth", 0, 16, 5, 11), side="Earth")
    for i in range(8):
        m.slab("Timber", i * 2 + 0.5, i * 2 + 1.3, 5.6, 10.4, 0.3)
    for d in (6.8, 9.2):
        m.box("Iron", 0, 16, d - 0.17, d + 0.17, 0.3, 1)
    return m


# By the names stations.js knows them by.
class Upright(Model):
    """What stands on its own, in sprite pixels from its foot."""

    def finish(self):
        self.vertices = [(x, y, z * RISE) for x, y, z in self.vertices]
        return self


class Signal(Upright):
    """A railway signal, facing +x: the page turns it to its track."""

    def __init__(self):
        super().__init__()
        self.box("Post", -0.8, 0.8, -0.8, 0.8, 0, 10)
        self.box("Case", -0.9, 0.9, -2, 2, 10, 20.4)
        self.plate("Case back", -0.95, 2, 10, 20.4, -1)
        self.face("Post", (-1, -2, 16.2), (-1, -2, 18), (-1, 2, 15.8), (-1, 2, 14))
        # A green lamp over two red ones, each under a hood, out far enough
        # to show from behind, at an angle, which are lit.
        for material, z in (("Green lamp", 16.8), ("Red lamp", 13.6), ("Red lamp", 10.5)):
            self.box(material, 0.9, 2.7, -1.5, 1.5, z, z + 2.2)
            self.box("Case", 0.9, 2.9, -1.5, 1.5, z + 2.2, z + 2.8)
            self.face("Case", (0.9, -1.5, z + 2.2), (0.9, 1.5, z + 2.2), (2.9, 1.5, z + 2.2), (2.9, -1.5, z + 2.2))
        # The plate that names it, on the post's back.
        self.box("White", -1.7, -0.8, -3, 3, 4.6, 8.6)
        for x, way in ((-0.75, 1), (-1.75, -1)):
            self.plate("Plate red", x, 2, 5.6, 7.6, way)

    def plate(self, material, x, half, z0, z1, way):
        """Upright across x, looking forward for `way` 1 and back for -1."""
        self.face(material, *[(x, -half, z0), (x, half, z0), (x, half, z1), (x, -half, z1)][::way])


def lamp_post():
    """A street lamp, its light LAMP_HEIGHT up (render/citylights.js), over the
    pixel right of its foot."""
    m = Upright()
    m.box("Case", -0.6, 1.6, -1, 1, 0, 1.4)
    m.box("Post", 0, 1, -0.5, 0.5, 1.4, 10.2)
    m.box("Case", -0.6, 1.6, -1, 1, 9.6, 10.2)
    m.box("Lantern", -1, 2, -1.4, 1.4, 10.2, 13)
    m.box("Case", -1, 2, -1.4, 1.4, 13, 13.7)
    m.box("Case", 0, 1, -0.5, 0.5, 13.7, 14.6)
    return m


def crossing_post():
    """What warns of a level crossing over a road along y, in world units from
    its foot: a cross over a board with two lamps, one lit at a time, on both
    sides (crossingLamps() in world/rails.js)."""
    m = Edge()
    m.box("Post", -0.25, 0.25, -0.25, 0.25, 0, 11.5)
    m.box("Case", -1.75, 1.75, -0.3, 0.3, 6.3, 9.7)
    for y, way in ((0.35, 1), (-0.35, -1)):
        for x in (-1, 1):
            m.face("Red lamp", *[(x + 0.5, y, 7), (x - 0.5, y, 7), (x - 0.5, y, 9), (x + 0.5, y, 9)][::way])
        for lean in (-1, 1):
            def strip(material, a, b, out):
                points = [(lean * s * 1.7, y + way * out, 14 + s * 3.5 + up) for s, up in ((a, -0.7), (b, -0.7), (b, 0.7), (a, 0.7))]
                m.face(material, *points[::-way * lean])
            strip("White", -1, 1, 0.0 if lean < 0 else 0.04)
            for a, b in ((-1, -0.7), (0.7, 1)):
                strip("Plate red", a, b, 0.08)
    return m


PARTS = {
    "signal": Signal, "lamp post": lamp_post, "crossing post": crossing_post,
    "shelter": lambda: made(("shelter", 3.3), ("stop_sign", 14.2), ("bin", 1.8)),
    "palings": lambda: made(("palings", 2.5, 13.5)),
    "goods": lambda: made(("netting", 3.4, 15.4), ("crates", 4), ("yard_lamp", 13.8)),
    "depot": lambda: made(("depot",), ("yard_lamp", 0.6)),
    "fence": lambda: made(("netting", 3, 13.4), ("board", 1.2)),
    "rear": lambda: made(("platform", 2), ("furniture", 0.9)),
    "front": lambda: made(("platform", 0.2), ("furniture", 0.5)),
    "house": lambda: made(("platform", None), ("station_house",)),
    "yard": yard, "road": road, "track": track,
}


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    scene, meshes = make_scene(PREFIX + " Yard", 300, 230, pixels, False), {}
    for i, (name, make) in enumerate(PARTS.items()):
        meshes[name] = make().finish().mesh(name, PREFIX, materials)
        place(scene, f"{PREFIX} {name}", meshes[name], (-100 + i % 4 * 66, 150 - i // 4 * 130, 0))
    return scene, triangles(meshes)


def export():
    return write_models("render/stationmodels.js", "STATION_MODELS", "build_stations.py", "stations' parts",
                        LIGHT, 0, MATERIALS, [make().finish() for make in PARTS.values()], list(PARTS), HEADER % ("%s", "%s", "stations.js"))


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    yard_scene, counts = build()
    yard_scene.render.filepath = str(here / "stations.png")
    bpy.ops.render.render(write_still=True, scene=yard_scene.name)
    for other in [s for s in bpy.data.scenes if s != yard_scene]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "stations.blend"), compress=True)
    print("triangles", sum(counts.values()), counts, "bytes", export())
