package physical

import (
	"fmt"
	"math"
	"math/cmplx"
	"slices"
)

// Wrap carries a planar solid onto a bowl (docs/mathematics.md, Lace
// bowls). Its shape (bowlShape) is the cavity, a sphere of radius Inner or
// one with a flat foot, and the design surface floor beyond it, where the
// relief stands; Sphere is the sphere the plan is measured on, whose
// planar coordinates P are 2·Sphere.R·u. A planar vertex (P, z), its
// geodesic radius ρ on that sphere, goes to the design surface at
// meridian arclength κρ, turned to P's azimuth: the flat bottom (z = 0)
// to the cavity, the floor's height to the design surface, and higher
// levels along its normal, so floors and grooves keep their depths. The
// plaque's edge wall becomes the lip's annulus on z = 0. Above the floor
// the band's outside flares outward by t = Flare·s, s rising evenly from
// 0 at the geodesic radius BandTop to 1 at the lip, so the lip widens on a
// ramp rather than a step; the cavity never moves. Top is the full wall. Chord is the budget in millimeters for how far a
// flat triangle may stray from the surface it stands for, its edges' and
// centroid's images.
type Wrap struct {
	Sphere  Sphere
	Inner   float64
	Flare   float64
	BandTop float64
	Top     float64
	Chord   float64
	shape   *bowlShape
	grade   *wrapGrade
	// radial has openwork's sides run along the design sphere's normals from the
	// cavity up, where lines stand at different heights (#780). At one height a
	// foot leans them: its flat shortens the cavity's meridian, along which the
	// bottom is laid out by its share.
	radial bool
}

// wrapGrade is a plan whose top stands at a height of its own over each point,
// in place of one level (#780): top's above the cavity, along the design
// sphere's normal, where the planar solid's stands at plan. Sides stay straight
// between their ends. Openwork's band starts from top's height and ends at the
// lip's width, lip. Tip is where the surface comes to a point.
type wrapGrade struct {
	plan, lip float64
	top       func(complex128) float64
	tip       complex128
}

// NewWrap is the wrap onto a bowl with a cavity of radius inner, the
// design surface floor beyond it, the full wall, and a foot of diameter
// foot (0 for none) cutting flat the surface level above the cavity;
// flare and band are set after.
func NewWrap(inner, floor, wall, level, foot, chord float64) (Wrap, error) {
	b, err := newBowlShape(inner, floor, wall, level, foot)
	if err != nil {
		return Wrap{}, err
	}
	return Wrap{Sphere: Sphere{R: b.measure}, Inner: inner, Chord: chord, Top: wall, shape: b, BandTop: b.measure * math.Pi / 2}, nil
}

// WrapStats is what wrapping did: refinement rounds, edges split, and
// the greatest error measured at the final triangles' edge midpoints and
// centroids.
type WrapStats struct {
	Rounds int     `json:"rounds"`
	Split  int     `json:"split"`
	Chord  float64 `json:"chord"`
}

// point is a planar vertex's place on the bowl.
func (w Wrap) point(x, y, z float64) vec3 {
	r := math.Hypot(x, y)
	flare, high := w.Flare, w.Top
	if g := w.grade; g != nil {
		high = g.top(complex(x, y))
		if z == g.plan {
			z = high
		}
		if w.shape.floor == 0 {
			flare = g.lip - high
		}
	}
	u := r / (2 * w.Sphere.R)
	// The lip lies on the bed exactly: a point on the edge circle, to
	// rounding, is at the profile's end.
	lip := math.Abs(u*u-1) < 1e-9
	rho := w.Sphere.R * 2 * math.Atan(u)
	t := 0.0
	if flare != 0 {
		edge := w.Sphere.R * math.Pi / 2
		if rho > w.BandTop || lip {
			s := 1.0
			if !lip {
				s = math.Min(1, (rho-w.BandTop)/(edge-w.BandTop))
			}
			t = flare * s
		}
	}
	p := w.shape.place(rho, lip, z, t, w.Top)
	if w.radial && w.shape.floor == 0 {
		sin, cos := math.Sincos(rho / w.Sphere.R)
		if lip {
			sin, cos = 1, 0
		}
		// The flare moves each level by its share of the band's height.
		level := func(z float64) float64 { return w.Inner + z + t*z/high }
		out := level(z)
		if z < w.Top {
			from := w.shape.cavity(sin, cos)
			out = from + (level(w.Top)-from)*math.Max(z, 0)/w.Top
		}
		p = [2]float64{out * sin, out * cos}
	}
	cx, cy := 1.0, 0.0
	if r > 0 {
		cx, cy = x/r, y/r
	}
	return vec3{p[0] * cx, p[0] * cy, p[1]}
}

// edgeKey names an undirected edge.
func edgeKey(a, b int32) uint64 {
	if a > b {
		a, b = b, a
	}
	return uint64(a)<<32 | uint64(uint32(b))
}

