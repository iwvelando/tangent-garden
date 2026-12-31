"""Where a Lorenz flight needs posts (#793), by flight-stand.py's beam model.

A post is a plain vertical rod from the disk to the strand above it, placed
only where it clears every other strand. Greedy: each next post is the one
that most reduces how far one newton moves the softest place.

  python scripts/flight-posts.py check
  python scripts/flight-posts.py x,y,z end size diameter clearance sink [tilt-x tilt-y]
"""
import importlib.util, json, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from scipy.sparse.linalg import splu

at = importlib.util.spec_from_file_location("stand", os.path.join(os.path.dirname(os.path.abspath(__file__)), "flight-stand.py"))
st = importlib.util.module_from_spec(at)
at.loader.exec_module(st)
# The tilts tried, or FLIGHT_TILTS="x0,x1,y0,y1,step" for a closer look.
near = [int(v) for v in os.environ.get("FLIGHT_TILTS", "-36,36,-36,36,12").split(",")]
FLIPS = (0, 180) if "FLIGHT_TILTS" not in os.environ else (0,)
XS, YS = range(near[0], near[1] + 1, near[4]), range(near[2], near[3] + 1, near[4])


def check():
    """The model against closed forms."""
    d = 3.0
    I = np.pi * d**4 / 64
    L = 100.0
    P = np.c_[np.linspace(0, L, 41), np.zeros(41), np.zeros(41)]
    e = np.c_[np.arange(40), np.arange(1, 41)]
    held = np.arange(41) == 0
    K, W = st.stiffness(P, e, d)
    sag, _ = st.stand(P, e, d, held)
    w = np.pi * d**2 / 4 * st.RHO * st.G
    print("cantilever, own weight: %.4f mm, wL^4/8EI = %.4f" % (sag, w * L**4 / (8 * st.E * I)))
    # A close spring held at one end and pulled along its axis through a
    # rigid arm to the axis: 8FD^3n/Gd^4 as the pitch falls.
    D, n = 40.0, 5
    for pitch in (8.0, 2.0):
        t = np.linspace(0, 2 * np.pi * n, 1201)
        P = np.c_[D / 2 * np.cos(t), D / 2 * np.sin(t), pitch * t / 2 / np.pi]
        e = np.c_[np.arange(1200), np.arange(1, 1201)]
        K, _ = st.stiffness(P, e, d)
        free = np.ones(6 * 1201, bool)
        free[:6] = False
        # A force on the axis is the same force at the end with its moment.
        F = np.zeros(6 * 1201)
        F[-4] = -1
        arm = np.array([0, 0, 0]) - np.r_[P[-1][:2], 0]
        F[-3:] = np.cross(arm, [0, 0, -1])
        u = np.zeros_like(F)
        u[free] = splu(K[free][:, free]).solve(F[free])
        # The axis point's motion with the end.
        z = u[-4] + np.cross(u[-3:], arm)[2]
        G = st.E / 2 / (1 + st.NU)
        print("spring, pitch %.0f: %.4f mm, 8FD^3n/Gd^4 = %.4f" % (pitch, -z, 8 * D**3 * n / (G * d**4)))


def tip(h, d):
    """A vertical post's stiffness at its top, held at its foot."""
    P = np.array([[0, 0, 0], [0, 0, h]], float)
    K, _ = st.stiffness(P, np.array([[0, 1]]), d)
    return K.toarray()[6:, 6:]


