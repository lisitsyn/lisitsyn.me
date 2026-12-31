"""Draw the toolbar's zoom in and zoom out icons.

OpenTTD's own are SPR_IMG_ZOOMIN and SPR_IMG_ZOOMOUT; these are drawn here, a
magnifying glass with a plus or a minus, like the page's other toolbar icons
(tools/build_opengfx_toolbar.py): 40x40, a black outline, shaded from the top
left and speckled between shades.

Writes <out_dir>/zoomin.png and <out_dir>/zoomout.png.

Usage: python3 -I tools/build_zoom_icons.py assets/images/opengfx
"""
import math
import struct
import sys
import zlib
from pathlib import Path

SIZE = 40
CENTRE, RIM, GLASS = (16, 16), 14.0, 10.5
HANDLE_FROM, HANDLE_TO, HANDLE_HALF = (25.5, 25.5), (35, 35), 3.2
OUTLINE = (16, 16, 16)
METAL = [(98, 101, 98), (131, 133, 131), (168, 168, 168), (200, 200, 200), (236, 236, 236)]
LENS = [(20, 92, 180), (36, 116, 204), (60, 140, 224), (96, 168, 236), (140, 196, 244)]
WOOD = [(108, 60, 12), (140, 84, 16), (176, 112, 24), (212, 148, 40), (244, 184, 60)]
SIGN = (252, 252, 252)
# How far the shades mix, by the pixel's place in a 2x2 pattern.
BAYER = [[-0.25, 0.25], [0.5, 0.0]]


def shade(ramp, light, x, y):
    k = light * (len(ramp) - 1) + BAYER[y % 2][x % 2] * 0.8
    return ramp[min(max(round(k), 0), len(ramp) - 1)]


def handle(px, py):
    """How far (px, py) is along the handle, 0 to 1, and off its middle."""
    (ax, ay), (bx, by) = HANDLE_FROM, HANDLE_TO
    dx, dy = bx - ax, by - ay
    length = math.hypot(dx, dy)
    along = ((px - ax) * dx + (py - ay) * dy) / length
    return along / length, ((px - ax) * dy - (py - ay) * dx) / length


def sign(x, y, plus):
    dx, dy = abs(x + 0.5 - CENTRE[0]), abs(y + 0.5 - CENTRE[1])
    return (dx < 6 and dy < 2) or (plus and dx < 2 and dy < 6)


def body(x, y, plus):
    px, py = x + 0.5, y + 0.5
    far = math.hypot(px - CENTRE[0], py - CENTRE[1])
    # Lit from the top left.
    light = 0.5 - ((px - CENTRE[0]) + (py - CENTRE[1])) / (2.6 * RIM)
    if far < GLASS - 1:
        if sign(x, y, plus):
            return SIGN
        around = any(sign(x + i, y + j, plus) for i in (-1, 0, 1) for j in (-1, 0, 1))
        return OUTLINE if around else shade(LENS, light, x, y)
    if far < GLASS:
        return OUTLINE
    if far < RIM:
        return shade(METAL, light, x, y)
    along, off = handle(px, py)
    if 0 <= along <= 1 and abs(off) < HANDLE_HALF:
        return shade(WOOD, 0.5 + off / (2 * HANDLE_HALF), x, y)
    return None


def draw(plus):
    inside = [[body(x, y, plus) for x in range(SIZE)] for y in range(SIZE)]
    rows = []
    for y in range(SIZE):
        row = b""
        for x in range(SIZE):
            colour = inside[y][x]
            if colour is None:
                near = [(x + i, y + j) for i, j in ((1, 0), (-1, 0), (0, 1), (0, -1))]
                if any(0 <= a < SIZE and 0 <= b < SIZE and inside[b][a] for a, b in near):
                    colour = OUTLINE
            row += bytes(colour) + b"\xff" if colour else b"\x00\x00\x00\x00"
        rows.append(b"\x00" + row)
    return b"".join(rows)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def main(out):
    for name, plus in (("zoomin.png", True), ("zoomout.png", False)):
        head = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)
        (out / name).write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(draw(plus), 9)) + chunk(b"IEND", b""))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