// splitMarked replaces each triangle by its pieces once its marked edges
// are split at their midpoints mid[edge]: one split edge gives two
// triangles, two give three (the quadrilateral by its shorter diagonal,
// measured by length), three give four. Every triangle keeps its turn.
func splitMarked(tris [][3]int32, mid map[uint64]int32, length func(a, b int32) float64) [][3]int32 {
	next := make([][3]int32, 0, len(tris)+2*len(mid))
	for _, c := range tris {
		var m [3]int32
		n := 0
		for k := range 3 {
			m[k] = -1
			if id, ok := mid[edgeKey(c[k], c[(k+1)%3])]; ok {
				m[k] = id
				n++
			}
		}
		switch n {
		case 0:
			next = append(next, c)
		case 1:
			for k := range 3 {
				if m[k] >= 0 {
					a, b, o := c[k], c[(k+1)%3], c[(k+2)%3]
					next = append(next, [3]int32{a, m[k], o}, [3]int32{m[k], b, o})
				}
			}
		case 2:
			// The unsplit edge is a–b; o lies between the midpoints.
			for k := range 3 {
				if m[k] < 0 {
					a, b, o := c[k], c[(k+1)%3], c[(k+2)%3]
					mb, ma := m[(k+1)%3], m[(k+2)%3] // on b–o and o–a
					next = append(next, [3]int32{mb, o, ma})
					if length(a, mb) <= length(b, ma) {
						next = append(next, [3]int32{a, b, mb}, [3]int32{a, mb, ma})
					} else {
						next = append(next, [3]int32{a, b, ma}, [3]int32{b, mb, ma})
					}
				}
			}
		case 3:
			next = append(next, [3]int32{c[0], m[0], m[2]}, [3]int32{m[0], c[1], m[1]}, [3]int32{m[2], m[1], c[2]}, [3]int32{m[0], m[1], m[2]})
		}
	}
	return next
}

// strays is how far a triangle's image strays from the surface it stands
// for: the distance from the image of each edge's midpoint to that edge,
// and from the image of its centroid to its plane, given the images of its
// corners and the map of a point between them. A distance to the flat
// triangle, not to its midpoints' images, so that a surface met evenly
// but mapped unevenly (the lip's annulus, the flare's height) is not
// mistaken for a curved one.
func (w Wrap) strays(p [3]vec3, at func(f [3]float64) vec3) float64 {
	worst := 0.0
	for k := range 3 {
		var f [3]float64
		f[k], f[(k+1)%3] = 0.5, 0.5
		worst = math.Max(worst, segmentGap(at(f), p[k], p[(k+1)%3]))
		if w.grade != nil {
			// A graded top bends unevenly, as a disk's does (liftTop).
			for _, u := range [2]float64{0.25, 0.75} {
				f[k], f[(k+1)%3] = 1-u, u
				worst = math.Max(worst, segmentGap(at(f), p[k], p[(k+1)%3]))
			}
		}
	}
	q := at([3]float64{1.0 / 3, 1.0 / 3, 1.0 / 3})
	n := p[1].sub(p[0]).cross(p[2].sub(p[0]))
	if l := n.norm(); l > 0 {
		if w.grade != nil {
			for k := range 3 {
				f := [3]float64{1.0 / 6, 1.0 / 6, 1.0 / 6}
				f[k] = 2.0 / 3
				worst = math.Max(worst, math.Abs(at(f).sub(p[0]).dot(n))/l)
			}
		}
		return math.Max(worst, math.Abs(q.sub(p[0]).dot(n))/l)
	}
	return math.Max(worst, segmentGap(q, p[0], p[1]))
}

// heights is the wrap for a solid whose points already have their own heights: it
// lifts none, and its band still starts from them.
func (w Wrap) heights() Wrap {
	if w.grade != nil {
		own := *w.grade
		own.plan = math.NaN()
		w.grade = &own
	}
	return w
}

// fitting starts a record of the triangles found to fit, which no round measures
// again: a graded surface takes several rounds, and its measure is dear. Nil for
// a sphere, which takes one or two.
func (w Wrap) fitting() map[[3]int32]bool {
	if w.grade == nil {
		return nil
	}
	return map[[3]int32]bool{}
}

// past refuses a bowl over its ceiling of triangles.
func (w Wrap) past(lim Limits) error {
	if w.grade != nil {
		return &FieldError{"grade.high", fmt.Sprintf("The bowl would pass its ceiling of %s triangles: lower the high rise, reach it farther out, or choose a smaller bowl or wider lines.", grouped(float64(lim.Triangles)))}
	}
	return fmt.Errorf("the bowl would pass its ceiling of %d triangles: choose a smaller bowl, wider lines or a coarser grid step: %w", lim.Triangles, ErrLimit)
}

// stray is the share of the chord budget refinement aims for: a triangle's
// midpoints and centroid lie a little nearer its surface than its worst
// point, which the budget bounds.
const stray = 0.9

