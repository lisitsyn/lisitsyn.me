"""Build the favicons linked from index.html from the manager's portrait.

Crops assets/images/manager.png (tools/build_manager_portrait.py) to the
whole head, from over the hair to the collar, and scales it to each size, each pixel the average
of what it covers:

- assets/images/favicon-<size>.png, in multiples of 48 px as Google Search
  wants, plus 32 px for browser tabs;
- favicon.ico with the 32 and 48 px icons, for clients that ask for it
  without reading the page;
- apple-touch-icon.png, 180 px; iOS rounds its corners.

Usage: python3 -I tools/build_favicon.py <site_root>
"""
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_manager_portrait import read_rgb_png  # noqa: E402
from build_opengfx_atlas import png_chunk  # noqa: E402

# The square of the portrait to show: its left, top and side, below the
# frame's corners. It is wider than the portrait inside its frame, whose
# columns are FIRST to LAST.
LEFT, TOP, SIDE = -4, 5, 100
FIRST, LAST = 2, 89
# The shoulders meet the frame from this row down, SHOULDER_DROP rows lower
# for each column out.
SHOULDERS, SHOULDER_DROP = 97, 0.4
SIZES = [32, 48, 96, 192]
ICO_SIZES = [32, 48]
TOUCH_SIZE = 180


def pixel(pixels, x, y):
    """The portrait's colour at column x, row y; beside it, the background
    mirrored and the shoulders carried on down."""
    out = max(FIRST - x, x - LAST, 0)
    if not out:
        return pixels[y][x]
    edge, inward = (FIRST, 1) if x < FIRST else (LAST, -1)
    if y >= SHOULDERS:
        return pixels[max(SHOULDERS, round(y - out * SHOULDER_DROP))][edge]
    return pixels[y][edge + inward * out]


def spans(size):
    """Per pixel of a size px icon, the portrait's pixels along one axis it
    covers, as (offset, how much of it)."""
    out = []
    for i in range(size):
        lo, hi = i * SIDE / size, (i + 1) * SIDE / size
        out.append([(k, min(hi, k + 1) - max(lo, k)) for k in range(int(lo), SIDE) if min(hi, k + 1) - max(lo, k) > 1e-9])
    return out


def icon(pixels, size):
    """The head as a size x size PNG, RGBA as icons inside favicon.ico must
    be."""
    cover, area = spans(size), (SIDE / size) ** 2
    raw = bytearray()
    for rows in cover:
        raw.append(0)
        for cols in cover:
            for c in range(3):
                total = sum(pixel(pixels, LEFT + x, TOP + y)[c] * h * w for y, h in rows for x, w in cols)
                raw.append(min(255, round(total / area)))
            raw.append(255)
    return (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + png_chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + png_chunk(b"IEND", b"")
    )


def write_ico(path, pngs):
    """An .ico holding PNG images, as Windows Vista and every browser read."""
    header = struct.pack("<HHH", 0, 1, len(pngs))
    offset = len(header) + 16 * len(pngs)
    entries, blobs = b"", b""
    for size, data in pngs:
        entries += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset + len(blobs))
        blobs += data
    path.write_bytes(header + entries + blobs)


def main(root):
    _, _, pixels = read_rgb_png(root / "assets/images/manager.png")
    for size in SIZES:
        (root / f"assets/images/favicon-{size}.png").write_bytes(icon(pixels, size))
    write_ico(root / "favicon.ico", [(s, icon(pixels, s)) for s in ICO_SIZES])
    (root / "apple-touch-icon.png").write_bytes(icon(pixels, TOUCH_SIZE))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
