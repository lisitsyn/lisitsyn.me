"""Build low-poly models of the map's docks in Blender, after OpenGFX's sprites
of them in assets/images/opengfx/stops.png, with the look of openttd_look.py.

build() makes the scene "Docks Yard", each part once. export() writes the parts
for the page, which puts them together (assets/js/render/docks.js). Run inside
Blender 5.x, or on their own:

    Blender --background --factory-startup --python models/build_docks.py

A dock is two tiles: "shore0" to "shore3" on the shore's slope, down to the sea
to the NE, SE, SW and NW, and "pierX" or "pierY" on the sea. "bed0" to "bed3"
are the beach and the water under both, for the window that shows a dock whole.
Each is modelled in world units from its tile's north corner, the beds from
the shore's (see openttd_buildings.py), z up from the sea. All are modelled
along x, and those along y mirrored from them.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_buildings import HEADER, LIGHT, MATERIALS as BUILDINGS, Part  # noqa: E402
from openttd_look import (clean, make_materials, make_scene, pixel_group, place, triangles, write_models)  # noqa: E402

PREFIX = "Docks"
MATERIALS = {
    **{name: BUILDINGS[name] for name in ("Dark", "Mast", "Lamp", "Red", "Rim")},
    "Road": ("Grey", 1.6, 1.0, 0.0, 1.7),
    "Quay": ("Metal", 1.3, 1.2, 0.0, 1.7),
    "Track": ("Zinc", 3.6, 2.4, 0.0, 1.6),
    "Kerb": ("Grey", 0.5, 1.0, 0.0, 0.0),
    "Pile": ("Metal", 3.4, 3.8, 0.0, 0.0),
    "Pile shade": ("Grey", 0.6, 2.8, 0.0, 0.0),
    "Rust": ("Rust", 0.2, 1.4, 0.0, 0.0),
    "Crate": ("Sand", 1.6, 4.2, 0.0, 0.0),
    "Crate top": ("Sand", 5.6, 1.0, 0.0, 0.9),
    "Crane": ("Company Colour", 1.4, 3.4, 0.0, 0.0),
    "Hook": ("Yellow", 2.4, 1.6, 0.0, 0.0),
    "Glass": ("Zinc", 5.4, 1.6, 0.0, 0.0),
    "Red box": ("Bright red", 2.6, 4.0, 0.0, 0.0),
    "Blue box": ("Blue", 0.6, 3.6, 0.0, 0.0),
    "Amber box": ("Orange", 1.2, 2.8, 0.0, 0.0),
    "Green box": ("Company Colour", 1.8, 3.4, 0.0, 0.0),
    "Sand": ("Sand", 3.4, 2.4, 0.0, 1.8),
    "Water": ("Dark blue", 1.4, 1.4, 0.0, 1.4),
}
DECK, PILES = 8, 12


class Dock(Part):
    def mirrored(self):
        """Along y instead of x."""
        self.vertices = [(y, x, z) for x, y, z in self.vertices]
        self.faces = [tuple(reversed(f)) for f in self.faces]
        return self

    def deck(self):
        """A track along the back, a road, and a quay, edged."""
        self.slab("Kerb", 0, 16, 0, 16, DECK)
        z = DECK + 0.03
        self.slab("Track", 0, 16, 0.6, 7, z)
        self.slab("Road", 0, 16, 7, 11.6, z)
        self.slab("Quay", 0, 16, 11.6, 15.4, z)
        for y in (3, 6):
            self.slab("Dark", 0, 16, y - 0.2, y + 0.2, z + 0.03)

    def piles(self, sides, low):
        """Sheet piles from low(x) up to the deck, along `sides`: "x" the two
        along x, "y" the two across."""
        step = 16 / PILES
        for i in range(PILES):
            a, b = i * step, (i + 1) * step
            material = "Pile shade" if i % 2 else "Pile"
            if "x" in sides:
                la, lb = low(a), low(b)
                for y, order in ((16, -1), (0, 1)):
                    out = 0.03 if y else -0.03
                    self.face(*[material, *[(a, y, la), (b, y, lb), (b, y, DECK), (a, y, DECK)][::order]])
                    self.face("Rust", *[(a, y + out, la), (b, y + out, lb), (b, y + out, min(lb + 1, DECK)), (a, y + out, min(la + 1, DECK))][::order])
            if "y" in sides:
                for x, order in ((16, 1), (0, -1)):
                    out = 0.03 if x else -0.03
                    self.face(material, *[(x, a, 0), (x, b, 0), (x, b, DECK), (x, a, DECK)][::order])
                    self.face("Rust", *[(x + out, a, 0), (x + out, b, 0), (x + out, b, 1), (x + out, a, 1)][::order])

    def lamp(self, x, y, high, arm=0.0):
        self.box("Mast", x - 0.2, x + 0.2, y - 0.2, y + 0.2, DECK, DECK + high)
        if arm:
            self.box("Mast", x - 0.2, x + 0.2, y + min(arm, 0), y + max(arm, 0), DECK + high, DECK + high + 0.8)
        self.box("Lamp", x - 0.4, x + 0.4, y + arm - 0.4, y + arm + 0.4, DECK + high - (0.8 if arm else 0), DECK + high + (0 if arm else 0.9))

    def crate(self, x, y, size=1.7, z=DECK):
        self.box("Crate", x, x + size, y, y + size, z, z + size * 2, "Crate top")

    def container(self, material, x, y, z=DECK, long=5.2):
        """A ribbed steel box along x."""
        wide, high = 2.6, 5
        self.box(material, x, x + long, y, y + wide, z, z + high)
        n = 5
        for i in range(n):
            a = x + (i + 0.35) * long / n
            b = a + 0.35
            self.face("Dark", (b, y + wide + 0.03, z + 0.7), (a, y + wide + 0.03, z + 0.7), (a, y + wide + 0.03, z + high - 0.7), (b, y + wide + 0.03, z + high - 0.7))
            self.face("Dark", (a, y - 0.03, z + 0.7), (b, y - 0.03, z + 0.7), (b, y - 0.03, z + high - 0.7), (a, y - 0.03, z + high - 0.7))
        for side, order in ((x + long + 0.03, 1), (x - 0.03, -1)):
            self.face("Dark", *[(side, y + 1.2, z + 0.5), (side, y + 1.45, z + 0.5), (side, y + 1.45, z + high - 0.5), (side, y + 1.2, z + high - 0.5)][::order])

    def forklift(self, x, y):
        self.box("Red box", x, x + 2.4, y, y + 1.7, DECK + 0.6, DECK + 2.6)
        self.box("Glass", x + 0.3, x + 1.6, y + 0.2, y + 1.5, DECK + 2.6, DECK + 4.6, "Red box")
        for s in (x + 0.2, x + 1.6):
            self.box("Dark", s, s + 0.7, y - 0.1, y + 1.8, DECK, DECK + 1.2)
        for t in (y + 0.2, y + 1.2):
            self.box("Dark", x + 2.4, x + 2.7, t, t + 0.3, DECK + 0.2, DECK + 6)
            self.box("Dark", x + 2.7, x + 4, t, t + 0.3, DECK + 0.2, DECK + 0.5)

    def crane(self, x, y):
        """On four legs over the track, its jib out over the edge to CRANE_TIP
        (world/ports.js)."""
        for i in (-1.7, 1.7):
            for j in (-1.5, 1.5):
                self.frame("Mast", (x + i, y + j, DECK), (x + i * 0.75, y + j * 0.75, DECK + 7), 0.45)
        for j in (-1.5, 1.5):
            self.frame("Mast", (x - 1.6, y + j, DECK + 2.6), (x + 1.6, y + j, DECK + 2.6), 0.3)
        top = DECK + 7
        self.box("Dark", x - 1.7, x + 1.7, y - 1.5, y + 1.5, top, top + 0.8, "Rim")
        x0, x1, y0, y1, z0, z1 = x - 1.5, x + 1.9, y - 1.6, y + 1.6, top + 0.8, top + 7.5
        self.box("Crane", x0, x1, y0, y1, z0, z1)
        for a, b in ((y0 + 0.3, y0 + 1.3), (y1 - 1.3, y1 - 0.3)):
            self.face("Lamp", (x1 + 0.04, a, z0 + 3), (x1 + 0.04, b, z0 + 3), (x1 + 0.04, b, z0 + 5.6), (x1 + 0.04, a, z0 + 5.6))
        self.face("Lamp", (x + 1.4, y1 + 0.04, z0 + 3), (x + 0.3, y1 + 0.04, z0 + 3), (x + 0.3, y1 + 0.04, z0 + 5.6), (x + 1.4, y1 + 0.04, z0 + 5.6))
        tx, ty, tz = CRANE_TIP
        for i in (-0.8, 0.8):
            self.frame("Crane", (x + i, y - 0.9, z1 - 1), (tx + i * 0.2, ty, tz - 0.4), 0.4)
        for k in range(1, 7):
            a, b = k / 7, (k + 0.7) / 7
            at = [[(x + (tx - x) * t) + (0.8 - 0.64 * t) * s, y - 0.9 + (ty - y + 0.9) * t, z1 - 1 + (tz + 0.6 - z1) * t] for t, s in ((a, -1), (min(b, 1), 1))]
            self.frame("Crane", *at, 0.25)
        self.frame("Dark", (x + 0.4, y + 0.6, z1), (x + 0.4, y + 0.3, z1 + 3), 0.3)
        self.frame("Dark", (x + 0.4, y + 0.3, z1 + 3), (tx, ty, tz - 0.4), 0.15)
        self.box("Red", tx - 0.4, tx + 0.4, ty - 0.4, ty + 0.4, tz - 0.8, tz)
        self.frame("Dark", (tx, ty, tz - 0.8), (tx, ty, tz - 14), 0.2)
        self.box("Hook", tx - 0.4, tx + 0.4, ty - 0.4, ty + 0.4, tz - 15.4, tz - 14)


CRANE_TIP = (8, -1, 38)


def pier(*cargo):
    m = Dock()
    m.deck()
    m.piles("xy", lambda x: 0)
    m.crane(11.4, 4.5)
    # Under the lights at its corners (LAMP_INSET in world/ports.js).
    for x in (2, 14):
        for y in (2, 14):
            m.lamp(x, y, 6)
    for i, (low, high) in enumerate(cargo):
        x = 3 + i * 5.4
        if low == "crates":
            m.crate(x + 0.4, 12.2)
            m.crate(x + 2.6, 12.8, 1.5)
            continue
        m.container(low, x, 11.8)
        if high:
            m.container(high, x, 11.8, DECK + 5)
    return m


def shore(sea_at_0):
    """The part on the slope, down to the sea at x 0 or 16."""
    m = Dock()
    m.deck()
    m.piles("x", (lambda x: x / 2) if sea_at_0 else (lambda x: 8 - x / 2))
    return m


def shore0():
    m = shore(True)
    m.lamp(6, 13.6, 13, -2)
    m.crate(11.5, 12.6, 1.5)
    return m


def shore1():
    m = shore(False)
    m.lamp(9, 13.6, 13, -2)
    for x, y, z in ((3.4, 1, 0), (5.4, 1.3, 0), (4.2, 3.2, 0), (4.3, 1.4, 3.4), (7.8, 2.6, 0)):
        m.crate(x, y, 1.7, DECK + z)
    return m.mirrored()


def shore2():
    m = shore(False)
    m.lamp(7, 13.6, 13, -2)
    for x, y, z in ((1, 1, 0), (3, 1.4, 0), (1.4, 3.1, 0), (1.8, 1.4, 3.4)):
        m.crate(x, y, 1.7, DECK + z)
    m.forklift(9.5, 3.4)
    return m


def shore3():
    m = shore(True)
    m.lamp(8, 13.6, 13, -2)
    m.container("Blue box", 8.6, 1)
    m.container("Amber box", 8.6, 1, DECK + 5)
    m.container("Red box", 8.8, 3.9)
    return m.mirrored()


def bed(sea_at_0):
    """The beach under the shore's part, and the water round the pier."""
    m = Dock()
    y0, y1, low = -8, 24, -2.5
    b0, b1, high = (0, 16, 16) if sea_at_0 else (16, 0, 0)
    m.quad("Sand", *[(b0, y0, 0), (b1, y0, 8), (b1, y1, 8), (b0, y1, 0)][::1 if sea_at_0 else -1])
    for y, order in ((y0, 1), (y1, -1)):
        order = order if sea_at_0 else -order
        m.face("Sand", *[(b0, y, low), (b1, y, low), (b1, y, 8), (b0, y, 0)][::order])
    m.face("Sand", *[(high, y0, low), (high, y1, low), (high, y1, 8), (high, y0, 8)][::1 if sea_at_0 else -1])
    x0, x1 = (-22, 0) if sea_at_0 else (16, 38)
    m.box("Water", x0, x1, y0, y1, low, 0)
    return m


