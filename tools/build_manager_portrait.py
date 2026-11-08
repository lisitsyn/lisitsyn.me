"""Turn a portrait into an OpenTTD-sized company manager face.

Crops the image to the face sprite's 92x119 proportions, box-downscales it, maps
every pixel to the nearest colour of the OpenTTD/TTD DOS palette and swaps the
flat background for OpenGFX's face gradient in the company colour, so the
result looks like the faces drawn by DrawCompanyManagerFace(). Unlike OpenTTD,
the gradient's gold frame is recoloured to the company colour too.

The input is an 8-bit RGB or RGBA PNG with a flat background touching the top
and side edges, e.g. a pixel-art redraw of a photo.

Usage: python3 -I tools/build_manager_portrait.py <opengfx_dir> <in.png> <out.png> <company_colour>
"""
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import read_png, write_rgba_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS, FACE_H, FACE_W, SPR_GRADIENT, load_sprite_defs  # noqa: E402

# Keep the gradient sprite's frame: draw the portrait inside this border.
BORDER = 2
# The frame is gold in OpenGFX; recolour its shades to the company colour ramp
# (palette index -> position in the ramp) so it matches the window.
FRAME_SHADES = {0x41: 4, 0x42: 5, 0x32: 6, 0x33: 7}
# Background pixels differ from the corner colour by less than this (RGB distance).
BACKGROUND_TOLERANCE = 60
# Palette indices the portrait may use: the regular DOS palette colours, without
# the Windows-reserved slots (1-9), animated colours (227-254) and 255.
USABLE_INDICES = range(10, 227)


def read_rgb_png(path):
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", path
    pos, idat = 8, b""
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + length]
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert depth == 8 and ctype in (2, 6) and interlace == 0, (path, depth, ctype, interlace)
        elif kind == b"IDAT":
            idat += body
        pos += 12 + length
    bpp = 3 if ctype == 2 else 4
    stride = w * bpp
    raw = zlib.decompress(idat)
    prev = bytearray(stride)
    pixels = []
    for y in range(h):
        f = raw[y * (stride + 1)]
        line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        if f == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 255
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif f == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + (a + prev[i]) // 2) & 255
        elif f == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else (b if pb <= pc else c))) & 255
        pixels.append([tuple(line[x * bpp:x * bpp + 3]) for x in range(w)])
        prev = line
    return w, h, pixels


def downscale(w, h, pixels, out_w, out_h):
    """Crop to the target aspect ratio (keeping the top, where the head is) and box-average."""
    if w * out_h > h * out_w:
        crop_w, crop_h = h * out_w // out_h, h
    else:
        crop_w, crop_h = w, w * out_h // out_w
    x0 = (w - crop_w) // 2
    result = []
    for oy in range(out_h):
        ya, yb = oy * crop_h // out_h, (oy + 1) * crop_h // out_h
        row = []
        for ox in range(out_w):
            xa, xb = x0 + ox * crop_w // out_w, x0 + (ox + 1) * crop_w // out_w
            n = (yb - ya) * (xb - xa)
            sums = [0, 0, 0]
            for y in range(ya, yb):
                line = pixels[y]
                for x in range(xa, xb):
                    r, g, b = line[x]
                    sums[0] += r
                    sums[1] += g
                    sums[2] += b
            row.append(tuple(s // n for s in sums))
        result.append(row)
    return result


def background_mask(img):
    """Flood-fill from the top and side edges over pixels close to the top-left colour."""
    h, w = len(img), len(img[0])
    ref = img[0][0]

    def close(c):
        return sum((a - b) ** 2 for a, b in zip(c, ref)) < BACKGROUND_TOLERANCE ** 2

    mask = [[False] * w for _ in range(h)]
    stack = [(x, 0) for x in range(w)] + [(0, y) for y in range(h)] + [(w - 1, y) for y in range(h)]
    while stack:
        x, y = stack.pop()
        if not (0 <= x < w and 0 <= y < h) or mask[y][x] or not close(img[y][x]):
            continue
        mask[y][x] = True
        stack += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    return mask


def main(src, inp, out, company_colour):
    path, gx, gy = load_sprite_defs(src)[SPR_GRADIENT]
    _, _, rows, palette = read_png(path)
    remap = COMPANY_COLOURS[company_colour]
    canvas = []
    for j in range(FACE_H):
        line = bytearray(rows[gy + j][gx:gx + FACE_W])
        for i, v in enumerate(line):
            if 0xC6 <= v <= 0xCD:
                line[i] = remap[v - 0xC6]
            elif v in FRAME_SHADES:
                line[i] = remap[FRAME_SHADES[v]]
        canvas.append(line)

    w, h, pixels = read_rgb_png(inp)
    inner_w, inner_h = FACE_W - 2 * BORDER, FACE_H - 2 * BORDER
    img = downscale(w, h, pixels, inner_w, inner_h)
    mask = background_mask(img)

    cache = {}

    def nearest(c):
        if c not in cache:
            cache[c] = min(USABLE_INDICES, key=lambda i: sum((a - b) ** 2 for a, b in zip(palette[i], c)))
        return cache[c]

    for y in range(inner_h):
        for x in range(inner_w):
            if not mask[y][x]:
                canvas[BORDER + y][BORDER + x] = nearest(img[y][x])
    write_rgba_png(out, FACE_W, FACE_H, canvas, palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
