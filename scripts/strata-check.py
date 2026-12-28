"""Reopens #782's packages with lib3mf, sharing no code with the app, and
compares each one's sections with the flow's laws (docs/mathematics.md, Curves
that smooth themselves). Usage, with lib3mf, numpy and shapely installed:

    STRATA_REPORT=1 STRATA_OUT=<dir> go test ./physical -run TestStrataReport
    python scripts/strata-check.py <dir>

For each package: its unit, objects, whether the mesh is one closed, oriented
manifold, and its bounds. For each filled one, the section just under every
top: its area against A0 - 2 pi t at the printed scale, and whether it lies
inside the section before it. In a bowl, where later outlines sink, it is the
hollow left by the next outline that is measured. The polygon solver's outlines
are chosen by their area, so for a drawn loop this checks the mesh alone. Where strata-slices.mjs has left G-code, how far
the outer wall of each stratum's last layer runs from that section's edge.
"""

import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

import lib3mf
import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import polygonize, unary_union

wrapper = lib3mf.Wrapper()


def load(path):
    model = wrapper.CreateModel()
    reader = model.QueryReader("3mf")
    reader.SetStrictModeActive(True)
    reader.ReadFromFile(str(path))
    items = model.GetBuildItems()
    count = 0
    while items.MoveNext():
        count += 1
    meshes = model.GetMeshObjects()
    meshes.MoveNext()
    mesh = meshes.GetCurrentMeshObject()
    v = np.array([list(p.Coordinates) for p in mesh.GetVertices()], dtype=float)
    t = np.array([list(p.Indices) for p in mesh.GetTriangleIndices()], dtype=int)
    return model.GetUnit(), count, mesh.IsManifoldAndOriented(), v, t


def section(v, t, z):
    h = v[:, 2] - z
    up = h[t] > 0
    cut = up.any(axis=1) & ~up.all(axis=1)
    lines = []
    for tri in t[cut]:
        p = []
        for a, b in ((0, 1), (1, 2), (2, 0)):
            i, j = tri[a], tri[b]
            if (h[i] > 0) != (h[j] > 0):
                i, j = min(i, j), max(i, j)
                w = h[i] / (h[i] - h[j])
                p.append(tuple(np.round(v[i, :2] + w * (v[j, :2] - v[i, :2]), 7)))
        if len(p) == 2 and p[0] != p[1]:
            lines.append(LineString(p))
    faces = sorted(polygonize(unary_union(lines)), key=lambda f: -f.area)
    return faces


def outer_walls(gcode):
    """Each layer's outer wall points, along its arcs too, by the layer's top."""
    out, z, kind, at = {}, 0.0, "", (0.0, 0.0)
    for line in gcode.read_text().splitlines():
        if line.startswith("; Z_HEIGHT:"):
            z = round(float(line[11:]), 3)
        elif line.startswith("; FEATURE:"):
            kind = line[10:].strip()
        elif re.match(r"G[0123] ", line):
            word = {w[0]: float(w[1:]) for w in line.split(";")[0].split()[1:] if re.fullmatch(r"[A-Z]-?[\d.]+", w)}
            to = (word.get("X", at[0]), word.get("Y", at[1]))
            if kind == "Outer wall" and word.get("E", 0) > 0 and to != at:
                points = out.setdefault(z, [])
                if line[1] == "1":
                    points += [at, to]
                else:
                    cx, cy = at[0] + word.get("I", 0), at[1] + word.get("J", 0)
                    r, a0 = math.hypot(at[0] - cx, at[1] - cy), math.atan2(at[1] - cy, at[0] - cx)
                    turn = (math.atan2(to[1] - cy, to[0] - cx) - a0) % (2 * math.pi) or 2 * math.pi
                    if line[1] == "2":
                        turn -= 2 * math.pi
                    n = max(2, int(abs(turn) * r))
                    points += [(cx + r * math.cos(a0 + turn * k / n), cy + r * math.sin(a0 + turn * k / n)) for k in range(n + 1)]
            at = to
    return out


for path in sorted(Path(sys.argv[1]).glob("*.3mf")):
    about = json.loads(path.with_suffix(".json").read_text())
    unit, count, manifold, v, t = load(path)
    edges = Counter()
    for tri in t:
        for a, b in ((0, 1), (1, 2), (2, 0)):
            edges[(tri[a], tri[b])] += 1
    closed = all(n == 1 and edges.get((b, a)) == 1 for (a, b), n in edges.items())
    size = v.max(axis=0) - v.min(axis=0)
    print(f"{path.stem}: {str(unit).split('.')[-1]}, {count} object, manifold {manifold}, closed {closed}, "
          f"{size[0]:.1f} x {size[1]:.1f} x {size[2]:.1f} mm, {len(t)} triangles")
    gcode = path.parent / "slices" / f"{path.stem}.gcode"
    if gcode.exists():
        walls, far, places = outer_walls(gcode), 0.0, 0
        first = np.array(walls[min(walls)])
        mid = (first.max(axis=0) + first.min(axis=0)) / 2
        center = (v.max(axis=0)[:2] + v.min(axis=0)[:2]) / 2
        for s in about["strata"]["strata"]:
            z = round(s["top"], 3)
            edge = unary_union([f.boundary for f in section(v, t, z - 0.1)])
            for x, y in walls.get(z, []):
                far = max(far, edge.distance(Point(x - mid[0] + center[0], y - mid[1] + center[1])))
                places += 1
        print(f"    toolpaths: outer walls of the strata's last layers within {far:.2f} mm of their sections at {places} points")
    if about["form"] != "filled":
        continue
    strata = about["strata"]["strata"]
    whole = 2 * math.pi * about["strata"]["extinction"] * about["scale"] ** 2
    before, frame = None, about["radius"] - 2.5
    worst, nested, count = 0.0, True, 0
    bowl = about["order"] == "down"
    for i, s in enumerate(strata):
        if bowl and i + 1 == len(strata):
            break
        faces = section(v, t, s["top"] - 0.1)
        # The frame stands with the lowest stratum: keep what lies inside it.
        c = (v.max(axis=0)[:2] + v.min(axis=0)[:2]) / 2
        faces = [f for f in faces if max(math.hypot(x - c[0], y - c[1]) for x, y in f.exterior.coords) < frame]
        share = s["share"]
        if bowl:
            faces, share = [f for f in faces if not f.interiors], strata[i + 1]["share"]
        count += len(faces) != 1
        body = unary_union(faces)
        worst = max(worst, abs(body.area - whole * (1 - share)) / whole)
        if before is not None:
            nested = nested and before.contains(body)
        before = body
    print(f"    area law: worst {100 * worst:.3f}% of the seed's area; each section inside the last: {nested}; "
          f"sections that are not one piece: {count}")
