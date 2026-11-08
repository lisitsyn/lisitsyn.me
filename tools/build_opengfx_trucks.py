"""Build the truck and bus atlas used by assets/js/trucks.js.

Takes OpenGFX's sprites (sprites/base/base-3092-road-vehicles.pnml) for the
temperate mail and goods trucks and the buses OpenTTD sells in 1985
(src/table/engines.h) and recolours them into the company colour. Each atlas
row is one vehicle, trucks first, then buses; its eight columns are the views
for Direction N, NE, E, SE, S, SW, W, NW, as RoadVehicle::GetImage() picks
them: _roadveh_images[image_index] + direction.

Writes <out_dir>/trucks.png and prints the sprite table for trucks.js.

Usage: python3 -I tools/build_opengfx_trucks.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_town import Pnml  # noqa: E402

# _roadveh_images[image_index] of the RoadVehicleInfo entries.
TRUCKS = [
    (0xCE4, "MPS Mail Truck"),
    (0xC24, "Reynard Mail Truck"),
    (0xCFC, "Balogh Goods Truck"),
    (0xC3C, "Craighead Goods Truck"),
    (0xCD4, "MPS Regal Bus"),
    (0xC14, "Hereford Leopard Bus"),
]
# The site's company colour (see css/main.css).
COLOUR = "green"
CELL_W, CELL_H = 32, 32


def main(src, out):
    pnml = Pnml(src)
    remap = COMPANY_COLOURS[COLOUR]
    rows_out = [bytearray(8 * CELL_W) for _ in range(len(TRUCKS) * CELL_H)]
    palette, table, images = None, [], {}
    for row, (first, name) in enumerate(TRUCKS):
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
    write_rgba_png(out / "trucks.png", 8 * CELL_W, len(rows_out), rows_out, palette)
    print("TRUCK_VIEWS =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
