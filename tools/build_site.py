"""Inline the stylesheet into the site's pages, and bundle their scripts.

Rewrites every *.html in <site_dir> in place, so a page arrives in one
request with all its windows need to show, and its scripts, with the
map's images, five times as heavy, in a second one that does not hold
them up:

  <link rel="stylesheet" href="...">     -> <style> with the file's text
  <link rel="modulepreload" href="...">  -> dropped
  <script type="module" src="...">       -> one <script type="module"> of a
                                            file with the entry modules and
                                            everything they import
                                            (<page>.bundle.js), preloaded in
                                            <head> at low priority
  <img src="/assets/images/x.png">,       -> a data: URL of the image as
  "/assets/images/x.png" in the scripts     lossless WebP (cwebp -exact, so
                                            canvas reads the same pixels),
                                            or the PNG when that is smaller
  url(/assets/fonts/x.woff2) in styles  -> a data: URL of the font
  <link rel="preload" ... as="image">,   -> dropped, the images and fonts
  <link rel="preload" ... as="font">        are inline

The workers that generate the map and draw its trees (WORKERS) cannot be
inline, as the site's Content-Security-Policy refuses blob: workers. Each
is bundled the same way into one file named by its contents, as
worker-<hash>.js, which the page asks for: a page and a worker from
different deploys never meet, as the page finds no file and does the work
itself.

Favicons and the link preview image stay URLs: browsers and crawlers ask
for them on their own.

Each module becomes a function that runs once and returns the names other
modules import from it, in the order the browser would evaluate them:
imports depth first, then the module, entry scripts in page order. This
relies on what assets/js keeps to: only `import { a, b as c } from "./x.js";`
on one line, from a path relative to the importing module (as
"../world/map.js") that stays inside the scripts' directory, only
`export const`, `export let`, `export class` and `export function`, async
or not, and no cycles (the build fails otherwise); and no module reassigning what it
exports, which is not checked (importers get a copy, not a live binding).

The 3D models' files (*models.js) go into the bundles packed, a quarter as
long and exact to the last digit (tools/pack_models.mjs).

The bundle's name carries no version, as the files' in general
(terraform/main.tf), so a page from just before a deploy still finds it.

The original files stay in <site_dir>, so pages still cached from before
keep working.

The stylesheet and the bundle are minified with esbuild: comments and
whitespace go and local names get shorter (index.html: 912 KB to
637 KB, or 401 KB to 353 KB with Brotli, when all of it was inline).

The bundles, the page's and the workers', are also compressed as far as
Brotli goes, into <name>.br beside each, which is what is uploaded under
the bundle's name (terraform/main.tf): CloudFront compresses what it
serves too, but lightly, about a third larger.

The bundle is checked with `node --check`, so the build fails rather
than ship a page whose scripts do not parse.

Usage: python3 -I tools/build_site.py <site_dir>   (needs cwebp, esbuild and node)
"""
import base64
import hashlib
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
from functools import cache
from pathlib import Path

STYLESHEET = re.compile(r'<link rel="stylesheet" href="/?([^"]+\.css)">')
MODULEPRELOAD = re.compile(r'[ \t]*<link rel="modulepreload" href="[^"]+">\n')
MODULE_SCRIPT = re.compile(r'([ \t]*)<script type="module" src="/?([^"]+\.js)"></script>\n')
IMPORT = re.compile(r'^import \{([^}]*)\} from "(\.\.?/[\w./-]+\.js)";\n', re.M)
EXPORT = re.compile(r"^export (const|let|class|(?:async )?function) ", re.M)
ASSET_PRELOAD = re.compile(r'[ \t]*<link rel="preload" href="[^"]+" as="(image|font)"[^>]*>\n')
FONT_URL = re.compile(r"url\((/assets/fonts/[^)]+\.woff2)\)")
IMG_SRC = re.compile(r'(<img src=)"(/assets/images/[^"]+\.png)"')
JS_DIR, WORKERS = "assets/js", ("world/worker.js", "render/treeworker.js")
PACK_MODELS = Path(__file__).resolve().parent / "pack_models.mjs"
SCRIPT_IMAGE = re.compile(r'()"(/assets/images/[^"]+\.png)"')


