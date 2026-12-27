#!/usr/bin/env python3
"""Build app/WD_Womens_First_Team_Matchroom_vNN.html from dev/app-source.js.

  python3 dev/build.py NN         build version NN (removes older html files in app/)
  python3 dev/build.py --extract  recreate dev/app-source.js from the newest html

The page around the script (head, styles, body) is taken from the newest html in app/.
CSP hashes for the script and the style block are recomputed on every build.
"""
import base64, hashlib, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP, SRC, PKG = ROOT / "app", ROOT / "dev/app-source.js", ROOT / "package.json"
NAME = "WD_Womens_First_Team_Matchroom_v%d.html"
SCRIPT = re.compile(rb'(<script type="module" crossorigin>)(.*?)(</script>)', re.S)
STYLE = re.compile(rb'(<style rel="stylesheet" crossorigin>)(.*?)(</style>)', re.S)


def newest():
    files = [(int(m[1]), p) for p in APP.iterdir() if (m := re.fullmatch(r"WD_Womens_First_Team_Matchroom_v(\d+)\.html", p.name))]
    if not files:
        sys.exit("No Matchroom html in app/")
    return max(files)


def sha(data):
    return b"sha256-" + base64.b64encode(hashlib.sha256(data).digest())


def one(pattern, data, what):
    found = pattern.findall(data)
    if len(found) != 1:
        sys.exit(f"Expected one {what}, found {len(found)}")
    return found[0]


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    _, old_path = newest()
    page = old_path.read_bytes()
    if sys.argv[1] == "--extract":
        SRC.write_bytes(one(SCRIPT, page, "app script")[1])
        return print("Wrote", SRC.relative_to(ROOT))

    n = int(sys.argv[1])
    js = SRC.read_bytes()
    if b"</script" in js:
        sys.exit("The source contains </script, which would end the script early. Write <\\/script instead.")
    if one(re.compile(rb'const WD_VERSION = "v(\d+)"'), js, "WD_VERSION") != str(n).encode():
        sys.exit(f"WD_VERSION in dev/app-source.js is not v{n}")
    m = re.search(rb'const WD_CHANGES = \[\s*\{\s*v: "(\d+)"', js)
    if not m or int(m[1]) != n:
        sys.exit(f"The first WD_CHANGES entry is not version {n}")

    one(SCRIPT, page, "app script")
    style = one(STYLE, page, "style block")[1]
    page = SCRIPT.sub(lambda m: m[1] + js + m[3], page)
    csp = re.compile(rb"(script-src ')sha256-[^']+('[^;]*; style-src ')sha256-[^']+(')")
    page, count = csp.subn(lambda m: m[1] + sha(js) + m[2] + sha(style) + m[3], page, count=1)
    if count != 1:
        sys.exit("CSP line not found")

    out = APP / (NAME % n)
    out.write_bytes(page)
    for p in APP.glob("WD_Womens_First_Team_Matchroom_v*.html"):
        if p != out:
            p.unlink()
    pkg, count = re.subn(r'("version": ")\d+\.0\.0(")', rf"\g<1>{n}.0.0\2", PKG.read_text(encoding="utf-8"), count=1)
    if count != 1:
        sys.exit("version not found in package.json")
    PKG.write_text(pkg, encoding="utf-8")
    print("Built", out.relative_to(ROOT))


main()
