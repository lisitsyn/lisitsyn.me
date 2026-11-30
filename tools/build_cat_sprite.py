"""Build the cat sprite that sits on the map (assets/js/extras/cat.js).

Asks OpenAI's image model to redraw a photo of the cat as an OpenTTD-style
sprite on a transparent background, then shrinks it to sprite size and
snaps every pixel to OpenTTD's palette, so it sits among the OpenGFX
sprites:

- <raw_png>, the model's full-size picture; when it already exists the
  model is not asked again, so the shrinking can be tuned for free;
- assets/images/cat.png, the sprite, HEIGHT px tall.

The OpenAI key comes from the OPENAI_API_KEY environment variable.

Usage: python3 -I tools/build_cat_sprite.py <photo> <raw_png> <opengfx_dir> <site_root>
"""
import base64
import json
import os
import struct
import sys
import urllib.request
import uuid
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import read_png, write_rgba_png  # noqa: E402
from build_opengfx_town import Pnml  # noqa: E402

MODEL = "gpt-image-1.5"
PROMPT = (
    "Redraw this exact cat as a single game sprite in the style of Transport Tycoon "
    "Deluxe and OpenTTD: crisp pixel art, seen from the game's isometric three-quarter "
    "view from above, sitting upright and facing the viewer, turned slightly to the "
    "lower left. Keep its look: a fluffy ragdoll, white body and chest, grey-brown ears "
    "and face mask, blue eyes, pink nose, big fluffy tail curled round its side. "
    "Light from the upper left. The whole cat in frame, centred and filling it. "
    "Transparent background: no ground, no shadow, no scenery, no text."
)
# The sprite's height in pixels at 1x: as tall as a small house, much bigger
# than a real cat would be next to one, so it can be seen and clicked.
HEIGHT = 48
# Pixels less opaque than this are dropped; OpenGFX sprites have no alpha.
ALPHA_CUT = 128
# Palette indices a sprite may use: not transparency, not the Windows greys,
# not the company colours (recoloured in game) and not the animated ones.
USABLE = [i for i in range(10, 0xC6)] + [i for i in range(0xCE, 0xE3)]
# Any OpenGFX sprite, for its palette.
PALETTE_SPRITE = 0xCD4


def generate(photo, out):
    """Ask the image edits endpoint for the sprite; save it as out."""
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        sys.exit("OPENAI_API_KEY is not set")
    boundary = uuid.uuid4().hex
    fields = {"model": MODEL, "prompt": PROMPT, "background": "transparent", "size": "1024x1024", "quality": "high", "n": "1"}
    body = b""
    for name, value in fields.items():
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
    body += (
        f'--{boundary}\r\nContent-Disposition: form-data; name="image[]"; filename="{photo.name}"\r\n'
        f"Content-Type: image/jpeg\r\n\r\n"
    ).encode() + photo.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(
        "https://api.openai.com/v1/images/edits",
        data=body,
        headers={"Authorization": f"Bearer {key}", "Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            reply = json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"OpenAI: {e.code} {e.read().decode()}")
    out.write_bytes(base64.b64decode(reply["data"][0]["b64_json"]))


def read_rgba(path):
    """An 8-bit RGBA PNG as rows of (r, g, b, a) tuples."""
    data = path.read_bytes()
    pos, idat = 8, b""
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + length]
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert (depth, ctype, interlace) == (8, 6, 0), (path, depth, ctype, interlace)
        elif kind == b"IDAT":
            idat += body
        pos += 12 + length
    raw, stride, rows, prev = zlib.decompress(idat), w * 4, [], bytearray(w * 4)
    for y in range(h):
        f = raw[y * (stride + 1)]
        line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for x in range(stride):
            a = line[x - 4] if x >= 4 else 0
            b = prev[x]
            c = prev[x - 4] if x >= 4 else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                line[x] = (line[x] + pr) & 255
        rows.append([tuple(line[i:i + 4]) for i in range(0, stride, 4)])
        prev = line
    return w, h, rows


def crop(w, h, rows):
    """The bounding box of the opaque pixels."""
    ys = [y for y in range(h) if any(p[3] >= ALPHA_CUT for p in rows[y])]
    xs = [x for x in range(w) if any(rows[y][x][3] >= ALPHA_CUT for y in ys)]
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def shrink(rows, box, height):
    """Average each block of source pixels into one, weighting colour by alpha."""
    x0, y0, x1, y1 = box
    k = (y1 - y0) / height
    width = max(1, round((x1 - x0) / k))
    out = []
    for j in range(height):
        line = []
        for i in range(width):
            r = g = b = a = n = 0
            for y in range(y0 + int(j * k), y0 + int((j + 1) * k)):
                for x in range(x0 + int(i * k), min(x1, x0 + int((i + 1) * k))):
                    p = rows[y][x]
                    r, g, b, a, n = r + p[0] * p[3], g + p[1] * p[3], b + p[2] * p[3], a + p[3], n + 1
            line.append((r // a, g // a, b // a, a // n) if a else (0, 0, 0, 0))
        out.append(line)
    return width, out


def nearest(palette, rgb):
    """The usable palette index closest to rgb, by redmean distance."""
    def dist(i):
        c = palette[i]
        rm = (c[0] + rgb[0]) / 2
        dr, dg, db = c[0] - rgb[0], c[1] - rgb[1], c[2] - rgb[2]
        return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db
    return min(USABLE, key=dist)


def main(photo, raw, src, root):
    if not raw.exists():
        generate(photo, raw)
    w, h, rows = read_rgba(raw)
    width, small = shrink(rows, crop(w, h, rows), HEIGHT)
    _, _, _, palette = read_png(Pnml(src).sprite(PALETTE_SPRITE)[0])
    sprite = [bytearray(nearest(palette, p) if p[3] >= ALPHA_CUT else 0 for p in line) for line in small]
    write_rgba_png(root / "assets/images/cat.png", width, HEIGHT, sprite, palette)
    print(f"{width}x{HEIGHT}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]))
