"""Build the OpenGFX terrain atlas used by assets/js/world/world.js.

Reads 8-bit palettized OpenGFX PNGs (https://github.com/OpenTTD/OpenGFX) and
writes one palette PNG atlas: a row per ground type, a 64x48 cell per sprite, palette
index 0 transparent as in OpenTTD. Sprite heights and offsets are hardcoded in
map.js.

Usage: python3 -I tools/build_opengfx_atlas.py <opengfx_dir> assets/images/opengfx
"""
import struct
import sys
import zlib
from pathlib import Path

# Columns of tmpl_groundtiles (sprites/templates/sprite_templates.pnml), indexed
# by OpenTTD's SlopeToSpriteOffset(): x, height, yoffs.
GROUND = [
    (0, 31, 0), (80, 31, 0), (160, 23, 0), (240, 23, 0),
    (320, 31, 0), (398, 31, 0), (478, 23, 0), (558, 23, 0),
    (638, 39, -8), (718, 39, -8), (798, 31, -8), (878, 31, -8),
    (958, 39, -8), (1038, 39, -8), (1118, 31, -8), (1196, 47, -16),
    (1276, 15, 0), (1356, 31, -8), (1436, 31, -8),
]
# tmpl_additional_rough: four extra flat rough variants (sprites 4019-4022).
ROUGH_EXTRA = [(1510 + dx, 31, 0) for dx in (0, 80, 160, 240)]

CELL_W, CELL_H = 64, 48

# OpenTTD _palette entries 1-9.
OTTD_GREYS = [(16, 16, 16), (32, 32, 32), (48, 48, 48), (65, 64, 65), (82, 80, 82),
              (98, 101, 98), (115, 117, 115), (131, 133, 131), (148, 149, 148)]

ROWS = [
    ("grass", "sprites/png/terrain/grass-temperate.gimp.png", GROUND),
    ("rough", "sprites/png/terrain/rough-temperate.png", GROUND + ROUGH_EXTRA),
    ("rocks", "sprites/png/terrain/rocks-temperate.png", GROUND),
    # Column 0 is flat sea (4061); the rest are shore sprites laid out by slope.
    ("shore", "sprites/png/terrain/waterfeatures/seashore_temperate.gimp.png", GROUND),
]


def read_png(path):
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", path
    pos, idat, palette = 8, b"", None
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + length]
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert (depth, ctype, interlace) == (8, 3, 0), (path, depth, ctype, interlace)
        elif kind == b"PLTE":
            palette = [tuple(body[i:i + 3]) for i in range(0, len(body), 3)]
            # OpenGFX PNGs leave the Windows-reserved slots 1-9 as magenta
            # placeholders; OpenTTD's palette (src/table/palettes.h) has greys there.
            palette[1:10] = OTTD_GREYS
        elif kind == b"IDAT":
            idat += body
        pos += 12 + length
    raw = zlib.decompress(idat)
    rows, prev = [], bytearray(w)
    for y in range(h):
        f = raw[y * (w + 1)]
        line = bytearray(raw[y * (w + 1) + 1:(y + 1) * (w + 1)])
        for x in range(w):
            a = line[x - 1] if x else 0
            b = prev[x]
            c = prev[x - 1] if x else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                line[x] = (line[x] + pr) & 255
        rows.append(line)
        prev = line
    return w, h, rows, palette


def assert_drawable(rows, palette):
    """Check that every pixel has a real colour.

    OpenGFX sprites built without NML's ANIM flag get palette-animated colours
    replaced by the nearest static colour; the PNG palette entry already holds
    that colour (e.g. 245 is grey #949494), so those indices are used as is.
    The unused slots are magenta placeholders and must not appear.
    """
    used = {v for line in rows for v in line} - {0}
    bad = [v for v in used if palette[v][1] == 0 and palette[v][0] == palette[v][2] and palette[v][0] >= 240]
    assert not bad, f"placeholder palette indices {sorted(bad)}"


def png_chunk(kind, body):
    return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))


def write_png(path, w, h, rows, palette):
    """An 8-bit palette PNG of the rows, index 0 transparent: the same
    pixels as write_rgba_png() at about 70% of the size."""
    raw = b"".join(b"\x00" + bytes(r) for r in rows)
    # Only up to the highest index used, which keeps small icons small.
    plte = b"".join(bytes(palette[i]) for i in range(max(max(r, default=0) for r in rows) + 1))
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0))
        + png_chunk(b"PLTE", plte)
        + png_chunk(b"tRNS", b"\x00")
        + png_chunk(b"IDAT", zlib.compress(raw, 9))
        + png_chunk(b"IEND", b"")
    )


def write_rgba_png(path, w, h, rows, palette):
    """An RGBA PNG of the rows, index 0 transparent, for where a palette
    PNG will not do: icons inside favicon.ico must be 32-bit, and on tiny
    icons using high palette indices the palette costs more than it saves."""
    lut = [bytes(palette[i]) + (b"\x00" if i == 0 else b"\xff") for i in range(256)]
    lut[0] = b"\x00\x00\x00\x00"
    raw = b"".join(b"\x00" + b"".join(lut[v] for v in r) for r in rows)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
        + png_chunk(b"IDAT", zlib.compress(raw, 9))
        + png_chunk(b"IEND", b"")
    )


def main(src, out):
    cols = max(len(r[2]) for r in ROWS)
    atlas = [bytearray(cols * CELL_W) for _ in range(len(ROWS) * CELL_H)]
    palette = None
    for row, (name, rel, sprites) in enumerate(ROWS):
        _, _, img, pal = read_png(src / rel)
        if palette is None:
            palette = pal
        assert pal == palette, f"{rel} uses a different palette"
        for col, (sx, sh, _) in enumerate(sprites):
            for y in range(sh):
                # Sprites start at y=1 in the source strips (tmpl_*(1, 1)).
                src_line = img[1 + y]
                dst = atlas[row * CELL_H + y]
                dst[col * CELL_W:(col + 1) * CELL_W] = src_line[1 + sx:1 + sx + CELL_W]
    assert_drawable(atlas, palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "terrain.png", cols * CELL_W, len(ROWS) * CELL_H, atlas, palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
