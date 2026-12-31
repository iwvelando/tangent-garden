"""How a Lorenz flight stands on a disk (#793): every tilt, by a beam model.

The tube is a chain of round beams, held where it is sunk in the disk. An
estimate for comparing stands, not a strength: E = 2500 MPa, 1.24 g/cm3.
For each tilt: the places held, how far its own weight moves it, how far
one newton moves its softest place, how much of it runs flatter than 30
degrees, and how level the wings' normals are.

  python scripts/flight-stand.py x,y,z end size diameter sink [posts]
"""
import os
import sys
import numpy as np
from scipy.integrate import solve_ivp
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import splu

E, NU, RHO, G = float(os.environ.get("FLIGHT_E", 2500)), 0.36, 1.24e-6, 9.81


def solve(seed, end, n=900):
    f = lambda t, p: [10 * (p[1] - p[0]), p[0] * (28 - p[2]) - p[1], p[0] * p[1] - 8 / 3 * p[2]]
    sol = solve_ivp(f, (0, end), seed, method="DOP853", rtol=1e-11, atol=1e-11, dense_output=True)
    P = sol.sol(np.linspace(0, end, 20001)).T
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    u = np.linspace(0, s[-1], n)
    return np.c_[[np.interp(u, s, P[:, k]) for k in range(3)]].T


def turn(ax, ay):
    a, b = np.radians([ax, ay])
    X = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    Y = np.array([[np.cos(b), 0, np.sin(b)], [0, 1, 0], [-np.sin(b), 0, np.cos(b)]])
    return Y @ X


def stiffness(P, edges, d):
    """The frame's stiffness, each edge a round Euler-Bernoulli beam."""
    A, I = np.pi * d**2 / 4, np.pi * d**4 / 64
    J, Gm = 2 * I, E / (2 * (1 + NU))
    a, b = edges.T
    v = P[b] - P[a]
    L = np.linalg.norm(v, axis=1)
    x = v / L[:, None]
    h = np.where(np.abs(x[:, 2:3]) < 0.9, [[0, 0, 1.0]], [[1.0, 0, 0]])
    y = np.cross(h, x)
    y /= np.linalg.norm(y, axis=1)[:, None]
    z = np.cross(x, y)
    n = len(edges)
    K = np.zeros((n, 12, 12))

    def put(i, j, val):
        K[:, i, j] = val
        K[:, j, i] = val

    for i, val in ((0, E * A / L), (3, Gm * J / L)):
        put(i, i, val), put(i + 6, i + 6, val), put(i, i + 6, -val)
    k1, k2, k3, k4 = 12 * E * I / L**3, 6 * E * I / L**2, 4 * E * I / L, 2 * E * I / L
    for u, r, sg in ((1, 5, 1), (2, 4, -1)):
        put(u, u, k1), put(u + 6, u + 6, k1), put(u, u + 6, -k1)
        put(u, r, sg * k2), put(u, r + 6, sg * k2), put(r, u + 6, -sg * k2), put(u + 6, r + 6, -sg * k2)
        put(r, r, k3), put(r + 6, r + 6, k3), put(r, r + 6, k4)
    R = np.zeros((n, 12, 12))
    for q in range(4):
        R[:, 3 * q, 3 * q : 3 * q + 3], R[:, 3 * q + 1, 3 * q : 3 * q + 3], R[:, 3 * q + 2, 3 * q : 3 * q + 3] = x, y, z
    K = np.einsum("nji,njk,nkl->nil", R, K, R)
    dof = np.concatenate([6 * a[:, None] + np.arange(6), 6 * b[:, None] + np.arange(6)], axis=1)
    i, j = np.repeat(dof, 12, axis=1).ravel(), np.tile(dof, (1, 12)).ravel()
    W = np.zeros(len(P))
    np.add.at(W, a, L * A * RHO * G / 2), np.add.at(W, b, L * A * RHO * G / 2)
    return coo_matrix((K.ravel(), (i, j)), shape=(6 * len(P),) * 2).tocsc(), W


def stand(P, edges, d, held):
    K, W = stiffness(P, edges, d)
    free = np.ones(6 * len(P), bool)
    free[(6 * np.flatnonzero(held)[:, None] + np.arange(6)).ravel()] = False
    lu = splu(K[free][:, free])
    F = np.zeros(6 * len(P))
    F[2::6] = -W
    u = np.zeros(6 * len(P))
    u[free] = lu.solve(F[free])
    sag = np.linalg.norm(u.reshape(-1, 6)[:, :3], axis=1).max()
    # One newton at each of a spread of places, in its softest direction.
    at = np.arange(0, len(P), 15)
    at = at[~held[at]]
    dof = (6 * at[:, None] + np.arange(3)).ravel()
    where = np.cumsum(free) - 1
    B = np.zeros((free.sum(), len(dof)))
    B[where[dof], np.arange(len(dof))] = 1
    C = lu.solve(B)[where[dof]].reshape(len(at), 3, len(at), 3)
    push = np.linalg.eigvalsh(C[np.arange(len(at)), :, np.arange(len(at))]).max()
    return sag, push


def runs(mask):
    return int(np.count_nonzero(mask[1:] & ~mask[:-1]) + mask[0])


if __name__ == "__main__":
    seed = [float(v) for v in sys.argv[1].split(",")]
    end, size, d, sink = map(float, sys.argv[2:6])
    P0 = solve(seed, end)
    edges = np.c_[np.arange(len(P0) - 1), np.arange(1, len(P0))]
    wings = []
    for side in (1, -1):
        q = P0[side * P0[:, 0] > 4]
        wings.append(np.linalg.svd(q - q.mean(0), full_matrices=False)[2][2])
    rows = []
    step = 12
    for ax in np.arange(-180, 180, step):
        for ay in np.arange(-84, 85, step):
            R = turn(ax, ay)
            Q = P0 @ R.T
            k = (size - d) / np.ptp(Q, axis=0).max()
            Q = Q * k
            Q[:, 2] -= Q[:, 2].min()
            held = Q[:, 2] < sink - d / 4  # sunk to at least a quarter of the tube past the surface
            if not held.any():
                held = Q[:, 2] <= Q[:, 2].min() + 0.2
            sag, push = stand(Q, edges, d, held)
            L = np.linalg.norm(np.diff(Q, axis=0), axis=1)
            slope = np.degrees(np.arcsin(np.clip(np.abs(np.diff(Q[:, 2])) / L, 0, 1)))
            flat = L[(slope < 30) & (Q[1:, 2] > 1)].sum()
            level = [np.degrees(np.arcsin(min(1, abs((R @ w)[2])))) for w in wings]
            rows.append((max(level), ax, ay, runs(held), sag, push, flat, L.sum(), np.ptp(Q[:, 2]) + d, k, *level))
    rows = np.array(rows)
    show = lambda r: print("tilt %5.0f %4.0f  held at %d  own weight %7.2f mm  one newton %7.1f mm  flat %4.0f of %4.0f mm  height %3.0f  wings off level %2.0f %2.0f" % (*r[1:9], r[10], r[11]))
    print(len(rows), "tilts; standing (each wing within 35 degrees of level), stiffest first")
    up = rows[rows[:, 0] < 35]
    for r in up[np.argsort(up[:, 5])][:8]:
        show(r)
    print("any tilt, stiffest first")
    for r in rows[np.argsort(rows[:, 5])][:5]:
        show(r)
    print("as the field's axes stand")
    show(rows[(rows[:, 1] == 0) & (rows[:, 2] == 0)][0])
