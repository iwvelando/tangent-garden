"""Reopen a flight's 3MF with lib3mf's strict reader and measure it against
an independent solution (#793). Usage:

  python scripts/flight-check.py <dir> <name>...

<name>.json (TestFlightReport) gives the request and the similarity; the
path itself is solved again here by scipy's DOP853, or in closed form for
the vortex.
"""
import json, sys
import numpy as np
import lib3mf
from lib3mf import get_wrapper
from scipy.integrate import solve_ivp
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def turn(deg):
    a, b, c = np.radians(deg)
    X = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    Y = np.array([[np.cos(b), 0, np.sin(b)], [0, 1, 0], [-np.sin(b), 0, np.cos(b)]])
    Z = np.array([[np.cos(c), -np.sin(c), 0], [np.sin(c), np.cos(c), 0], [0, 0, 1]])
    return Z @ Y @ X


def truth(flight, seed, n=60001):
    f = flight["field"]
    lo, hi = flight.get("start", 0), flight.get("end", 0) or f["max"]
    t = np.linspace(lo, hi, n)
    s = np.array([seed["x"], seed["y"], seed["z"]], float)
    if f["x"] == "-y":
        c, d = np.cos(t), np.sin(t)
        P = np.c_[s[0] * c - s[1] * d, s[0] * d + s[1] * c, s[2] + f["a"] * t]
    else:
        g = lambda t, p: [10 * (p[1] - p[0]), p[0] * (f["a"] - p[2]) - p[1], p[0] * p[1] - 8 / 3 * p[2]]
        P = solve_ivp(g, (0, hi), s, method="DOP853", rtol=1e-13, atol=1e-13, dense_output=True).sol(t).T
    return P @ turn(flight["turn"]).T


def to_segments(q, A, B):
    d = B - A
    u = np.clip(np.einsum("ij,ij->i", q - A, d) / np.einsum("ij,ij->i", d, d), 0, 1)
    return np.linalg.norm(q - A - u[:, None] * d, axis=1)


def dense(L, step):
    """A polyline with points at most step apart along its own chords."""
    d = np.linalg.norm(np.diff(L, axis=0), axis=1)
    out = [L[:1]]
    for a, b, l in zip(L[:-1], L[1:], d):
        m = max(1, int(np.ceil(l / step)))
        out.append(a + (b - a) * (np.arange(1, m + 1) / m)[:, None])
    return np.concatenate(out)


def distance(q, P):
    """Distance from points q to the polyline P, by its nearest samples."""
    _, i = cKDTree(P).query(q)
    a, b = np.maximum(i - 1, 0), np.minimum(i + 1, len(P) - 1)
    return np.minimum(to_segments(q, P[a], P[np.maximum(i, a + 1)]), to_segments(q, P[np.minimum(i, b - 1)], P[b])), i


def read(path):
    w = get_wrapper()
    m = w.CreateModel()
    r = m.QueryReader("3mf")
    r.SetStrictModeActive(True)
    r.ReadFromFile(path)
    assert r.GetWarningCount() == 0, "warnings"
    assert m.GetUnit() == lib3mf.ModelUnit.MilliMeter
    out = []
    it = m.GetMeshObjects()
    while it.MoveNext():
        o = it.GetCurrentMeshObject()
        V = np.array([list(p.Coordinates) for p in o.GetVertices()], float)
        T = np.array([list(t.Indices) for t in o.GetTriangleIndices()], int)
        out.append((V, T, o.IsManifoldAndOriented()))
    return out


