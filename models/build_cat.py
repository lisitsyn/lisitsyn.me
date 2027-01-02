"""Make the picture of the cat on the map (assets/js/extras/cat.js) in Blender:
a ragdoll, sitting up, its body one smooth solid, its coat a few hundred
thousand hairs, path traced by Cycles as the map is seen. Then, as OpenTTD's own
sprites were made from renders, it is cut down to sprite pixels in OpenTTD's palette.

    Blender --background --factory-startup --python models/build_cat.py

writes assets/images/cat.png. With `-- render.png` it keeps the render there, SCALE
pixels to a sprite pixel, or uses the one there is. Lengths are in sprite pixels, x ahead of the cat, y to its left, z up.
"""
import sys
import tempfile
from math import cos, pi, radians, sin
from pathlib import Path

import bpy
import numpy as np
import openvdb
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "models"), str(ROOT / "tools")]
from build_opengfx_atlas import write_png  # noqa: E402
from palette import PALETTE  # noqa: E402

# As CAT_VIEW in assets/js/extras/cat.js: the picture's width and height, and where
# in it the cat's origin is, in sprite pixels.
VIEW = (88, 112, 52, 95)
SCALE, SAMPLES = 8, 250
TURN, TILT = -110, 30       # degrees it is turned from looking right, and the map is seen from above
UNIT = 0.01                 # Blender units to a sprite pixel
LIGHT = (-0.45, 0.6, 0.65)  # right, up and towards the viewer, as the map's other models
HAIRS, POINTS = 460000, 9
rng = np.random.default_rng(7)


# --- The body, as a signed distance: below 0 inside ---

def unit(v):
    v = np.asarray(v, np.float32)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-6)


def rotation(pitch=0, yaw=0, roll=0):
    """Nose up by `pitch`, to the left by `yaw`, its left side down by `roll`, in degrees."""
    return np.array(Matrix.Rotation(radians(yaw), 3, "Z") @ Matrix.Rotation(-radians(pitch), 3, "Y") @ Matrix.Rotation(-radians(roll), 3, "X"), np.float32)


def ellipsoid(p, middle, radii, pitch=0, yaw=0):
    q = (p - np.float32(middle)) @ rotation(pitch, yaw)
    r = np.float32(radii)
    k = np.linalg.norm(q / r, axis=-1)
    return k * (k - 1) / np.maximum(np.linalg.norm(q / (r * r), axis=-1), 1e-6)


def limb(p, a, b, ra, rb):
    """A capsule from a to b, ra thick at a and rb at b."""
    a, d = np.float32(a), np.float32(b) - np.float32(a)
    t = np.clip((p - a) @ d / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * d, axis=-1) - (ra + (rb - ra) * t)


def melt(a, b, k):
    """Both solids, run together over k."""
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k / 4


NECK = np.float32((6, 0, 62))
HEAD = rotation(pitch=13, yaw=-5, roll=3)   # a little up at the viewer, and tilted


def to_head(p):
    return (p - NECK) @ HEAD + NECK


def from_head(p):
    return (np.float32(p) - NECK) @ HEAD.T + NECK


# In the head's own axes.
EYE, EYE_RADIUS = np.float32((18.4, 7.1, 76.6)), 5.3
EYE_LOOK = unit((0.9, 0.36, 0.05))
NOSE = np.float32((28.3, 0, 72.4))
EAR_FOOT, EAR_TIP, EAR_WIDE = np.float32((6.5, 10.2, 83.5)), np.float32((5.5, 16.6, 98.5)), 7.6


def eye_axes(s):
    """Ahead, out to the side `s` and up of its eye; the outer corner is a little the higher."""
    look = EYE_LOOK * np.float32((1, s, 1))
    side = unit(np.cross((0, 0, 1), look)) * s
    up = np.cross(look, side) * s
    a = radians(7)
    return look, side * cos(a) + up * sin(a), up * cos(a) - side * sin(a)


def lids(p, s):
    """How far outside the almond between the lids of eye `s` p is, seen along its look."""
    look, side, up = eye_axes(s)
    q = p - EYE * np.float32((1, s, 1))
    u, v, ahead = q @ side, q @ up, q @ look
    open_ = np.maximum(np.hypot(u, v + 1.7) - 4.9, np.hypot(u * 0.97, v - 1.5) - 4.8)
    return open_, ahead


def ear_axes(s):
    mirror = np.float32((1, s, 1))
    foot, tip = EAR_FOOT * mirror, EAR_TIP * mirror
    up = unit(tip - foot)
    front = unit(np.float32((0.86, s * 0.5, 0)) - up * (up @ np.float32((0.86, s * 0.5, 0))))
    return foot, np.linalg.norm(tip - foot), np.cross(up, front), up, front