@cache
def data_url(site_dir, path):
    """The image at path as a data: URL, WebP when that is smaller."""
    png = (site_dir / path.lstrip("/")).read_bytes()
    with tempfile.TemporaryDirectory() as tmp:
        src, out = Path(tmp) / "in.png", Path(tmp) / "out.webp"
        src.write_bytes(png)
        subprocess.run(["cwebp", "-quiet", "-lossless", "-z", "9", "-exact", str(src), "-o", str(out)], check=True)
        webp = out.read_bytes()
    kind, data = ("webp", webp) if len(webp) < len(png) else ("png", png)
    return f"data:image/{kind};base64,{base64.b64encode(data).decode()}"


def inline_fonts(css, site_dir):
    return FONT_URL.sub(lambda m: "url(data:font/woff2;base64,%s)"
                        % base64.b64encode((site_dir / m.group(1).lstrip("/")).read_bytes()).decode(), css)


def inline_images(pattern, text, site_dir):
    return pattern.sub(lambda m: f'{m.group(1)}"{data_url(site_dir, m.group(2))}"', text)


def module_var(name):
    return "$" + re.sub(r"\W", "_", name[:-len(".js")])


def binding(spec):
    """An import's (exported name, local name), from "a" or "a as b"."""
    parts = spec.split()
    if len(parts) == 3 and parts[1] == "as":
        return parts[0], parts[2]
    if len(parts) != 1:
        sys.exit(f"cannot inline import {spec!r}")
    return parts[0], parts[0]


def resolve(importer, path):
    """The module `path` imported from `importer`, both relative to the
    scripts' directory."""
    name = posixpath.normpath(posixpath.join(posixpath.dirname(importer), path))
    if name.startswith("../"):
        sys.exit(f"{importer}: {path} is outside the scripts' directory")
    return name


@cache
def packed_models(path):
    """The module of 3D models at path, packed."""
    result = subprocess.run(["node", str(PACK_MODELS), str(path.resolve())], capture_output=True, text=True)
    if result.returncode:
        sys.exit(f"{path.name} could not be packed:\n" + result.stderr)
    return result.stdout


def bundle(js_dir, entries):
    """The entry modules and their imports as one module script."""
    sources, imports, wanted = {}, {}, {}

    def read(name):
        if name in sources:
            return
        text = packed_models(js_dir / name) if name.endswith("models.js") else (js_dir / name).read_text()
        imports[name] = [(resolve(name, dep), [binding(n) for n in names.split(",") if n.strip()])
                         for names, dep in IMPORT.findall(text)]
        body = EXPORT.sub(r"\1 ", IMPORT.sub("", text))
        leftover = re.search(r"^(import|export)\b.*", body, re.M)
        if leftover:
            sys.exit(f"{name}: cannot inline {leftover.group(0)!r}")
        sources[name] = body
        for dep, names in imports[name]:
            wanted.setdefault(dep, set()).update(n for n, _ in names)
            read(dep)

    order, state = [], {}

    def visit(name):
        if state.get(name) == "done":
            return
        if state.get(name) == "visiting":
            sys.exit(f"{name}: import cycle")
        state[name] = "visiting"
        for dep, _ in imports[name]:
            visit(dep)
        state[name] = "done"
        order.append(name)

    for entry in entries:
        read(entry)
        visit(entry)

    out = []
    for name in order:
        head = "".join(f"var {local} = {module_var(dep)}.{n};\n"
                       for dep, names in imports[name] for n, local in names)
        exported = ", ".join(f"{n}: {n}" for n in sorted(wanted.get(name, ())))
        out.append(f"/* {name} */\nvar {module_var(name)} = (function () {{\n"
                   f"{head}{sources[name]}return {{ {exported} }};\n}})();\n")
    code = minify("".join(out), "js")
    check_syntax(code)
    return code


def minify(text, loader):
    """The JavaScript or CSS text minified by esbuild."""
    result = subprocess.run(["esbuild", f"--loader={loader}", "--minify", "--log-level=warning"]
                            + (["--format=esm"] if loader == "js" else []),
                            input=text, capture_output=True, text=True)
    if result.returncode:
        sys.exit(f"esbuild could not minify the {loader}:\n" + result.stderr)
    return result.stdout


