"""Build the factory atlas used by assets/js/world/factories.js.

Takes OpenGFX's sprites for the finished tiles of OpenTTD's temperate
Factory (industry tiles 39 to 42 in src/table/industry_land.h
_industry_draw_tile_data, last construction stage): the yard grounds
SPR 0x862 to 0x865 and the buildings 0x866 to 0x868 on the first three.
Both are drawn with PALETTE_MODIFIER_COLOUR, in the industry's random
colour, so each is recoloured into every colour in COLOURS, a row each.

Writes <out_dir>/factory.png and prints the sprite table for factories.js.

Usage: python3 -I tools/build_opengfx_factory.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, write_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_sprites import Sprites, blit  # noqa: E402

IDS = list(range(0x862, 0x869))
COLOURS = ["red", "blue", "yellow", "cream"]
CELL_W, CELL_H = 66, 90


def main(src, out):
    sprites = Sprites(src)
    width, height = len(IDS) * CELL_W, len(COLOURS) * CELL_H
    rows = [bytearray(width) for _ in range(height)]
    table = {}
    for c, colour in enumerate(COLOURS):
        for k, sid in enumerate(IDS):
            img, x, y, w, h, xo, yo = sprites.get(sid)
            assert w <= CELL_W and h <= CELL_H, (sid, w, h)
            sx, sy = k * CELL_W, c * CELL_H
            blit(rows, img, x, y, w, h, sx, sy, COMPANY_COLOURS[colour])
            if c == 0:
                table[sid] = [sx, w, h, xo, yo]
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "factory.png", width, height, rows, sprites.palette)
    print("FACTORY_SPRITES =", json.dumps(table, separators=(",", ":")))
    print("CELL_H =", CELL_H, "COLOURS =", len(COLOURS))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
