"""Extract main toolbar button icons from OpenGFX.

OpenTTD draws SPR_IMG_PAUSE (726), SPR_IMG_COMPANY_GENERAL (743) and
SPR_IMG_QUERY (723) on the main toolbar's pause, companies and help buttons
(WID_TN_PAUSE, WID_TN_COMPANIES and WID_TN_HELP in src/toolbar_gui.cpp).
The page's new map button borrows SPR_FORCE_VEHICLE_TURN (715), the curved
arrow of the vehicle window's reverse button, centred on a 40x40 icon, and
its HDR button sprite 4085, the lighthouse of the scenario editor's
landscaping toolbar (base-4077-gui-toolbar-pointer.pnml), for the light;
and its settings menu SPR_IMG_SETTINGS (751), the gear of the game options
button (WID_TN_SETTINGS); its map button SPR_IMG_SMALLMAP (708), the map
menu's (WID_TN_SMALL_MAP). The page uses OpenGFX's 2x zoom alternatives of those
sprites to match its 2x interface scale; sprites/base/base-0674-gui.pnml
defines them as tmpl_gui2x_file_toolbar(x, y, gui2x.png).

Writes <out_dir>/pause.png, <out_dir>/newmap.png, <out_dir>/company.png,
<out_dir>/help.png, <out_dir>/hdr.png, <out_dir>/settings.png and <out_dir>/map.png.

Usage: python3 -I tools/build_opengfx_toolbar.py <opengfx_dir> <out_dir>
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402

GUI2X = "sprites/png/gui/gui2x.png"
SIZE = 40
# Output name -> [x, y, w, h] of the sprite in gui2x.png, centred in SIZE x SIZE.
ICONS = {
    "pause.png": (722, 72, 40, 40),
    "newmap.png": (482, 72, 28, 32),
    "company.png": (2, 200, 40, 40),
    "help.png": (578, 72, 40, 40),
    "hdr.png": (290, 392, 40, 40),
    "settings.png": (434, 200, 40, 40),
    "map.png": (146, 72, 40, 40),
}


def main(src, out):
    _, _, rows, palette = read_png(src / GUI2X)
    out.mkdir(parents=True, exist_ok=True)
    for name, (x, y, w, h) in ICONS.items():
        canvas = [bytearray(SIZE) for _ in range(SIZE)]
        ox, oy = (SIZE - w) // 2, (SIZE - h) // 2
        for j in range(h):
            canvas[oy + j][ox:ox + w] = rows[y + j][x:x + w]
        assert_drawable(canvas, palette)
        write_rgba_png(out / name, SIZE, SIZE, canvas, palette)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
