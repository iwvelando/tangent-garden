package physical

// A plaque under a height field (#774): the solid below heights at the nodes
// of a square grid, merged into larger triangles where they lie close to a
// plane.

import (
	"errors"
	"math"
	"math/cmplx"
)

const (
	// densityTile is the largest square two triangles may cover, in grid
	// steps: a power of two.
	densityTile = 64
	// densityFine is the share of the high rise the merged triangles may
	// stray from the grid's heights: a six-hundredth, 0.01 mm of 6. A share,
	// so that stretching the relief stretches its triangles and what shows is
	// how far they stray sideways.
	densityFine = 600
)

// fieldErrors bounds, for each node, how far the heights beneath it stray from
// the triangles that leave it out. Triangles split in two at the middle of
// their longest side, in turn a square's diagonal and a square's side: a
// square of side 2s splits at its center, and the four triangles that makes
// split at the middles of its sides, into halves of the squares of side s. A
// node's bound is its own height's distance from its long side plus the
// greatest bound of the nodes that split what it leaves, so nothing is lost
// down the chain, and both triangles along a side split together or neither
// does. A cell keep refuses is never merged.
func fieldErrors(g *densityGrid, keep func(i, j int) bool) []float32 {
	n := g.n
	e := make([]float32, n*n)
	z := g.rho
	inf := float32(math.Inf(1))
	for j := range n - 1 {
		for i := range n - 1 {
			if keep(i, j) {
				continue
			}
			// The cell's halves are cut by its two corners in the middle of a
			// side.
			if (i+j)%2 == 0 {
				e[j*n+i+1], e[(j+1)*n+i] = inf, inf
			} else {
				e[j*n+i], e[(j+1)*n+i+1] = inf, inf
			}
		}
	}
	at := func(i, j int) float32 {
		if i < 0 || j < 0 || i >= n || j >= n {
			return 0
		}
		return e[j*n+i]
	}
	bound := func(i, j int, a, b float64, below float32) {
		k := j*n + i
		own := float32(math.Abs(z[k] - (a+b)/2))
		e[k] = max(e[k], own+below)
	}
	for s := 1; s <= densityTile/2; s *= 2 {
		// The middles of sides of length 2s.
		half := s / 2
		for j := 0; j < n; j += s {
			for i := (s + j%(2*s)) % (2 * s); i < n; i += 2 * s {
				below := float32(0)
				if half > 0 {
					below = max(at(i-half, j-half), at(i+half, j-half), at(i-half, j+half), at(i+half, j+half))
				}
				if j%(2*s) == 0 {
					bound(i, j, z[j*n+i-s], z[j*n+i+s], below)
				} else {
					bound(i, j, z[(j-s)*n+i], z[(j+s)*n+i], below)
				}
			}
		}
		// The centers of squares of side 2s, whose diagonal runs to the
		// center of the square of side 4s that holds it.
		for j := s; j < n; j += 2 * s {
			for i := s; i < n; i += 2 * s {
				below := max(at(i-s, j), at(i+s, j), at(i, j-s), at(i, j+s))
				if rising(i/(2*s), j/(2*s)) {
					bound(i, j, z[(j-s)*n+i-s], z[(j+s)*n+i+s], below)
				} else {
					bound(i, j, z[(j-s)*n+i+s], z[(j+s)*n+i-s], below)
				}
			}
		}
	}
	return e
}

// rising says whether the diagonal of the square in this column and row of its
// size runs from its lower left: toward its parent's center, alternately. A
// tile's follows the same rule.
func rising(i, j int) bool { return (i+j)%2 == 0 }

