"""How the built recipes stand: the beam model on each solid's own
centerline, sink and posts, as TestFlightReport wrote them, so the figures
cannot describe another piece.

  python scripts/flight-recipe.py <dir> <name>...

A strand is held where its underside lies at least a share of the tube's
width below the disk's top: a quarter is the stated rule, and a sixtieth
and a half show how much that choice matters. Posts rise from the disk's
top. Lists each contact: its place, depth, width at the disk's top, length.
"""
import importlib.util, json, os, sys
import numpy as np

at = importlib.util.spec_from_file_location("stand", os.path.join(os.path.dirname(os.path.abspath(__file__)), "flight-stand.py"))
st = importlib.util.module_from_spec(at)
at.loader.exec_module(st)

for name in sys.argv[2:]:
    info = json.load(open(f"{sys.argv[1]}/{name}.json"))
    q, r = info["Request"], info["Radius"]
    d, top = 2 * r, q["base"]["thickness"]
    lines = []
    for m in info["Members"]:
        L = np.array(m["Points"])
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(L, axis=0), axis=1))]
        u = np.linspace(0, s[-1], 1500)
        lines.append((u, np.c_[[np.interp(u, s, L[:, k]) for k in range(3)]].T))
    print(f"{name}: tube {d:g} mm, sunk {q['base']['sink']:g} in a {top:g} mm disk, {len(q.get('posts') or [])} posts")
    out = {}
    for j, (u, P) in enumerate(lines):
        depth = top - (P[:, 2] - r)
        for a, b in np.flatnonzero(np.diff(np.r_[0, (depth > 0).astype(int), 0])).reshape(-1, 2):
            D = depth[a:b].max()
            print(f"   {'strand %d ' % (j + 1) if len(lines) > 1 else ''}contact at {u[(a + b) // 2] / u[-1]:.2f}: {D:.2f} mm deep, {2 * np.sqrt(max(0, r * r - max(0, r - D) ** 2)):.1f} wide, {u[b - 1] - u[a]:.0f} long")
        for share in (1 / 60, 1 / 4, 1 / 2):
            held = [depth >= share * d - 1e-9]
            V, e, n = [P], [(i, i + 1) for i in range(len(P) - 1)], len(P)
            for p in info["Posts"] or []:
                if p["member"] != info["Members"][j]["ID"]:
                    continue
                i, k = int(np.argmin(np.linalg.norm(P - p["top"], axis=1))), 20
                V.append(np.c_[np.full((k, 2), P[i, :2]), np.linspace(top, P[i, 2], k + 1)[:-1]])
                held.append(np.arange(k) == 0)
                e += [(n + m, n + m + 1) for m in range(k - 1)] + [(n + k - 1, i)]
                n += k
            for E in (2500, 1500):
                st.E = float(E)
                if not held[0].any() and len(held) == 1:
                    got = (np.inf, np.inf)
                else:
                    got = st.stand(np.concatenate(V), np.array(e), d, np.concatenate(held))
                key = (share, E)
                old = out.get(key, (0, 0, 0))
                out[key] = (max(old[0], got[0]), max(old[1], got[1]), max(old[2], st.runs(held[0])))
    for share in (1 / 60, 1 / 4, 1 / 2):
        a, b = out[share, 2500], out[share, 1500]
        print(f"   held where {share * d:.1f} mm deep ({a[2]} places): own weight {a[0]:.2f} / {b[0]:.2f} mm, one newton {a[1]:.1f} / {b[1]:.1f} mm, E 2500 / 1500")