def ear(p, s):
    """A cupped leaf, open to the front."""
    foot, high, across, up, front = ear_axes(s)
    q = p - foot
    u, v, w = q @ across, q @ up, q @ front
    t = np.clip(v / high, 0, 1)
    wide = EAR_WIDE * (1 - t ** 1.7) ** 0.8 + 0.5
    cup = -2.6 * (1 - t * 0.7) + 0.062 * u * u
    return np.maximum(np.maximum((np.abs(w - cup) - 0.75) * 0.75, (np.abs(u) - wide) * 0.8), np.maximum(-v - 4, v - high))


def head(p):
    d = ellipsoid(p, (8, 0, 77.5), (14.5, 15.2, 13.2))
    for s in (-1, 1):
        d = melt(d, ellipsoid(p, (11, s * 9.5, 71.5), (9, 8, 7.5)), 6)             # cheeks
        d = melt(d, ellipsoid(p, (19.2, s * 7, 82), (4, 5.4, 2.4), yaw=s * 20), 3)                   # brows
    d = melt(d, limb(p, (18, 0, 80.5), (26.2, 0, 73), 4.4, 2.5), 5)                  # bridge of the nose
    d = melt(d, ellipsoid(p, (20, 0, 69.5), (7, 7, 5.5)), 5)
    for s in (-1, 1):
        d = melt(d, ellipsoid(p, (24, s * 3.3, 68.8), (4.5, 4, 3.5)), 1.6)           # whisker pads
    d = melt(d, ellipsoid(p, (22.3, 0, 65.2), (3.8, 3.6, 2.8)), 1.4)                 # chin
    for s in (-1, 1):
        open_, ahead = lids(p, s)
        d = np.maximum(d, -np.maximum(open_ * 0.9, -ahead))                          # the eyes' openings
        d = melt(d, ear(p, s), 2.2)
    return d


def tail_at(t):
    """Round its right side to its front paws."""
    a = radians(188 + 120 * t)
    return np.float32((-3 + 29 * cos(a), -1 + 31.5 * sin(a), 5.2 + 1.2 * sin(3 * t)))


TAIL = [tail_at(t) for t in np.linspace(0, 1, 15)]


def body(p):
    d = melt(ellipsoid(p, (-9, 0, 19), (19, 19.5, 19)), limb(p, (-7, 0, 28), (3, 0, 49), 17, 13.5), 12)
    d = melt(d, ellipsoid(p, (8, 0, 43), (10, 13, 15), pitch=-8), 8)                 # chest
    d = melt(d, limb(p, (3, 0, 52), (6, 0, 70), 13, 11), 8)                          # neck
    for s in (-1, 1):
        d = melt(d, ellipsoid(p, (0, s * 15, 14.5), (16, 8.5, 14.5), pitch=12), 4)   # thighs
        d = melt(d, limb(p, (4, s * 17.5, 4), (14, s * 18, 3.6), 4.2, 4.4), 2.5)     # hind paws
        leg = melt(limb(p, (10, s * 8.5, 40), (14, s * 7, 20), 7.6, 5.4), limb(p, (14, s * 7, 20), (15.5, s * 6.6, 5), 5.4, 4.6), 2)
        leg = melt(leg, ellipsoid(p, (18.5, s * 6.8, 3.9), (6.6, 5.4, 4)), 2.5)
        for k in (-1.5, -0.5, 0.5, 1.5):                                             # toes
            leg = melt(leg, ellipsoid(p, (23.6 - abs(k) * 0.9, s * 6.8 + k * 2.5, 3), (2.6, 1.6, 2.7)), 0.7)
        d = melt(d, leg, 2)
    for a, b in zip(TAIL, TAIL[1:]):
        d = melt(d, limb(p, a, b, 3.6, 3.6), 1.5)
    return d


def solid(p):
    return melt(body(p), head(to_head(p)), 5)


def in_parts(f, p, size=400000):
    return np.concatenate([f(p[i:i + size]) for i in range(0, len(p), size)])


def outward(p, f=solid, e=0.25):
    return unit(np.stack([in_parts(f, p + np.float32(d)) - in_parts(f, p - np.float32(d)) for d in np.eye(3) * e], -1))


STEP = 0.5
LOW, HIGH = np.float32((-38, -40, -2)), np.float32((38, 32, 110))