// fieldSolid is the solid under heights over a floor: the grid's cells wholly
// inside the plaque, merged within tolerance, a strip from their staircase
// edge out to the plaque's circle, the wall and the flat bottom. The staircase
// is seen in order from the center, so its points carried out along their
// radii are the rim's, in order.
func fieldSolid(g *densityGrid, R, floor, tolerance float64, lim Limits) (*Mesh, error) {
	n := g.n
	in := make([]bool, n*n)
	for j := range n {
		for i := range n {
			in[j*n+i] = cmplx.Abs(g.at(i, j)) <= R-g.step/2
		}
	}
	cell := func(i, j int) bool {
		return i >= 0 && j >= 0 && i < n-1 && j < n-1 && in[j*n+i] && in[j*n+i+1] && in[(j+1)*n+i] && in[(j+1)*n+i+1]
	}
	stray := fieldErrors(g, cell)
	m := &Mesh{}
	vert := func(x complex128, z float64) int32 {
		m.V = append(m.V, real(x), imag(x), z)
		return int32(len(m.V)/3 - 1)
	}
	node := make([]int32, n*n)
	for k := range node {
		node[k] = -1
	}
	at := func(i, j int) int32 {
		k := j*n + i
		if node[k] < 0 {
			node[k] = vert(g.at(i, j), floor+g.rho[k])
		}
		return node[k]
	}
	halves := make([]uint8, n*n)
	count := 0
	// split draws the triangle with its long side from a to b and its right
	// angle at c, counterclockwise.
	var split func(ax, ay, bx, by, cx, cy int)
	split = func(ax, ay, bx, by, cx, cy int) {
		if len(m.T)/3+count > lim.Triangles {
			return
		}
		mx, my := (ax+bx)/2, (ay+by)/2
		fine := max(ax, bx, cx)-min(ax, bx, cx) == 1 && max(ay, by, cy)-min(ay, by, cy) == 1
		if !fine && float64(stray[my*n+mx]) > tolerance {
			split(cx, cy, ax, ay, mx, my)
			split(bx, by, cx, cy, mx, my)
			return
		}
		if fine {
			// Half a cell: the half with its right angle at the right, or at
			// the left.
			if i, j := min(ax, bx, cx), min(ay, by, cy); cell(i, j) {
				halves[j*n+i] |= 1 << uint(max(ax, bx, cx)-cx)
				count++
			}
			return
		}
		m.T = append(m.T, at(ax, ay), at(bx, by), at(cx, cy))
	}
	const T = densityTile
	for j := 0; j < n-1; j += T {
		for i := 0; i < n-1; i += T {
			if rising(i/T, j/T) {
				split(i+T, j+T, i, j, i+T, j)
				split(i, j, i+T, j+T, i, j+T)
			} else {
				split(i, j+T, i+T, j, i+T, j+T)
				split(i+T, j, i, j+T, i, j)
			}
		}
	}
	if len(m.T)/3+count > lim.Triangles {
		return nil, limitError{"number of triangles"}
	}
	for j := range n - 1 {
		for i := range n - 1 {
			h := halves[j*n+i]
			if h == 0 {
				continue
			}
			k := j*n + i
			up := rising(i, j)
			if h == 3 {
				// A whole cell takes the diagonal that climbs less: along the
				// slope, not down it, so that a ridge's side has no teeth.
				up = math.Abs(g.rho[k]-g.rho[k+n+1]) <= math.Abs(g.rho[k+1]-g.rho[k+n])
			}
			if h&1 != 0 {
				if up {
					m.T = append(m.T, at(i, j), at(i+1, j), at(i+1, j+1))
				} else {
					m.T = append(m.T, at(i+1, j), at(i+1, j+1), at(i, j+1))
				}
			}
			if h&2 != 0 {
				if up {
					m.T = append(m.T, at(i, j), at(i+1, j+1), at(i, j+1))
				} else {
					m.T = append(m.T, at(i, j), at(i+1, j), at(i, j+1))
				}
			}
		}
	}
	// The staircase, counterclockwise.
	next := map[int32]int32{}
	where := map[int32]complex128{}
	edge := func(i0, j0, i1, j1 int) {
		a := at(i0, j0)
		next[a] = at(i1, j1)
		where[a] = g.at(i0, j0)
	}
	first := int32(math.MaxInt32)
	for j := range n - 1 {
		for i := range n - 1 {
			if !cell(i, j) {
				continue
			}
			if !cell(i, j-1) {
				edge(i, j, i+1, j)
			}
			if !cell(i+1, j) {
				edge(i+1, j, i+1, j+1)
			}
			if !cell(i, j+1) {
				edge(i+1, j+1, i, j+1)
			}
			if !cell(i-1, j) {
				edge(i, j+1, i, j)
			}
		}
	}
	if len(next) == 0 {
		return nil, &FieldError{"grid", "The grid step is too coarse for the plaque."}
	}
	for a := range next {
		first = min(first, a)
	}
	var loop []int32
	for a := first; len(loop) <= len(next); {
		loop = append(loop, a)
		if a = next[a]; a == first {
			break
		}
	}
	if len(loop) != len(next) {
		return nil, errors.New("the grid's edge is not one loop")
	}
	top := make([]int32, len(loop))
	low := make([]int32, len(loop))
	for k, a := range loop {
		x := where[a]
		x *= complex(R/cmplx.Abs(x), 0)
		top[k] = vert(x, floor+g.between(x))
		low[k] = vert(x, 0)
	}
	for k := range loop {
		l := (k + 1) % len(loop)
		m.T = append(m.T, loop[k], top[k], top[l], loop[k], top[l], loop[l],
			top[k], low[k], low[l], top[k], low[l], top[l])
	}
	// The bottom in rings, each with every other point of the one outside it
	// and about twice as deep as its points are apart: a fan from the center,
	// or deep rings, would give the mesh check thousands of long triangles,
	// each to test against the whole plaque.
	for ring := low; ; {
		if len(ring) <= 16 {
			center := vert(0, 0)
			for k := range ring {
				m.T = append(m.T, center, ring[(k+1)%len(ring)], ring[k])
			}
			break
		}
		inward := math.Max(0.5, 1-4*math.Pi/float64(len(ring)))
		var inner []int32
		for k := 0; k < len(ring); k += 2 {
			v := ring[k]
			inner = append(inner, vert(complex(inward*m.V[3*v], inward*m.V[3*v+1]), 0))
		}
		for k := 0; k < len(ring); k += 2 {
			a, b := inner[k/2], inner[(k/2+1)%len(inner)]
			o, p := ring[k], ring[(k+1)%len(ring)]
			m.T = append(m.T, a, p, o, a, b, p)
			if k+1 < len(ring) {
				m.T = append(m.T, b, ring[(k+2)%len(ring)], p)
			}
		}
		ring = inner
	}
	if len(m.T)/3 > lim.Triangles || len(m.V)/3 > lim.Vertices {
		return nil, limitError{"number of triangles"}
	}
	return m, nil
}
