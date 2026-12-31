package physical

// Stepped reliefs (#745): a raised plan whose parts stand at several
// heights. Each plan node carries a tier, 0 the lowest; tier t's top is at
// heights[t]. The solid is a stack of slabs: slab t rises from the top
// below it to heights[t] over U_t, the plan nodes of tier t or above.
//
// Each U_t is traced by marching squares over the plan's own field, its
// nodes of lower tiers counted as outside by the field's magnitude. A
// crossing's place on a grid edge then depends only on which end of the
// edge is inside, and the regions are nested, so every U_t shares the
// vertex of each edge it crosses, and U_0 is the unstepped plan's outline.
// A directed boundary segment bounds U_t over runs of tiers. The top of
// tier t, U_t without U_{t+1}, is bounded by the segments whose run ends
// at t and, reversed, those whose run starts at t + 1; a segment's wall
// spans its run, from the top below the run to the run's top, and is split
// wherever a neighboring face needs a vertex on its edge. A terraced plan
// (terrace.go) places its own crossings between bands and decides its own
// saddles, and may give every tier a crossing of its own (ownSegments). Docs: docs/mathematics.md, Stepped contour reliefs.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
)

// stepRun is a run of tiers, lo to hi, over which a directed segment
// bounds every U_t.
type stepRun struct{ lo, hi int32 }

type stepSeg struct {
	a, b int32
	runs []stepRun
	dead bool
}

// tierSegments traces the nested regions U_t of the field for every tier,
// as directed segments with their runs, the region on their left.
func (g *Grid) tierSegments(tier []int16, lim Limits) ([]complex128, []stepSeg, error) {
	if g.terrace != nil && g.terrace.own != nil {
		return g.ownSegments(tier, lim)
	}
	n, m := g.NX, g.NY
	vid := make([]int32, 2*n*m)
	for k := range vid {
		vid[k] = -1
	}
	var pts []complex128
	// in marks a node inside the current U_t; a node outside it counts at
	// its field's magnitude, so that each edge's crossing is the same in
	// every U_t that crosses it.
	value := func(k int, in bool) float64 {
		if in {
			return g.F[k]
		}
		return math.Abs(g.F[k])
	}
	vertex := func(k, l, e int, fk, fl float64) int32 {
		if vid[e] >= 0 {
			return vid[e]
		}
		t := fk / (fk - fl)
		if g.terrace != nil {
			if c, ok := g.terrace.cross(k, l); ok {
				t = c
			}
		}
		p := g.At(k%n, k/n)
		q := g.At(l%n, l/n)
		vid[e] = int32(len(pts))
		pts = append(pts, p+complex(t, 0)*(q-p))
		return vid[e]
	}
	var segs []stepSeg
	index := map[uint64]int32{}
	add := func(a, b, lo, hi int32) {
		key := uint64(uint32(a))<<32 | uint64(uint32(b))
		i, ok := index[key]
		if !ok {
			i = int32(len(segs))
			index[key] = i
			segs = append(segs, stepSeg{a: a, b: b})
		}
		s := &segs[i]
		if k := len(s.runs); k > 0 && s.runs[k-1].hi+1 == lo {
			s.runs[k-1].hi = hi
		} else {
			s.runs = append(s.runs, stepRun{lo, hi})
		}
	}
	for j := 0; j < m-1; j++ {
		for i := 0; i < n-1; i++ {
			k0, k1, k2, k3 := j*n+i, j*n+i+1, (j+1)*n+i+1, (j+1)*n+i
			ks := [4]int{k0, k1, k2, k3}
			edges := [4]int{2 * k0, 2*k1 + 1, 2 * k3, 2*k0 + 1}
			// The cell's tiers, ascending: between two of them, the same
			// corners are inside every U_t.
			var tiers []int16
			for _, k := range ks {
				if g.F[k] < 0 && !slices.Contains(tiers, tier[k]) {
					tiers = append(tiers, tier[k])
				}
			}
			if len(tiers) == 0 {
				continue
			}
			slices.Sort(tiers)
			prev := int32(-1)
			for _, tt := range tiers {
				var in [4]bool
				var f [4]float64
				for q, k := range ks {
					in[q] = g.F[k] < 0 && tier[k] >= tt
					f[q] = value(k, in[q])
				}
				type crossing struct {
					v    int32
					exit bool
				}
				var xs [4]crossing
				nx := 0
				for q := range 4 {
					a, b := q, (q+1)%4
					if in[a] == in[b] {
						continue
					}
					var v int32
					switch q {
					case 0:
						v = vertex(k0, k1, edges[0], f[0], f[1])
					case 1:
						v = vertex(k1, k2, edges[1], f[1], f[2])
					case 2:
						v = vertex(k3, k2, edges[2], f[3], f[2])
					case 3:
						v = vertex(k0, k3, edges[3], f[0], f[3])
					}
					xs[nx] = crossing{v, in[a]}
					nx++
				}
				if len(pts) > lim.Vertices {
					return nil, nil, limitError{"number of contour vertices"}
				}
				lo, hi := prev+1, int32(tt)
				switch nx {
				case 2:
					if xs[0].exit {
						add(xs[0].v, xs[1].v, lo, hi)
					} else {
						add(xs[1].v, xs[0].v, lo, hi)
					}
				case 4:
					joined := (f[0]+f[1]+f[2]+f[3])/4 < 0
					if g.terrace != nil {
						joined = g.terrace.inside((g.At(i, j)+g.At(i+1, j+1))/2, tt)
					}
					for q := range 4 {
						if !xs[q].exit {
							continue
						}
						if joined {
							add(xs[q].v, xs[(q+1)%4].v, lo, hi)
						} else {
							add(xs[q].v, xs[(q+3)%4].v, lo, hi)
						}
					}
				}
				prev = int32(tt)
			}
		}
	}
	if g.terrace != nil && *g.terrace.failed {
		return nil, nil, errBand
	}
	dropStraightSegments(pts, segs)
	return pts, segs, nil
}

