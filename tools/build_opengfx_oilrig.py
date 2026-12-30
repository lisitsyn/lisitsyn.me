"""Build the oil rig atlas used by assets/js/world/oilrigs.js.

Takes OpenGFX's sprites for the finished tiles of OpenTTD's temperate Oil
Rig (industry tiles 24 to 28 in src/table/industry_land.h
_industry_draw_tile_data, last construction stage): SPR 0x830 to 0x832,
on tiles 26 to 28. The other three tiles are bare sea (0x833, on tile 25,
is empty). They are drawn in the palette as they are, with no company
colour, but for the windows of the living quarters: the dark pixels of
its two walls (QUARTERS) become window glass, so they light up at night
as the other buildings' do (citylights.js); and for the splash drawn round
the legs' feet (SPLASH), left out, as the sea makes its own foam there
(legFoam() in shaders/sea.js).

Writes <out_dir>/oilrig.png, one sprite after another in a row, and
prints the sprite table for oilrigs.js.

Usage: python3 -I tools/build_opengfx_oilrig.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, write_png  # noqa: E402
from build_opengfx_sprites import Sprites, blit  # noqa: E402

IDS = [0x830, 0x831, 0x832]
# Where each sprite's tile is on the rig (_tile_table_oil_rig_0).
TILES = {0x830: (1, 0), 0x831: (1, 1), 0x832: (1, 2)}
GAP = 2
# The living quarters' walls, in pixels from the rig's north corner: from
# column u0 to u1, the rows between two lines, each given at u0 and u1.
QUARTERS = [(-27, -3, (-5, 7), (7, 19)), (0, 8, (4, 0), (20, 15))]
# Darker than this, a wall's pixel is a window; glass is palette entries 128 on.
WINDOW_DARK, GLASS = 105, (128, 129, 130)
# The splash's blue and white palette entries, which nothing else on the rig has.
SPLASH = (223, 224, 225, 226)


def is_wall(u, v):
    for u0, u1, top, bottom in QUARTERS:
        if u0 <= u <= u1:
            k = (u - u0) / (u1 - u0)
            return top[0] + k * (top[1] - top[0]) <= v <= bottom[0] + k * (bottom[1] - bottom[0])
    return False


def main(src, out):
    sprites = Sprites(src)
    got = [sprites.get(sid) for sid in IDS]
    palette = sprites.palette
    width = sum(g[3] + GAP for g in got)
    height = max(g[4] for g in got)
    rows = [bytearray(width) for _ in range(height)]
    table, sx = {}, 0
    for sid, (img, x, y, w, h, xo, yo) in zip(IDS, got):
        blit(rows, img, x, y, w, h, sx, 0, None)
        tx, ty = TILES[sid]
        left, top = (ty - tx) * 32 + xo, (tx + ty) * 16 + yo
        for j in range(h):
            for i in range(w):
                v = rows[j][sx + i]
                if v in SPLASH:
                    rows[j][sx + i] = 0
                    continue
                light = sum(palette[v]) / 3
                if v and light < WINDOW_DARK and is_wall(left + i, top + j):
                    rows[j][sx + i] = GLASS[min(int(light / WINDOW_DARK * len(GLASS)), len(GLASS) - 1)]
        table[sid] = [sx, w, h, xo, yo]
        sx += w + GAP
    assert_drawable(rows, palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "oilrig.png", width, height, rows, palette)
    print("RIG_SPRITES =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
