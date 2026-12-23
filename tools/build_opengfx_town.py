"""Build the town atlas used by assets/js/world/towns.js: roads and houses.

Reads OpenTTD's house tables (src/table/town_land.h: _town_draw_tile_data and
_original_house_specs) and sprite constants (src/table/sprites.h), looks the
sprites up in OpenGFX's sprites/base/*.pnml and applies the recolour palettes
the houses are drawn with. Keeps the 1x1 temperate houses that are neither
animated nor a stadium and can be built in YEAR, in their finished stage,
but those LEFT_OUT, and a few older ones for the country (COUNTRY_HOUSES).

Writes <out_dir>/town.png and assets/js/world/towndata.js, a module exporting
TOWN_DATA (a module so index.html can modulepreload it; Safari does not hand
a preloaded JSON fetch to fetch()):
  sprites: [x, y, w, h, xoffs, yoffs] per atlas sprite
  roads:   {"paved": [...], "grass": [...]} atlas sprites indexed like
           SPR_ROAD_Y - NUM_SLOPES + offset and SPR_ROAD_Y + offset
           (GetRoadSpriteOffset() in src/road_cmd.cpp)
  houses:  [{"id", "name" (building name string id), "zones": bitmask of HouseZone 0-4, "church": bool,
             "tiles": 4 variants of [ground, building or -1, dx, dy]}]
  foundations: {slope: atlas sprite} of the leveled foundations, slopes 1 to 14

Usage: python3 -I tools/build_opengfx_town.py <opengfx_dir> <openttd_src_dir> <out_dir>
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_opengfx_atlas import assert_drawable, read_png, write_png  # noqa: E402
from build_opengfx_face import COMPANY_COLOURS  # noqa: E402

# The aircraft are from the 1980s, so the town is too.
YEAR = 1985
ATLAS_W = 1024
TOWN_DATA_JS = Path(__file__).resolve().parent.parent / "assets" / "js" / "world" / "towndata.js"
SPR_ROAD_Y, NUM_SLOPES = 1332, 19
SPR_FOUNDATION_BASE = 989
FINISHED_STAGE = 3
# Palette-animated colours some house sprites keep (a pond), frozen at one
# frame of DoPaletteAnimations() in src/palette.cpp: dark blue water and a
# calm frame of glittery water (_extra_palette_values in table/palettes.h).
STILL_ANIMATED_COLOURS = {249: (48, 84, 128), 250: (72, 100, 144), 251: (72, 100, 144)}
# Houses left out: the modern office building of white blocks and
# coloured pods (MODERN_OFFICE_BUILDING_1), which looks out of place.
LEFT_OUT = {17}
# OLD_HOUSES_1, COTTAGES_1 and HOUSES_2 (see main()).
COUNTRY_HOUSES = {24: "country", 25: "country", 37: "country", 46: "country", 56: "country", 48: "mansion", 62: "mansion"}
# PALETTE_TO_DARK_BLUE .. PALETTE_TO_WHITE (775-790), in COMPANY_COLOURS order.
COMPANY_PALETTES = list(COMPANY_COLOURS)


def strip_comments(text):
    return re.sub(r"//[^\n]*", "", re.sub(r"/\*.*?\*/", "", text, flags=re.S))


def matching_brace(text, start):
    """Index just past the brace that closes the one at text[start]."""
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return i + 1
    raise ValueError("unbalanced braces")


def split_args(s):
    out, depth, cur = [], 0, ""
    for ch in s:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    if cur.strip():
        out.append(cur.strip())
    return out


class Pnml:
    """Just enough NML to find where each base sprite is: real sprites,
    templates and recolour sprites."""

    def __init__(self, src):
        self.src = src
        self.templates = {}
        self.sprites = {}
        self.recolours = {}
        templates = src / "sprites/templates"
        files = sorted(templates.glob("*.pnml")) + sorted(templates.glob("*.nml")) + sorted((src / "sprites/base").glob("*.pnml"))
        texts = [strip_comments(f.read_text()) for f in files]
        for text in texts:
            for m in re.finditer(r"template\s+(\w+)\s*\(([^)]*)\)\s*\{", text):
                end = matching_brace(text, m.end() - 1)
                params = [p.strip() for p in m.group(2).split(",") if p.strip()]
                self.templates[m.group(1)] = (params, text[m.end():end - 1])
        for text in texts:
            for m in re.finditer(r'base_graphics\s+\w+\s*\(\s*(\d+)\s*,\s*"([^"]*)"\s*\)\s*\{', text):
                end = matching_brace(text, m.end() - 1)
                try:
                    self.add_block(int(m.group(1)), m.group(2), text[m.end():end - 1])
                except (KeyError, ValueError, SyntaxError, NameError, TypeError):
                    pass  # NML this parser does not handle; only fails if a town sprite needs it

    def add_block(self, first, path, body):
        if "recolour_sprite" in body:
            for i, m in enumerate(re.finditer(r"recolour_sprite\s*\{([^}]*)\}", body)):
                self.recolours[first + i] = parse_recolour(m.group(1))
            return
        for i, entry in enumerate(self.expand(body, {})):
            self.sprites[first + i] = (entry, path)

    def expand(self, body, env):
        """Yield [x, y, w, h, xoffs, yoffs, file or None] per sprite in a block body."""
        pos = 0
        while pos < len(body):
            m = re.compile(r"\s*(\[|(\w+)\s*\()").match(body, pos)
            if not m:
                assert not body[pos:].strip(), body[pos:pos + 80]
                return
            if m.group(1) == "[":
                end = body.index("]", m.end())
                yield self.entry(body[m.end():end], env)
                pos = end + 1
            else:
                end = m.end()
                depth = 1
                while depth:
                    depth += {"(": 1, ")": -1}.get(body[end], 0)
                    end += 1
                args = [self.value(a, env) for a in split_args(body[m.end():end - 1])]
                params, tbody = self.templates[m.group(2)]
                yield from self.expand(tbody, dict(zip(params, args)))
                pos = end

    def value(self, expr, env):
        expr = expr.strip()
        if expr.startswith('"'):
            return expr.strip('"')
        if expr in env:
            return env[expr]
        if re.fullmatch(r"[\w\s+\-*/()]+", expr) and not re.search(r"[A-Z]{2,}", expr):
            # NML allows leading zeros in decimal numbers; Python does not.
            return eval(re.sub(r"\b0+(\d)", r"\1", expr), {"__builtins__": {}}, dict(env))
        return expr  # a flag such as ANIM or NOCROP

    def entry(self, s, env):
        vals = [self.value(a, env) for a in split_args(s)]
        nums = [v for v in vals if isinstance(v, int)]
        files = [v for v in vals if isinstance(v, str) and v.endswith(".png")]
        return nums[:6] + [files[0] if files else None]

    def sprite(self, sid):
        entry, path = self.sprites[sid]
        x, y, w, h, xo, yo, own = entry
        return self.src / (own or path), x, y, w, h, xo, yo


def parse_recolour(body):
    remap = list(range(256))
    for m in re.finditer(r"(0x[0-9A-Fa-f]+)(?:\.\.(0x[0-9A-Fa-f]+))?\s*:\s*(0x[0-9A-Fa-f]+)(?:\.\.(0x[0-9A-Fa-f]+))?\s*;", body):
        a = int(m.group(1), 16)
        b = int(m.group(2), 16) if m.group(2) else a
        c = int(m.group(3), 16)
        for i in range(a, b + 1):
            remap[i] = c + (i - a) if m.group(4) else c
    return remap


def parse_constants(sprites_h):
    """name -> value for the SpriteID/PaletteID constants in table/sprites.h."""
    consts = {}
    for m in re.finditer(r"static const (?:SpriteID|PaletteID|uint\w*|int)\s+(\w+)\s*=\s*([^;]+);", strip_comments(sprites_h)):
        expr = re.sub(r"\b([A-Za-z_]\w*)\b", lambda t: str(consts.get(t.group(1), t.group(1))), m.group(2))
        try:
            consts[m.group(1)] = eval(expr, {"__builtins__": {}})
        except Exception:
            pass
    return consts


def parse_houses(town_land_h, consts):
    text = strip_comments(town_land_h)
    tiles = []
    start = text.index("_town_draw_tile_data[] = {")
    for m in re.finditer(r"\bM\(([^)]*)\)", text[start:text.index("};", start)]):
        a = split_args(m.group(1))
        num = lambda s: consts[s] if s in consts else int(s, 0)
        tiles.append({"ground": (num(a[0]), num(a[1])), "building": (num(a[2]), num(a[3])),
                      "dx": int(a[4]), "dy": int(a[5])})
    specs = []
    start = text.index("_original_house_specs[] = {")
    body = text[start:]
    for m in re.finditer(r"\bMS\(", body):
        end, depth = m.end(), 1
        while depth:
            depth += {"(": 1, ")": -1}.get(body[end], 0)
            end += 1
        a = split_args(body[m.end():end - 1])
        min_year = int(a[0])
        max_year = 1 << 30 if "MAX_YEAR" in a[1] else int(a[1])
        flags = set(re.findall(r"BuildingFlag::(\w+)", a[10]))
        zones = set(re.findall(r"HouseZone::(\w+)", a[11]))
        specs.append((min_year, max_year, flags, zones, a[4].replace("STR_TOWN_BUILDING_NAME_", "")))
    assert len(tiles) == len(specs) * 16, (len(tiles), len(specs))
    return tiles, specs


ZONES = ["TownEdge", "TownOutskirt", "TownOuterSuburb", "TownInnerSuburb", "TownCentre"]


def main(src, ottd, out):
    pnml = Pnml(src)
    consts = parse_constants((ottd / "table/sprites.h").read_text())
    for i, name in enumerate(COMPANY_PALETTES):
        pnml.recolours.setdefault(775 + i, None)
    tiles, specs = parse_houses((ottd / "table/town_land.h").read_text(), consts)

    images = {}
    palette = None
    sprites, index = [], {}
    pixels = []

    def add(sid, pal=0):
        nonlocal palette
        key = (sid, pal)
        if key in index:
            return index[key]
        path, x, y, w, h, xo, yo = pnml.sprite(sid)
        if path not in images:
            images[path] = read_png(path)
        _, _, rows, pal_rgb = images[path]
        palette = palette or pal_rgb
        assert pal_rgb == palette, path
        if pal == 0:
            remap = None
        elif 775 <= pal <= 790:
            cc = COMPANY_COLOURS[COMPANY_PALETTES[pal - 775]]
            remap = list(range(256))
            remap[0xC6:0xCE] = cc
        else:
            remap = pnml.recolours[pal]
        cell = []
        for j in range(h):
            line = bytearray(rows[y + j][x:x + w])
            if remap:
                line = bytearray(remap[v] if v else 0 for v in line)
            cell.append(line)
        index[key] = len(sprites)
        sprites.append([0, 0, w, h, xo, yo])
        pixels.append(cell)
        return index[key]

    roads = {
        "paved": [add(SPR_ROAD_Y - NUM_SLOPES + i) for i in range(NUM_SLOPES)],
        "grass": [add(SPR_ROAD_Y + i) for i in range(NUM_SLOPES)],
    }

    houses = []
    for hid, (min_year, max_year, flags, zones, name) in enumerate(specs):
        if "Size1x1" not in flags or "ClimateTemperate" not in zones:
            continue
        if flags & {"IsAnimated", "IsStadium"} or not min_year <= YEAR <= max_year or hid in LEFT_OUT:
            continue
        variants = []
        for v in range(4):
            t = tiles[hid << 4 | v << 2 | FINISHED_STAGE]
            g = add(*t["ground"])
            b = add(*t["building"]) if t["building"][0] else -1
            variants.append([g, b, t["dx"], t["dy"]])
        houses.append({"id": hid, "name": name, "zones": sum(1 << i for i, z in enumerate(ZONES) if z in zones),
                       "church": "IsChurch" in flags, "tiles": variants})
    # Houses standing alone in the country (towns.js generateCountryHouses()),
    # which towns never build (no zones): OpenTTD's older temperate houses
    # and sub-arctic ones below the snow line, by _original_house_specs
    # index, as "country" or, the two big ones, "mansion".
    for hid, kind in COUNTRY_HOUSES.items():
        variants = []
        for v in range(4):
            t = tiles[hid << 4 | v << 2 | FINISHED_STAGE]
            variants.append([add(*t["ground"]), add(*t["building"]) if t["building"][0] else -1, t["dx"], t["dy"]])
        houses.append({"id": hid, "name": specs[hid][4], "zones": 0, "church": False, kind: True, "tiles": variants})

    # The leveled foundations (SPR_FOUNDATION_BASE + slope, DrawFoundation()
    # in src/landscape.cpp) the town's waterfront quays stand on (towns.js),
    # by slope 1 to 14.
    foundations = {slope: add(SPR_FOUNDATION_BASE + slope) for slope in range(1, 15)}

    # Shelf-pack the sprites.
    x = y = shelf = 0
    for s in sprites:
        w, h = s[2], s[3]
        if x + w > ATLAS_W:
            x, y, shelf = 0, y + shelf, 0
        s[0], s[1] = x, y
        x += w
        shelf = max(shelf, h)
    atlas = [bytearray(ATLAS_W) for _ in range(y + shelf)]
    for s, cell in zip(sprites, pixels):
        for j, line in enumerate(cell):
            atlas[s[1] + j][s[0]:s[0] + s[2]] = line
    palette = list(palette)
    for i, rgb in STILL_ANIMATED_COLOURS.items():
        palette[i] = rgb
    assert_drawable(atlas, palette)
    out.mkdir(parents=True, exist_ok=True)
    write_png(out / "town.png", ATLAS_W, len(atlas), atlas, palette)
    TOWN_DATA_JS.write_text(
        "/*\n * The town atlas's sprite, road and house tables for towns.js.\n"
        " * Generated by tools/build_opengfx_town.py.\n */\n"
        "export const TOWN_DATA = %s;\n"
        % json.dumps({"sprites": sprites, "roads": roads, "houses": houses, "foundations": foundations}, separators=(",", ":")))
    print(f"{len(sprites)} sprites, {len(houses)} houses, atlas {ATLAS_W}x{len(atlas)}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
