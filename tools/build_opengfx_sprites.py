"""What the scripts that build sheets of several sprites share: finding a
sprite in OpenGFX by its number, and copying it into a sheet. The railway
itself is drawn by the page (assets/js/render/ways.js, stations.js and
signals.js).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import read_png  # noqa: E402
from build_opengfx_town import Pnml  # noqa: E402


class Sprites:
    def __init__(self, src):
        self.pnml = Pnml(src)
        self.images = {}
        self.palette = None

    def get(self, sid):
        path, x, y, w, h, xo, yo = self.pnml.sprite(sid)
        if path not in self.images:
            self.images[path] = read_png(path)
        _, _, img, pal = self.images[path]
        self.palette = self.palette or pal
        assert pal == self.palette, path
        return img, x, y, w, h, xo, yo


def blit(rows, img, x, y, w, h, dx, dy, remap):
    for j in range(h):
        for i in range(w):
            v = img[y + j][x + i]
            if remap and 0xC6 <= v <= 0xCD:
                v = remap[v - 0xC6]
            rows[dy + j][dx + i] = v