// apartWalls is the least distance between two tiers' crossings of a grid edge, in
// millimeters, that keeps them apart: closer ones share a vertex. It is far above what
// dropStraightSegments may move a vertex, so that no two outlines come to cross, and far
// below what anything shows.
const apartWalls = 1e-3

// ownSegments is tierSegments where every tier crosses a grid edge at a place of its own.
// Along an edge the crossings keep the tiers' order, so within a cell the tiers' outlines
// are chords of nested arcs of its boundary, which never cross. Walls that crowd within a
// grid step stand apart, where one shared crossing would jump from one tier's level to
// another's as an edge gained or lost a tier.
func (g *Grid) ownSegments(tier []int16, lim Limits) ([]complex128, []stepSeg, error) {
	n, m := g.NX, g.NY
	var pts []complex128
	// How many tiers a node stands on.
	rank := func(k int) int32 {
		if g.F[k] < 0 {
			return int32(tier[k]) + 1
		}
		return 0
	}
	// The vertices of an edge from its first tier crossed, by edge.
	type crossed struct {
		first int32
		at    []int32
	}
	edges := map[int]crossed{}
	vertices := func(k, l, e int) crossed {
		if c, ok := edges[e]; ok {
			return c
		}
		p, q := g.At(k%n, k/n), g.At(l%n, l/n)
		low, high := k, l
		if rank(k) > rank(l) {
			low, high = l, k
		}
		c := crossed{first: rank(low)}
		last := math.Inf(-1) // along the edge from its lower end
		for t := rank(low); t < rank(high); t++ {
			s := g.terrace.own(k, l, int16(t))
			if low == l {
				s = 1 - s
			}
			if t > c.first && (s-last)*cmplx.Abs(q-p) < apartWalls {
				c.at = append(c.at, c.at[len(c.at)-1])
				continue
			}
			last = s
			if low == l {
				s = 1 - s
			}
			c.at = append(c.at, int32(len(pts)))
			pts = append(pts, p+complex(s, 0)*(q-p))
		}
		edges[e] = c
		return c
	}
	var segs []stepSeg
	index := map[uint64]int32{}
	add := func(a, b, t int32) {
		key := uint64(uint32(a))<<32 | uint64(uint32(b))
		i, ok := index[key]
		if !ok {
			i = int32(len(segs))
			index[key] = i
			segs = append(segs, stepSeg{a: a, b: b})
		}
		s := &segs[i]
		if k := len(s.runs); k > 0 && s.runs[k-1].hi+1 == t {
			s.runs[k-1].hi = t
		} else {
			s.runs = append(s.runs, stepRun{t, t})
		}
	}
	for j := 0; j < m-1; j++ {
		for i := 0; i < n-1; i++ {
			k0, k1, k2, k3 := j*n+i, j*n+i+1, (j+1)*n+i+1, (j+1)*n+i
			ranks := [4]int32{rank(k0), rank(k1), rank(k2), rank(k3)}
			least, most := min(ranks[0], ranks[1], ranks[2], ranks[3]), max(ranks[0], ranks[1], ranks[2], ranks[3])
			for t := least; t < most; t++ {
				type crossing struct {
					v    int32
					exit bool
				}
				var xs [4]crossing
				nx := 0
				for q := range 4 {
					a, b := ranks[q] > t, ranks[(q+1)%4] > t
					if a == b {
						continue
					}
					var c crossed
					switch q {
					case 0:
						c = vertices(k0, k1, 2*k0)
					case 1:
						c = vertices(k1, k2, 2*k1+1)
					case 2:
						c = vertices(k3, k2, 2*k3)
					case 3:
						c = vertices(k0, k3, 2*k0+1)
					}
					xs[nx] = crossing{c.at[t-c.first], a}
					nx++
				}
				if len(pts) > lim.Vertices {
					return nil, nil, limitError{"number of contour vertices"}
				}
				switch nx {
				case 2:
					if xs[0].exit {
						add(xs[0].v, xs[1].v, t)
					} else {
						add(xs[1].v, xs[0].v, t)
					}
				case 4:
					turn := 3
					if g.terrace.inside((g.At(i, j)+g.At(i+1, j+1))/2, int16(t)) {
						turn = 1
					}
					for q := range 4 {
						if xs[q].exit {
							add(xs[q].v, xs[(q+turn)%4].v, t)
						}
					}
				}
			}
		}
	}
	if *g.terrace.failed {
		return nil, nil, errBand
	}
	dropStraightSegments(pts, segs)
	return pts, segs, nil
}

