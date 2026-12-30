"""Build the road stop and dock atlas used by assets/js/world/stops.js and
assets/js/world/ports.js.

Takes OpenGFX's sprites for OpenTTD's road stops, as
_station_display_datas_bus and _station_display_datas_truck in
src/table/station_land.h draw them: the bay stops' grounds and buildings
(SPR_BUS_STOP_NE_GROUND .. SPR_TRUCK_STOP_NW_BUILD_C, sprites 2692 to
2723) and the drive-through stops' sides (SPR_ROADSTOP_BASE, from
sprites/extra/extra-road-stops.pnml), numbered here 3000 to 3007. All are
drawn with PALETTE_MODIFIER_COLOUR, so they are recoloured into the
company colour. So are the docks' (_station_display_datas_dock): the part
on the sloped shore, SPR_DOCK_SLOPE_NE .. SPR_DOCK_SLOPE_NW, and the pier
over the water, SPR_DOCK_FLAT_X and SPR_DOCK_FLAT_Y (sprites 2727 to 2732),
which go after the rest, so the stops keep their places. The page draws
3D models over all but the grounds (models/build_stations.py and
models/build_docks.py), whose cells are its own.

Writes <out_dir>/stops.png and prints the grounds' table for stops.js.

Usage: python3 -I tools/build_opengfx_stops.py <opengfx_dir> <out_dir>
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_sprites import Sprites, blit  # noqa: E402
from build_opengfx_town import matching_brace, strip_comments  # noqa: E402

BAY = list(range(2692, 2724))
GROUNDS = [*range(2692, 2696), *range(2708, 2712)]
DOCK = list(range(2727, 2733))
# SPR_ROADSTOP_BASE + i, numbered DRIVE_THROUGH + i in the table.
DRIVE_THROUGH = 3000
# The site's company colour, as the airport's (build_opengfx_airport.py).
COLOUR = "green"
CELL_W, CELL_H, COLUMNS = 66, 70, 8


def drive_through(sprites):
    """The drive-through stop sprites, as Sprites.get() returns them."""
    text = strip_comments((sprites.pnml.src / "sprites/extra/extra-road-stops.pnml").read_text())
    m = re.search(r"replacenew\s*\(\s*ROAD_STOPS\s*,\s*\"([^\"]+)\"\s*\)\s*\{", text)
    body = text[m.end():matching_brace(text, m.end() - 1) - 1]
    path = sprites.pnml.src / m.group(1)
    _, _, img, pal = read_png(path)
    assert pal == sprites.palette, path
    return [(img, x, y, w, h, xo, yo) for x, y, w, h, xo, yo, _ in sprites.pnml.expand(body, {})]


def main(src, out):
    sprites = Sprites(src)
    images = [(sid, sprites.get(sid)) for sid in BAY]
    images += [(DRIVE_THROUGH + i, s) for i, s in enumerate(drive_through(sprites))]
    images += [(sid, sprites.get(sid)) for sid in DOCK]
    height = (len(images) + COLUMNS - 1) // COLUMNS * CELL_H
    rows = [bytearray(COLUMNS * CELL_W) for _ in range(height)]
    table = {}
    for k, (sid, (img, x, y, w, h, xo, yo)) in enumerate(images):
        assert w <= CELL_W and h <= CELL_H, (sid, w, h)
        sx, sy = k % COLUMNS * CELL_W, k // COLUMNS * CELL_H
        blit(rows, img, x, y, w, h, sx, sy, COMPANY_COLOURS[COLOUR])
        table[sid] = [sx, sy, w, h, xo, yo]
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "stops.png", COLUMNS * CELL_W, height, rows, sprites.palette)
    print("STOP_GROUNDS =", json.dumps({k: v for k, v in table.items() if k in GROUNDS}, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
