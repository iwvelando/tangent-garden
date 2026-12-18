# Research for #881: sum a result file's test seconds by candidate group.
import json, sys, re
groups = [
    ("existing replacement walk", r"^preset-study-3d-"),
    ("existing title walk", r"^notebook-consistency"),
    ("existing help walk (3D)", r"^help-text"),
    ("existing weight walk", r"^spatial-strokes"),
    ("folded walk", r"^x881-folded"),
    ("representative walk", r"^x881-representatives"),
    ("residual title+weight", r"^x881-residual"),
]
for path in sys.argv[1:]:
    r = json.load(open(path))
    print(f"== {r['fault']} ({r['wallSeconds']:.0f} s wall, {len(r['tests'])} tests)")
    for name, pat in groups:
        ts = [t for t in r["tests"] if re.search(pat, t["file"])]
        if not ts: continue
        bad = [t for t in ts if t["status"] != "passed"]
        print(f"  {name:28s} {sum(t['seconds'] for t in ts):7.1f} s  {len(ts)} tests  {'DETECTED ' + str(len(bad)) if bad else 'missed'}")