def surface():
    """The solid's skin, as corners and triangles."""
    n = np.ceil((HIGH - LOW) / STEP).astype(int)
    axes = [LOW[i] + STEP * np.arange(n[i], dtype=np.float32) for i in range(3)]
    far = np.stack(np.meshgrid(*axes, indexing="ij"), -1).reshape(-1, 3)
    grid = openvdb.FloatGrid(3.0)
    grid.copyFromArray(np.clip(in_parts(solid, far), -3, 3).reshape(n))
    points, quads = grid.convertToQuads(isovalue=0)
    return points.astype(np.float32) * STEP + LOW, np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])


# --- The coat ---

def ramp(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(p, size):
    """Smooth, about -1 to 1."""
    out = 0
    for k in range(5):
        r = np.random.default_rng(100 + k)
        out = out + np.sin(p @ np.float32(unit(r.normal(size=3)) * 6.28 / size * r.uniform(0.6, 1.5)) + r.uniform(0, 6))
    return out / 2.5


CREAM, FAWN, SEAL, DARK, SNOW = (np.float32(c) for c in ((0.82, 0.66, 0.46), (0.47, 0.30, 0.17), (0.036, 0.017, 0.009), (0.018, 0.009, 0.006), (0.97, 0.925, 0.85)))


def coat(p):
    """What grows at skin points p: how long it is, which way it lies, how much it stands up,
    how far it hangs, and its colour."""
    q = to_head(p)
    n = outward(p)
    on_head = ramp(64, 69, q[:, 2] + 0.35 * (q[:, 0] - 8)) * (in_parts(head, q) < 1.5)
    long_ = np.full(len(p), 11.5)
    lie = np.tile(np.float32((-0.35, 0, -1)), (len(p), 1))
    lift, hang = np.full(len(p), 0.56), np.full(len(p), 0.27)

    def put(where, length=None, way=None, up=None, sag=None):
        nonlocal long_, lie, lift, hang
        long_ = long_ + where * (length - long_) if length is not None else long_
        lie = lie + where[:, None] * (np.float32(way) - lie) if way is not None else lie
        lift = lift + where * (up - lift) if up is not None else lift
        hang = hang + where * (sag - hang) if sag is not None else hang

    side = np.sign(p[:, 1])[:, None]
    ruff = ramp(38, 52, p[:, 2]) * (1 - on_head) * ramp(-14, 6, p[:, 0])
    put(ruff, 17.0, np.float32((0.45, 0, -0.9)) + side * np.float32((0, 0.7, 0)), 0.64, 0.3)
    bib = ramp(20, 34, p[:, 2]) * ramp(7, 13, p[:, 0]) * (1 - ramp(38, 52, p[:, 2])) * (1 - ramp(7, 11, np.abs(p[:, 1])) * 0.7)
    put(bib, 13.0, (0.25, 0, -1), 0.52, 0.4)
    leg = (1 - ramp(20, 30, p[:, 2])) * ramp(7, 11, p[:, 0]) * (1 - ramp(12, 14, np.abs(p[:, 1])))
    put(leg, 5.0, (-0.1, 0, -1), 0.38, 0.15)
    low = 1 - ramp(5, 9, p[:, 2])
    paw = low * ramp(8, 13, p[:, 0])
    put(paw, 2.3, (1, 0, -0.5), 0.2, 0)
    # The tail: a plume, out from its middle and on to its tip.
    spine = np.stack(TAIL)
    away = np.linalg.norm(p[:, None] - spine[None], axis=-1)
    near = away.argmin(1)
    along = unit(np.gradient(spine, axis=0))[near]
    tail = (1 - ramp(4.2, 5.4, away.min(1))) * ramp(0.5, 2.5, near)
    put(tail, 13.0, along, 0.7, 0.08)

    # The face: short, away from the nose, longer on the cheeks.
    back = q - (NOSE + np.float32((1, 0, 1)))
    face_way = unit(back) @ HEAD.T
    cheek = ramp(9, 14, np.abs(q[:, 1])) * (1 - ramp(78, 84, q[:, 2]))
    put(on_head, 3.6, face_way, 0.36, 0.1)
    put(on_head * cheek, 12.5, unit(np.float32((-0.45, 0, -0.62)) + np.sign(q[:, 1])[:, None] * np.float32((0, 0.65, 0))) @ HEAD.T, 0.46, 0.12)
    muzzle = on_head * ramp(17, 22, q[:, 0]) * (1 - ramp(73, 76, q[:, 2]))
    put(muzzle, 1.25, face_way, 0.3, 0)
    put(on_head * (1 - ramp(3.5, 6.5, np.linalg.norm(q - (22, 0, 65), axis=-1))), 2.2, (0.1, 0, -1), 0.3, 0.1)

    eyes = np.full(len(p), 99.0)
    ears, inside = np.zeros(len(p)), np.zeros(len(p))
    for s in (-1, 1):
        open_, ahead = lids(q, s)
        eyes = np.minimum(eyes, np.where(ahead > -3, open_, 99))
        foot, high, across, up, front = ear_axes(s)
        r = q - foot
        on = (ear(q, s) < 0.6) * ramp(-1, 2.5, r @ up)
        faced = ramp(0.0, 0.4, (n @ HEAD) @ front) * on
        put(on, 1.5, (up * 1.0) @ HEAD.T, 0.25, 0)
        inner = faced * ramp(-1, 3.5, -(r @ across) * s)
        put(faced, 0.8, (up + 0.2 * front) @ HEAD.T, 0.3, 0)
        put(inner * (1 - ramp(5, 9, r @ up)), 8.0, (up * 0.8 + front * 0.3 + across * s * 0.6) @ HEAD.T, 0.5, 0)
        ears, inside = np.maximum(ears, on), np.maximum(inside, faced)
    put(on_head * (1 - ramp(0.5, 3.2, eyes)), 0.9, None, 0.16, 0)

    # A seal bicolour: a saddle fading down to white, a dark mask either side of a white blaze, and a dark tail.
    wave = noise(p, 16)
    saddle = ramp(-0.15, 0.95, -p[:, 0] / 22 + p[:, 2] / 70 - 0.1 + 0.16 * wave) * (1 - on_head)
    colour = SNOW + (CREAM - SNOW) * (0.25 + 0.75 * saddle)[:, None]
    colour = colour + (FAWN - colour) * (ramp(0.5, 1.0, saddle) * 0.8)[:, None]
    white = ramp(0.1, 0.9, np.maximum(ruff, np.maximum(bib, leg)) * ramp(-2, 6, p[:, 0]))
    colour = colour + (SNOW - colour) * np.maximum(white, paw)[:, None]
    blaze = 1.5 + 9 * ramp(76.5, 67, q[:, 2]) + 1.2 * ramp(83, 90, q[:, 2]) + 0.5 * noise(q, 7)
    mask = on_head * ramp(-0.9, 1.3, np.abs(q[:, 1]) - blaze) * ramp(67.5, 72.5, q[:, 2] + 0.5 * noise(q, 6)) * ramp(-3, 4, q[:, 0] + 0.35 * (q[:, 2] - 77))
    tone = SEAL + (FAWN * 0.5 - SEAL) * (ramp(80, 90, q[:, 2]) * 0.55 + 0.35 * ramp(11, 16, np.abs(q[:, 1])) * (1 - ears))[:, None]
    colour = colour + (tone - colour) * mask[:, None]
    colour = colour + (DARK * 1.5 - colour) * (ears * (1 - inside))[:, None]
    colour = colour + (np.float32((0.66, 0.40, 0.32)) - colour) * (inside * 0.9)[:, None]
    colour = colour + (SNOW * 0.9 - colour) * (inside * (long_ > 2.5))[:, None]
    colour = colour + (SEAL * 0.9 - colour) * (tail * (0.9 + 0.1 * wave).clip(0, 1))[:, None]
    rim = on_head * (1 - ramp(0.5, 1.4, eyes))
    colour = colour + (DARK - colour) * rim[:, None]
    # The mouth: down from the nose, then out under the pads.
    y = np.abs(q[:, 1])
    mouth = on_head * (q[:, 0] > 19) * np.maximum((1 - ramp(0.2, 0.6, y)) * (q[:, 2] > 67.5) * (q[:, 2] < 71), 1 - ramp(0.25, 0.75, np.abs(q[:, 2] - (67.6 - 1.5 * np.sin(np.clip(y / 5.5, 0, 1) * pi * 0.75)))) + 0 * y) * (y < 5.5)
    colour = colour + (SEAL * 1.6 - colour) * (mouth * 0.8)[:, None]
    bare = (eyes < 0.35) | (np.linalg.norm((q - NOSE) / np.float32((2.4, 2.3, 1.5)), axis=-1) < 1) | (p[:, 2] < 0.5)
    return dict(long=long_, lie=lie, lift=lift, hang=hang, colour=colour, n=n, bare=bare, short=np.maximum(on_head * (1 - cheek), np.maximum(paw, ears)), eyes=eyes, mask=mask)


def groom(points, faces):
    """The hairs: their points, how thick they are there, and their colours."""
    a, b, c = (points[faces[:, i]] for i in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=-1)
    middle = (a + b + c) / 3
    finer = 1 + 2.2 * (in_parts(head, to_head(middle)) < 1)              # the face's are short, and seen closest
    which = rng.choice(len(faces), HAIRS, p=area * finer / (area * finer).sum())
    u, v = rng.random((2, HAIRS, 1), dtype=np.float32)
    u, v = np.where(u + v > 1, 1 - u, u), np.where(u + v > 1, 1 - v, v)
    roots = a[which] + u * (b - a)[which] + v * (c - a)[which]
    on = [coat(roots[i:i + 60000]) for i in range(0, HAIRS, 60000)]
    on = {k: np.concatenate([o[k] for o in on]) for k in on[0]}
    keep = ~on["bare"]
    roots, on = roots[keep], {k: o[keep] for k, o in on.items()}
    count = len(roots)
    n = on["n"]
    flat = on["lie"] - (on["lie"] * n).sum(-1, keepdims=True) * n
    wander = np.stack([noise(roots + 50 * k, 9) for k in range(3)], -1)
    way = unit(unit(flat) + (0.2 + 0.3 * (1 - on["short"]))[:, None] * wander + rng.normal(0, 0.11, (count, 3)))
    long_ = on["long"] * rng.uniform(0.72, 1.12, count) * (1 + 0.12 * noise(roots, 12))
    stray = rng.random(count) < 0.07                                     # longer, and in no lock
    long_ = long_ * np.where(stray, 1.22, 1)
    way = unit(way * (1 - on["lift"])[:, None] + n * on["lift"][:, None])
    at, path = roots - n * 0.15, []
    for k in range(POINTS):
        path.append(at)
        t = k / (POINTS - 1)
        way = unit(way + (np.float32((0, 0, -1)) * on["hang"][:, None] + unit(flat) * 0.25 * (1 - on["lift"])[:, None]) * 0.42)
        at = at + way * (long_ / (POINTS - 1))[:, None]
        d = in_parts(solid, at)
        under = d < 0.25 + 0.5 * t
        if under.any():
            at[under] += n[under] * (0.25 + 0.5 * t - d[under])[:, None]
        at[:, 2] = np.maximum(at[:, 2], 0.15)
    path = np.stack(path, 1)
    # Locks: hairs run together towards their tips with those about them.
    for size, pull in ((1500, 0.5), (9000, 0.5)):
        heads = rng.choice(count, size, replace=False)
        tree = KDTree(size)
        for i, h in enumerate(heads):
            tree.insert(roots[h], i)
        tree.balance()
        lock = heads[np.fromiter((tree.find(r)[1] for r in roots), int, count)]
        grip = (pull * (1 - 0.75 * on["short"]) * rng.uniform(0.5, 1.2, count) * np.where(stray, 0.15, 1))[:, None, None] * (np.linspace(0, 1, POINTS) ** 1.4)[None, :, None]
        path = path + (path[lock] - path) * grip.astype(np.float32)
    thick = (0.115 - 0.045 * on["short"])[:, None] * np.linspace(1, 0.25, POINTS) ** 0.8
    shade = np.clip(rng.normal(1, 0.09, count), 0.7, 1.25)[:, None]
    return path, thick, np.clip(on["colour"] * shade, 0.005, 0.97)


def whiskers():
    path = []
    for s in (-1, 1):
        for k in range(11):
            row, i = k % 3, k // 3
            root = np.float32((25.5 - i * 1.3, s * (4.9 + i * 0.9), 70.2 - row * 1.3))
            way = unit((0.28 - 0.16 * i, s, 0.22 - 0.2 * row + rng.normal(0, 0.05)))
            path.append([root + way * t * 21 * rng.uniform(0.97, 1.03) + np.float32((-4.5, 0, -3.2)) * t * t for t in np.linspace(0, 1, POINTS)])
        for k in range(4):
            root = np.float32((20, s * (5 + k * 1.2), 82.6))
            path.append([root + unit((0.5, s * (0.2 + 0.2 * k), 1)) * t * 9 + np.float32((-2.5, 0, 0)) * t * t for t in np.linspace(0, 1, POINTS)])
    path = np.float32(path)
    return from_head(path.reshape(-1, 3)).reshape(path.shape), np.tile(np.linspace(0.13, 0.03, POINTS), (len(path), 1)), np.full((len(path), 3), 0.95)


# --- The scene ---

def shader(name):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    return material, material.node_tree.nodes, material.node_tree.links


def skin_material():
    material, nodes, links = shader("Skin")
    base = nodes["Principled BSDF"]
    tint = nodes.new("ShaderNodeAttribute")
    tint.attribute_name = "tint"
    links.new(tint.outputs["Color"], base.inputs["Base Color"])
    base.inputs["Roughness"].default_value = 0.45
    base.inputs["Subsurface Weight"].default_value = 0.15
    base.inputs["Subsurface Scale"].default_value = 0.01
    return material


def hair_material():
    material, nodes, links = shader("Hair")
    nodes.remove(nodes["Principled BSDF"])
    hair, tint = nodes.new("ShaderNodeBsdfHairPrincipled"), nodes.new("ShaderNodeAttribute")
    tint.attribute_name = "tint"
    hair.parametrization = "COLOR"
    links.new(tint.outputs["Color"], hair.inputs["Color"])
    for name, value in (("Roughness", 0.34), ("Radial Roughness", 0.5), ("Random Roughness", 0.2), ("IOR", 1.4)):
        hair.inputs[name].default_value = value
    links.new(hair.outputs[0], nodes["Material Output"].inputs["Surface"])
    return material


def eye_material():
    """Coloured by the mesh's "tint"; the wet lens over it is another ball."""
    material, nodes, links = shader("Eye")
    base, tint = nodes["Principled BSDF"], nodes.new("ShaderNodeAttribute")
    tint.attribute_name = "tint"
    links.new(tint.outputs["Color"], base.inputs["Base Color"])
    links.new(tint.outputs["Color"], base.inputs["Emission Color"])
    base.inputs["Emission Strength"].default_value = 0.12   # light let in by the lens, and thrown about inside
    base.inputs["Roughness"].default_value = 0.5
    base.inputs["Coat Weight"].default_value = 1
    base.inputs["Coat Roughness"].default_value = 0.02
    base.inputs["Coat IOR"].default_value = 1.45
    return material


def mesh_of(name, points, faces, colours, material):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata((points * UNIT).tolist(), [], faces.tolist())
    mesh.polygons.foreach_set("use_smooth", [True] * len(faces))
    mesh.attributes.new("tint", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.c_[colours, np.ones(len(colours))].astype(np.float32).ravel())
    mesh.materials.append(material)
    mesh.update()
    return bpy.data.objects.new(name, mesh)


def hairs_of(name, path, thick, colours, material):
    curves = bpy.data.hair_curves.new(name)
    curves.add_curves([POINTS] * len(path))
    curves.attributes["position"].data.foreach_set("vector", (path * UNIT).astype(np.float32).ravel())
    curves.attributes.new("radius", "FLOAT", "POINT").data.foreach_set("value", (thick * UNIT).astype(np.float32).ravel())
    curves.attributes.new("tint", "FLOAT_COLOR", "CURVE").data.foreach_set("color", np.c_[colours, np.ones(len(colours))].astype(np.float32).ravel())
    curves.materials.append(material)
    return bpy.data.objects.new(name, curves)


def seen_from(right, up, near):
    """The way, in the scene, that is so far right, up and towards the viewer on the map."""
    a = radians(TILT)
    return right, up * sin(a) - near * cos(a), up * cos(a) + near * sin(a)


def eyeball(s, material):
    look, side, up = eye_axes(s)
    rows, cols = 90, 120
    a, b = np.meshgrid(np.linspace(0, 2 * pi, cols, endpoint=False), np.linspace(0, pi, rows), indexing="xy")
    u, v, w = (np.sin(b) * np.cos(a)).ravel(), (np.sin(b) * np.sin(a)).ravel(), np.cos(b).ravel()
    gaze = EYE * np.float32((1, s, 1)) - look * 0.5
    points = gaze + EYE_RADIUS * (u[:, None] * side + v[:, None] * up + w[:, None] * look)
    i, k = np.meshgrid(np.arange(cols), np.arange(rows - 1), indexing="xy")
    i, k = i.ravel(), k.ravel()
    faces = np.stack([k * cols + i, (k + 1) * cols + i, (k + 1) * cols + (i + 1) % cols, k * cols + (i + 1) % cols], -1)
    r, turn = np.hypot(u, v), np.arctan2(v, u)
    streak = 0.5 + 0.28 * np.sin(turn * 31 + 3 * np.sin(turn * 5)) + 0.22 * np.sin(turn * 53 + 1)
    iris = np.float32((0.03, 0.17, 0.62)) + (np.float32((0.16, 0.50, 0.98)) - np.float32((0.03, 0.17, 0.62))) * (ramp(0.7, 0.2, r) * 0.65 + 0.35 * streak)[:, None]
    iris = iris * (1 - 0.85 * ramp(0.66, 0.86, r))[:, None]
    shaded = 1 - 0.5 * ramp(0.25, 0.6, v)                                           # by the upper lid
    half = unit(np.float32(Matrix.Rotation(-radians(TURN), 3, "Z") @ (Vector(seen_from(*unit(LIGHT))) * 0.55 + Vector(seen_from(0, 0, 1))))) @ HEAD
    glint = ramp(0.972, 0.984, u * (side @ half) + v * (up @ half) + w * (look @ half))
    pupil = ramp(0.0, 0.05, np.hypot(u / 0.3, v / 0.47) * 0.3 - 0.3)
    return mesh_of(f"Eye {s}", from_head(points), faces, iris * (pupil * shaded)[:, None] + 0.001 + 5 * glint[:, None], material)


def skin_colours(points, on):
    q = to_head(points)
    colours = np.clip(on["colour"] * 0.55, 0, 1)
    lid = on["eyes"] < 0.9
    colours[lid] = DARK * 0.6
    nose = np.linalg.norm((q - NOSE) / np.float32((2.6, 2.5, 1.7)), axis=-1) < 1
    colours[nose] = (0.55, 0.19, 0.16)
    nostril = nose & (np.hypot((np.abs(q[:, 1]) - 1.5) * 0.7, (q[:, 2] - 71.9) * 1.5) < 0.5)
    colours[nostril] = (0.06, 0.02, 0.02)
    return colours


def lamp(name, towards, strength, size, colour):
    light = bpy.data.lights.new(name, "SUN")
    light.energy, light.angle, light.color = strength, radians(size), colour
    thing = bpy.data.objects.new(name, light)
    thing.rotation_euler = Vector(towards).to_track_quat("Z", "Y").to_euler()
    return thing


def build(scale):
    for scene in bpy.data.scenes:
        for thing in list(scene.collection.all_objects):
            bpy.data.objects.remove(thing)
    scene = bpy.context.scene
    points, faces = surface()
    skin = [coat(points[i:i + 60000]) for i in range(0, len(points), 60000)]
    skin = {k: np.concatenate([o[k] for o in skin]) for k in skin[0]}
    hair = hair_material()
    eye = eye_material()
    things = [mesh_of("Skin", points, faces, skin_colours(points, skin), skin_material()),
              hairs_of("Coat", *groom(points, faces), hair), hairs_of("Whiskers", *whiskers(), hair), eyeball(-1, eye), eyeball(1, eye)]
    for thing in things:
        thing.rotation_euler.z = radians(TURN)
        scene.collection.objects.link(thing)
    # The grass, which throws its light up at the cat but is not in the picture.
    material, nodes, _ = shader("Grass")
    nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.16, 0.15, 0.08, 1)
    grass = bpy.data.meshes.new("Grass")
    grass.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)])
    grass.materials.append(material)
    grass = bpy.data.objects.new("Grass", grass)
    grass.visible_camera = False
    scene.collection.objects.link(grass)

    right, up, near = (Vector(seen_from(*way)) for way in ((1, 0, 0), (0, 1, 0), (0, 0, 1)))
    scene.collection.objects.link(lamp("Sun", seen_from(*LIGHT), 7.6, 4, (1, 0.93, 0.82)))
    scene.collection.objects.link(lamp("Rim", seen_from(0.8, 0.5, -0.5), 1.3, 20, (0.85, 0.92, 1)))
    world = scene.world or bpy.data.worlds.new("Sky")
    scene.world = world
    world.use_nodes = True
    # Bright overhead and dim at the horizon, or the eyes shine grey all over.
    nodes, links = world.node_tree.nodes, world.node_tree.links
    at, split, sky = nodes.new("ShaderNodeTexCoord"), nodes.new("ShaderNodeSeparateXYZ"), nodes.new("ShaderNodeValToRGB")
    links.new(at.outputs["Generated"], split.inputs[0])
    links.new(split.outputs["Z"], sky.inputs["Fac"])
    links.new(sky.outputs["Color"], nodes["Background"].inputs[0])
    sky.color_ramp.elements[0].position, sky.color_ramp.elements[0].color = 0.25, (0.17, 0.17, 0.17, 1)
    sky.color_ramp.elements[1].position, sky.color_ramp.elements[1].color = 0.85, (0.86, 0.91, 1, 1)
    nodes["Background"].inputs[1].default_value = 1.15

    camera = bpy.data.cameras.new("Map")
    camera.type = "ORTHO"
    w, h, left, top = VIEW
    camera.ortho_scale = max(w, h) * UNIT
    camera.clip_end = 100
    seen = bpy.data.objects.new("Map", camera)
    seen.rotation_euler = (pi / 2 - radians(TILT), 0, 0)
    seen.location = near * 10 + right * (w / 2 - left) * UNIT + up * (top - h / 2) * UNIT
    scene.collection.objects.link(seen)
    scene.camera = seen
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = round(w * scale), round(h * scale), 100


