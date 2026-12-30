"""Build the oil refinery atlas used by assets/js/world/refineries.js.

Takes OpenGFX's sprites for the finished tiles of OpenTTD's temperate Oil
Refinery (industry tiles 18 to 23 in src/table/industry_land.h
_industry_draw_tile_data, last construction stage): their concrete ground
SPR 0x58c and the buildings on it, 0x820 (a storage tank), 0x823 (a tall
tank), 0x826 (the distillation column and its flare), 0x829 and 0x82c
(the plant and its pipes) and 0x82f (the office). All but the office are
drawn with PALETTE_MODIFIER_COLOUR, in the industry's random colour, so
each is recoloured into every colour in COLOURS, a row each. The column's
flame, in the palette entries OpenTTD animates (FLAME), is cut out of it
into a cell of its own after the others, for render/flares.js to animate.

Writes <out_dir>/refinery.png and prints the sprite table for
refineries.js.

Usage: python3 -I tools/build_opengfx_refinery.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, write_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_sprites import Sprites, blit  # noqa: E402

IDS = [0x58C, 0x820, 0x823, 0x826, 0x829, 0x82C, 0x82F]
COLOURS = ["dark_blue", "red", "dark_green"]
GAP = 2
# The column, its flame's colours, and how many rows down the flame reaches.
COLUMN, FLAME, FLAME_H = 0x826, range(232, 239), 25


def main(src, out):
    sprites = Sprites(src)
    got = [sprites.get(sid) for sid in IDS]
    width = sum(g[3] + GAP for g in got)
    column_w = got[IDS.index(COLUMN)][3]
    cell_h = max(g[4] for g in got) + GAP
    rows = [bytearray(width + column_w) for _ in range(cell_h * len(COLOURS))]
    table = {}
    for c, colour in enumerate(COLOURS):
        sx = 0
        for sid, (img, x, y, w, h, xo, yo) in zip(IDS, got):
            blit(rows, img, x, y, w, h, sx, c * cell_h, COMPANY_COLOURS[colour])
            if sid == COLUMN:
                for j in range(FLAME_H):
                    for i in range(w):
                        if rows[c * cell_h + j][sx + i] in FLAME:
                            if c == 0:
                                rows[j][width + i] = rows[j][sx + i]
                            rows[c * cell_h + j][sx + i] = 0
            table[sid] = [sx, w, h, xo, yo]
            sx += w + GAP
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "refinery.png", width + column_w, len(rows), rows, sprites.palette)
    print("REFINERY_SPRITES =", json.dumps(table, separators=(",", ":")))
    print("flame at", [width, 0, column_w, FLAME_H])
    print("CELL_H =", cell_h, "COLOURS =", len(COLOURS))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
