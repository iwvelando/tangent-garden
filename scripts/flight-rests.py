"""The ways a Lorenz flight can stand on its own strands (#793).

Each face of the convex hull of the tube's centerline that holds the center
of mass is a rest: three strands touch the bed at once. For each: the turn
(degrees about x, then y) that puts it down, the size of the triangle and
how far inside it the center of mass falls, how level each wing's normal is
(0 faces a viewer at eye level), and how much of the length runs flatter
than 30 degrees, which the slicer supports.

  python scripts/flight-rests.py x,y,z end size diameter
"""
import sys
import numpy as np
from scipy.integrate import solve_ivp
from scipy.spatial import ConvexHull

seed = [float(v) for v in sys.argv[1].split(",")]
end, size, dia = map(float, sys.argv[2:5])
f = lambda t, p: [10 * (p[1] - p[0]), p[0] * (28 - p[2]) - p[1], p[0] * p[1] - 8 / 3 * p[2]]
sol = solve_ivp(f, (0, end), seed, method="DOP853", rtol=1e-12, atol=1e-12, dense_output=True)
t = np.linspace(0, end, 12001)
P = sol.sol(t).T
ds = np.linalg.norm(np.diff(P, axis=0), axis=1)
M = (P[1:] + P[:-1]) / 2
com = (M * ds[:, None]).sum(0) / ds.sum()


def normal(side):
    """The least-spread direction of one wing's strands."""
    w = side * P[:, 0] > 4
    q = P[w] - P[w].mean(0)
    return np.linalg.svd(q, full_matrices=False)[2][2]


wings = [normal(1), normal(-1)]
hull = ConvexHull(P)
seen = []
for simplex, eq in zip(hull.simplices, hull.equations):
    n = -eq[:3]  # up, once this face is down
    # turn about x, then y, taking n to +z
    ax = np.arctan2(n[1], n[2])
    ay = np.arctan2(-n[0], np.hypot(n[1], n[2]))
    X = np.array([[1, 0, 0], [0, np.cos(ax), -np.sin(ax)], [0, np.sin(ax), np.cos(ax)]])
    Y = np.array([[np.cos(ay), 0, np.sin(ay)], [0, 1, 0], [-np.sin(ay), 0, np.cos(ay)]])
    R = Y @ X
    assert np.allclose(R @ n, [0, 0, 1], atol=1e-9)
    Q = P @ R.T
    k = (size - dia) / np.ptp(Q, axis=0).max()
    tri = Q[simplex][:, :2] * k
    c = (R @ com)[:2] * k
    d = []
    for i in range(3):
        a, b = tri[i], tri[(i + 1) % 3]
        e = b - a
        L = np.linalg.norm(e)
        d.append((e[0] * (c - a)[1] - e[1] * (c - a)[0]) / L if L > 0 else 0)
    d = np.array(d)
    if not (np.all(d > 0) or np.all(d < 0)):
        continue
    z = (Q[:, 2] - Q[:, 2].min()) * k
    slope = np.degrees(np.arcsin(np.abs(np.diff(z)) / (ds * k)))
    flat = (slope < 30) & (z[1:] > 1)
    # separate contacts: runs of the strand within half a millimeter of the bed
    low = z < 0.5
    sites = int(np.count_nonzero(low[1:] & ~low[:-1]) + low[0])
    seen.append(dict(turn=np.degrees([ax, ay]), inside=np.abs(d).min(), span=np.ptp(tri, axis=0), sites=sites,
                     height=np.ptp(z) + dia, k=k, wing=[np.degrees(np.arcsin(abs((R @ w)[2]))) for w in wings],
                     flat=(ds[flat] * k).sum(), total=ds.sum() * k, com=(R @ com)[2] * k - Q[:, 2].min() * k))
seen.sort(key=lambda s: sum(s["wing"]))
print(f"{len(hull.simplices)} faces, {len(seen)} stable rests")
last = []
for s in seen:
    if any(np.abs(s["turn"] - l).max() < 3 for l in last):
        continue
    last.append(s["turn"])
    print("turn %7.2f %7.2f  sites %d  inside %4.1f mm  span %3.0f x %3.0f  height %3.0f  k %.2f  wings off level %2.0f %2.0f  flat %4.0f of %4.0f mm  center of mass %3.0f high" % (
        *s["turn"], s["sites"], s["inside"], *s["span"], s["height"], s["k"], *s["wing"], s["flat"], s["total"], s["com"]))
