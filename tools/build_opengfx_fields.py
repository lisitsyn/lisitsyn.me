"""Build the farm fields' sheet used by assets/js/world/fields.js.

Takes OpenGFX's temperate farm fields, sprites 4126 to 4296, level: the
nine stages of a crop side by side, bare earth to hay bales, CELL_W apart
(fields.js drapes them over the slopes itself); and under them the fences
and hedges, 4090 to 4125, FENCE_W by FENCE_H a cell.

Writes <out_dir>/fields.png and prints the fences' table for fields.js.

Usage: python3 -I tools/build_opengfx_fields.py <opengfx_dir> <out_dir>
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import CELL_W, GROUND, assert_drawable, read_png, write_png  # noqa: E402
from build_opengfx_rail import Sprites, blit  # noqa: E402

STAGES = 9
FENCES = range(4090, 4126)
FENCE_W, FENCE_H = 33, 28


def main(src, out):
    sprites = Sprites(src)
    sprites.get(FENCES[0])
    _, crop_h, _ = GROUND[0]
    rows = [bytearray(len(FENCES) * FENCE_W) for _ in range(crop_h + FENCE_H)]
    for stage in range(STAGES):
        _, _, img, pal = read_png(src / f"sprites/png/terrain/field-{stage}8-temperate.png")
        assert pal == sprites.palette, stage
        blit(rows, img, 1, 1, CELL_W, crop_h, stage * CELL_W, 0, None)
    table = []
    for i, sid in enumerate(FENCES):
        img, x, y, w, h, xo, yo = sprites.get(sid)
        blit(rows, img, x, y, w, h, i * FENCE_W, crop_h, None)
        table.append([w, h, xo, yo])
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "fields.png", len(rows[0]), len(rows), rows, sprites.palette)
    print("FENCE_SPRITES =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
