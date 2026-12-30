"""Build the power station atlas used by assets/js/world/power.js.

Takes OpenGFX's sprites for the finished tiles of OpenTTD's temperate
Power Station (industry tiles 7 to 10 in src/table/industry_land.h
_industry_draw_tile_data, last construction stage): their bare ground
SPR 0xf54 and the buildings on them, 0x7ff (the cooling tower), 0x802
(the boiler house and its chimney), 0x805 (the generators) and 0x806
(the transformers). They are drawn in the palette as they are, with no
company colour.

Writes <out_dir>/power.png, one sprite after another in a row, and
prints the sprite table for power.js.

Usage: python3 -I tools/build_opengfx_power.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, write_png  # noqa: E402
from build_opengfx_sprites import Sprites, blit  # noqa: E402

IDS = [0xF54, 0x7FF, 0x802, 0x805, 0x806]
GAP = 2


def main(src, out):
    sprites = Sprites(src)
    got = [sprites.get(sid) for sid in IDS]
    width = sum(g[3] + GAP for g in got)
    height = max(g[4] for g in got)
    rows = [bytearray(width) for _ in range(height)]
    table, sx = {}, 0
    for sid, (img, x, y, w, h, xo, yo) in zip(IDS, got):
        blit(rows, img, x, y, w, h, sx, 0, None)
        table[sid] = [sx, w, h, xo, yo]
        sx += w + GAP
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "power.png", width, height, rows, sprites.palette)
    print("POWER_SPRITES =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
