"""What the scripts that model buildings share: their materials and their
building blocks, on top of openttd_look.py.

Buildings are modelled in OpenTTD's world units from the north corner of what
they belong to: x runs down to the left on screen and y down to the right, 16
to a tile, and z up. finish() turns them into sprite pixels.
"""
from math import cos, pi, sin, sqrt

from mathutils import Vector

from openttd_look import Model

LIGHT = (0.5, 0.1, 0.75)
GROUND, RISE = 2 * sqrt(2), 2 / sqrt(3)  # sprite pixels to a world unit along the ground, and up

# The page marks the glass as windows by its colours, lit at night.
MATERIALS = {
    "Wall": ("White", 0.3, 4.8, 0.0, 0.3),
    "Plinth": ("Metal", 4.6, 2.9, 0.0, 0.3),
    "Trim": ("Trim", 1.4, 2.6, 0.0, 0.0),
    "Glass": ("Slate", 1.1, 2.3, 0.0, 0.0),
    "Glass shade": ("Slate", 0.4, 2.2, 0.0, 0.0),
    "Rim": ("Metal", 5.2, 2.0, 0.0, 0.0),
    "Roof": ("Metal", 0.7, 1.2, 0.0, 1.8),
    "Green": ("Company Colour", 3.0, 5.0, 0.0, 0.0),
    "Iron": ("Metal", 3.4, 3.6, 0.0, 1.0),
    "Inside": ("Metal", 2.4, 3.0, 0.0, 1.0),
    "Mast": ("Metal", 2.6, 5.4, 0.0, 0.0),
    "Dish": ("Grey", 1.4, 5.0, 0.0, 0.6),
    "Dark": ("Grey", 0.4, 1.6, 0.0, 0.0),
    "Red": ("Red", 2.4, 2.6, 0.0, 0.0),
    "White": ("White", 1.6, 4.0, 0.0, 0.0),
    "Lamp": ("Amber", 2.2, 1.6, 0.0, 0.0),
    "Edge light": ("Yellow", 3.2, 1.0, 0.0, 0.0),
    "Tarmac": ("Grey", 3.7, 1.0, 0.0, 1.7),
    "Paint": ("White", 4.0, 0.0, 0.0, 0.6),
    "Grass": ("Grass", 1.6, 1.0, 0.0, 3.0),
    "Earth": ("Brown", 0.6, 2.4, 0.0, 1.2),
}

PLINTH, STOREY = 4.5, 7


