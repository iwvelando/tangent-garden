"""Reopen a ribbon's 3MF with lib3mf's strict reader and measure it against
an independent solution (#799, #800). Usage:

  python scripts/ribbon-check.py <dir> <name>...

<name>.json (TestRibbonReport) gives the request and the similarity. The
frame is solved again here as the differential equation U' = -(U.T')T, its
return angle compared with the curve's writhe, and everything about faces,
creases and edges is read from the file's triangles alone.
"""
import json, sys
import numpy as np
import lib3mf
from lib3mf import get_wrapper
from scipy.integrate import solve_ivp
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree


def curve(q):
    """r, r' and r'' of the study's curve, written out again."""
    if q["format"] == "torus":
        p, k, R, a = q["p"], q["q"], q["radius"], q["tube"]
        def at(t):
            h, dh, ddh = R + a * np.cos(k * t), -a * k * np.sin(k * t), -a * k * k * np.cos(k * t)
            c, s = np.cos(p * t), np.sin(p * t)
            return (np.array([h * c, h * s, a * np.sin(k * t)]),
                    np.array([dh * c - p * h * s, dh * s + p * h * c, a * k * np.cos(k * t)]),
                    np.array([ddh * c - 2 * p * dh * s - p * p * h * c, ddh * s + 2 * p * dh * c - p * p * h * s, -a * k * k * np.sin(k * t)]))
        return at, 0, 2 * np.pi
    terms = [(w["frequency"], np.array([w["cosine"][c] for c in "xyz"], float), np.array([w["sine"][c] for c in "xyz"], float)) for w in q["harmonic"]["terms"]]
    def at(t):
        r = v = a = 0
        for w, A, B in terms:
            A_, B_ = (A[:, None], B[:, None]) if np.ndim(t) else (A, B)
            c, s = np.cos(w * t), np.sin(w * t)
            r, v, a = r + A_ * c + B_ * s, v + w * (B_ * c - A_ * s), a - w * w * (A_ * c + B_ * s)
        return r, v, a
    return at, q["harmonic"]["min"], q["harmonic"]["max"]


def frame(q, n):
    """The curve, T and the ribbon's D at n + 1 even parameters, and the
    transported normal's return angle."""
    at, lo, hi = curve(q)
    f = q["frame"]
    def rhs(t, y):
        r, v, a = at(t)
        s = np.linalg.norm(v)
        T = v / s
        dT = (a - T * (T @ a)) / s
        return np.r_[-(y[:3] @ dT) * T, s]
    _, v0, _ = at(lo)
    T0 = v0 / np.linalg.norm(v0)
    N = np.array([f["reference"][c] for c in "xyz"], float)
    U0 = N - T0 * (N @ T0)
    U0 /= np.linalg.norm(U0)
    t = np.linspace(lo, hi, n + 1)
    y = solve_ivp(rhs, (lo, hi), np.r_[U0, 0], method="DOP853", rtol=1e-12, atol=1e-13, t_eval=t).y
    U, s = y[:3].T, y[3]
    r, v, _ = at(t)
    r, T = r.T, (v / np.linalg.norm(v, axis=0)).T
    V = np.cross(T, U)
    alpha = np.arctan2(np.cross(U[0], U[-1]) @ T[0], U[0] @ U[-1])
    theta = f["angle"] + 2 * np.pi * f["twist"] * s / s[-1]
    if f["closure"] == "distribute" and np.linalg.norm(r[0] - r[-1]) < 1e-9:
        theta = theta - alpha * s / s[-1]
    D = U * np.cos(theta)[:, None] + V * np.sin(theta)[:, None]
    return t, r, T, D, alpha