// dropStraightSegments removes, as Contours.dropStraight does, vertices
// within straight of their neighbors' chord, but only where one segment
// enters and one leaves: a vertex where tiers part is kept, so that every
// face around it still meets it.
func dropStraightSegments(pts []complex128, segs []stepSeg) {
	ins := make([][]int32, len(pts))
	outs := make([][]int32, len(pts))
	index := map[uint64]int32{}
	key := func(a, b int32) uint64 { return uint64(uint32(a))<<32 | uint64(uint32(b)) }
	for i, s := range segs {
		outs[s.a] = append(outs[s.a], int32(i))
		ins[s.b] = append(ins[s.b], int32(i))
		index[key(s.a, s.b)] = int32(i)
	}
	for changed := true; changed; {
		changed = false
		for v := range pts {
			if len(ins[v]) != 1 || len(outs[v]) != 1 {
				continue
			}
			// One in and one out: v bounds the same U_t on both, so the
			// two segments share their runs.
			p, q := &segs[ins[v][0]], &segs[outs[v][0]]
			if p.a == q.b {
				continue
			}
			if _, ok := index[key(p.a, q.b)]; ok {
				continue
			}
			if _, ok := index[key(q.b, p.a)]; ok {
				continue
			}
			a, b, c := pts[p.a], pts[v], pts[q.b]
			chord := c - a
			if d := math.Abs(cross(chord, b-a)) / cmplx.Abs(chord); !(d < straight && dot(b-a, c-b) > 0) {
				continue
			}
			// p now runs from its start to q's end; q goes.
			delete(index, key(p.a, p.b))
			delete(index, key(q.a, q.b))
			qi := outs[v][0]
			pi := ins[v][0]
			p.b = q.b
			q.dead = true
			index[key(p.a, p.b)] = pi
			for k, s := range ins[q.b] {
				if s == qi {
					ins[q.b][k] = pi
				}
			}
			ins[v], outs[v] = nil, nil
			changed = true
		}
	}
}