class Part(Model):
    """A part of the airport, on its tile (x, y)."""

    def __init__(self, x=0, y=0):
        super().__init__()
        self.tile = (x * 16, y * 16)

    def finish(self):
        """From world units to sprite pixels from the tile's north corner, x to
        the right on screen, y away from the viewer and z up."""
        ox, oy = self.tile
        self.vertices = [(2 * (y - oy - x + ox), -2 * (x - ox + y - oy), z * RISE) for x, y, z in self.vertices]
        return self

    def walls(self, material, x0, x1, y0, y1, z0, z1):
        a, b, c, d = (x0, y0), (x1, y0), (x1, y1), (x0, y1)
        for p, q in ((a, b), (b, c), (c, d), (d, a)):
            self.face(material, (*p, z0), (*q, z0), (*q, z1), (*p, z1))

    def flat(self, material, z, *points):
        self.face(material, *((x, y, z) for x, y in points))

    def slab(self, material, x0, x1, y0, y1, z):
        self.flat(material, z, (x0, y0), (x1, y0), (x1, y1), (x0, y1))

    def roof(self, x0, x1, y0, y1, z, rim=0.8):
        self.slab("Rim", x0, x1, y0, y1, z)
        self.slab("Roof", x0 + rim, x1 - rim, y0 + rim, y1 - rim, z + 0.03)

    def panes(self, x0, x1, y0, y1, z0, z1, corner=1.3, wide=1.25, off=0.05):
        """Glass on all four walls, short of the corners."""
        a, b, c, d = (x0, y0 - off), (x1 + off, y0), (x1, y1 + off), (x0 - off, y1)
        for (px, py), dx, dy, long in ((a, 1, 0, x1 - x0), (b, 0, 1, y1 - y0), (c, -1, 0, x1 - x0), (d, 0, -1, y1 - y0)):
            n = max(2, round((long - 2 * corner) / wide))
            step = (long - 2 * corner) / n
            for i in range(n):
                s, e = corner + i * step, corner + (i + 1) * step
                p, q = (px + dx * s, py + dy * s), (px + dx * e, py + dy * e)
                self.face("Glass shade" if i % 2 else "Glass", (*p, z0), (*q, z0), (*q, z1), (*p, z1))

    def storeys(self, x0, x1, y0, y1, floors, inset=0.0):
        """A building of `floors` storeys of glass, each `inset` in from the one
        below; returns its roof's height."""
        self.walls("Plinth", x0, x1, y0, y1, 0, PLINTH)
        z = PLINTH
        for _ in range(floors):
            self.walls("Trim", x0, x1, y0, y1, z, z + 1)
            self.walls("Wall", x0, x1, y0, y1, z + 1, z + STOREY)
            self.panes(x0, x1, y0, y1, z + 1, z + 6)
            z += STOREY
            if inset:
                self.slab("Rim", x0, x1, y0, y1, z)
                x0, x1, y0, y1 = x0 + inset, x1 - inset, y0 + inset, y1 - inset
        self.roof(x0, x1, y0, y1, z + 0.01)
        return z

    def rounds(self, x, y, sections, sides=8):
        """Rings about (x, y): sections of (material, radius, z, radius, z), from
        the lower to the upper, or a flat top (material, radius, z)."""
        def ring(r, z):
            return [(x + r * cos(2 * pi * (i + 0.5) / sides), y + r * sin(2 * pi * (i + 0.5) / sides), z) for i in range(sides)]
        for material, *at in sections:
            if len(at) == 2:
                self.face(material, *ring(*at))
                continue
            a, b = ring(*at[:2]), ring(*at[2:])
            for i in range(sides):
                j = (i + 1) % sides
                name = material if isinstance(material, str) else material[i % len(material)]
                self.face(name, a[i], a[j], b[j], b[i])

    def aerial(self, x, y, z0, z1, thick=0.3):
        self.box("Dark", x - thick / 2, x + thick / 2, y - thick / 2, y + thick / 2, z0, z1 - 1)
        self.box("Red", x - thick / 2, x + thick / 2, y - thick / 2, y + thick / 2, z1 - 1, z1)

    def hut(self, x, y, z, half=1.9):
        """The green-sided box on a roof."""
        self.walls("Trim", x - half, x + half, y - half, y + half, z, z + 1)
        self.walls("Green", x - half, x + half, y - half, y + half, z + 1, z + 3.4)
        self.slab("Roof", x - half, x + half, y - half, y + half, z + 3.4)

    def canopy(self, x0, x1, y0, y1, posts, z=5.2):
        """Green, on posts at (x, y)."""
        self.prism("Green", [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)],
                   [(x0, y0, z + 0.8), (x1, y0, z + 0.8), (x1, y1, z + 0.8), (x0, y1, z + 0.8)])
        for x, y in posts:
            self.walls("Rim", x - 0.13, x + 0.13, y - 0.13, y + 0.13, 0, z)

    def tube(self, a, b, half=1.5, z=5.4, ends=(True, True)):
        """A passenger bridge from `a` to `b`, its walls' lower edge at z."""
        (ax, ay), (bx, by) = a, b
        long = sqrt((bx - ax) ** 2 + (by - ay) ** 2)
        ux, uy = (bx - ax) / long, (by - ay) / long
        nx, ny = -uy * half, ux * half

        def at(s, side, h, out=0.0):
            k = 1 + out / half
            return (ax + ux * s + nx * side * k, ay + uy * s + ny * side * k, h)
        for side in (1, -1):
            def wall(material, s, e, z0, z1, out=0.0):
                points = [at(s, side, z0, out), at(e, side, z0, out), at(e, side, z1, out), at(s, side, z1, out)]
                self.face(material, *(points if side < 0 else reversed(points)))
            wall("Trim", 0, long, z, z + 1)
            wall("Rim", 0, long, z + 1, z + 5.2)
            n = max(2, round((long - 0.8) / 1.2))
            step = (long - 0.8) / n
            for i in range(n):
                wall("Glass shade" if i % 2 else "Glass", 0.4 + i * step, 0.4 + (i + 1) * step, z + 1.2, z + 4.2, 0.05)
        for s, end in ((0, ends[0]), (long, ends[1])):
            if end:
                points = [at(s, 1, z), at(s, -1, z), at(s, -1, z + 5.2), at(s, 1, z + 5.2)]
                self.face("Plinth", *(points if s == 0 else reversed(points)))
        self.face("Rim", at(0, -1, z + 5.2), at(long, -1, z + 5.2), at(long, 1, z + 5.2), at(0, 1, z + 5.2))
        self.face("Green", *(at(s, k * 0.72, z + 5.25) for s, k in ((0, -1), (long, -1), (long, 1), (0, 1))))
        self.face("Plinth", at(0, 1, z), at(long, 1, z), at(long, -1, z), at(0, -1, z))

    def beam(self, material, a, b, half=0.14):
        """A straight, thin bar, more upright than not."""
        self.prism(material, *([(p[0] + i * half, p[1] + j * half, p[2]) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for p in (a, b)))

    def strut(self, a, b, tall=1.2):
        """A flat bar as tall at each end, seen from both sides."""
        points = [a, b, (b[0], b[1], b[2] + tall), (a[0], a[1], a[2] + tall)]
        self.face("Mast", *points)
        self.face("Mast", *reversed(points))

    def dish(self, x, y, z, way, radius):
        """A dish at (x, y, z) that looks along `way`, its radius in sprite pixels."""
        look = Vector((way[0] * GROUND, way[1] * GROUND, way[2] * RISE)).normalized()
        side = look.cross(Vector((0, 0, 1))).normalized()
        up = side.cross(look)

        def at(r, back, k):
            p = side * (r * cos(2 * pi * k / 8)) + up * (r * sin(2 * pi * k / 8)) - look * back
            return (x + p.x / GROUND, y + p.y / GROUND, z + p.z / RISE)
        for k in range(8):
            rim, following = at(radius, 0, k), at(radius, 0, k + 1)
            for back, deep in ((True, 0.62), (False, 0.4)):
                a, b = at(radius * 0.35, radius * deep, k), at(radius * 0.35, radius * deep, k + 1)
                points = (rim, following, b, a) if not back else (following, rim, a, b)
                self.face("Dish", *(points if self.towards(points, look) != back else tuple(reversed(points))))
        inner = [at(radius * 0.35, radius * 0.4, k) for k in range(8)]
        outer = [at(radius * 0.35, radius * 0.62, k) for k in range(8)]
        self.face("Dark", *(inner if self.towards(inner, look) else inner[::-1]))
        self.face("Dark", *(outer[::-1] if self.towards(outer, look) else outer))
        a, b = at(0, radius * 0.4, 0), at(0, -radius * 0.35, 0)
        self.strut(a, b)

    def shaft(self, x, y, bands, sides=12, z=0):
        """Upright and round about (x, y), from `z`: bands of (material, radius,
        z), each from the one before to its own, and the last one's top."""
        at = [(material, r, low, r, high) for (material, r, high), low in zip(bands, [z, *(b[2] for b in bands)])]
        self.rounds(x, y, [*at, (bands[-1][0], *bands[-1][1:])], sides)

    def striped(self, x, y, z0, z1, half=0.35, step=4):
        """An upright pipe, red and yellow."""
        z, i = z0, 0
        while z < z1:
            top = min(z + step, z1)
            self.box("Red" if i % 2 else "Stripe", x - half, x + half, y - half, y + half, z, top)
            z, i = top, i + 1

    def gable(self, material, x0, x1, y0, y1, eave, ridge, along="x", ends=None, over=0.4, rib=None):
        """A roof of two slopes, its ridge along x or y, over walls that reach
        `eave`; `ends`: the material of the walls' gables; `rib`: of its ribs."""
        def at(s, t, z):
            return (s, t, z) if along == "x" else (t, s, z)

        def face(name, *points):
            self.face(name, *(points if along == "x" else reversed(points)))
        (s0, s1, t0, t1) = (x0, x1, y0, y1) if along == "x" else (y0, y1, x0, x1)
        mid, drop = (t0 + t1) / 2, over * (ridge - eave) / ((t1 - t0) / 2)
        a, b = s0 - over, s1 + over

        def slope(name, s, e, side, lift=0.0):
            t = t1 + over if side > 0 else t0 - over
            points = [at(e, t, eave - drop + lift), at(s, t, eave - drop + lift), at(s, mid, ridge + lift), at(e, mid, ridge + lift)]
            face(name, *(points if side > 0 else reversed(points)))
        for side in (1, -1):
            slope(material, a, b, side)
        if rib:
            n = max(1, round((s1 - s0) / 2.4))
            for i in range(n):
                s = s0 + (i + 0.5) * (s1 - s0) / n
                for side in (1, -1):
                    slope(rib, s, s + 0.5, side, 0.1)
        if ends:
            face(ends, at(s1, t0, eave), at(s1, t1, eave), at(s1, mid, ridge))
            face(ends, at(s0, t1, eave), at(s0, t0, eave), at(s0, mid, ridge))

    def lights(self, side, wall, places, z0, z1, wide=2.4):
        """Windows `wide` across from each of `places` along the wall at `wall`,
        that looks to `side`: "+x", "-x", "+y" or "-y"."""
        out = wall + (0.05 if side[0] == "+" else -0.05)
        for s in places:
            for material, a, b in (("Glass shade", s, s + wide / 2), ("Glass", s + wide / 2, s + wide)):
                points = [(a, z0), (b, z0), (b, z1), (a, z1)]
                points = [(out, p, z) if side[1] == "x" else (p, out, z) for p, z in points]
                self.face(material, *(points if side in ("+x", "-y") else reversed(points)))

    def frame(self, material, a, b, thick=0.35):
        """A straight bar from `a` to `b`, any way it goes."""
        p, q = (Vector((v[0] * GROUND, v[1] * GROUND, v[2] * RISE)) for v in (a, b))
        along = (q - p).normalized()
        side = along.cross(Vector((0, 0, 1)) if abs(along.z) < 0.9 else Vector((1, 0, 0))).normalized()
        up, half = side.cross(along), thick * GROUND / 2

        def ends(at):
            corners = [at + side * (i * half) + up * (j * half) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            return [(c.x / GROUND, c.y / GROUND, c.z / RISE) for c in corners]
        self.prism(material, ends(p), ends(q))

    @staticmethod
    def towards(points, look):
        a, b, c = (Vector((p[0] * GROUND, p[1] * GROUND, p[2] * RISE)) for p in points[:3])
        return (b - a).cross(c - a).dot(look) > 0


HEADER = """/*
 * Generated by export() in models/%s: low-poly models of the
 * %s, after OpenGFX's sprites, for the map (%s) and
 * the window that shows them whole (page/vehiclewindow.js).
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* light, middle, materials and names: as in vehicles/roadmodels.js.
 * types: the parts' names. smooth, if there: the materials shaded as round
 *   (cornerNormals() in model.js).
 * models: per part, its faces: [material, x, y, z, x, y, z, ...], convex,
 *   anticlockwise from outside, in sprite pixels from its tile's north corner,
 *   x to the right on screen, y away from the viewer and z up. */
"""