// segmentGap is the distance from q to the segment from a to b.
func segmentGap(q, a, b vec3) float64 {
	d := b.sub(a)
	t := 0.0
	if l := d.dot(d); l > 0 {
		t = math.Max(0, math.Min(1, q.sub(a).dot(d)/l))
	}
	return q.sub(vec3{a[0] + t*d[0], a[1] + t*d[1], a[2] + t*d[2]}).norm()
}

// thickness is a triangle's least height, over its longest side.
func thickness(p [3]vec3) float64 {
	long := math.Max(p[1].sub(p[0]).norm(), math.Max(p[2].sub(p[1]).norm(), p[0].sub(p[2]).norm()))
	return p[1].sub(p[0]).cross(p[2].sub(p[0])).norm() / long
}

// refineFace refines one flat face of a planar solid, at height z, before
// it is joined to anything: a triangle whose image strays splits its
// longest inner edge (in both its triangles), and Lawson's flips then
// restore a Delaunay shape, so that fan slivers across a plain region
// become well-shaped triangles in proportion to its area. Loop edges,
// which walls share, are never split here; WrapBowl splits any that
// stray. New points are appended to pts.
func (w Wrap) refineFace(pts []complex128, tris [][3]int32, z float64, lim Limits) ([]complex128, [][3]int32, error) {
	img := func(i int32) vec3 { return w.point(real(pts[i]), imag(pts[i]), z) }
	length := func(a, b int32) float64 { return img(a).sub(img(b)).norm() }
	pts, tris = w.seedFace(pts, tris, z)
	if len(tris) > lim.Triangles {
		return nil, nil, w.past(lim)
	}
	flip(pts, tris)
	fits := w.fitting()
	for round := 0; ; round++ {
		uses := make(map[uint64]int8, 3*len(tris))
		for _, t := range tris {
			for k := range 3 {
				uses[edgeKey(t[k], t[(k+1)%3])]++
			}
		}
		mid := map[uint64]int32{}
		var order [][2]int32
		for _, t := range tris {
			if fits[t] {
				continue
			}
			p := [3]vec3{img(t[0]), img(t[1]), img(t[2])}
			at := func(f [3]float64) vec3 {
				x := complex(f[0], 0)*pts[t[0]] + complex(f[1], 0)*pts[t[1]] + complex(f[2], 0)*pts[t[2]]
				return w.point(real(x), imag(x), z)
			}
			if w.strays(p, at) <= stray*w.Chord {
				if fits != nil {
					fits[t] = true
				}
				continue
			}
			// A graded top's slivers are WrapBowl's too: beside a loop edge
			// that crosses the crease where full height begins, splits here
			// would crowd up to it, each round four times nearer.
			if w.grade != nil && thickness(p) < 2*w.Chord {
				continue
			}
			// The longest edge, unless it is a loop edge: that one strays
			// with the walls beside it, and WrapBowl splits it in both.
			best, ba, bb := -1.0, int32(-1), int32(-1)
			loop := false
			for k := range 3 {
				a, b := t[k], t[(k+1)%3]
				if l := p[k].sub(p[(k+1)%3]).norm(); l > best {
					best, ba, bb = l, a, b
					loop = uses[edgeKey(a, b)] < 2
				}
			}
			if loop {
				continue
			}
			if ba >= 0 {
				if _, ok := mid[edgeKey(ba, bb)]; !ok {
					mid[edgeKey(ba, bb)] = -1
					order = append(order, [2]int32{ba, bb})
				}
			}
		}
		// Flips serve a face's open regions; where its image bends within a
		// sliver of the plane (a foot's rounded edge, raised), they can
		// undo the splits, and WrapBowl's conforming splits finish it.
		if len(order) == 0 || round >= 24 {
			return pts, tris, nil
		}
		for _, e := range order {
			mid[edgeKey(e[0], e[1])] = int32(len(pts))
			pts = append(pts, (pts[e[0]]+pts[e[1]])/2)
		}
		tris = splitMarked(tris, mid, length)
		if len(tris) > lim.Triangles {
			return nil, nil, w.past(lim)
		}
		flip(pts, tris)
	}
}

