"""Build the tree atlas used by assets/js/terrain.js.

Takes OpenGFX's temperate tree sprites 1576-1708 (sprites/base/base-1576-trees.pnml),
the ones OpenTTD's _tree_layout_sprite uses for temperate tree types. Each atlas
row is one tree; its seven columns are the TreeGrowthStage views (growing 1-3,
grown, dying 1-2, dead), each in a 48x80 cell.

Writes <out_dir>/trees.png and prints the sprite table for terrain.js.

Usage: python3 -I tools/build_opengfx_trees.py <opengfx_dir> <out_dir>
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402

FIRST_SPRITE, LAST_SPRITE = 1576, 1702
GROWTH_STAGES = 7
CELL_W, CELL_H = 48, 80
# tmpl_tree_wide / tmpl_tree_narrow (sprites/templates/sprite_templates.pnml):
# x step between views, w, h, xoffs, yoffs.
TEMPLATES = {
    "tmpl_tree_wide": (50, 45, 80, -24, -73),
    "tmpl_tree_narrow": (40, 35, 80, -19, -73),
}


def main(src, out):
    text = (src / "sprites/base/base-1576-trees.pnml").read_text()
    trees = []
    for m in re.finditer(r'base_graphics spr(\d+)\(\d+, "([^"]+)"\) \{ (\w+)\(\) \}', text):
        sid = int(m.group(1))
        if FIRST_SPRITE <= sid <= LAST_SPRITE:
            trees.append((sid, src / m.group(2), TEMPLATES[m.group(3)]))
    assert [t[0] for t in trees] == list(range(FIRST_SPRITE, LAST_SPRITE + 1, GROWTH_STAGES)), trees

    rows_out = [bytearray(GROWTH_STAGES * CELL_W) for _ in range(len(trees) * CELL_H)]
    palette = None
    table = []
    for row, (sid, path, (step, w, h, xo, yo)) in enumerate(trees):
        _, _, img, pal = read_png(path)
        palette = palette or pal
        assert pal == palette, path
        assert w <= CELL_W and h <= CELL_H, sid
        table.append([w, h, xo, yo])
        for stage in range(GROWTH_STAGES):
            for j in range(h):
                rows_out[row * CELL_H + j][stage * CELL_W:stage * CELL_W + w] = img[j][stage * step:stage * step + w]
    assert_drawable(rows_out, palette)
    out.mkdir(parents=True, exist_ok=True)
    write_rgba_png(out / "trees.png", GROWTH_STAGES * CELL_W, len(rows_out), rows_out, palette)
    print("TREE_VIEWS =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
