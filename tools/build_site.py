"""Inline the stylesheet and the scripts into the site's pages.

Rewrites every *.html in <site_dir> in place, so a page arrives in one
request instead of one per stylesheet and module:

  <link rel="stylesheet" href="...">     -> <style> with the file's text
  <link rel="modulepreload" href="...">  -> dropped
  <script type="module" src="...">       -> one <script type="module"> with
                                            the entry modules and everything
                                            they import

Each module becomes a function that runs once and returns the names other
modules import from it, in the order the browser would evaluate them:
imports depth first, then the module, entry scripts in page order. This
relies on what assets/js keeps to: only `import { a, b } from "./x.js";`
on one line, only `export var` and `export function`, and no cycles (the
build fails otherwise); and no module reassigning what it exports, which
is not checked (importers get a copy, not a live binding).

The original files stay in <site_dir>, so pages still cached from before
keep working.

Usage: python3 -I tools/build_site.py <site_dir>
"""
import re
import sys
from pathlib import Path

STYLESHEET = re.compile(r'<link rel="stylesheet" href="/?([^"]+\.css)">')
MODULEPRELOAD = re.compile(r'[ \t]*<link rel="modulepreload" href="[^"]+">\n')
MODULE_SCRIPT = re.compile(r'([ \t]*)<script type="module" src="/?([^"]+\.js)"></script>\n')
IMPORT = re.compile(r'^import \{([^}]*)\} from "\./([\w-]+\.js)";\n', re.M)
EXPORT = re.compile(r"^export (var|function) ", re.M)


def module_var(name):
    return "$" + re.sub(r"\W", "_", name[:-len(".js")])


def bundle(js_dir, entries):
    """The entry modules and their imports as one module script."""
    sources, imports, wanted = {}, {}, {}

    def read(name):
        if name in sources:
            return
        text = (js_dir / name).read_text()
        imports[name] = [(dep, [n.strip() for n in names.split(",") if n.strip()])
                         for names, dep in IMPORT.findall(text)]
        body = EXPORT.sub(r"\1 ", IMPORT.sub("", text))
        leftover = re.search(r"^(import|export)\b.*", body, re.M)
        if leftover:
            sys.exit(f"{name}: cannot inline {leftover.group(0)!r}")
        sources[name] = body
        for dep, names in imports[name]:
            wanted.setdefault(dep, set()).update(names)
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
        head = "".join(f"var {n} = {module_var(dep)}.{n};\n"
                       for dep, names in imports[name] for n in names)
        exported = ", ".join(f"{n}: {n}" for n in sorted(wanted.get(name, ())))
        out.append(f"/* {name} */\nvar {module_var(name)} = (function () {{\n"
                   f"{head}{sources[name]}return {{ {exported} }};\n}})();\n")
    # A "</script" anywhere in the code would end the inline script early.
    return "".join(out).replace("</script", "<\\/script")


def build_page(page, site_dir):
    html = page.read_text()
    html = STYLESHEET.sub(lambda m: "<style>\n%s</style>" % (site_dir / m.group(1)).read_text(), html)
    html = MODULEPRELOAD.sub("", html)
    scripts = MODULE_SCRIPT.findall(html)
    if scripts:
        js_dir = site_dir / Path(scripts[0][1]).parent
        if any(site_dir / Path(src).parent != js_dir for _, src in scripts):
            sys.exit(f"{page.name}: module scripts in more than one directory")
        code = bundle(js_dir, [Path(src).name for _, src in scripts])
        first = True

        def replace(m):
            nonlocal first
            if not first:
                return ""
            first = False
            return f'{m.group(1)}<script type="module">\n{code}</script>\n'
        html = MODULE_SCRIPT.sub(replace, html)
    page.write_text(html)
    print(f"{page.name}: {len(html)} bytes")


def main(site_dir):
    for page in sorted(site_dir.glob("*.html")):
        build_page(page, site_dir)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