def render(path, samples):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    cycles = bpy.context.preferences.addons["cycles"].preferences
    try:
        cycles.compute_device_type = "METAL"
        cycles.refresh_devices()
        for device in cycles.devices:
            device.use = device.type == "METAL"
        scene.cycles.device = "GPU"
    except TypeError:
        pass                                            # no such device: the processor does it
    scene.cycles.samples, scene.cycles.seed = samples, 1
    scene.cycles.use_denoising = False                  # it takes hairs for noise
    scene.cycles.max_bounces, scene.cycles.transmission_bounces, scene.cycles.transparent_max_bounces = 12, 10, 12
    scene.cycles.sample_clamp_indirect = 6
    scene.cycles_curves.shape = "RIBBONS"
    scene.render.film_transparent = True
    scene.cycles.filter_width = 1.2
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


# --- The sprite ---

# What the cat is drawn in, of OpenTTD's palette: no greys or greens, which its fur's shadows would
# take, and none that the company's colour or the water's sparkle changes.
FUR = "68502c 7c6848 98845c b8a078 d4bc94 f4dcb0 fcf4ec"
POINTED = "200400 381c00 4c2810 401408 58340c 603418 684018 744428 7c542c 8c6c40 a08058"
EYES = "00186c 002484 0034a0 0048b8 0060d4 1878dc 3890e8 58a8f0"
PINKS = "a85c4c b86c58 c4806c cc8060 d2927e d49480 ecbc94"
INDICES = np.array([PALETTE.index(tuple(bytes.fromhex(c))) for c in " ".join((FUR, POINTED, EYES, PINKS)).split()], np.uint8)
SHARPER, CONTRAST, LIGHTER, VIVID = 0.7, 1.1, 0.025, 1.15


