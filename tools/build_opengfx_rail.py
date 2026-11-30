"""Build the rail atlases used by assets/js/world/rails.js and assets/js/vehicles/trains.js.

Takes OpenGFX's sprites for normal rail (sprites/base/base-1005-rail-infra.pnml):
the track pieces on grass, flat and on the four inclined slopes, the level
crossings, and the platforms and station building of the default rail
station (src/table/station_land.h), recoloured into the company colour as
PALETTE_MODIFIER_COLOUR asks; the ground and single track pieces
DrawTrackBits() draws junctions with; and the electric one-way path
signals (sprites/extra/extra-signals.pnml, SPR_SIGNALS_BASE + 128 on,
as DrawSingleSignal() picks them), red and green for each of the eight
directions. And the sprites of the temperate diesel
engines and wagons OpenTTD sells in 1985 (src/table/engines.h), in their
four views (_engine_sprite_and is 3 for all of them, so the other four
directions reuse these): _engine_sprite_base[image_index] + direction.

Writes <out_dir>/rail.png and <out_dir>/trains.png and prints the sprite
tables for rails.js and trains.js; the signals are keyed by their offset
from SPR_SIGNALS_BASE.

Usage: python3 -I tools/build_opengfx_rail.py <opengfx_dir> <out_dir>
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402
from build_opengfx_town import Pnml, matching_brace, strip_comments  # noqa: E402

SPR_RAIL_TRACK_Y = 1011
# Track Y, X, upper, lower, right, left and the X/Y cross (DrawTrackBits()),
# the upper+lower and left+right pairs (track_ns), and track on the NE, SE,
# SW and NW inclined slopes (_track_sloped_sprites).
TRACK = [SPR_RAIL_TRACK_Y + i for i in range(7)] + [1035, 1036] + [SPR_RAIL_TRACK_Y + i for i in (20, 21, 22, 23)]
# SPR_RAIL_SINGLE_X .. SPR_RAIL_SINGLE_WEST and the junction grounds from
# SPR_RAIL_TRACK_BASE (GetJunctionGroundSpriteOffset()).
JUNCTION = list(range(1005, 1011)) + list(range(1018, 1023))
# SPR_CROSSING_OFF_X_RAIL: X and Y, on grass and paved.
CROSSING = [1370, 1371, 1374, 1375]
# SPR_RAIL_PLATFORM_Y_FRONT .. SPR_RAIL_PLATFORM_BUILDING_Y.
STATION = list(range(1069, 1075))
# DrawSingleSignal(): SPR_SIGNALS_BASE - 16 + SignalType::PathOneWay * 16 +
# 64, then SignalOffsets * 2 + SignalState.
SIGNAL_FIRST, SIGNAL_COUNT = 128, 16
# extra-signals.pnml's second block starts at this offset.
SIGNAL_BLOCK_START = 48
ENGINES = [
    (0x0B75, "UU '37'"),
    (0x0B71, "Floss '47'"),
]
WAGONS = [
    (0x0AAD, "Passenger Carriage"),
    (0x0AB5, "Mail Van"),
    (0x0AC1, "Goods Van"),
]
VIEWS = 4
# The site's company colour (see css/main.css).
COLOUR = "green"
RAIL_CELL_W, RAIL_CELL_H, RAIL_COLUMNS = 64, 48, 8
TRAIN_CELL_W, TRAIN_CELL_H = 32, 32


class Sprites:
    def __init__(self, src):
        self.pnml = Pnml(src)
        self.images = {}
        self.palette = None

    def get(self, sid):
        path, x, y, w, h, xo, yo = self.pnml.sprite(sid)
        if path not in self.images:
            self.images[path] = read_png(path)
        _, _, img, pal = self.images[path]
        self.palette = self.palette or pal
        assert pal == self.palette, path
        return img, x, y, w, h, xo, yo

    def signal(self, offset):
        """A sprite of the extra signal blocks, by its offset from SPR_SIGNALS_BASE."""
        if not hasattr(self, "signals"):
            text = strip_comments((self.pnml.src / "sprites/extra/extra-signals.pnml").read_text())
            m = re.search(r"replacenew\s*\(\s*PRE_SIGNAL_SEMAPHORE_PBS\s*,[^)]*\)\s*\{", text)
            body = text[m.end():matching_brace(text, m.end() - 1) - 1]
            self.signals = list(self.pnml.expand(body, {}))
        x, y, w, h, xo, yo, path = self.signals[offset - SIGNAL_BLOCK_START]
        path = self.pnml.src / path
        if path not in self.images:
            self.images[path] = read_png(path)
        _, _, img, pal = self.images[path]
        assert pal == self.palette, path
        return img, x, y, w, h, xo, yo


def blit(rows, img, x, y, w, h, dx, dy, remap):
    for j in range(h):
        for i in range(w):
            v = img[y + j][x + i]
            if remap and 0xC6 <= v <= 0xCD:
                v = remap[v - 0xC6]
            rows[dy + j][dx + i] = v


def main(src, out):
    sprites = Sprites(src)
    remap = COMPANY_COLOURS[COLOUR]

    ids = TRACK + JUNCTION + CROSSING + STATION
    signals = list(range(SIGNAL_FIRST, SIGNAL_FIRST + SIGNAL_COUNT))
    count = len(ids) + len(signals)
    height = (count + RAIL_COLUMNS - 1) // RAIL_COLUMNS * RAIL_CELL_H
    rows = [bytearray(RAIL_COLUMNS * RAIL_CELL_W) for _ in range(height)]
    table = {}
    for k, sid in enumerate(ids):
        img, x, y, w, h, xo, yo = sprites.get(sid)
        assert w <= RAIL_CELL_W and h <= RAIL_CELL_H, (sid, w, h)
        sx, sy = k % RAIL_COLUMNS * RAIL_CELL_W, k // RAIL_COLUMNS * RAIL_CELL_H
        blit(rows, img, x, y, w, h, sx, sy, remap if sid in STATION else None)
        table[sid] = [sx, sy, w, h, xo, yo]
    signal_table = {}
    for k, offset in enumerate(signals, len(ids)):
        img, x, y, w, h, xo, yo = sprites.signal(offset)
        assert w <= RAIL_CELL_W and h <= RAIL_CELL_H, (offset, w, h)
        sx, sy = k % RAIL_COLUMNS * RAIL_CELL_W, k // RAIL_COLUMNS * RAIL_CELL_H
        blit(rows, img, x, y, w, h, sx, sy, None)
        signal_table[offset] = [sx, sy, w, h, xo, yo]
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "rail.png", RAIL_COLUMNS * RAIL_CELL_W, height, rows, sprites.palette)
    print("RAIL_SPRITES =", json.dumps(table, separators=(",", ":")))
    print("SIGNAL_SPRITES =", json.dumps(signal_table, separators=(",", ":")))

    vehicles = ENGINES + WAGONS
    rows = [bytearray(VIEWS * TRAIN_CELL_W) for _ in range(len(vehicles) * TRAIN_CELL_H)]
    views = []
    for row, (first, name) in enumerate(vehicles):
        row_views = []
        for d in range(VIEWS):
            img, x, y, w, h, xo, yo = sprites.get(first + d)
            assert w <= TRAIN_CELL_W and h <= TRAIN_CELL_H, (name, d, w, h)
            blit(rows, img, x, y, w, h, d * TRAIN_CELL_W, row * TRAIN_CELL_H, remap)
            row_views.append([w, h, xo, yo])
        views.append(row_views)
    assert_drawable(rows, sprites.palette)
    write_png(out / "trains.png", VIEWS * TRAIN_CELL_W, len(rows), rows, sprites.palette)
    print("TRAIN_VIEWS =", json.dumps(views, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
