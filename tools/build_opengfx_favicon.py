"""Build the favicons linked from index.html.

Takes OpenGFX's sprite (sprites/base/base-3092-road-vehicles.pnml) of the
MPS Regal Bus heading south-west, one of the buses on the map
(tools/build_opengfx_trucks.py), recolours it into the company colour and
centres it in square icons at the largest whole-pixel scale that fits.

Writes <out_dir>/favicon-32.png and <out_dir>/favicon-64.png.

Usage: python3 -I tools/build_opengfx_favicon.py <opengfx_dir> <out_dir>
"""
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
SIZES = [32, 64]


def main(src, out):
    path, x, y, w, h, _, _ = Pnml(src).sprite(SPRITE)
    _, _, img, palette = read_png(path)
    remap = COMPANY_COLOURS[COLOUR]
    out.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        scale = min(size // w, size // h)
        assert scale >= 1, (size, w, h)
        ox, oy = (size - w * scale) // 2, (size - h * scale) // 2
        rows = [bytearray(size) for _ in range(size)]
        for j in range(h * scale):
            for i in range(w * scale):
                v = img[y + j // scale][x + i // scale]
                if 0xC6 <= v <= 0xCD:
                    v = remap[v - 0xC6]
                rows[oy + j][ox + i] = v
        assert_drawable(rows, palette)
        write_rgba_png(out / f"favicon-{size}.png", size, size, rows, palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
