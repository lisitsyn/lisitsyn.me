"""Build the airport atlas used by assets/js/world/airport.js.

Takes OpenGFX's sprites (sprites/base/base-2633-airports.pnml and the
transmitter) for the tiles of OpenTTD's City Airport
(src/table/airport_defaults.h _tile_table_city_0), as
_station_display_datas_airport in src/table/station_land.h draws them: the
apron, stand, taxiway and runway grounds, and the fences, terminals, pier,
jetways, hangar, tower, transmitter and radar on them. The sprites drawn
with PALETTE_MODIFIER_COLOUR are recoloured into the company colour. And
the Heliport, a tower with a helipad on its roof.

Writes <out_dir>/airport.png and prints the sprite tables for airport.js and
heliport.js.

Usage: python3 -I tools/build_opengfx_airport.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, write_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_sprites import Sprites, blit  # noqa: E402

# SPR_AIRPORT_APRON .. SPR_AIRPORT_RUNWAY_END: grounds, no recolouring.
GROUND = list(range(2634, 2650))
# SPR_AIRPORT_TERMINAL_A .. SPR_AIRPORT_HANGAR_REAR, SPR_AIRPORT_JETWAY_1 ..
# SPR_AIRPORT_FENCE_X: drawn in the company colour.
COLOURED = list(range(2650, 2657)) + list(range(2659, 2665))
# SPR_HELIPORT, for heliport.js, last so the rest stay where they were;
# drawn in the company colour.
HELIPORT = 2633
# SPR_TRANSMITTER and SPR_AIRPORT_RADAR_1: no recolouring.
PLAIN = [2601, 2680]
# The site's company colour (see css/main.css).
COLOUR = "green"
CELL_W, CELL_H, COLUMNS = 66, 90, 8


def main(src, out):
    sprites = Sprites(src)
    remap = COMPANY_COLOURS[COLOUR]
    ids = GROUND + COLOURED + PLAIN + [HELIPORT]
    height = (len(ids) + COLUMNS - 1) // COLUMNS * CELL_H
    rows = [bytearray(COLUMNS * CELL_W) for _ in range(height)]
    table = {}
    for k, sid in enumerate(ids):
        img, x, y, w, h, xo, yo = sprites.get(sid)
        assert w <= CELL_W and h <= CELL_H, (sid, w, h)
        sx, sy = k % COLUMNS * CELL_W, k // COLUMNS * CELL_H
        blit(rows, img, x, y, w, h, sx, sy, remap if sid in COLOURED or sid == HELIPORT else None)
        table[sid] = [sx, sy, w, h, xo, yo]
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "airport.png", COLUMNS * CELL_W, height, rows, sprites.palette)
    print("HELIPORT_SPRITE =", json.dumps(table.pop(HELIPORT), separators=(",", ":")))
    # The site draws the rest from 3D models (models/build_airport.py).
    print("GROUND_SPRITES =", json.dumps({sid: table[sid] for sid in GROUND}, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