// chainLoops joins directed segments into closed loops. Where several
// leave one vertex (regions touching at a point), each loop takes the
// sharpest left turn, keeping its own region on its left.
func chainLoops(pts []complex128, segs [][2]int32) ([][]int32, error) {
	out := map[int32][]int32{}
	for i, s := range segs {
		out[s[0]] = append(out[s[0]], int32(i))
	}
	used := make([]bool, len(segs))
	var loops [][]int32
	for start := range segs {
		if used[start] {
			continue
		}
		var loop []int32
		cur := int32(start)
		for {
			used[cur] = true
			loop = append(loop, segs[cur][0])
			from, at := segs[cur][0], segs[cur][1]
			back := pts[from] - pts[at]
			next := int32(-1)
			best := math.Inf(1)
			for _, c := range out[at] {
				if used[c] && c != int32(start) {
					continue
				}
				d := pts[segs[c][1]] - pts[at]
				// The clockwise angle from the way back to c.
				a := math.Atan2(imag(back), real(back)) - math.Atan2(imag(d), real(d))
				for a <= 0 {
					a += 2 * math.Pi
				}
				for a > 2*math.Pi {
					a -= 2 * math.Pi
				}
				if a < best {
					best, next = a, c
				}
			}
			if next < 0 {
				return nil, errors.New("a stepped region's boundary does not close")
			}
			if next == int32(start) {
				break
			}
			cur = next
		}
		loops = append(loops, loop)
	}
	return loops, nil
}

// steppedSolid builds the stepped plaque: the plan's tiers at heights
// (ascending), the rest of the plaque up to rest (0 for openwork), and the
// bottom at zero, as Solidify builds the two-level plaque.
func steppedSolid(g *Grid, tier []int16, b Base, rest float64, heights []float64, lim Limits) (*Mesh, error) {
	m, _, err := steppedSolidParts(g, tier, b, rest, heights, lim, nil)
	return m, err
}

// steppedParts are the stepped solid as the stack of slabs it is (#750):
// the floor, the plaque from the bottom to the rest (nil for openwork),
// and a slab for each run of tiers asked for: U_t from the top below the
// run (the rest, or the bottom in openwork) to heights[t], for each t in it.
// Each is closed on its own; together they are the solid, meeting along
// flat faces. Stands says whether a tier has anything to print.
type steppedParts struct {
	floor  *Mesh
	slabs  []*Mesh
	stands []bool
}

// steppedSolidParts builds the stepped solid and, for runs that cover the
// tiers in order, its slabs as well, from the same segments.
func steppedSolidParts(g *Grid, tier []int16, b Base, rest float64, heights []float64, lim Limits, runs []stepRun) (*Mesh, *steppedParts, error) {
	for t := range heights {
		if !(heights[t] > rest) || t > 0 && !(heights[t] > heights[t-1]) || math.IsInf(heights[t], 0) {
			return nil, nil, errors.New("the stepped tops need ascending heights above the rest")
		}
	}
	pts, segs, err := g.tierSegments(tier, lim)
	if err != nil {
		return nil, nil, err
	}
	m, pts, edge, err := steppedMesh(pts, segs, b, rest, heights, lim)
	if err != nil || runs == nil {
		return m, nil, err
	}
	sp, err := slabParts(pts, segs, edge, rest, heights, runs, lim)
	return m, sp, err
}

