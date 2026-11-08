"""Build the ship atlas used by assets/js/ships.js.

Takes OpenGFX's sprites (sprites/base/base-3668-ships.pnml) for the temperate
oil tanker, cargo ship and passenger ferry OpenTTD sells in 1985
(src/table/engines.h) and recolours them into the company colour. Each atlas
row is one ship; its eight columns are the views for Direction N, NE, E, SE,
S, SW, W, NW, as Ship::GetImage() picks them: _ship_sprites[image_index] +
direction.

Writes <out_dir>/ships.png and prints the sprite table for ships.js.

Usage: python3 -I tools/build_opengfx_ships.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_town import Pnml  # noqa: E402

# _ship_sprites[image_index] of the ShipVehicleInfo entries.
SHIPS = [
    (0x0E55, "MPS Oil Tanker"),
    (0x0E5D, "Yate Cargo Ship"),
    (0x0E65, "MPS Passenger Ferry"),
]
# The site's company colour (see css/main.css).
COLOUR = "green"
CELL_W, CELL_H = 96, 56


def main(src, out):
    pnml = Pnml(src)
    remap = COMPANY_COLOURS[COLOUR]
    rows_out = [bytearray(8 * CELL_W) for _ in range(len(SHIPS) * CELL_H)]
    palette, table, images = None, [], {}
    for row, (first, name) in enumerate(SHIPS):
        views = []
        for d in range(8):
            path, x, y, w, h, xo, yo = pnml.sprite(first + d)
            assert w <= CELL_W and h <= CELL_H, (name, d, w, h)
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
                    rows_out[row * CELL_H + j][d * CELL_W + i] = v
            views.append([w, h, xo, yo])
        table.append(views)
    assert_drawable(rows_out, palette)
    out.mkdir(parents=True, exist_ok=True)
    write_rgba_png(out / "ships.png", 8 * CELL_W, len(rows_out), rows_out, palette)
    print("SHIP_VIEWS =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