for name in sys.argv[2:]:
    info = json.load(open(f"{sys.argv[1]}/{name}.json"))
    meshes = read(f"{sys.argv[1]}/{name}.3mf")
    flight = info["Request"]["sources"][0]["flight"]
    r, k, off = info["Radius"], info["Scale"], np.array(info["Offset"])
    seeds = flight["field"]["seeds"]
    V, T, ok = meshes[0]
    n, comp = connected_components(coo_matrix((np.ones(len(T)), (T[:, 0], T[:, 1])), shape=(len(V), len(V))) + coo_matrix((np.ones(len(T)), (T[:, 1], T[:, 2])), shape=(len(V), len(V))), directed=False)
    # The package centers the part on the bed: undo it by the centerlines' own frame.
    lines = [dense(np.array(m["Points"], float), 0.05) for m in info["Members"]]
    paths = [truth(flight, s) * k + off for s in seeds]
    line_err = max(max(distance(P[::3], L)[0].max(), distance(L, P)[0].max()) for P, L in zip(paths, lines))
    ends = max(max(np.linalg.norm(P[0] - L[0]), np.linalg.norm(P[-1] - L[-1])) for P, L in zip(paths, lines))
    lo = np.min([L.min(0) for L in lines], axis=0)
    shift = V.min(0) - (lo - r)
    shift[2] = 0
    # Vertices against the true curves' tube.
    best = np.full(len(V), np.inf)
    owner = np.zeros(len(V), int)
    where = np.zeros(len(V))
    for j, P in enumerate(paths):
        d, i = distance(V - np.round(shift, 6), P)
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
        better = d < best
        best[better], owner[better], where[better] = d[better], j, s[i][better]
    # The least gap on the mesh between places on different strands (one
    # curve's counted only where they are far apart along it): the closest
    # places of the true curves, then the mesh's own triangles there.
    sep = np.pi * (r + info["Clearance"] / 2)
    c, co, cs = [], [], []
    for j, P in enumerate(paths):
        Q = dense(P[::6], 0.5)
        c.append(Q + np.round(shift, 6)), co.append(np.full(len(Q), j))
        cs.append(np.r_[0, np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=1))])
    c, co, cs = map(np.concatenate, (c, co, cs))
    gap = None
    for reach in (1, 2, 4, 8, 16, 32):
        q = cKDTree(c).query_pairs(2 * r + reach, output_type="ndarray")
        q = q[(co[q[:, 0]] != co[q[:, 1]]) | (np.abs(cs[q[:, 0]] - cs[q[:, 1]]) > max(sep, 1.5 * (2 * r + reach)))]
        if len(q):
            d = np.linalg.norm(c[q[:, 0]] - c[q[:, 1]], axis=1)
            site = q[np.argsort(d)[:: max(1, np.count_nonzero(d < d.min() + 0.5) // 40)]][:40]
            F = V[T]
            mid, fo, fs = F.mean(1), owner[T[:, 0]], where[T].mean(1)
            # Places about a quarter millimeter apart on each triangle.
            m = max(1, min(12, int(np.ceil(np.percentile(np.linalg.norm(F[:, 1] - F[:, 0], axis=1), 99) / 0.25))))
            w = [(i / m, j / m, 1 - (i + j) / m) for i in range(m + 1) for j in range(m + 1 - i)]
            gap = np.inf
            for g in site:
                side = []
                for e in g:
                    U = F[(fo == co[e]) & (np.abs(fs - cs[e]) < 5) & (np.linalg.norm(mid - c[e], axis=1) < 3 * r + 3)]
                    side.append(np.concatenate([a * U[:, 0] + b * U[:, 1] + h * U[:, 2] for a, b, h in w]))
                gap = min(gap, cKDTree(side[0]).query(side[1])[0].min())
            break
    # Facets as well as corners, against the true tube.
    skin = np.concatenate([V[T].mean(1), (V[T[:, 0]] + V[T[:, 1]]) / 2, (V[T[:, 1]] + V[T[:, 2]]) / 2]) - np.round(shift, 6)
    best = np.concatenate([best, np.min([distance(skin, P)[0] for P in paths], axis=0)])
    vol = abs(np.einsum("ij,ij->i", V[T[:, 0]], np.cross(V[T[:, 1]], V[T[:, 2]])).sum() / 6)
    size = np.ptp(np.concatenate([m[0] for m in meshes]), axis=0)
    print(f"{name}: objects {len(meshes)} manifold {[m[2] for m in meshes]} pieces {n} for {len(seeds)} seeds, {np.round(size, 2)} mm, volume {vol:.0f} mm3")
    print(f"   true path to centerline {line_err:.4f} mm, ends {ends:.4f}; mesh to true tube {best.min() - r:+.4f} to {best.max() - r:+.4f} mm; nearest strands on the mesh {gap if gap is None else round(float(gap), 3)} mm")