// steppedMesh builds the stepped solid from its tiers' segments. It also
// returns the points, which an unframed plaque's edge extends, and that
// edge: the loop bounding the rest, nil for openwork.
func steppedMesh(pts []complex128, segs []stepSeg, b Base, rest float64, heights []float64, lim Limits) (*Mesh, []complex128, []int32, error) {
	T := len(heights)
	var edge []int32
	// Heights by index: 0 the bottom, 1 the rest (openwork: none), then
	// each tier's top.
	zs := []float64{0}
	restZ := 0
	if rest > 0 {
		zs = append(zs, rest)
		restZ = 1
	}
	tierZ := len(zs)
	zs = append(zs, heights...)

	// U_0's outline, and each tier's top.
	var outline [][2]int32
	tops := make([][][2]int32, T)
	for _, s := range segs {
		if s.dead {
			continue
		}
		for _, r := range s.runs {
			if r.lo == 0 {
				outline = append(outline, [2]int32{s.a, s.b})
			}
			tops[r.hi] = append(tops[r.hi], [2]int32{s.a, s.b})
			if r.lo > 0 {
				tops[r.lo-1] = append(tops[r.lo-1], [2]int32{s.b, s.a})
			}
		}
	}
	loops, err := chainLoops(pts, outline)
	if err != nil {
		return nil, nil, nil, err
	}

	m := &Mesh{}
	type key struct {
		p int32
		z uint16
	}
	ids := map[key]int32{}
	vid := func(p int32, z int) int32 {
		k := key{p, uint16(z)}
		if v, ok := ids[k]; ok {
			return v
		}
		v := int32(len(m.V) / 3)
		ids[k] = v
		m.V = append(m.V, real(pts[p]), imag(pts[p]), zs[z])
		return v
	}
	tri := func(a, b, c int32) error {
		m.T = append(m.T, a, b, c)
		if len(m.T)/3 > lim.Triangles {
			return fmt.Errorf("the solid would pass its ceiling of %d triangles: choose a smaller plaque, wider lines, fewer levels or a coarser grid step: %w", lim.Triangles, ErrLimit)
		}
		return nil
	}
	face := func(polys []Polygon, z int, down bool) error {
		for _, p := range polys {
			ts, err := Triangulate(pts, p)
			if err != nil {
				return err
			}
			for _, t := range ts {
				a, b, c := vid(t[0], z), vid(t[1], z), vid(t[2], z)
				if down {
					b, c = c, b
				}
				if err := tri(a, b, c); err != nil {
					return err
				}
			}
		}
		return nil
	}

	// Each tier's top.
	for t := range T {
		if len(tops[t]) == 0 {
			continue
		}
		ls, err := chainLoops(pts, tops[t])
		if err != nil {
			return nil, nil, nil, err
		}
		polys, orphans := Nest(pts, ls)
		if len(orphans) > 0 {
			return nil, nil, nil, errors.New("a hole of a stepped top lies in no piece of it")
		}
		if err := face(polys, tierZ+t, false); err != nil {
			return nil, nil, nil, err
		}
	}

	// The rest and the bottom, as Solidify makes them.
	onEdge := map[[2]int32]bool{}
	if rest == 0 {
		polys, orphans := Nest(pts, loops)
		if len(orphans) > 0 {
			return nil, nil, nil, errors.New("a hole of the plan lies in no piece of it")
		}
		if err := face(polys, 0, true); err != nil {
			return nil, nil, nil, err
		}
	} else {
		reversed := make([][]int32, len(loops))
		for i, l := range loops {
			r := make([]int32, len(l))
			for k := range l {
				r[k] = l[len(l)-1-k]
			}
			reversed[i] = r
		}
		edgeLoop := -1
		if b.Framed {
			best := 0.0
			for i, l := range loops {
				if a := Area(pts, l); a > best {
					best, edgeLoop = a, i
				}
			}
			if edgeLoop < 0 {
				return nil, nil, nil, errors.New("a framed plaque needs its frame")
			}
			edge = loops[edgeLoop]
			for k := range edge {
				onEdge[[2]int32{edge[k], edge[(k+1)%len(edge)]}] = true
			}
		} else {
			if b.Segments < 3 {
				return nil, nil, nil, errors.New("the plaque needs at least three sides")
			}
			for k := range b.Segments {
				pts = append(pts, cmplx.Rect(b.Radius, 2*math.Pi*float64(k)/float64(b.Segments)))
				edge = append(edge, int32(len(pts)-1))
			}
			reversed = append(reversed, edge)
		}
		restPolys, orphans := Nest(pts, reversed)
		if b.Framed && (len(orphans) != 1 || orphans[0] != edgeLoop) || !b.Framed && len(orphans) != 0 {
			return nil, nil, nil, errors.New("the plan leaves the plaque")
		}
		if err := face(restPolys, restZ, false); err != nil {
			return nil, nil, nil, err
		}
		if err := face([]Polygon{{Outer: edge}}, 0, true); err != nil {
			return nil, nil, nil, err
		}
		if !b.Framed {
			for k := range edge {
				p, q := edge[k], edge[(k+1)%len(edge)]
				if err := tri(vid(p, 0), vid(q, 0), vid(q, restZ)); err != nil {
					return nil, nil, nil, err
				}
				if err := tri(vid(p, 0), vid(q, restZ), vid(p, restZ)); err != nil {
					return nil, nil, nil, err
				}
			}
		}
	}

	// The walls: each run of each segment, from the top below the run
	// (the rest, or the bottom at the plaque's framed edge and in
	// openwork) to the run's top, split at every height where a face
	// around either end meets it.
	span := func(s stepSeg, r stepRun) (int, int) {
		lo := restZ
		if r.lo > 0 {
			lo = tierZ + int(r.lo) - 1
		} else if onEdge[[2]int32{s.a, s.b}] {
			lo = 0
		}
		return lo, tierZ + int(r.hi)
	}
	breaks := make([][]uint16, len(pts))
	mark := func(p int32, z int) {
		if !slices.Contains(breaks[p], uint16(z)) {
			breaks[p] = append(breaks[p], uint16(z))
		}
	}
	for _, s := range segs {
		if s.dead {
			continue
		}
		for _, r := range s.runs {
			lo, hi := span(s, r)
			mark(s.a, lo)
			mark(s.a, hi)
			mark(s.b, lo)
			mark(s.b, hi)
		}
	}
	for _, b := range breaks {
		slices.Sort(b)
	}
	chain := func(p int32, lo, hi int) []uint16 {
		var out []uint16
		for _, z := range breaks[p] {
			if int(z) >= lo && int(z) <= hi {
				out = append(out, z)
			}
		}
		return out
	}
	for _, s := range segs {
		if s.dead {
			continue
		}
		for _, r := range s.runs {
			lo, hi := span(s, r)
			left, right := chain(s.a, lo, hi), chain(s.b, lo, hi)
			// A zipper between the two vertical edges, facing to the
			// segment's right, as Solidify's walls face.
			i, j := 0, 0
			for i < len(left)-1 || j < len(right)-1 {
				a, b := vid(s.a, int(left[i])), vid(s.b, int(right[j]))
				var err error
				if j == len(right)-1 || i < len(left)-1 && zs[left[i+1]] <= zs[right[j+1]] {
					err = tri(a, b, vid(s.a, int(left[i+1])))
					i++
				} else {
					err = tri(a, b, vid(s.b, int(right[j+1])))
					j++
				}
				if err != nil {
					return nil, nil, nil, err
				}
			}
		}
	}
	return m, pts, edge, nil
}

