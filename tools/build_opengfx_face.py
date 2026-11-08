"""Compose a random company manager face from OpenGFX sprites.

Follows OpenTTD's face rules (src/table/company_face.h, DrawCompanyManagerFace()
in src/company_gui.cpp): pick a face style, fill its bits at random, apply the
toggles, recolour the eyes and draw the gradient in the company colour.
Sprite positions come from OpenGFX's sprites/base/base-0805-faces.pnml.

Usage: python3 -I tools/build_opengfx_face.py <opengfx_dir> <out.png> <company_colour> [seed]

The company colour must match the window caption colour in css/main.css.
"""
import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_rgba_png  # noqa: E402

FACE_W, FACE_H = 92, 119
SPR_GRADIENT = 874

# Company colour recolour sprites 775-790 (base-0775-recolor.pnml): the
# targets of palette indices 0xC6-0xCD.
COMPANY_COLOURS = {
    "dark_blue": list(range(0xC6, 0xCE)),
    "pale_green": list(range(0x60, 0x68)),
    "pink": list(range(0x2A, 0x32)),
    "yellow": list(range(0x3E, 0x46)),
    "red": [0xB3, 0xB4, 0xB5, 0xB6, 0xB7, 0xA4, 0xA5, 0xA6],
    "light_blue": list(range(0x9A, 0xA2)),
    "green": [0x52, 0x53, 0x54, 0x55, 0xCE, 0xCF, 0xD0, 0xD1],
    "dark_green": list(range(0x58, 0x60)),
    "blue": list(range(0x92, 0x9A)),
    "cream": list(range(0x72, 0x7A)),
    "mauve": list(range(0x80, 0x88)),
    "purple": list(range(0x88, 0x90)),
    "orange": [0x40, 0xC0, 0xC1, 0xC2, 0xC3, 0xC4, 0xC5, 0x27],
    "brown": list(range(0x20, 0x28)),
    "grey": list(range(0x04, 0x0C)),
    "white": list(range(0x08, 0x10)),
}
# Eye colour palette values 0, 1, 2 in DrawCompanyManagerFace().
EYE_COLOURS = ["brown", "blue", "green"]

# _face_style_1.._4: (type, offset, length, valid_values, data)
TOGGLE, PALETTE, SPRITE = "toggle", "palette", "sprite"
STYLES = [
    [
        (TOGGLE, 3, 1, 2, (1 << 6, 1 << 7 | 1 << 8)),
        (TOGGLE, 4, 1, 2, (1 << 13, 0)),
        (PALETTE, 5, 2, 3, 1 << 5),
        (SPRITE, 0, 0, 1, 0x325),
        (SPRITE, 7, 2, 4, 0x327),
        (SPRITE, 9, 4, 12, 0x32B),
        (SPRITE, 13, 2, 3, 0x367),
        (SPRITE, 13, 4, 12, 0x35B),
        (SPRITE, 17, 3, 8, 0x349),
        (SPRITE, 20, 4, 9, 0x382),
        (SPRITE, 26, 2, 4, 0x36E),
        (SPRITE, 24, 2, 3, 0x36B),
        (SPRITE, 28, 3, 6, 0x372),
        (SPRITE, 31, 1, 2, 0x347),
    ],
    [
        (TOGGLE, 3, 1, 2, (1 << 11, 0)),
        (TOGGLE, 4, 1, 2, (1 << 12, 0)),
        (PALETTE, 5, 2, 3, 1 << 5),
        (SPRITE, 0, 0, 1, 0x326),
        (SPRITE, 0, 0, 1, 0x327),
        (SPRITE, 9, 4, 16, 0x337),
        (SPRITE, 13, 4, 10, 0x351),
        (SPRITE, 17, 3, 4, 0x34C),
        (SPRITE, 20, 4, 5, 0x38B),
        (SPRITE, 26, 2, 4, 0x37B),
        (SPRITE, 24, 2, 3, 0x378),
        (SPRITE, 28, 3, 3, 0x37F),
        (SPRITE, 31, 1, 2, 0x347),
    ],
    [
        (TOGGLE, 3, 1, 2, (1 << 5, 1 << 6 | 1 << 7)),
        (TOGGLE, 4, 1, 2, (1 << 12, 0)),
        (SPRITE, 0, 0, 1, 0x390),
        (SPRITE, 7, 2, 2, 0x391),
        (SPRITE, 9, 4, 11, 0x39A),
        (SPRITE, 13, 2, 3, 0x397),
        (SPRITE, 13, 4, 9, 0x3A5),
        (SPRITE, 17, 3, 4, 0x393),
        (SPRITE, 20, 4, 5, 0x3D4),
        (SPRITE, 26, 2, 4, 0x36E),
        (SPRITE, 24, 2, 3, 0x36B),
        (SPRITE, 28, 3, 6, 0x372),
        (SPRITE, 31, 1, 2, 0x3AE),
    ],
    [
        (TOGGLE, 3, 1, 2, (1 << 10, 0)),
        (TOGGLE, 4, 1, 2, (1 << 11, 0)),
        (SPRITE, 0, 0, 1, 0x3B0),
        (SPRITE, 7, 2, 2, 0x3B1),
        (SPRITE, 9, 4, 16, 0x3B8),
        (SPRITE, 13, 4, 9, 0x3C8),
        (SPRITE, 17, 3, 5, 0x3B3),
        (SPRITE, 20, 4, 5, 0x3D9),
        (SPRITE, 26, 2, 4, 0x37B),
        (SPRITE, 24, 2, 3, 0x378),
        (SPRITE, 28, 3, 3, 0x3D1),
        (SPRITE, 31, 1, 2, 0x3AE),
    ],
]