# By the names docks.js knows them by.
PARTS = {
    "shore0": shore0, "shore1": shore1, "shore2": shore2, "shore3": shore3,
    "pierX": lambda: pier(("Green box", "Amber box"), ("crates", None)),
    "pierY": lambda: pier(("Green box", "Green box"), ("Blue box", "Red box")).mirrored(),
    "bed0": lambda: bed(True), "bed1": lambda: bed(False).mirrored(), "bed2": lambda: bed(False), "bed3": lambda: bed(True).mirrored(),
}


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    scene, meshes = make_scene(PREFIX + " Yard", 300, 190, pixels, False), {}
    for i, (name, make) in enumerate(PARTS.items()):
        if name.startswith("bed"):
            continue
        meshes[name] = make().finish().mesh(name, PREFIX, materials)
        place(scene, f"{PREFIX} {name}", meshes[name], (-95 + i % 3 * 95, 110 - i // 3 * 160, 0))
    return scene, triangles(meshes)


def export():
    return write_models("render/dockmodels.js", "DOCK_MODELS", "build_docks.py", "docks' parts",
                        LIGHT, 0, MATERIALS, [make().finish() for make in PARTS.values()], list(PARTS), HEADER % ("%s", "%s", "docks.js"))


if __name__ == "__main__":
    import bpy
    here = Path(__file__).resolve().parent
    made, counts = build()
    made.render.filepath = str(here / "docks.png")
    bpy.ops.render.render(write_still=True, scene=made.name)
    for other in [s for s in bpy.data.scenes if s != made]:
        bpy.data.scenes.remove(other)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(here / "docks.blend"), compress=True)
    print("triangles", sum(counts.values()), counts, "bytes", export())