def posts(P, d, clearance, sink, most=6):
    """Greedy posts under path P (millimeters, z = 0 its lowest point)."""
    n = len(P)
    edges = np.c_[np.arange(n - 1), np.arange(1, n)]
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    held = sink - P[:, 2] >= d / 4
    K, W = st.stiffness(P, edges, d)
    free = np.ones(6 * n, bool)
    free[(6 * np.flatnonzero(held)[:, None] + np.arange(6)).ravel()] = False
    lu = splu(K[free][:, free])
    index = np.cumsum(free) - 1
    # Every other strand must clear the rod's axis by a tube and the gap.
    need = d + clearance
    cand = []
    for i in range(0, n, 3):
        if held[i] or P[i, 2] < 2 * d:
            continue
        # The solid's own rule: past pi (r + c/2) along the curve, a strand is
        # another strand, and clears the rod.
        far = np.abs(s - s[i]) > 0.85 * np.pi * need / 2
        under = far & (P[:, 2] < P[i, 2])
        beside = far & ~under
        h = np.hypot(P[:, 0] - P[i, 0], P[:, 1] - P[i, 1])
        if under.any() and h[under].min() < need or beside.any() and np.linalg.norm(P[beside] - P[i], axis=1).min() < need:
            continue
        cand.append(i)
    probe = [i for i in range(0, n, 12) if not held[i]]
    dofs = [6 * i + q for i in cand for q in range(6)] + [6 * i + q for i in probe for q in range(3)]
    B = np.zeros((free.sum(), len(dofs)))
    B[index[dofs], np.arange(len(dofs))] = 1
    X = lu.solve(B)
    C = X[index[dofs]]
    F = np.zeros(6 * n)
    F[2::6] = -W
    load = B.T @ lu.solve(F[free])
    m = 6 * len(cand)
    n3 = np.arange(len(probe))
    blocks = lambda A: np.linalg.eigvalsh(A).max()
    push = lambda C: blocks(C[m:, m:].reshape(len(probe), 3, len(probe), 3)[n3, :, n3])
    sag = lambda u: np.linalg.norm(u[m:].reshape(-1, 3), axis=1).max()
    out = [(None, sag(load), push(C))]
    chosen = []
    for _ in range(most):
        best = None
        for j, i in enumerate(cand):
            if any(np.hypot(*(P[i, :2] - P[c, :2])) < need for c in chosen):
                continue
            r = slice(6 * j, 6 * j + 6)
            M = np.linalg.inv(np.linalg.inv(tip(P[i, 2] + 0.5 * d - sink, d)) + C[r, r])
            Z = C[m:, r].reshape(len(probe), 3, 6)
            left = blocks(C[m:, m:].reshape(len(probe), 3, len(probe), 3)[n3, :, n3] - np.einsum("pij,jk,plk->pil", Z, M, Z))
            if best is None or left < best[0]:
                best = (left, j, i, M)
        if best is None:
            break
        _, j, i, M = best
        r = slice(6 * j, 6 * j + 6)
        load = load - C[:, r] @ M @ load[r]
        C = C - C[:, r] @ M @ C[r, :]
        chosen.append(i)
        out.append((i, sag(load), push(C)))
    return out, len(cand)


def nearest(P):
    """The least distance between strands, 2 units apart along the path."""
    from scipy.spatial import cKDTree
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    u = np.arange(0, s[-1], 0.05)
    Q = np.c_[[np.interp(u, s, P[:, k]) for k in range(3)]].T
    q = cKDTree(Q).query_pairs(2.5, output_type="ndarray")
    q = q[np.abs(q[:, 0] - q[:, 1]) * 0.05 > 2]
    return np.linalg.norm(Q[q[:, 0]] - Q[q[:, 1]], axis=1).min() if len(q) else 2.5


def tilted(args):
    P0, ax, ay, size, d, clearance, sink, wings, gap = args
    R = st.turn(ax, ay)
    Q = P0 @ R.T
    k = (size - d) / np.ptp(Q, axis=0).max()
    Q *= k
    Q[:, 2] -= Q[:, 2].min()
    out, cands = posts(Q, d, clearance, sink)
    air = gap * k - d
    L = np.linalg.norm(np.diff(Q, axis=0), axis=1)
    slope = np.degrees(np.arcsin(np.clip(np.abs(np.diff(Q[:, 2])) / L, 0, 1)))
    flat = L[(slope < 30) & (Q[1:, 2] > 1)].sum()
    level = [np.degrees(np.arcsin(min(1, abs((R @ w)[2])))) for w in wings]
    return ax, ay, out, cands, flat, L.sum(), np.ptp(Q[:, 2]) + d, level, [Q[i].tolist() + [round(i / (len(Q) - 1), 4)] if i is not None else None for i, _, _ in out], air


if __name__ == "__main__":
    if sys.argv[1] == "check":
        check()
        sys.exit()
    seed = [float(v) for v in sys.argv[1].split(",")]
    end, size, d, clearance, sink = map(float, sys.argv[2:7])
    P0 = st.solve(seed, end)
    wings = []
    for side in (1, -1):
        q = P0[side * P0[:, 0] > 4]
        wings.append(np.linalg.svd(q - q.mean(0), full_matrices=False)[2][2])
    one = len(sys.argv) > 8
    tilts = [(float(sys.argv[7]), float(sys.argv[8]))] if one else [(b + x, y) for b in FLIPS for x in XS for y in YS]
    gap = nearest(st.solve(seed, end, 8001))
    jobs = [(P0, *t, size, d, clearance, sink, wings, gap) for t in tilts]
    with ProcessPoolExecutor(4) as pool:
        rows = list(pool.map(tilted, jobs)) if not one else [tilted(jobs[0])]
    rows = [r for r in rows if one or r[9] >= clearance]
    print(len(rows), "tilts of", len(tilts), "keep the clearance")
    rank = lambda r: r[2][min(int(os.environ.get("FLIGHT_RANK", 6)), len(r[2]) - 1)][2]
    for ax, ay, out, cands, flat, L, height, level, where, air in sorted(rows, key=rank)[:7]:
        print("tilt %4.0f %4.0f  air %.2f  %3d places  height %3.0f  flat %4.0f of %4.0f  wings off level %2.0f %2.0f  posts:weight/newton mm " % (ax, ay, air, cands, height, flat, L, *level) + "  ".join("%d: %.2f/%.1f" % (k, a, b) for k, (_, a, b) in enumerate(out) if k <= 6))
        if one:
            print(json.dumps(where))