def links(p, q):
    """Gauss linking integral of closed polylines, exact per pair."""
    a, b = p, np.roll(p, -1, 0)
    total = 0
    for c, d in zip(q, np.roll(q, -1, 0)):
        x, y, z, w = a - c, a - d, b - d, b - c
        def om(u, v, e):
            lu, lv, le = (np.linalg.norm(k, axis=1) for k in (u, v, e))
            dot = lambda m, n: np.einsum("ij,ij->i", m, n)
            return 2 * np.arctan2(dot(u, np.cross(v, e)), lu * lv * le + dot(u, v) * le + dot(v, e) * lu + dot(e, u) * lv)
        total += (om(x, y, z) + om(x, z, w)).sum()
    return total / (4 * np.pi)


def writhe(p):
    a, b = p, np.roll(p, -1, 0)
    n, total = len(p), 0
    for j in range(n):
        i = np.array([k for k in range(n) if k not in (j, (j + 1) % n, (j - 1) % n)])
        c, d = a[j], b[j]
        x, y, z, w = a[i] - c, a[i] - d, b[i] - d, b[i] - c
        dot = lambda m, k: np.einsum("ij,ij->i", m, k)
        def om(u, v, e):
            lu, lv, le = (np.linalg.norm(k, axis=1) for k in (u, v, e))
            return 2 * np.arctan2(dot(u, np.cross(v, e)), lu * lv * le + dot(u, v) * le + dot(v, e) * lu + dot(e, u) * lv)
        total += (om(x, y, z) + om(x, z, w)).sum()
    return total / (4 * np.pi)


def read(path):
    w = get_wrapper()
    m = w.CreateModel()
    r = m.QueryReader("3mf")
    r.SetStrictModeActive(True)
    r.ReadFromFile(path)
    assert r.GetWarningCount() == 0, "warnings"
    assert m.GetUnit() == lib3mf.ModelUnit.MilliMeter
    it, out = m.GetMeshObjects(), []
    while it.MoveNext():
        o = it.GetCurrentMeshObject()
        out.append((np.array([list(p.Coordinates) for p in o.GetVertices()], float),
                    np.array([list(t.Indices) for t in o.GetTriangleIndices()], int), o.IsManifoldAndOriented()))
    return out


def faces(V, T, sharp=40):
    """Smooth faces and crease loops from the triangles alone: neighbors
    whose planes differ by under `sharp` degrees are one face."""
    N = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    area = np.linalg.norm(N, axis=1) / 2
    N /= 2 * area[:, None]
    E = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), axis=1)
    who = np.tile(np.arange(len(T)), 3)
    order = np.lexsort((E[:, 1], E[:, 0]))
    E, who = E[order], who[order]
    same = np.all(E[1:] == E[:-1], axis=1)
    a, b, e = who[:-1][same], who[1:][same], E[:-1][same]
    flat = np.einsum("ij,ij->i", N[a], N[b]) > np.cos(np.radians(sharp))
    n, face = connected_components(coo_matrix((np.ones(flat.sum()), (a[flat], b[flat])), shape=(len(T),) * 2), directed=False)
    crease = e[~flat]
    nxt = {}
    for p, q in crease:
        nxt.setdefault(p, []).append(q)
        nxt.setdefault(q, []).append(p)
    loops, seen = [], set()
    if all(len(v) == 2 for v in nxt.values()):
        for p in nxt:
            if p in seen:
                continue
            loop, prev = [p], None
            while True:
                a, b = nxt[loop[-1]]
                q = a if a != prev else b
                prev = loop[-1]
                if q == p:
                    break
                loop.append(q)
            seen.update(loop)
            loops.append(loop)
    areas = np.bincount(face, weights=area)
    return n, areas, loops, len(nxt) and not loops


