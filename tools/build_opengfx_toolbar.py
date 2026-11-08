"""Extract the main toolbar's pause and help button icons from OpenGFX.

OpenTTD draws SPR_IMG_PAUSE (726) and SPR_IMG_QUERY (723) on the main
toolbar's pause and help buttons (WID_TN_PAUSE and WID_TN_HELP in
src/toolbar_gui.cpp). The page uses OpenGFX's 2x zoom alternatives of those
sprites to match its 2x interface scale; sprites/base/base-0674-gui.pnml
defines them as tmpl_gui2x_file_toolbar(x, y, gui2x.png).

Writes <out_dir>/pause.png and <out_dir>/help.png.

Usage: python3 -I tools/build_opengfx_toolbar.py <opengfx_dir> <out_dir>
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402

GUI2X = "sprites/png/gui/gui2x.png"
SIZE = 40
# Output name -> [x, y] of the 40x40 sprite in gui2x.png.
ICONS = {"pause.png": (722, 72), "help.png": (578, 72)}


def main(src, out):
    _, _, rows, palette = read_png(src / GUI2X)
    out.mkdir(parents=True, exist_ok=True)
    for name, (x, y) in ICONS.items():
        canvas = [bytearray(rows[y + j][x:x + SIZE]) for j in range(SIZE)]
        assert_drawable(canvas, palette)
        write_rgba_png(out / name, SIZE, SIZE, canvas, palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
