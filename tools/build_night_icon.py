"""Draw the toolbar's night button icon: a crescent moon.

OpenGFX has no moon sprite, so it is drawn here in the style of the 2x
toolbar sprites the other buttons use (tools/build_opengfx_toolbar.py):
SIZE x SIZE at 2x, so each drawn pixel is 2 x 2, with the pause button's
yellows (OpenGFX palette 186-191 and 66) and the black outline around
every toolbar sprite. The crescent is a disc with a smaller one cut out
of it towards the top right, lit from the top left.

Writes <out_dir>/night.png.

Usage: python3 -I tools/build_night_icon.py <out_dir>
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import write_rgba_png  # noqa: E402

SIZE = 40
GRID = SIZE // 2
OUTLINE, DARK, SHADE, BASE, LIGHT, HIGHLIGHT = 1, 2, 3, 4, 5, 6
PALETTE = [(0, 0, 0)] * 256
PALETTE[OUTLINE] = (16, 16, 16)
PALETTE[DARK] = (128, 68, 8)
PALETTE[SHADE] = (184, 120, 24)
PALETTE[BASE] = (212, 156, 32)
PALETTE[LIGHT] = (252, 176, 48)
PALETTE[HIGHLIGHT] = (252, 224, 104)
# The moon's disc, and the disc cut out of it, as (x, y, radius) in drawn pixels.
MOON = (9.5, 10.0, 7.6)
CUT = (13.2, 7.0, 6.4)


def inside(disc, x, y):
    cx, cy, r = disc
    return (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r


def shade(x, y):
    """Lit from the top left: darker towards the bottom right of the disc,
    brightest along the top left of its rim."""
    cx, cy, r = MOON
    dx, dy = (x + 0.5 - cx) / r, (y + 0.5 - cy) / r
    lit = -(dx + dy) * 0.7
    rim = (dx * dx + dy * dy) ** 0.5
    if rim > 0.8 and lit > 0.25:
        return HIGHLIGHT
    if lit > 0.2:
        return LIGHT
    if lit > -0.35:
        return BASE
    return SHADE if rim < 0.85 else DARK


def main(out):
    moon = [[inside(MOON, x, y) and not inside(CUT, x, y) for x in range(GRID)] for y in range(GRID)]
    grid = [[0] * GRID for _ in range(GRID)]
    for y in range(GRID):
        for x in range(GRID):
            if moon[y][x]:
                grid[y][x] = shade(x, y)
            elif any(0 <= y + j < GRID and 0 <= x + i < GRID and moon[y + j][x + i]
                     for j in (-1, 0, 1) for i in (-1, 0, 1) if i or j):
                grid[y][x] = OUTLINE
    rows = [bytearray(grid[y // 2][x // 2] for x in range(SIZE)) for y in range(SIZE)]
    out.mkdir(parents=True, exist_ok=True)
    write_rgba_png(out / "night.png", SIZE, SIZE, rows, PALETTE)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