// slabParts builds the stepped solid's slabs (#750): the floor over the
// plaque's edge loop, from the bottom to the rest, then each run of tiers,
// bounded by the segments with a run through any of them, from the top below
// it. A run of one tier is a prism: one triangulation as its top and,
// reversed, its bottom, and a wall along each boundary segment. A longer one
// (#770) keeps its tiers' own tops and the risers between them, as the
// solid's openwork would, over a flat bottom. Their triangles count toward
// lim.Triangles together.
func slabParts(pts []complex128, segs []stepSeg, edge []int32, rest float64, heights []float64, runs []stepRun, lim Limits) (*steppedParts, error) {
	count := 0
	out := &steppedParts{stands: make([]bool, len(heights))}
	if rest > 0 {
		bound := make([][2]int32, len(edge))
		for k := range edge {
			bound[k] = [2]int32{edge[k], edge[(k+1)%len(edge)]}
		}
		m, err := prism(pts, bound, 0, rest, &count, lim)
		if err != nil {
			return nil, err
		}
		out.floor = m
	}
	below := rest
	for _, run := range runs {
		// The segments bounding the run's tiers, those counted from its first.
		var within []stepSeg
		for _, s := range segs {
			if s.dead {
				continue
			}
			var in []stepRun
			for _, r := range s.runs {
				if lo, hi := max(r.lo, run.lo), min(r.hi, run.hi); lo <= hi {
					in = append(in, stepRun{lo - run.lo, hi - run.lo})
					for t := lo; t <= hi; t++ {
						out.stands[t] = true
					}
				}
			}
			if in != nil {
				within = append(within, stepSeg{a: s.a, b: s.b, runs: in})
			}
		}
		var m *Mesh
		var err error
		if run.lo == run.hi {
			bound := make([][2]int32, len(within))
			for k, s := range within {
				bound[k] = [2]int32{s.a, s.b}
			}
			m, err = prism(pts, bound, below, heights[run.lo], &count, lim)
		} else if m, _, _, err = steppedMesh(pts, within, Base{}, 0, heights[run.lo:run.hi+1], lim); err == nil {
			// Its bottom stands on the top below, not on the bed.
			for k := 2; k < len(m.V); k += 3 {
				if m.V[k] == 0 {
					m.V[k] = below
				}
			}
			if count += len(m.T) / 3; count > lim.Triangles {
				err = partsLimit(lim)
			}
		}
		if err != nil {
			return nil, err
		}
		out.slabs = append(out.slabs, m)
		below = heights[run.hi]
	}
	return out, nil
}