// seedFace places quasi-uniform points across a face's open regions
// before refinement: a Fibonacci lattice on the sphere at the face's
// height, spaced about the chord budget's edge length, projected back to
// the plane. Each point strictly inside a triangle of the face, and at
// least half a spacing from the corners of the piece of it that holds it,
// splits that piece in three; flips then make the face Delaunay, so plain
// regions become well-shaped triangles rather than slivers fanned from
// their edges. The seeds, not the triangles, are bucketed: a fan sliver
// spans the whole face, and bucketing it under every cell it crosses
// would cost far more memory than the face itself.
func (w Wrap) seedFace(pts []complex128, tris [][3]int32, z float64) ([]complex128, [][3]int32) {
	radius := w.Inner + z
	// An equilateral triangle of edge L strays L²/(6ρ) at its centroid.
	L := 0.8 * math.Sqrt(6*radius*w.Chord)
	n := int(math.Ceil(4 * math.Pi * radius * radius / (0.866 * L * L)))
	if n < 8 || len(tris) == 0 {
		return pts, tris
	}
	lo, hi := pts[tris[0][0]], pts[tris[0][0]]
	for _, t := range tris {
		for _, i := range t {
			lo = complex(math.Min(real(lo), real(pts[i])), math.Min(imag(lo), imag(pts[i])))
			hi = complex(math.Max(real(hi), real(pts[i])), math.Max(imag(hi), imag(pts[i])))
		}
	}
	type seed struct {
		x       complex128
		spacing float64
	}
	var seeds []seed
	if g := w.grade; g != nil && z == g.plan && real(g.tip) > real(lo) && real(g.tip) < real(hi) && imag(g.tip) > imag(lo) && imag(g.tip) < imag(hi) {
		// A vertex stands where the surface comes to a point.
		seeds = append(seeds, seed{w.grade.tip, 1e-3})
	}
	golden := math.Pi * (3 - math.Sqrt(5))
	for k := range n {
		cz := 1 - (2*float64(k)+1)/float64(n)
		if cz <= 0 {
			break
		}
		r := math.Sqrt(1 - cz*cz)
		cx, cy := r*math.Cos(golden*float64(k)), r*math.Sin(golden*float64(k))
		x := complex(2*w.Sphere.R*cx/(1+cz), 2*w.Sphere.R*cy/(1+cz))
		if real(x) < real(lo) || imag(x) < imag(lo) || real(x) > real(hi) || imag(x) > imag(hi) {
			continue
		}
		seeds = append(seeds, seed{x, L / radius * w.Sphere.R / w.Sphere.Factor(x)})
	}
	cell := math.Max(L, math.Max(real(hi-lo), imag(hi-lo))/256)
	nx, ny := int((real(hi)-real(lo))/cell)+1, int((imag(hi)-imag(lo))/cell)+1
	at := func(x complex128) (int, int) {
		return int((real(x) - real(lo)) / cell), int((imag(x) - imag(lo)) / cell)
	}
	buckets := make([][]int32, nx*ny)
	for k, sd := range seeds {
		i, j := at(sd.x)
		buckets[j*nx+i] = append(buckets[j*nx+i], int32(k))
	}
	inside := func(tr [3]int32, x complex128) bool {
		a, b, c := pts[tr[0]], pts[tr[1]], pts[tr[2]]
		return cross(b-a, x-a) > 0 && cross(c-b, x-b) > 0 && cross(a-c, x-c) > 0
	}
	original := len(tris)
	var mine []int32
	var pieces []int32
	for t := range original {
		tr := tris[t]
		a, b, c := pts[tr[0]], pts[tr[1]], pts[tr[2]]
		i0, j0 := at(complex(math.Min(real(a), math.Min(real(b), real(c))), math.Min(imag(a), math.Min(imag(b), imag(c)))))
		i1, j1 := at(complex(math.Max(real(a), math.Max(real(b), real(c))), math.Max(imag(a), math.Max(imag(b), imag(c)))))
		mine = mine[:0]
		for j := max(j0, 0); j <= min(j1, ny-1); j++ {
			for i := max(i0, 0); i <= min(i1, nx-1); i++ {
				for _, k := range buckets[j*nx+i] {
					if inside(tr, seeds[k].x) {
						mine = append(mine, k)
					}
				}
			}
		}
		if len(mine) == 0 {
			continue
		}
		// In seed order, whatever the buckets' order.
		slices.Sort(mine)
		pieces = append(pieces[:0], int32(t))
		for _, k := range mine {
			sd := seeds[k]
			for _, q := range pieces {
				pc := tris[q]
				if !inside(pc, sd.x) {
					continue
				}
				half := sd.spacing / 2
				if cmplx.Abs(sd.x-pts[pc[0]]) < half || cmplx.Abs(sd.x-pts[pc[1]]) < half || cmplx.Abs(sd.x-pts[pc[2]]) < half {
					break
				}
				p := int32(len(pts))
				pts = append(pts, sd.x)
				tris[q] = [3]int32{pc[0], pc[1], p}
				tris = append(tris, [3]int32{pc[1], pc[2], p}, [3]int32{pc[2], pc[0], p})
				pieces = append(pieces, int32(len(tris)-2), int32(len(tris)-1))
				break
			}
		}
	}
	return pts, tris
}

