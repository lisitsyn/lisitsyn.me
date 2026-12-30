"""Build the farm fields' sheet used by assets/js/world/fields.js.

Takes OpenGFX's temperate farm fields, sprites 4126 to 4296, level: the
nine stages of a crop side by side, bare earth to hay bales, CELL_W apart
(fields.js drapes them over the slopes itself). The fences round them are 3D
models (models/build_fences.py).

Writes <out_dir>/fields.png.

Usage: python3 -I tools/build_opengfx_fields.py <opengfx_dir> <out_dir>
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import CELL_W, GROUND, assert_drawable, read_png, write_png  # noqa: E402
from build_opengfx_sprites import Sprites, blit  # noqa: E402

STAGES = 9


def main(src, out):
    sprites = Sprites(src)
    _, crop_h, _ = GROUND[0]
    rows = [bytearray(STAGES * CELL_W) for _ in range(crop_h)]
    for stage in range(STAGES):
        _, _, img, pal = read_png(src / f"sprites/png/terrain/field-{stage}8-temperate.png")
        assert pal == sprites.palette, stage
        blit(rows, img, 1, 1, CELL_W, crop_h, stage * CELL_W, 0, None)
    assert_drawable(rows, sprites.palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "fields.png", len(rows[0]), len(rows), rows, sprites.palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