// partsLimit refuses parts past the solid's ceiling.
func partsLimit(lim Limits) error {
	return fmt.Errorf("the pre-colored parts would pass the solid's ceiling of %d triangles: choose a smaller plaque, fewer levels or a coarser grid step: %w", lim.Triangles, ErrLimit)
}

// prism is the solid over the region on the left of the directed
// boundary segments, from z0 to z1. Its walls face the segments' right,
// as the stepped solid's do.
func prism(pts []complex128, bound [][2]int32, z0, z1 float64, count *int, lim Limits) (*Mesh, error) {
	loops, err := chainLoops(pts, bound)
	if err != nil {
		return nil, err
	}
	polys, orphans := Nest(pts, loops)
	if len(orphans) > 0 {
		return nil, errors.New("a hole of a stepped slab lies in no piece of it")
	}
	m := &Mesh{}
	ids := map[int32]int32{}
	vid := func(p int32, top bool) int32 {
		k := 2 * p
		if top {
			k++
		}
		if v, ok := ids[k]; ok {
			return v
		}
		v := int32(len(m.V) / 3)
		ids[k] = v
		z := z0
		if top {
			z = z1
		}
		m.V = append(m.V, real(pts[p]), imag(pts[p]), z)
		return v
	}
	tri := func(a, b, c int32) error {
		m.T = append(m.T, a, b, c)
		if *count++; *count > lim.Triangles {
			return partsLimit(lim)
		}
		return nil
	}
	for _, p := range polys {
		ts, err := Triangulate(pts, p)
		if err != nil {
			return nil, err
		}
		for _, t := range ts {
			if err := tri(vid(t[0], true), vid(t[1], true), vid(t[2], true)); err != nil {
				return nil, err
			}
			if err := tri(vid(t[0], false), vid(t[2], false), vid(t[1], false)); err != nil {
				return nil, err
			}
		}
	}
	for _, s := range bound {
		a0, b0, a1, b1 := vid(s[0], false), vid(s[1], false), vid(s[0], true), vid(s[1], true)
		if err := tri(a0, b0, b1); err != nil {
			return nil, err
		}
		if err := tri(a0, b1, a1); err != nil {
			return nil, err
		}
	}
	return m, nil
}