// inStep marks more edges to split: the other long side of each needle that has
// one marked, where its base is under two budgets. A tall side's slope is a fan of
// them, and the middle of a side split alone may bend by a budget, past the needle
// beside it, half its base wide there; split together, the two bend as one.
func (w Wrap) inStep(tris [][3]int32, mid map[uint64]int32, order [][2]int32, length func(a, b int32) float64) [][2]int32 {
	var pairs [][2][2]int32
	for _, t := range tris {
		var l [3]float64
		for k := range 3 {
			l[k] = length(t[k], t[(k+1)%3])
		}
		k := 0
		for j := range 3 {
			if l[j] < l[k] {
				k = j
			}
		}
		if a, b := (k+1)%3, (k+2)%3; l[k] < 2*w.Chord && 4*l[k] < math.Min(l[a], l[b]) {
			pairs = append(pairs, [2][2]int32{{t[a], t[(a+1)%3]}, {t[b], t[(b+1)%3]}})
		}
	}
	for more := true; more; {
		more = false
		for _, p := range pairs {
			_, one := mid[edgeKey(p[0][0], p[0][1])]
			_, two := mid[edgeKey(p[1][0], p[1][1])]
			if one == two {
				continue
			}
			e := p[0]
			if one {
				e = p[1]
			}
			mid[edgeKey(e[0], e[1])] = -1
			order, more = append(order, e), true
		}
	}
	return order
}

// WrapBowl wraps the planar solid m onto the bowl, splitting at their
// planar midpoints any edges whose images still stray (the longest edge of
// a straying triangle, in both its triangles), so the mesh stays closed
// with nothing welded. Faces refined by refineFace need little here. m is
// left unchanged.
func WrapBowl(m *Mesh, w Wrap, lim Limits) (*Mesh, WrapStats, error) {
	var st WrapStats
	if w.shape == nil || !(w.Chord > 0) || !(w.Inner > 0) || !(w.Sphere.R > 0) {
		return nil, st, fmt.Errorf("a bowl needs its shape, a positive radius and chord budget")
	}
	v := append([]float64(nil), m.V...)
	tris := make([][3]int32, len(m.T)/3)
	for i := range tris {
		tris[i] = [3]int32{m.T[3*i], m.T[3*i+1], m.T[3*i+2]}
	}
	// A graded top's points take its height, and so do those that split it; a
	// side's lie between their neighbors.
	var top []bool
	var lifted func(x, y float64) float64
	if g := w.grade; g != nil {
		lifted = func(x, y float64) float64 { return g.top(complex(x, y)) }
		top = make([]bool, len(v)/3)
		for i := range top {
			if top[i] = v[3*i+2] == g.plan; top[i] {
				v[3*i+2] = lifted(v[3*i], v[3*i+1])
			}
		}
		w = w.heights()
	}
	at := func(i int32) vec3 { return w.point(v[3*i], v[3*i+1], v[3*i+2]) }
	images := make([]vec3, 0, len(v)/3)
	for i := range int32(len(v) / 3) {
		images = append(images, at(i))
	}
	length := func(a, b int32) float64 { return images[a].sub(images[b]).norm() }
	error := func(t [3]int32) float64 {
		p := [3]vec3{images[t[0]], images[t[1]], images[t[2]]}
		return w.strays(p, func(f [3]float64) vec3 {
			var q [3]float64
			for k := range 3 {
				q[k] = f[0]*v[3*t[0]+int32(k)] + f[1]*v[3*t[1]+int32(k)] + f[2]*v[3*t[2]+int32(k)]
			}
			if top != nil && (f[0] == 0 || top[t[0]]) && (f[1] == 0 || top[t[1]]) && (f[2] == 0 || top[t[2]]) {
				q[2] = lifted(q[0], q[1])
			}
			return w.point(q[0], q[1], q[2])
		})
	}
	fits := w.fitting()
	for {
		mid := map[uint64]int32{}
		var order [][2]int32
		for _, t := range tris {
			if fits[t] {
				continue
			}
			if error(t) <= stray*w.Chord {
				if fits != nil {
					fits[t] = true
				}
				continue
			}
			best, ba, bb := -1.0, t[0], t[1]
			for k := range 3 {
				if l := length(t[k], t[(k+1)%3]); l > best {
					best, ba, bb = l, t[k], t[(k+1)%3]
				}
			}
			if _, ok := mid[edgeKey(ba, bb)]; !ok {
				mid[edgeKey(ba, bb)] = -1
				order = append(order, [2]int32{ba, bb})
			}
		}
		if len(order) == 0 {
			break
		}
		if w.radial {
			order = w.inStep(tris, mid, order, length)
		}
		st.Rounds++
		if st.Rounds > 60 {
			return nil, st, fmt.Errorf("refining the bowl did not settle in 60 rounds")
		}
		for _, e := range order {
			a, b := e[0], e[1]
			n := int32(len(v) / 3)
			v = append(v, (v[3*a]+v[3*b])/2, (v[3*a+1]+v[3*b+1])/2, (v[3*a+2]+v[3*b+2])/2)
			if top != nil {
				if top = append(top, top[a] && top[b]); top[n] {
					v[3*n+2] = lifted(v[3*n], v[3*n+1])
				}
			}
			images = append(images, at(n))
			mid[edgeKey(a, b)] = n
			st.Split++
		}
		tris = splitMarked(tris, mid, length)
		if len(tris) > lim.Triangles {
			return nil, st, w.past(lim)
		}
	}
	out := &Mesh{V: make([]float64, 0, len(images)*3), T: make([]int32, 0, 3*len(tris))}
	for _, p := range images {
		out.V = append(out.V, p[0], p[1], p[2])
	}
	for _, t := range tris {
		out.T = append(out.T, t[0], t[1], t[2])
		st.Chord = math.Max(st.Chord, error(t))
	}
	return out, st, nil
}

