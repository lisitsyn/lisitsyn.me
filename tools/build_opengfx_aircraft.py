"""Build the aircraft atlas used by assets/js/vehicles/aircraft.js.

Takes OpenGFX's sprites (sprites/base/base-3741-aircraft.pnml) for the
temperate aircraft OpenTTD introduces in the 1980s (src/table/engines.h), and
two heavier ones, the Darwin 300 jumbo and the Yate Haugan supersonic, and
recolours them into the company colour. Each atlas row is one aircraft in
one colour; its eight columns are the views for Direction N, NE, E, SE, S, SW,
W, NW, as Aircraft::GetImage() picks them.

Writes <out_dir>/aircraft.png and prints the sprite table for aircraft.js.

Usage: python3 -I tools/build_opengfx_aircraft.py <opengfx_dir> <out_dir>
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402

# _aircraft_sprite[image_index] for the 1980s temperate planes.
AIRCRAFT = [
    (0x0E9D, "Yate Aerospace YAe46"),
    (0x0EC5, "Dinger 100"),
    (0x0ECD, "Bakewell Luckett LB-11"),
    (0x0ED5, "Darwin 400/500, Airtaxi A31/A32"),
    # And two heavier: a jumbo and a supersonic airliner.
    (0x0EA5, "Darwin 300"),
    (0x0EAD, "Yate Haugan"),
]
# The site's company colour (see css/main.css).
COLOURS = ["green"]
CELL_W, CELL_H = 80, 48


def load_defs(src):
    """Map sprite id -> (png path, [x, y, w, h, xoff, yoff]) for the eight views of each aircraft."""
    text = (src / "sprites/base/base-3741-aircraft.pnml").read_text()
    templates = {}
    for m in re.finditer(r"template (\w+)\(x, y\) \{(.*?)\n\}", text, re.S):
        rows = re.findall(r"\[\s*x(?:\s*\+\s*(\d+))?,\s*y,\s*(\d+),\s*(\d+),\s*(-?\d+),\s*(-?\d+)\]", m.group(2))
        templates[m.group(1)] = [(int(dx or 0), int(w), int(h), int(xo), int(yo)) for dx, w, h, xo, yo in rows]
    defs = {}
    for m in re.finditer(r'base_graphics spr(\d+)\(\d+, "([^"]+)"\) \{(.*?)\}', text, re.S):
        sid, path, body = int(m.group(1)), m.group(2), m.group(3).strip()
        t = re.match(r"(\w+)\((\d+), (\d+)\)", body)
        if t:
            x, y = int(t.group(2)), int(t.group(3))
            views = [[x + dx, y, w, h, xo, yo] for dx, w, h, xo, yo in templates[t.group(1)]]
        else:
            views = [[int(v) for v in r] for r in re.findall(
                r"\[\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*(-?\d+),\s*(-?\d+)\]", body)]
        defs[sid] = (src / path, views)
    return defs


def main(src, out):
    defs = load_defs(src)
    rows_out = [bytearray(8 * CELL_W) for _ in range(len(AIRCRAFT) * len(COLOURS) * CELL_H)]
    palette = None
    table = []
    for a, (sid, name) in enumerate(AIRCRAFT):
        path, views = defs[sid]
        assert len(views) == 8, name
        _, _, img, pal = read_png(path)
        palette = palette or pal
        assert pal == palette
        table.append([[w, h, xo, yo] for _, _, w, h, xo, yo in views])
        for c, colour in enumerate(COLOURS):
            remap = COMPANY_COLOURS[colour]
            top = (a * len(COLOURS) + c) * CELL_H
            for d, (x, y, w, h, _, _) in enumerate(views):
                assert w <= CELL_W and h <= CELL_H, (name, w, h)
                for j in range(h):
                    for i in range(w):
                        v = img[y + j][x + i]
                        if 0xC6 <= v <= 0xCD:
                            v = remap[v - 0xC6]
                        rows_out[top + j][d * CELL_W + i] = v
    assert_drawable(rows_out, palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "aircraft.png", 8 * CELL_W, len(rows_out), rows_out, palette)
    print("COLOURS =", json.dumps(COLOURS))
    print("AIRCRAFT_VIEWS =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
