"""Build the helicopter atlas used by assets/js/helicopter.js.

Takes OpenGFX's sprites (sprites/base/base-3741-aircraft.pnml) for the
Tricario Helicopter, the helicopter OpenTTD sells in 1985 (src/table/engines.h,
_aircraft_sprite[9] in src/aircraft_cmd.cpp), recoloured into the company
colour, and its rotor (SPR_ROTOR_STOPPED and the three moving frames).
Row 0 holds the views for Direction N, NE, E, SE, S, SW, W, NW; row 1 the
rotor frames.

Writes <out_dir>/helicopter.png and prints the sprite table for helicopter.js.

Usage: python3 -I tools/build_opengfx_helicopter.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_town import Pnml  # noqa: E402

HELICOPTER = 0x0EE5
SPR_ROTOR_STOPPED = 3901
ROWS = [[HELICOPTER + d for d in range(8)], [SPR_ROTOR_STOPPED + f for f in range(4)]]
# The site's company colour (see css/main.css).
COLOUR = "green"
CELL_W, CELL_H = 40, 32


def main(src, out):
    pnml = Pnml(src)
    remap = COMPANY_COLOURS[COLOUR]
    rows_out = [bytearray(8 * CELL_W) for _ in range(len(ROWS) * CELL_H)]
    palette, table, images = None, [], {}
    for row, ids in enumerate(ROWS):
        views = []
        for col, sid in enumerate(ids):
            path, x, y, w, h, xo, yo = pnml.sprite(sid)
            assert w <= CELL_W and h <= CELL_H, (sid, w, h)
            if path not in images:
                images[path] = read_png(path)
            _, _, img, pal = images[path]
            palette = palette or pal
            assert pal == palette, path
            for j in range(h):
                for i in range(w):
                    v = img[y + j][x + i]
                    if 0xC6 <= v <= 0xCD:
                        v = remap[v - 0xC6]
                    rows_out[row * CELL_H + j][col * CELL_W + i] = v
            views.append([w, h, xo, yo])
        table.append(views)
    assert_drawable(rows_out, palette)
    out.mkdir(parents=True, exist_ok=True)
    write_rgba_png(out / "helicopter.png", 8 * CELL_W, len(rows_out), rows_out, palette)
    print("HELICOPTER_VIEWS =", json.dumps(table[0], separators=(",", ":")))
    print("ROTOR_VIEWS =", json.dumps(table[1], separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