def oklab(rgb):
    """sRGB, 0 to 1, as how light it looks, and how red and yellow."""
    v = np.where(rgb <= 0.04045, rgb / 12.92, ((np.maximum(rgb, 0) + 0.055) / 1.055) ** 2.4)
    lms = np.cbrt(v @ np.array(((0.4122, 0.2119, 0.0883), (0.5363, 0.6807, 0.2817), (0.0515, 0.1074, 0.6300))))
    return lms @ np.array(((0.2105, 1.9780, 0.0259), (0.7936, -2.4286, 0.7828), (-0.0041, 0.4506, -0.8087)))


def sprite(path):
    """The render at `path` in sprite pixels, as rows of the nearest of INDICES, or 0 for nothing."""
    w, h = VIEW[:2]
    image = bpy.data.images.load(str(path))
    pixels = np.empty(w * h * SCALE * SCALE * 4, np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(h, SCALE, w, SCALE, 4)[::-1, ::-1]
    cover = pixels[..., 3].mean((1, 3))
    colour = (pixels[..., :3] * pixels[..., 3:]).mean((1, 3)) / np.maximum(cover, 1e-6)[..., None]
    # Sharpened among what is drawn, so nothing of what is round the cat gets in.
    there = np.pad(cover, 1)
    near = sum(np.pad(colour * cover[..., None], ((1, 1), (1, 1), (0, 0)))[1 + y:h + 1 + y, 1 + x:w + 1 + x] for y in (-1, 0, 1) for x in (-1, 0, 1))
    near /= np.maximum(sum(there[1 + y:h + 1 + y, 1 + x:w + 1 + x] for y in (-1, 0, 1) for x in (-1, 0, 1)), 1e-6)[..., None]
    seen = oklab(np.clip(colour + (colour - near) * SHARPER, 0, 1))
    seen = np.stack([(seen[..., 0] - 0.55) * CONTRAST + 0.55 + LIGHTER, seen[..., 1] * VIVID, seen[..., 2] * VIVID], -1)
    apart = ((seen[:, :, None] - oklab(np.array(PALETTE)[INDICES] / 255)) ** 2 * (1, 4, 4)).sum(-1)
    return np.where(cover < 0.5, 0, INDICES[apart.argmin(-1)]).astype(np.uint8)


if __name__ == "__main__":
    given = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    with tempfile.TemporaryDirectory() as folder:
        out = Path(given[0]).resolve() if given else Path(folder) / "cat.png"
        if not out.exists():
            build(SCALE)
            render(out, SAMPLES)
        write_png(ROOT / "assets/images/cat.png", *VIEW[:2], [bytes(row) for row in sprite(out)], PALETTE)