def check_syntax(code):
    """Fail the build if the bundle does not parse: a construct the
    inlining does not handle would otherwise ship a page that runs no
    script at all."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "bundle.mjs"
        path.write_text(code)
        result = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
    if result.returncode:
        sys.exit("the bundled scripts do not parse:\n" + result.stderr)


# Brotli at its strongest, from stdin to stdout, checked to come back the same.
BROTLI = '''
const { constants: c, brotliCompressSync, brotliDecompressSync } = require("node:zlib");
const text = require("node:fs").readFileSync(0);
const small = brotliCompressSync(text, { params: {
  [c.BROTLI_PARAM_QUALITY]: c.BROTLI_MAX_QUALITY, [c.BROTLI_PARAM_LGWIN]: c.BROTLI_MAX_WINDOW_BITS,
  [c.BROTLI_PARAM_MODE]: c.BROTLI_MODE_TEXT, [c.BROTLI_PARAM_SIZE_HINT]: text.length } });
if (!brotliDecompressSync(small).equals(text)) throw new Error("does not come back the same");
process.stdout.write(small);
'''


def write_bundle(path, code):
    """The bundle at path, and compressed beside it."""
    path.write_text(code)
    result = subprocess.run(["node", "-e", BROTLI], input=code.encode(), capture_output=True)
    if result.returncode:
        sys.exit(f"{path.name} could not be compressed:\n" + result.stderr.decode())
    path.with_name(path.name + ".br").write_bytes(result.stdout)
    print(f"{path.name}: {len(code.encode())} bytes, {len(result.stdout)} compressed")


def build_worker(site_dir, worker):
    """The worker as one script beside its source; returns its URL."""
    code = bundle(site_dir / JS_DIR, [worker])
    name = worker.replace(".js", f"-{hashlib.sha256(code.encode()).hexdigest()[:12]}.js")
    write_bundle(site_dir / JS_DIR / name, code)
    return f"/{JS_DIR}/{name}"


def build_page(page, site_dir, worker_urls):
    html = page.read_text()
    for worker, url in worker_urls.items():
        html = html.replace(f'"/{JS_DIR}/{worker}"', f'"{url}"')
    html = STYLESHEET.sub(lambda m: "<style>\n%s</style>" % minify(inline_fonts((site_dir / m.group(1)).read_text(), site_dir), "css"), html)
    html = MODULEPRELOAD.sub("", html)
    html = ASSET_PRELOAD.sub("", html)
    html = inline_images(IMG_SRC, html, site_dir)
    scripts = MODULE_SCRIPT.findall(html)
    if scripts:
        js_dir = site_dir / Path(scripts[0][1]).parent
        if any(site_dir / Path(src).parent != js_dir for _, src in scripts):
            sys.exit(f"{page.name}: module scripts in more than one directory")
        code = inline_images(SCRIPT_IMAGE, bundle(js_dir, [Path(src).name for _, src in scripts]), site_dir)
        name = f"{page.stem}.bundle.js"
        write_bundle(js_dir / name, code)
        url = f"/{js_dir.relative_to(site_dir)}/{name}"
        first = True

        def replace(m):
            nonlocal first
            if not first:
                return ""
            first = False
            return f'{m.group(1)}<script type="module" src="{url}"></script>\n'
        html = MODULE_SCRIPT.sub(replace, html)
        html = html.replace("</head>", f'  <link rel="modulepreload" href="{url}" fetchpriority="low">\n  </head>', 1)
    page.write_text(html)
    print(f"{page.name}: {len(html)} bytes")


def main(site_dir):
    if not shutil.which("cwebp"):
        sys.exit("cwebp not found (brew install webp)")
    if not shutil.which("esbuild"):
        sys.exit("esbuild not found (brew install esbuild)")
    if not shutil.which("node"):
        sys.exit("node not found (brew install node)")
    worker_urls = {worker: build_worker(site_dir, worker) for worker in WORKERS}
    for page in sorted(site_dir.glob("*.html")):
        build_page(page, site_dir, worker_urls)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
