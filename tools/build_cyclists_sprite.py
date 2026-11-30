"""Build the cyclists atlas used by assets/js/vehicles/trucks.js.

Asks OpenAI's image model for a group of road cyclists as an
OpenTTD-style sprite, riding towards the viewer down to the left, then
for the same group riding away up to the right. Each picture is shrunk to
sprite size and snapped to OpenTTD's palette, so it sits among the
OpenGFX sprites. Mirroring the two gives the other two road directions:

- <raw_dir>/front.png and <raw_dir>/rear.png, the model's full-size
  pictures; when they already exist the model is not asked again, so the
  shrinking can be tuned for free;
- <site_root>/assets/images/cyclists.png, one row of eight CELL_W x
  CELL_H views for Direction N, NE, E, SE, S, SW, W, NW, like trucks.png.

The OpenAI key comes from the OPENAI_API_KEY environment variable. Prints
the sprite table for trucks.js.

Usage: python3 -I tools/build_cyclists_sprite.py <raw_dir> <site_root>
"""
import base64
import json
import os
import sys
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_cat_sprite import ALPHA_CUT, crop, nearest, read_rgba, shrink  # noqa: E402
from build_opengfx_atlas import assert_drawable, read_png, write_png  # noqa: E402

MODEL = "gpt-image-1.5"
STYLE = (
    "Crisp pixel art in the style of Transport Tycoon Deluxe and OpenTTD, seen from the "
    "game's isometric view from above, so the road runs diagonally across the picture at "
    "the game's 2:1 slope. Four road cyclists ride a tight paceline on racing bikes, "
    "one behind the other along that diagonal: drop handlebars, helmets, bright team "
    "jerseys in red, yellow, blue and white, black shorts. Light from the upper left. "
    "The whole group in frame, filling it. Transparent background: no road, no ground, "
    "no shadow, no scenery, no text."
)
FRONT = STYLE + " They ride towards the viewer, heading to the lower left of the picture."
REAR = (
    "Redraw this same group of four road cyclists, same style, size and jerseys, now seen "
    "from behind as they ride away from the viewer, heading to the upper right of the "
    "picture along exactly the same shallow diagonal as this picture: the line of riders "
    "climbs one step up for every two steps across, so the group is about twice as wide "
    "as it is tall. " + STYLE
)
# The group's height in pixels at 1x: riders a little larger than OpenTTD's
# people, so they read as cyclists next to the trucks.
HEIGHT = 22
CELL_W, CELL_H = 40, 32


def request(url, body, content_type):
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        sys.exit("OPENAI_API_KEY is not set")
    req = urllib.request.Request(url, data=body, headers={"Authorization": f"Bearer {key}", "Content-Type": content_type})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            reply = json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"OpenAI: {e.code} {e.read().decode()}")
    return base64.b64decode(reply["data"][0]["b64_json"])


FIELDS = {"model": MODEL, "background": "transparent", "size": "1536x1024", "quality": "high", "n": 1}


def generate(out):
    """The front view, from the prompt alone."""
    body = json.dumps(dict(FIELDS, prompt=FRONT)).encode()
    out.write_bytes(request("https://api.openai.com/v1/images/generations", body, "application/json"))


def generate_rear(front, out):
    """The rear view, redrawn from the front one so the group matches."""
    boundary = uuid.uuid4().hex
    body = b""
    for name, value in dict(FIELDS, prompt=REAR).items():
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
    body += (
        f'--{boundary}\r\nContent-Disposition: form-data; name="image[]"; filename="front.png"\r\n'
        f"Content-Type: image/png\r\n\r\n"
    ).encode() + front.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    out.write_bytes(request("https://api.openai.com/v1/images/edits", body, f"multipart/form-data; boundary={boundary}"))


def sprite(raw, palette):
    """The picture shrunk to HEIGHT px and snapped to the palette."""
    w, h, rows = read_rgba(raw)
    width, small = shrink(rows, crop(w, h, rows), HEIGHT)
    assert width <= CELL_W, (raw, width)
    return [[nearest(palette, p) if p[3] >= ALPHA_CUT else 0 for p in line] for line in small]


def anchor(rows):
    """Where the group's middle touches the road: the middle column, just
    under its lowest opaque pixel."""
    x = len(rows[0]) // 2
    return x, 1 + max(y for y in range(len(rows)) if rows[y][x])


def main(raw_dir, root):
    raw_dir.mkdir(parents=True, exist_ok=True)
    front, rear = raw_dir / "front.png", raw_dir / "rear.png"
    if not front.exists():
        generate(front)
    if not rear.exists():
        generate_rear(front, rear)
    _, _, _, palette = read_png(root / "assets/images/opengfx/terrain.png")
    sw, ne = sprite(front, palette), sprite(rear, palette)
    se, nw = [line[::-1] for line in sw], [line[::-1] for line in ne]
    # Road vehicles head N, E, S or W only for a moment while cutting a
    # corner; those show the next diagonal view clockwise.
    views = [ne, ne, se, se, sw, sw, nw, nw]
    out = [bytearray(8 * CELL_W) for _ in range(CELL_H)]
    table = []
    for d, rows in enumerate(views):
        for j, line in enumerate(rows):
            out[j][d * CELL_W:d * CELL_W + len(line)] = bytes(line)
        ax, ay = anchor(rows)
        table.append([len(rows[0]), len(rows), -ax, -ay])
    assert_drawable(out, palette)
    write_png(root / "assets/images/cyclists.png", 8 * CELL_W, CELL_H, out, palette)
    print("CYCLIST_VIEWS =", json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
