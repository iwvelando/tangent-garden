"""Whether a flight's sliced supports can be reached, and whether its walls
follow the source (#793). Usage:

  python scripts/flight-support.py <dir> <name> <mode>...

Reads <name>.json and <name>.<mode>.toolpaths.json. Reach: from
each place the support touches (its interface), straight lines leave in 400
directions; it is reachable when a round tool of the given radius can come in
along one of them without touching a strand or a post. Resting: support that
starts on a strand and not on the plate or the disk leaves a mark there.
"""
import json, sys
import numpy as np
from scipy.spatial import cKDTree


def points(layers, kind, step):
    out = []
    for l in layers:
        for f, ps in l["paths"].items():
            if not f.startswith(kind):
                continue
            p = np.array(ps)
            n = np.maximum(1, np.ceil(np.hypot(p[:, 2] - p[:, 0], p[:, 3] - p[:, 1]) / step)).astype(int)
            i = np.repeat(np.arange(len(p)), n)
            u = (np.concatenate([np.arange(k) for k in n]) + 0.5) / n[i]
            out.append(np.c_[p[i, 0] + u * (p[i, 2] - p[i, 0]), p[i, 1] + u * (p[i, 3] - p[i, 1]), np.full(len(i), l["z"])])
    return np.concatenate(out) if out else np.zeros((0, 3))


name = sys.argv[2]
info = json.load(open(f"{sys.argv[1]}/{name}.json"))
r = info["Radius"]
lines = [np.array(m["Points"]) for m in info["Members"]]


def dense(L, h):
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(L, axis=0), axis=1))]
    u = np.arange(0, s[-1], h)
    return np.c_[[np.interp(u, s, L[:, k]) for k in range(3)]].T, u


C, arc, own = [], [], []
for j, L in enumerate(lines):
    p, u = dense(L, 0.2)
    C.append(p), arc.append(u), own.append(np.full(len(p), j))
C, arc, own = map(np.concatenate, (C, arc, own))
tree = cKDTree(C)
rods = []
for q in info["Request"].get("posts") or []:
    L, u = dense(lines[q["member"]], 0.2)
    top = L[min(len(L) - 1, int(round(q["at"] * u[-1] / 0.2)))]
    rods.append((top, q["diameter"] / 2))
stand = [C] + [np.c_[np.full((60, 2), t[:2]), np.linspace(0, t[2], 60)] for t, _ in rods]
solid, wide = np.concatenate(stand), np.concatenate([np.full(len(C), r)] + [np.full(60, d) for _, d in rods])
hard = cKDTree(solid)
local = np.array(info["Request"]["base"] and [info["BaseCenter"]] or [[0, 0]])[0]

for mode in sys.argv[3:]:
    layers = json.load(open(f"{sys.argv[1]}/{name}.{mode}.toolpaths.json"))
    wall = points(layers[:1], "Outer wall", 0.5)
    move = (wall[:, :2].min(0) + wall[:, :2].max(0)) / 2 - local
    # Outer walls beside the tubes, away from the disk and posts.
    W = points(layers, "Outer wall", 0.5)
    W = np.r_[W, points(layers, "Overhang wall", 0.5)]
    W[:, :2] -= move
    W[:, 2] -= 0.1  # a layer's middle
    top = info["Request"]["base"]["thickness"] if info["Request"].get("base") else 0
    W = W[W[:, 2] > top + 0.3]
    for t, d in rods:
        W = W[(np.hypot(W[:, 0] - t[0], W[:, 1] - t[1]) > d + 1) | (W[:, 2] > t[2] + d)]
    d, i = tree.query(W)
    print(f"{name} {mode}: walls to the source tube: a bead's middle runs {np.median(r - d):.2f} mm inside it, 1st to 99th percentile {np.percentile(r - d, 1):.2f} to {np.percentile(r - d, 99):.2f}, {len(W)} places")
    # Beads of different strands in one layer, near the closest places.
    close = tree.query_pairs(2 * r + 4, output_type="ndarray")
    sep = max(np.pi * (r + info["Clearance"] / 2), 1.5 * (2 * r + 4))
    close = close[(own[close[:, 0]] != own[close[:, 1]]) | (np.abs(arc[close[:, 0]] - arc[close[:, 1]]) > sep)]
    if len(close):
        gap = np.linalg.norm(C[close[:, 0]] - C[close[:, 1]], axis=1)
        least = np.inf
        for a, b in close[np.argsort(gap)][:400:10]:
            w = [W[(own[i] == own[e]) & (np.abs(arc[i] - arc[e]) < 6)] for e in (a, b)]
            for z in np.intersect1d(np.round(w[0][:, 2], 2), np.round(w[1][:, 2], 2)):
                u, v = (x[np.abs(x[:, 2] - z) < 0.01] for x in w)
                least = min(least, cKDTree(u).query(v)[0].min())
        print(f"   nearest beads of two strands in one layer: {least - 0.42:.2f} mm of air")
    U, F = points(layers, "Support", 1.0), points(layers, "Support interface", 1.0)
    if not len(U):
        print("   no supports")
        continue
    U[:, :2] -= move
    F[:, :2] -= move
    # Support with nothing below it in its own material or on the plate rests on the piece.
    cells = {}
    for a, b, z in np.round(U / [1, 1, 0.2]).astype(int):
        cells.setdefault((a, b), set()).add(z)
    lowest = [(a, b, z) for (a, b), zs in cells.items() for z in zs if z * 0.2 > top + 1 and not any((z - k) in cells.get((a + i, b + j), ()) for k in (1, 2, 3) for i in (-1, 0, 1) for j in (-1, 0, 1))]
    rest = np.array(lowest, float) * [1, 1, 0.2] if lowest else np.zeros((0, 3))
    if len(rest):
        near = hard.query(rest)[0]
        rest = rest[near < r + 1.5]
    # Straight ways out from the interface.
    n = 400
    k = np.arange(n) + 0.5
    ph, th = np.arccos(1 - 2 * k / n), np.pi * (1 + 5**0.5) * k
    dirs = np.c_[np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)]
    A = F[:: max(1, len(F) // 300)]
    line = f"   {len(F)} places of interface; starts on a strand at {len(rest)} places; reached from the open by a round tool of"
    for tool in (1.0, 2.0, 4.0):
        reached = np.zeros(len(A), int)
        for m, a in enumerate(A):
            out = np.ones(n, bool)
            # Start clear of the strand it holds up.
            for s in np.arange(2, 260, 2.0):
                p = a + dirs * s
                d, i = hard.query(p[out], distance_upper_bound=r + tool + 0.1)
                hit = np.isfinite(d)
                hit[hit] = d[hit] < wide[np.minimum(i[hit], len(wide) - 1)] + (tool if s > 6 + tool else 0)
                idx = np.flatnonzero(out)
                out[idx[hit | (p[out][:, 2] < tool)]] = False
                if not out.any():
                    break
            reached[m] = out.sum()
        line += f" {tool:.0f} mm: {100 * np.mean(reached > 0):.1f}%;"
    print(line)