for name in sys.argv[2:]:
    info = json.load(open(f"{sys.argv[1]}/{name}.json"))
    q, rep = info["settings"]["source"]["ribbon"], info["ribbon"]
    # The print's own width, twist and closure stand in for the study's.
    q["frame"].update({k: v for k, v in info["settings"]["ribbon"].items() if k in ("width", "twist", "closure")})
    V, T, ok = read(f"{sys.argv[1]}/{name}.3mf")[0]
    k, off, h = info["scale"], np.array(info["offset"]), info["settings"]["thickness"]
    Nt, w = 20000, q["frame"]["width"]
    print(f"{name}: {len(V)} vertices, {len(T)} triangles, manifold and oriented {ok}, V-E+F = {len(V) - len(T) // 2}")
    if q["frame"]["kind"] == "frenet" or info["orientation"]["down"] != [0, 0, -1]:
        n, areas, loops, tangled = faces(V, T)
        print(f"   {n} faces of {', '.join(f'{a:.0f}' for a in areas)} mm2, {len(loops)} creases")
        continue
    t, r, tan, D, alpha = frame(q, Nt)
    r = r * k + off
    # The package stands the solid on the bed's middle.
    lo, hi = V.min(0), V.max(0)
    shift = np.r_[(lo + hi)[:2] / 2, 0]
    P = V - shift
    u = np.linspace(-w, w, 33) * k
    X = (r[:, None, :] + u[None, :, None] * D[:, None, :]).reshape(-1, 3)
    Xt = np.gradient(r[:, None, :] + u[None, :, None] * D[:, None, :], axis=0)
    Nn = np.cross(Xt, D[:, None, :]).reshape(-1, 3)
    Nn /= np.linalg.norm(Nn, axis=1)[:, None]
    _, i = cKDTree(X).query(P)
    # A corner's nearest place on the sheet is not its foot once the sheet
    # is turned over there, so the distance is taken along the sheet's own normal.
    off_sheet = np.abs(np.einsum("ij,ij->i", P - X[i], Nn[i]))
    # Facets as well: a broad face's centers from the sheet, and a square
    # edge's diagonals, whose middles should lie on the sheet's own edge.
    C = P[T].mean(1)
    _, c = cKDTree(X).query(C)
    d = np.abs(np.einsum("ij,ij->i", C - X[c], Nn[c]))
    facet = np.abs(d[d > 0.45 * h] - h / 2).max()
    place = np.array(info.get("EdgeOf") or [0] * len(T))
    stray = 0
    if info["settings"]["ribbon"]["edge"] == "square" and rep["closed"] and len(place) == len(T):
        S = P[T[place > 0]]
        L = np.stack([np.linalg.norm(S[:, a] - S[:, (a + 1) % 3], axis=1) for a in range(3)], 1).argmax(1)
        mid = (S[np.arange(len(S)), L] + S[np.arange(len(S)), (L + 1) % 3]) / 2
        rim = np.concatenate([X.reshape(Nt + 1, 33, 3)[:, 0], X.reshape(Nt + 1, 33, 3)[:, -1]])
        stray = cKDTree(rim).query(mid)[0].max()
    n, areas, loops, tangled = faces(V, T)
    vol = np.einsum("ij,ij->i", V[T[:, 0]], np.cross(V[T[:, 1]], V[T[:, 2]])).sum() / 6
    line = f"   corners {off_sheet.min():.4f} to {off_sheet.max():.4f} mm from the sheet ({h / 2} asked), facets within {facet:.4f} and edge within {stray:.4f} ({info['source']['chordError']:.4f} reported); volume {vol:.0f} mm3; return angle {np.degrees(alpha):+.4f} deg against the engine's {np.degrees(rep['holonomy']):+.4f}"
    core = r[:-1:40]
    if q["format"] == "torus":
        wr = writhe(r[:-1:50])
        line += f"; writhe {wr:.4f}, so {np.degrees(np.remainder(2 * np.pi * wr + np.pi, 2 * np.pi) - np.pi):+.3f} deg"
    print(line)
    if np.linalg.norm(r[0] - r[-1]) < 1e-6 and rep["closed"]:
        print(f"   {n} faces of {', '.join(f'{a:.0f}' for a in areas)} mm2, {len(loops)} creases" + ("" if tangled else ", " + ", ".join(f"{np.linalg.norm(V[l] - V[np.roll(l, -1)], axis=1).sum():.0f} mm winding {links(core + shift, V[l][::3]):+.3f}" for l in loops)))
    else:
        print(f"   {n} faces; an open strip's creases meet at its corners")