// SolidifyBowl builds the planar solid with every flat face refined for
// the wrap, then wraps it.
func SolidifyBowl(c *Contours, b Base, lv Levels, w Wrap, lim Limits) (*Mesh, WrapStats, error) {
	m, err := solidify(c, b, lv, lim, func(pts []complex128, tris [][3]int32, z float64) ([]complex128, [][3]int32, error) {
		return w.refineFace(pts, tris, z, lim)
	})
	if err != nil {
		return nil, WrapStats{}, err
	}
	return WrapBowl(m, w, lim)
}

// BowlReport describes a prepared bowl, in millimeters. Inner is the
// cavity's radius and Design the design sphere's, where widths and gaps
// are measured; Lip is the lip's width from the cavity out, Band the
// plain band asked above it along the design sphere, Plain the plain
// shell actually left between the lip and the lace's cut (wider than Band
// when a clean rim or crop cuts the lace lower), Flare how far the band's
// outside flares toward the lip. Footprint is the outside diameter at the
// lip, Opening the mouth's, Height the crown's top above the bed. Chord
// is the budget and Wrap what refinement measured. Problems, Narrow,
// Fused and Simplified are the solid's planar marks carried to the bowl's
// outside: x, y, z each, and for problems a radius.
type BowlReport struct {
	Inner     float64   `json:"inner"`
	Design    float64   `json:"design"`
	Lip       float64   `json:"lip"`
	Band      float64   `json:"band"`
	Plain     float64   `json:"plain"`
	Flare     float64   `json:"flare"`
	Footprint float64   `json:"footprint"`
	Opening   float64   `json:"opening"`
	Height    float64   `json:"height"`
	Chord     float64   `json:"chord"`
	Wrap      WrapStats `json:"wrap"`
	// Foot is the foot's diameter, where its cut meets the shell's outside
	// (raised lines crossing the cut add to the flat), 0 for none; Stand
	// is "lip" or "foot".
	Foot  float64 `json:"foot"`
	Stand string  `json:"stand"`
	// A sloped relief's overhang limit, in degrees from vertical (0 for
	// none); the greatest inset a side needed; the cells of the void at
	// the top that hold a disk of the minimum gap, and how many no longer
	// do at the slopes' feet; the area of the relief's sides, measured on
	// the mesh, still facing down past the limit; and Limited, marks of
	// the sides whose foot falls short of its inset, x, y, z each.
	Slope    float64   `json:"slope,omitempty"`
	Inset    float64   `json:"inset,omitempty"`
	Cells    int       `json:"cells,omitempty"`
	Narrowed int       `json:"narrowed,omitempty"`
	Overhang float64   `json:"overhang,omitempty"`
	Limited  []float64 `json:"limited,omitempty"`
	// From is where a graded lace's heights are read from, on its outside.
	From []float64 `json:"from,omitempty"`
	// Center is how high the sphere's center stands above the bed: 0 mouth
	// down, on its lip.
	Center     float64 `json:"center,omitempty"`
	limitedAt  []float64
	leaned     float64
	turn       float64
	Problems   []float64 `json:"problems"`
	Narrow     []float64 `json:"narrow"`
	Fused      []float64 `json:"fused"`
	Simplified []float64 `json:"simplified"`
}

// mark carries the solid's planar marks to the bowl's outside, at the
// height top has there above the cavity, and the point a grade is read from.
func (b *BowlReport) mark(w Wrap, top func(complex128) float64, s *LaceSolid) {
	w = w.heights()
	at := func(x, y, z float64) vec3 {
		p := w.point(x, y, z)
		if cut := w.shape.cut; cut > 0 && p[2] > cut {
			p = p.mul(cut / p[2]) // on the flat a foot's cut leaves
		}
		if b.Stand == StandFoot {
			p = vec3{p[0], -p[1], b.turn - p[2]}
		}
		return p
	}
	carry := func(xy []float64) []float64 {
		out := make([]float64, 0, len(xy)/2*3)
		for i := 0; i+1 < len(xy); i += 2 {
			p := at(xy[i], xy[i+1], top(complex(xy[i], xy[i+1])))
			out = append(out, p[0], p[1], p[2])
		}
		return out
	}
	b.Narrow, b.Fused, b.Simplified = carry(s.Narrow), carry(s.FusedAt), carry(s.SimplifiedAt)
	if g := s.Grade; g != nil {
		b.Simplified = append(b.Simplified, carry(g.LoweredAt)...)
		if math.Hypot(g.At[0], g.At[1]) < 2*w.Sphere.R {
			b.From = carry(g.At[:])
		}
	}
	if b.limitedAt != nil {
		b.Limited = make([]float64, 0, len(b.limitedAt))
		for i := 0; i < len(b.limitedAt); i += 3 {
			p := at(b.limitedAt[i], b.limitedAt[i+1], b.limitedAt[i+2])
			b.Limited = append(b.Limited, p[0], p[1], p[2])
		}
	}
	b.Problems = make([]float64, 0, 4*len(s.Problems))
	for _, c := range s.Problems {
		p := at(c.X, c.Y, top(complex(c.X, c.Y)))
		b.Problems = append(b.Problems, p[0], p[1], p[2], c.Radius)
	}
}

