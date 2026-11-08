"""Build the web fonts declared in css/main.css.

Takes OpenTTD-Sans.ttf, OpenTTD-Small.ttf and OpenTTD-Serif.ttf from the
OpenTTD TrueType fonts (https://github.com/zephyris/openttd-ttf), keeps the
glyphs for Basic Latin, Latin-1 and common punctuation, and writes them as
WOFF2 to assets/fonts/openttd/<name>.woff2. The page's own text is ASCII
plus a middle dot, and the news window only adds ASCII country, browser,
OS and referrer host names, so this covers everything the site draws; any
other character falls back to the next font in the CSS stack.

Small fonts arrive before first paint, which is what lets the faces use
font-display: block without hiding text for long.

Usage: python3 -I tools/build_openttd_fonts.py <ttf_dir> <site_root>
(needs fonttools and brotli: pip install fonttools brotli)
"""
import sys
from pathlib import Path

from fontTools import subset

FONTS = ["OpenTTD-Sans", "OpenTTD-Small", "OpenTTD-Serif"]
UNICODES = [
    *range(0x20, 0x7F),  # Basic Latin
    *range(0xA0, 0x100),  # Latin-1 Supplement
    0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D,  # dashes and quotes
    0x2022, 0x2026, 0x20AC,  # bullet, ellipsis, euro
]


def main(ttf_dir, site_root):
    out = Path(site_root) / "assets" / "fonts" / "openttd"
    options = subset.Options()
    options.flavor = "woff2"
    # Keep the TrueType hinting: the pixel outlines rely on it to land on
    # whole pixels with -webkit-font-smoothing: none.
    options.hinting = True
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.drop_tables += ["FFTM"]
    for name in FONTS:
        font = subset.load_font(str(Path(ttf_dir) / f"{name}.ttf"), options)
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=UNICODES)
        subsetter.subset(font)
        path = out / f"{name}.woff2"
        subset.save_font(font, str(path), options)
        print(path, path.stat().st_size, "bytes")


if __name__ == "__main__":
    main(*sys.argv[1:])