def get_bits(bits, offset, length):
    return (bits >> offset) & ((1 << length) - 1)


def set_bits(bits, offset, length, val):
    mask = ((1 << length) - 1) << offset
    return (bits & ~mask) | (val << offset)


def load_sprite_defs(src):
    """Map sprite id -> (png path, x, y) from base-0805-faces.pnml."""
    defs = {}
    text = (src / "sprites/base/base-0805-faces.pnml").read_text()
    for m in re.finditer(r'base_graphics spr\d+\(\s*(\d+),\s*"([^"]+)"\)\s*\{\s*(.*?)\s*\}', text):
        sid, path, body = int(m.group(1)), m.group(2), m.group(3)
        if body.startswith("tmpl_default_face"):
            x, y = 0, 0
        else:
            x, y, w, h, _, _ = (int(v) for v in body.strip("[] ").split(","))
            assert (w, h) == (FACE_W, FACE_H), sid
        defs[sid] = (src / path, x, y)
    return defs


def main(src, out, company_colour, seed):
    rnd = random.Random(seed)
    defs = load_sprite_defs(src)
    images = {}

    def sprite(sid):
        path, x, y = defs[sid]
        if path not in images:
            images[path] = read_png(path)
        _, _, rows, pal = images[path]
        return [rows[y + j][x:x + FACE_W] for j in range(FACE_H)], pal

    # RandomiseCompanyManagerFace(): random style, random bits, then scale
    # every active variable into its valid range.
    style = STYLES[rnd.randrange(len(STYLES))]
    bits = rnd.getrandbits(32)
    active = (1 << len(style)) - 1
    for kind, offset, length, valid, data in style:
        if kind == TOGGLE:
            off, on = data
            active &= ~(on if get_bits(bits, offset, 1) else off)
    for i, (kind, offset, length, valid, data) in enumerate(style):
        if active >> i & 1:
            bits = set_bits(bits, offset, length, get_bits(bits, offset, length) % valid)

    palettes = {}
    for i, (kind, offset, length, valid, data) in enumerate(style):
        if kind == PALETTE and active >> i & 1:
            for j in range(len(style)):
                if data >> j & 1:
                    palettes[j] = EYE_COLOURS[get_bits(bits, offset, length)]

    canvas = [bytearray(FACE_W) for _ in range(FACE_H)]
    palette = None

    def draw(sid, recolour):
        nonlocal palette
        rows, pal = sprite(sid)
        palette = palette or pal
        assert pal == palette
        remap = COMPANY_COLOURS[recolour] if recolour else None
        for j in range(FACE_H):
            for i, v in enumerate(rows[j]):
                if v == 0:
                    continue
                if remap and 0xC6 <= v <= 0xCD:
                    v = remap[v - 0xC6]
                canvas[j][i] = v

    draw(SPR_GRADIENT, company_colour)
    for i, (kind, offset, length, valid, data) in enumerate(style):
        if kind == SPRITE and active >> i & 1:
            draw(data + get_bits(bits, offset, length), palettes.get(i))

    assert_drawable(canvas, palette)
    write_rgba_png(out, FACE_W, FACE_H, canvas, palette)
    print(f"seed={seed} style={STYLES.index(style) + 1} bits={bits:#010x} colour={company_colour}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3],
         int(sys.argv[4]) if len(sys.argv) > 4 else random.SystemRandom().getrandbits(32))