// fromCrown is a point of the bowl's mesh as it stands, from its sphere's center
// with the crown up.
func (b *BowlReport) fromCrown(p vec3) vec3 {
	if b.Stand == StandFoot {
		return vec3{p[0], -p[1], b.turn - p[2]}
	}
	return p
}

// topsDown is the area of a graded bowl's tops, those onTop says are, that faces
// down more than 45° as the bowl prints mouth down.
func (b *BowlReport) topsDown(m *Mesh, onTop func(p, q, r vec3) bool) float64 {
	area := 0.0
	for i := 0; i < len(m.T); i += 3 {
		p, q, r := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		n := q.sub(p).cross(r.sub(p))
		if l := n.norm(); l > 0 && -n[2]/l > math.Sqrt2/2 && math.Min(p.norm(), math.Min(q.norm(), r.norm())) > b.Design+0.05 && onTop(p, q, r) {
			area += l / 2
		}
	}
	return area
}

// reliefOverhang is the area of the relief's sides on the bowl's mesh m,
// as it stands, facing down past limit (radians from vertical) by more
// than a degree: the triangles whose centroids lie strictly between the
// design surface and the relief's top, rise above it, above the band and
// off the bed. Where tops stand at different heights, onTop says of three
// corners, from the sphere's center with the crown up, whether they are of one.
func (b *BowlReport) reliefOverhang(m *Mesh, rise, limit float64, onTop func(p, q, r vec3) bool) float64 {
	center, crown := vec3{0, 0, 0}, vec3{0, 0, 1}
	if b.Stand == StandFoot {
		center, crown = vec3{0, 0, b.turn}, vec3{0, 0, -1}
	}
	band := math.Pi/2 - b.Band/b.Design
	steep := math.Sin(limit + math.Pi/180)
	area := 0.0
	for i := 0; i < len(m.T); i += 3 {
		p, q, r := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		if p[2] == 0 && q[2] == 0 && r[2] == 0 {
			continue
		}
		c := vec3{(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3, (p[2] + q[2] + r[2]) / 3}.sub(center)
		d := c.norm()
		if onTop != nil {
			if d < b.Design+0.05 || onTop(b.fromCrown(p), b.fromCrown(q), b.fromCrown(r)) || angle(c.mul(1/d), crown) > band {
				continue
			}
		} else if !(d > b.Design+0.05 && d < b.Design+rise-0.05) || angle(c.mul(1/d), crown) > band {
			continue
		}
		n := q.sub(p).cross(r.sub(p))
		if l := n.norm(); l > 0 && -n[2]/l > steep {
			area += l / 2
		}
	}
	return area
}

// cutBelow cuts a closed, outward mesh by the plane z = h and keeps what
// lies at or below it: triangles crossing the plane are clipped at their
// edges' crossings (shared by both triangles of an edge, on the plane
// exactly), and the cross-section is capped with flat triangles facing
// up, its outer loops counterclockwise and its holes clockwise as the
// clipped walls leave them. The result is closed and outward again. Crossings
// nearer than near on the plane are one.
func cutBelow(m *Mesh, h, near float64, lim Limits) (*Mesh, error) {
	// A vertex within a tenth of a micrometer of the plane is moved onto
	// it, so that no crossing falls so near a vertex that it leaves a
	// sliver of no area.
	m = &Mesh{V: append([]float64(nil), m.V...), T: m.T}
	for i := 2; i < len(m.V); i += 3 {
		if math.Abs(m.V[i]-h) < 1e-4 {
			m.V[i] = h
		}
	}
	out := &Mesh{}
	ids := make([]int32, len(m.V)/3)
	for i := range ids {
		ids[i] = -1
	}
	// Points on the plane by place, so that a crossing landing near one
	// already there reuses it rather than leave a needle.
	cell := func(x, y float64) [2]int64 {
		return [2]int64{int64(math.Floor(x / near)), int64(math.Floor(y / near))}
	}
	onPlane := map[[2]int64][]int32{}
	find := func(x, y float64) int32 {
		c := cell(x, y)
		for dx := int64(-1); dx <= 1; dx++ {
			for dy := int64(-1); dy <= 1; dy++ {
				for _, v := range onPlane[[2]int64{c[0] + dx, c[1] + dy}] {
					if math.Hypot(out.V[3*v]-x, out.V[3*v+1]-y) < near {
						return v
					}
				}
			}
		}
		return -1
	}
	keep := func(i int32) int32 {
		if ids[i] < 0 {
			ids[i] = int32(len(out.V) / 3)
			out.V = append(out.V, m.V[3*i], m.V[3*i+1], m.V[3*i+2])
			if m.V[3*i+2] == h {
				c := cell(m.V[3*i], m.V[3*i+1])
				onPlane[c] = append(onPlane[c], ids[i])
			}
		}
		return ids[i]
	}
	cross := map[uint64]int32{}
	// at is where the edge from below-or-on a to above b meets the plane:
	// a itself when a is on it.
	at := func(a, b int32) int32 {
		za, zb := m.V[3*a+2], m.V[3*b+2]
		if za == h {
			return keep(a)
		}
		k := edgeKey(a, b)
		if v, ok := cross[k]; ok {
			return v
		}
		// Measured from the lower end, whichever way the edge runs, so
		// both triangles of an edge get the same point.
		lo, hi := a, b
		if za > zb {
			lo, hi = b, a
		}
		t := (h - m.V[3*lo+2]) / (m.V[3*hi+2] - m.V[3*lo+2])
		x, y := m.V[3*lo]+t*(m.V[3*hi]-m.V[3*lo]), m.V[3*lo+1]+t*(m.V[3*hi+1]-m.V[3*lo+1])
		v := find(x, y)
		if v < 0 {
			v = int32(len(out.V) / 3)
			out.V = append(out.V, x, y, h)
			c := cell(x, y)
			onPlane[c] = append(onPlane[c], v)
		}
		cross[k] = v
		return v
	}
	// A clipped triangle lying wholly in the plane, a wall's foot or a
	// face the plane passes through, is left to the cap.
	tri := func(a, b, c int32) {
		if a == b || b == c || c == a {
			return
		}
		if out.V[3*a+2] == h && out.V[3*b+2] == h && out.V[3*c+2] == h {
			return
		}
		out.T = append(out.T, a, b, c)
	}
	for t := 0; t < len(m.T); t += 3 {
		c := [3]int32{m.T[t], m.T[t+1], m.T[t+2]}
		var up [3]bool
		n := 0
		for k := range 3 {
			if m.V[3*c[k]+2] > h {
				up[k] = true
				n++
			}
		}
		switch n {
		case 0:
			tri(keep(c[0]), keep(c[1]), keep(c[2]))
		case 1:
			for k := range 3 {
				if up[k] {
					a, b, x := c[(k+1)%3], c[(k+2)%3], c[k]
					ia, ib := at(a, x), at(b, x)
					tri(keep(a), keep(b), ib)
					tri(keep(a), ib, ia)
				}
			}
		case 2:
			for k := range 3 {
				if !up[k] {
					a, b, d := c[k], c[(k+1)%3], c[(k+2)%3]
					tri(keep(a), at(a, b), at(a, d))
				}
			}
		}
	}
	// The cap: every directed edge left without its reverse lies on the
	// plane; reversed, they are the cap's loops.
	type dedge struct{ a, b int32 }
	have := map[dedge]bool{}
	for t := 0; t < len(out.T); t += 3 {
		for k := range 3 {
			have[dedge{out.T[t+k], out.T[t+(k+1)%3]}] = true
		}
	}
	next := map[int32]int32{}
	for e := range have {
		if !have[dedge{e.b, e.a}] {
			if out.V[3*e.a+2] != h || out.V[3*e.b+2] != h {
				return nil, fmt.Errorf("cutting the foot left an edge off its plane")
			}
			if _, dup := next[e.b]; dup {
				return nil, fmt.Errorf("cutting the foot met its plane at a point twice")
			}
			next[e.b] = e.a
		}
	}
	starts := make([]int32, 0, len(next))
	for v := range next {
		starts = append(starts, v)
	}
	slices.Sort(starts)
	seen := map[int32]bool{}
	var loops [][]int32
	for _, s := range starts {
		if seen[s] {
			continue
		}
		var loop []int32
		for v := s; !seen[v]; v = next[v] {
			seen[v] = true
			loop = append(loop, v)
		}
		loops = append(loops, loop)
	}
	pts := make([]complex128, len(out.V)/3)
	for i := range pts {
		pts[i] = complex(out.V[3*i], out.V[3*i+1])
	}
	polys, orphans := Nest(pts, loops)
	if len(orphans) > 0 {
		return nil, fmt.Errorf("cutting the foot left a hole in no piece of its section")
	}
	for _, p := range polys {
		ts, err := Triangulate(pts, p)
		if err != nil {
			return nil, err
		}
		for _, t := range ts {
			out.T = append(out.T, t[0], t[1], t[2])
		}
	}
	if len(out.T)/3 > lim.Triangles {
		return nil, fmt.Errorf("the bowl would pass its ceiling of %d triangles: %w", lim.Triangles, ErrLimit)
	}
	return out, nil
}
