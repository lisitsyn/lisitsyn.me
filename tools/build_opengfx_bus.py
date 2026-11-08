"""Extract the company colour scheme bus from OpenGFX.

OpenTTD's company window draws SPR_VEH_BUS_SW_VIEW (3097) in the company
palette next to "Colour Scheme:" (CompanyWindow in src/company_gui.cpp). In
OpenGFX that sprite is the sixth view of spr3092 in
sprites/base/base-3092-road-vehicles.pnml.

Usage: python3 -I tools/build_opengfx_bus.py <opengfx_dir> <out.png> <company_colour>
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402

# spr3097: [x, y, w, h] in vehiclesroad01.png.
BUS_SPRITE = ("sprites/png/roadvehicles/vehiclesroad01.png", 226, 8, 20, 16)


def main(src, out, company_colour):
    path, x, y, w, h = BUS_SPRITE
    _, _, rows, palette = read_png(src / path)
    remap = COMPANY_COLOURS[company_colour]
    canvas = []
    for j in range(h):
        line = bytearray(rows[y + j][x:x + w])
        for i, v in enumerate(line):
            if 0xC6 <= v <= 0xCD:
                line[i] = remap[v - 0xC6]
        canvas.append(line)
    assert_drawable(canvas, palette)
    write_rgba_png(out, w, h, canvas, palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
