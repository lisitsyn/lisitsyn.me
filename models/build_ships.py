"""Build low-poly models of the map's ships in Blender, after their sprites in
assets/images/opengfx/ships.png, with the look of openttd_look.py.

build() makes two scenes: "Ship Sea", all of them at sea, and "Ship Sheet",
laid out as ships.png is. export() writes the models for the page's vehicle
window. Run inside Blender 5.x.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from openttd_look import (Model, clean, make_materials, make_scene, make_sheet, pixel_group, place,  # noqa: E402
                          snap, triangles, write_models)

PREFIX = "Ship"
# From above and towards the viewer: the sprites' two sides are as bright.
LIGHT = (0.1, 0.7, 0.7)
MIDDLE = 5

# As in build_trains.py.
MATERIALS = {
    "Hull": ("Company Colour", 3.4, 2.8, 0.3, 0.7),
    "Rim": ("Company Colour", 4.0, 2.8, 0.0, 0.5),
    "Boot": ("Grey", 0.2, 1.0, 0.0, 0.8),
    "Bulwark": ("Grey", 0.2, 0.8, 0.0, 0.0),
    "Deck": ("Deck", 0.2, 1.5, 0.0, 1.0),
    "Hold": ("Grey", 0.2, 0.4, 0.0, 0.0),
    "White": ("White", 1.6, 4.8, 0.0, 0.3),
    "Front": ("Metal", 3.8, 3.0, 0.0, 0.5),
    "Window": ("Pane", 0.2, 0.6, 0.0, 0.0),
    "Metal": ("Metal", 2.0, 4.6, 0.0, 0.6),
    "Funnel": ("Company Colour", 0.8, 2.6, 0.0, 0.4),
    "Box": ("Company Colour", 2.8, 4.0, 0.0, 0.4),
    "Red": ("Red", 2.6, 3.0, 0.0, 0.3),
    "Crane": ("Amber", 0.6, 2.4, 0.0, 0.4),
    "Sea": ("Sea", 1.2, 0.0, 0.0, 1.3),
}
RIM, PROUD = 0.9, 0.06      # the gunwale's width; how far flat details stand off


class Ship(Model):
    """Its middle at the origin, bow towards +x, afloat at z 0, in sprite pixels."""

    def hull(self, plan, deck, boot, bow=0.86):
        """Round `plan`, (x, half the beam, height of the gunwale) from stern to
        bow, convex: black up to `boot`, then the livery; narrower at the
        waterline, where its bow is at `bow` of its length."""
        def ring(point):
            return [point(x, -h, z) for x, h, z in plan] + [point(x, h, z) for x, h, z in reversed(plan)]

        def at(level):
            def point(x, y, z):
                f = level / z
                k = (bow if x > 0 else 0.93)
                return (x * (k + (1 - k) * f), y * (0.88 + 0.12 * f), level)
            return point

        def inner(z=None):
            end = max(x for x, _, _ in plan)
            return lambda x, y, top: (x * (1 - 1.3 / end), y * (1 - RIM / plan[len(plan) // 2][1]), top if z is None else z)
        water, line, gunwale = ring(at(0)), ring(at(boot)), ring(lambda x, y, z: (x, y, z))
        inside, foot = ring(inner()), ring(inner(deck))
        for i in range(len(gunwale)):
            j = (i + 1) % len(gunwale)
            self.quad("Boot", water[i], water[j], line[j], line[i])
            self.quad("Hull", line[i], line[j], gunwale[j], gunwale[i])
            self.quad("Rim", gunwale[i], gunwale[j], inside[j], inside[i])
            self.quad("Bulwark", foot[j], foot[i], inside[i], inside[j])
        self.face("Deck", *foot)

    def block(self, x0, x1, half, z0, z1, side="White", front="Front", top="White"):
        """A deckhouse, its ends in the shade as in the sprites."""
        for s in (-1, 1):
            y = s * half
            self.face(side, *((x, y, z) for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1))[::-s]))
        self.face(front, (x1, -half, z0), (x1, half, z0), (x1, half, z1), (x1, -half, z1))
        self.face(front, (x0, half, z0), (x0, -half, z0), (x0, -half, z1), (x0, half, z1))
        self.face(top, (x0, -half, z1), (x1, -half, z1), (x1, half, z1), (x0, half, z1))

    def windows(self, x0, x1, half, z, sides=0, ends=0, size=0.9):
        """A row of them round a block: `sides` along each side, `ends` on its
        front and back."""
        a, w = size / 2, size * 0.6
        for i in range(sides):
            x = x0 + (x1 - x0) * (i + 0.5) / sides
            y = half + PROUD
            self.face("Window", (x - a, -y, z - w), (x + a, -y, z - w), (x + a, -y, z + w), (x - a, -y, z + w))
            self.face("Window", (x + a, y, z - w), (x - a, y, z - w), (x - a, y, z + w), (x + a, y, z + w))
        for i in range(ends):
            y = half * (2 * (i + 0.5) / ends - 1)
            x = x1 + PROUD
            self.face("Window", (x, y - a, z - w), (x, y + a, z - w), (x, y + a, z + w), (x, y - a, z + w))
            x = x0 - PROUD
            self.face("Window", (x, y + a, z - w), (x, y - a, z - w), (x, y - a, z + w), (x, y + a, z + w))

    def mast(self, x, y, z0, z1, material="Metal", thick=0.5):
        self.box(material, x - thick, x + thick, y - thick, y + thick, z0, z1)

    def lifeboats(self, x0, x1, y, z):
        for s in (-1, 1):
            low = [(x0 + 0.8, s * y - 0.6, z), (x1 - 0.8, s * y - 0.6, z), (x1 - 0.8, s * y + 0.6, z), (x0 + 0.8, s * y + 0.6, z)]
            high = [(x0, s * y - 1.2, z + 1.6), (x1, s * y - 1.2, z + 1.6), (x1, s * y + 1.2, z + 1.6), (x0, s * y + 1.2, z + 1.6)]
            self.prism("Red", low, high)


def tanker():
    m = Ship()
    top, deck = 5.2, 3.2
    m.hull([(-36.5, 5, top), (-34.5, 7.6, top), (-31, 9.3, top), (-26, 9.5, top), (18, 9.5, top), (25, 8.6, top),
            (31, 6.2, top), (34.5, 3.6, top), (36.5, 1, top)], deck, 2.4)
    m.block(-30, -22.5, 7, deck, 9.2)
    m.windows(-30, -22.5, 7, 5.2, 3, 6)
    m.windows(-30, -22.5, 7, 7.6, 0, 6)
    m.block(-29, -23.5, 5, 9.2, 12)
    m.windows(-29, -23.5, 5, 10.8, 2, 5)
    m.lifeboats(-29, -24, 7.6, 7)
    m.post("Funnel", -27.5, 0, 12, 14.6, 1.7, 8, "Hold")
    m.mast(-24.4, 0, 12, 15.2)
    for x in (-20, 17):
        m.box("Box", x, x + 5.5, -6.8, -2.6, deck, 6.2)
    # Hatches, and the pipes amidships that the oil comes and goes by.
    for x, y in ((-17, 4), (22, 4)):
        m.post("Metal", x, y, deck, deck + 1.4, 2.7, 10)
        m.post("Hold", x, y, deck + 1.4, deck + 1.5, 1.8, 10)
    for y in (-6, -2, 2, 6):
        m.post("Metal", 6, y, deck, deck + 1.5, 1.9, 8)
        m.post("Hold", 6, y, deck + 1.5, deck + 1.6, 1.1, 8)
    for x in (-12, 1.5, 11):
        m.box("Hold", x, x + 1.2, -8, 8, deck, deck + 0.5)
    m.mast(15, 0, deck, 12)
    return m


def cargo():
    m = Ship()
    top, deck = 5.8, 3.8
    m.hull([(-43, 5, 6.6), (-40.5, 7.8, 6.4), (-37, 9.3, 6), (-31, 9.5, top), (20, 9.5, top), (28, 9.3, 6.4),
            (35, 7.8, 7.6), (40, 5, 8.8), (43, 1.4, 9.4)], deck, 1.7, 0.83)
    m.block(-31, -19.5, 9, deck, 11)
    for z in (6.4, 9):
        m.windows(-31, -19.5, 9, z, 4, 7)
    m.block(-29.5, -21, 6, 11, 15)
    m.windows(-29.5, -21, 6, 13.4, 3, 6)
    m.post("Metal", -25, 0, 15, 16.4, 2.6, 8)
    m.mast(-25, 0, 16.4, 19.4)
    m.post("Funnel", -34, 0, deck, 13, 2.2, 8, "Hold")
    m.lifeboats(-38, -32.5, 5.6, 6.4)
    m.box("Metal", -40, -37.6, -2.5, 2.5, deck, 6.6)
    for x0, x1 in ((-17, -1), (4.5, 20.5)):
        m.box("Metal", x0, x1, -8, 8, deck, deck + 0.9, "Hold")
    # A crane abaft each hold: a red foot, and an orange post and jib.
    for x in (1.8, 23):
        m.mast(x, 0, deck, 8.5, "Red", 0.6)
        m.mast(x, 0, 8.5, 13.6, "Crane", 0.6)
        m.box("Crane", x - 7.5, x - 0.6, -0.5, 0.5, 12.6, 13.6)
    m.mast(34, 0, deck, 11.5)
    for y in (-3, 3):
        m.post("Metal", 30, y, deck, deck + 1.6, 1.1)
    return m


def ferry():
    m = Ship()
    top, deck = 5, 3.4
    m.hull([(-26, 6, top), (-24, 7.4, top), (-21, 8, top), (12, 8, top), (18, 6.9, top), (22.5, 4.4, top), (26, 1.2, top)],
           deck, 3.1, 0.88)
    m.block(-17, 13, 6.4, deck, 7, top="Metal")
    m.windows(-17, 13, 6.4, 5.8, 14, 5)
    m.block(6.5, 13, 6.4, 7, 12)
    for z in (8.4, 10.6):
        m.windows(6.5, 13, 6.4, z, 3, 6)
    m.block(-16, -10.5, 5, 7, 10.5, "Metal", "Metal", "Metal")
    m.windows(-16, -10.5, 5, 8.8, 2, 4)
    m.prism("Funnel", *([(x, y, z) for x, y in ((-4, -1.6), (-3, -2.6), (2, -2.6), (3, -1.6), (3, 1.6), (2, 2.6), (-3, 2.6), (-4, 1.6))]
                        for z in (7, 11.4)), ends=(False, False))
    m.face("Hold", *((x, y, 11.4) for x, y in ((-4, -1.6), (-3, -2.6), (2, -2.6), (3, -1.6), (3, 1.6), (2, 2.6), (-3, 2.6), (-4, 1.6))))
    m.lifeboats(-8.5, -3, 5.4, 7.3)
    m.lifeboats(-1.8, 3.7, 5.4, 7.3)
    m.mast(-13, 0, 10.5, 16)
    m.mast(9.5, 0, 12, 17, "White")
    return m


SHIPS = [("MPS Oil Tanker", tanker), ("Yate Cargo Ship", cargo), ("MPS Passenger Ferry", ferry)]
DIAGONAL = (0.96, 0.95, 1)
VIEWS = [(90 - 45 * i, DIAGONAL if i % 2 else (1, 1, 1)) for i in range(8)]


def make_sea(meshes, materials, pixels):
    scene = make_scene(PREFIX + " Sea", 200, 120, pixels, False)
    water = Model()
    water.box("Sea", -300, 300, -300, 300, -1, 0)
    place(scene, PREFIX + " Water", water.mesh("Water", PREFIX, materials), (0, 0, 0))
    for (name, mesh), (x, y, turn) in zip(meshes.items(), ((-45, 50, -45), (35, 20, -45), (-40, -65, 0))):
        snap(place(scene, f"{PREFIX} {name}", mesh, (x, y, 0), turn), scene.camera.rotation_euler.to_matrix())
    return scene


def build():
    clean(PREFIX + " ")
    materials, pixels = make_materials(PREFIX, MATERIALS, LIGHT), pixel_group(PREFIX)
    meshes = {name: model().mesh(name, PREFIX, materials) for name, model in SHIPS}
    sheet = make_sheet(PREFIX + " Sheet", "ships.png", (96, 56), meshes, VIEWS, pixels)
    return make_sea(meshes, materials, pixels), sheet, triangles(meshes)


def export():
    return write_models("vehicles/shipmodels.js", "SHIPS", "build_ships.py", "ships", LIGHT, MIDDLE,
                        MATERIALS, [model() for _, model in SHIPS])
