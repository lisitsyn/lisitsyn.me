"""Build the favicons linked from index.html.

Takes OpenGFX's sprite (sprites/base/base-3092-road-vehicles.pnml) of the
MPS Regal Bus heading south-west, one of the buses on the map
(tools/build_opengfx_trucks.py), recolours it into the company colour and
centres it at the largest whole-pixel scale that fits:

- assets/images/opengfx/favicon-<size>.png, transparent, in multiples of
  48 px as Google Search wants, plus 32 px for browser tabs;
- favicon.ico with the 32 and 48 px icons, for clients that ask for it
  without reading the page;
- apple-touch-icon.png, 180 px on the sea colour with a margin, as iOS
  fills transparency with black.

Usage: python3 -I tools/build_opengfx_favicon.py <opengfx_dir> <site_root>
"""
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_town import Pnml  # noqa: E402

# _roadveh_images[image_index] of the MPS Regal Bus + DIR_SW.
SPRITE = 0xCD4 + 5
# The site's company colour (see css/main.css).
COLOUR = "green"
SIZES = [32, 48, 96, 192]
ICO_SIZES = [32, 48]
TOUCH_SIZE, TOUCH_FILL = 180, 0.8
# The most common colour of OpenGFX's flat sea sprite.
SEA = (0x2C, 0x50, 0x7C)


def render(sprite, size, fill=1.0, background=0):
    """The sprite centred in a size x size palette image."""
    img, x, y, w, h, remap = sprite
    scale = min(int(size * fill) // w, int(size * fill) // h)
    assert scale >= 1, (size, w, h)
    ox, oy = (size - w * scale) // 2, (size - h * scale) // 2
    rows = [bytearray([background]) * size for _ in range(size)]
    for j in range(h * scale):
        for i in range(w * scale):
            v = img[y + j // scale][x + i // scale]
            if v == 0:
                continue
            if 0xC6 <= v <= 0xCD:
                v = remap[v - 0xC6]
            rows[oy + j][ox + i] = v
    return rows


def write_ico(path, pngs):
    """An .ico holding PNG images, as Windows Vista and every browser read."""
    header = struct.pack("<HHH", 0, 1, len(pngs))
    offset = len(header) + 16 * len(pngs)
    entries, blobs = b"", b""
    for size, data in pngs:
        entries += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset + len(blobs))
        blobs += data
    path.write_bytes(header + entries + blobs)


def main(src, root):
    path, x, y, w, h, _, _ = Pnml(src).sprite(SPRITE)
    _, _, img, palette = read_png(path)
    sprite = (img, x, y, w, h, COMPANY_COLOURS[COLOUR])
    out = root / "assets/images/opengfx"
    out.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        rows = render(sprite, size)
        assert_drawable(rows, palette)
        write_rgba_png(out / f"favicon-{size}.png", size, size, rows, palette)
    write_ico(root / "favicon.ico", [(s, (out / f"favicon-{s}.png").read_bytes()) for s in ICO_SIZES])
    sea = palette.index(SEA)
    write_rgba_png(root / "apple-touch-icon.png", TOUCH_SIZE, TOUCH_SIZE, render(sprite, TOUCH_SIZE, TOUCH_FILL, sea), palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
