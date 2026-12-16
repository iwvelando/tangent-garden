package physical

// Climbing reliefs (#767, research): raised lines whose tops rise along
// them, from a low height at a line's source to a high one at its target.
//
// Every stroke carries its own progress s, 0 at the source and 1 at the
// target, measured along the source's whole segment before any clipping,
// and its top at a point x of its band stands at
//
//	z(x) = floor + low + (high − low)·s(π(x)),
//
// π(x) the nearest point of its centerline. So a band's cross-section is
// level, its round ends keep their end's height, and over the band's body z
// is an affine function of x. Where bands overlap the highest wins, and
// the solid is everything below: a height field, with nothing floating.
//
// The footprint is the flat relief's own field (field.go), with whatever
// removal filled. A filled node takes the height of the line nearest it,
// as if that line were wider there.
//
// Two constructions share that footprint and those heights:
//
//   - ClimbPartition cuts the footprint into the regions each winner holds.
//     A region's top is one plane, so its boundary alone carries it and no
//     height is sampled inside. Where two winners' heights differ along
//     their border an upright wall joins them; where their planes meet the
//     border is a crease with no wall.
//   - ClimbSampled lifts every node of the grid and joins neighbors, for
//     comparison: between two winners it leans over one grid step.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
)

const (
	ClimbPartition = "partition"
	ClimbSampled   = "sampled"
	// maxClimbLevels bounds a terraced climb's landings: the labels are
	// cheap, but a landing thinner than a printed layer is not one.
	maxClimbLevels = 100
)

// Climb asks for a climbing relief.
//
//   - High is the rise above the floor at a line's target, in millimeters;
//     the design's relief is the rise at its source, and of the curve and
//     frame. The construction stands at High throughout.
//   - Method is ClimbPartition, the default, or ClimbSampled.
//   - Levels, when not 0, makes the climb that many equal rises, first and
//     last at the two ends' heights; each point takes the nearest.
type Climb struct {
	High   float64 `json:"high"`
	Method string  `json:"method,omitempty"`
	Levels int     `json:"levels,omitempty"`
}

func (c *Climb) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	if !(c.High > 0) || c.High > 20 {
		return bad("climb.high", "The high rise must be above 0 and at most 20 mm.")
	}
	if c.Method != "" && c.Method != ClimbPartition && c.Method != ClimbSampled {
		return bad("climb.method", "Choose partition or sampled.")
	}
	if c.Levels != 0 && (c.Levels < 2 || c.Levels > maxClimbLevels) {
		return bad("climb.levels", fmt.Sprintf("Terraces must be 2–%d, or 0 for a smooth climb.", maxClimbLevels))
	}
	if c.Levels != 0 && c.Method == ClimbSampled {
		return bad("climb.levels", "Only the partition makes terraces.")
	}
	switch {
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "Only raised lines climb.")
	case q.Design.Floor == 0:
		return bad("design.floor", "A climbing relief needs a floor.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "A climbing relief prints face up.")
	case q.Source.Kind == PlanarGarden:
		return bad("source.kind", "A garden's circles have no far end to climb to.")
	}
	if len(q.Source.Circles) > 0 {
		return bad("source.circles", "A circle has no far end to climb to.")
	}
	for i, p := range q.Source.Polylines {
		if p.Climb != nil && (len(p.Points) != 2 || p.Closed) {
			return bad(fmt.Sprintf("source.polylines.%d.climb", i), "A climbing line is one segment: two points.")
		}
		if c := p.Climb; c != nil && !(c[0] >= 0 && c[0] <= 1 && c[1] >= 0 && c[1] <= 1) {
			return bad(fmt.Sprintf("source.polylines.%d.climb", i), "A line's progress must be 0–1 at each end.")
		}
	}
	return nil
}

// ClimbReport is what a climb did: the tops at the two ends, the regions
// of the partition and all its upright walls, in square millimeters, and
// each line that climbs.
type ClimbReport struct {
	Low     float64 `json:"low"`
	High    float64 `json:"high"`
	Regions int     `json:"regions"`
	Walls   float64 `json:"walls"`
	// Filled are the heights given to the nodes removal filled, in the
	// order of the relief's simplifiedAt.
	Filled []float64   `json:"filled,omitempty"`
	Lines  []ClimbLine `json:"lines,omitempty"`
}

// ClimbLine is one line's climb: its whole segment in millimeters, before
// clipping, its length, and, at Profile's evenly spaced points from source
// to target, the surface's height there. The line shows where that is its
// own height; a stronger line shows where it is higher; past the disk it
// is 0. Shown is the share of its length inside the disk where it is
// highest.
type ClimbLine struct {
	ID      string     `json:"id"`
	From    [2]float64 `json:"from"`
	To      [2]float64 `json:"to"`
	Length  float64    `json:"length"`
	Profile []float64  `json:"profile"`
	Shown   float64    `json:"shown"`
}

// climbStroke is a straight stroke with its progress: s = s0 at o, rising
// by ds per unit of (x − o)·d̂/L along it, held within the stroke's ends.
type climbStroke struct {
	a, b   complex128
	s0, s1 float64 // progress at a and b
}

// plane is a top z = z0 + gx·x + gy·y.
type plane struct{ z0, gx, gy float64 }

func (p plane) at(x complex128) float64 { return p.z0 + p.gx*real(x) + p.gy*imag(x) }
func (p plane) level() bool             { return p.gx == 0 && p.gy == 0 }

// climbField answers, at any point of the footprint, which plane stands
// highest. Label 1 is the low level, the curve's and frame's.
type climbField struct {
	strokes   []climbStroke
	half      float64
	clip      float64
	radius    float64
	low, high float64
	levels    int
	planes    []plane // by label; 0 is the floor's, unused
	index     map[plane]int32
	// body, start and end are each stroke's labels, unless terraced.
	body, start, end []int32
	// tread is each terrace's label.
	tread []int32
	// The strokes by place.
	x0, cell float64
	n        int
	buckets  [][]int32
}

func (c *climbField) label(p plane) int32 {
	if l, ok := c.index[p]; ok {
		return l
	}
	// A closed curve's first and last lines are one line, a rounding
	// apart: planes that agree over the whole plaque are one plane, or they
	// would trade wins along it.
	for l, q := range c.planes {
		if l > 0 && math.Abs(p.z0-q.z0)+c.radius*math.Hypot(p.gx-q.gx, p.gy-q.gy) < climbSame {
			c.index[p] = int32(l)
			return int32(l)
		}
	}
	l := int32(len(c.planes))
	c.planes = append(c.planes, p)
	c.index[p] = l
	return l
}

// top is the height at progress s.
func (c *climbField) top(s float64) float64 {
	if c.levels > 0 {
		s = math.Round(s*float64(c.levels-1)) / float64(c.levels-1)
	}
	// Exact at both ends, so that every line's end shares one plane.
	if s == 1 {
		return c.high
	}
	return c.low + (c.high-c.low)*s
}

func newClimbField(strokes []climbStroke, half, clip, radius, floor, low, high float64, levels int) *climbField {
	c := &climbField{strokes: strokes, half: half, clip: clip, radius: radius, low: floor + low, high: floor + high, levels: levels,
		planes: []plane{{}}, index: map[plane]int32{}}
	c.label(plane{z0: c.low})
	for k := range levels {
		c.tread = append(c.tread, c.label(plane{z0: c.top(float64(k) / float64(levels-1))}))
	}
	if levels == 0 {
		for _, s := range strokes {
			c.start = append(c.start, c.label(plane{z0: c.top(s.s0)}))
			c.end = append(c.end, c.label(plane{z0: c.top(s.s1)}))
			d := s.b - s.a
			if s.s0 == s.s1 {
				c.body = append(c.body, c.start[len(c.start)-1])
				continue
			}
			g := d * complex((c.high-c.low)*(s.s1-s.s0)/dot(d, d), 0)
			c.body = append(c.body, c.label(plane{z0: c.top(s.s0) - dot(g, s.a), gx: real(g), gy: imag(g)}))
		}
	}
	// Buckets of two line widths hold the strokes whose bands reach them,
	// with a margin for the nearest line of a filled gap.
	c.cell = math.Max(4*half, radius/100)
	c.x0 = -radius - c.cell
	c.n = int(math.Ceil(2*(radius+c.cell)/c.cell)) + 1
	c.buckets = make([][]int32, c.n*c.n)
	for i, s := range strokes {
		reach := half + c.cell
		i0, j0 := c.place(complex(math.Min(real(s.a), real(s.b))-reach, math.Min(imag(s.a), imag(s.b))-reach))
		i1, j1 := c.place(complex(math.Max(real(s.a), real(s.b))+reach, math.Max(imag(s.a), imag(s.b))+reach))
		for j := j0; j <= j1; j++ {
			for k := i0; k <= i1; k++ {
				mid := complex(c.x0+(float64(k)+0.5)*c.cell, c.x0+(float64(j)+0.5)*c.cell)
				if segmentDistance(mid, s.a, s.b) <= reach+c.cell*math.Sqrt2/2 {
					c.buckets[j*c.n+k] = append(c.buckets[j*c.n+k], int32(i))
				}
			}
		}
	}
	return c
}

func (c *climbField) place(x complex128) (int, int) {
	at := func(v float64) int { return min(max(int(math.Floor((v-c.x0)/c.cell)), 0), c.n-1) }
	return at(real(x)), at(imag(x))
}

// on is stroke i's progress at x, unheld, and x's distance from it.
func (c *climbField) on(i int32, x complex128) (u, d float64) {
	s := &c.strokes[i]
	e := s.b - s.a
	u = dot(x-s.a, e) / dot(e, e)
	v := math.Max(0, math.Min(1, u))
	return u, cmplx.Abs(x - s.a - complex(v, 0)*e)
}

// face is stroke i's label and height at the parameter u along it.
func (c *climbField) face(i int32, u float64) (int32, float64) {
	s := &c.strokes[i]
	v := math.Max(0, math.Min(1, u))
	z := c.top(s.s0 + v*(s.s1-s.s0))
	if c.levels > 0 {
		k := int(math.Round((z - c.low) / (c.high - c.low) * float64(c.levels-1)))
		return c.tread[k], z
	}
	switch {
	case u <= 0:
		return c.start[i], z
	case u >= 1:
		return c.end[i], z
	}
	return c.body[i], z
}

// winner is the highest plane at a point of the footprint and its height:
// of the lines whose bands hold the point, or else, where removal filled a
// gap, of the line nearest it. The frame stands low. Equal heights take the
// lesser plane, whatever order the lines came in.
func (c *climbField) winner(x complex128) (int32, float64) {
	if cmplx.Abs(x) > c.clip {
		return 1, c.low
	}
	i, j := c.place(x)
	best, label := math.Inf(-1), int32(0)
	least, nearest, at := math.Inf(1), int32(-1), 0.0
	for _, s := range c.buckets[j*c.n+i] {
		u, d := c.on(s, x)
		if d < least {
			least, nearest, at = d, s, u
		}
		if d > c.half {
			continue
		}
		if l, z := c.face(s, u); z > best || z == best && c.before(l, label) {
			best, label = z, l
		}
	}
	if label != 0 {
		return label, best
	}
	if nearest < 0 {
		return 1, c.low
	}
	return c.face(nearest, at)
}

func (c *climbField) before(a, b int32) bool {
	p, q := c.planes[a], c.planes[b]
	if p.level() != q.level() {
		return p.level()
	}
	return p.gx < q.gx || p.gx == q.gx && p.gy < q.gy
}

// climbSeg is a border from a to b with label l on its left and r on its
// right; 0 is the floor, and everything outside the plan.
type climbSeg struct{ a, b, l, r int32 }

const (
	// climbHalvings places a border on a grid edge to the last bit of its
	// coordinates: stopping at a nanometer leaves corners that far off the
	// planes of the faces around them, which the mesh check can read as
	// contacts between neighbors.
	climbHalvings = 50
	// climbSame is the difference in height, in millimeters, under which two
	// planes are one wherever the plaque reaches.
	climbSame = 1e-6
	// climbWeld is the difference in height, in millimeters, under which
	// two regions meeting at a point share it: the planes of a crease,
	// placed by halving, agree far closer, and a triple point within a
	// cell's clearance of where its planes meet about as well.
	climbWeld = 1e-3
	// climbClear keeps a border this share of a step from the grid's
	// nodes, as snap keeps the outline.
	climbClear = snap
)

// partition traces the regions of the footprint by winner. Each grid edge
// whose ends differ holds one border point: on the outline the field's own
// crossing, which is the flat relief's, and inside it where the winner at
// one end stops winning. A cell whose corners hold three winners, or four,
// gets a point of its own where they meet; on the outline that point stays
// on the outline's chord, so the footprint is exactly the flat relief's.
func (c *climbField) partition(g *Grid, lim Limits) ([]complex128, []climbSeg, error) {
	n, m := g.NX, g.NY
	lab := make([]int32, n*m)
	for j := range m {
		for i := range n {
			if k := j*n + i; g.F[k] < 0 {
				lab[k], _ = c.winner(g.At(i, j))
			}
		}
	}
	var pts []complex128
	add := func(x complex128) int32 {
		pts = append(pts, x)
		return int32(len(pts) - 1)
	}
	clear := func(t float64) float64 { return math.Max(climbClear, math.Min(1-climbClear, t)) }
	// leaves is the share of the way from p to q at which l stops
	// winning; l wins at p.
	leaves := func(p, q complex128, l int32) float64 {
		lo, hi := 0.0, 1.0
		for range climbHalvings {
			mid := (lo + hi) / 2
			if w, _ := c.winner(p + complex(mid, 0)*(q-p)); w == l {
				lo = mid
			} else {
				hi = mid
			}
		}
		return clear((lo + hi) / 2)
	}
	vid := make([]int32, 2*n*m)
	for k := range vid {
		vid[k] = -1
	}
	// edge is the border point between nodes k and l, k the lower.
	edge := func(k, l, e int) int32 {
		if vid[e] < 0 {
			p, q := g.At(k%n, k/n), g.At(l%n, l/n)
			t := 0.0
			if lab[k] == 0 || lab[l] == 0 {
				t = g.F[k] / (g.F[k] - g.F[l])
			} else {
				t = leaves(p, q, lab[k])
			}
			vid[e] = add(p + complex(t, 0)*(q-p))
		}
		return vid[e]
	}
	var segs []climbSeg
	for j := 0; j < m-1; j++ {
		for i := 0; i < n-1; i++ {
			k := [4]int{j*n + i, j*n + i + 1, (j+1)*n + i + 1, (j+1)*n + i}
			L := [4]int32{lab[k[0]], lab[k[1]], lab[k[2]], lab[k[3]]}
			if L[0] == L[1] && L[1] == L[2] && L[2] == L[3] {
				continue
			}
			var v [4]int32
			var xs []int
			for q := range 4 {
				v[q] = -1
				if L[q] == L[(q+1)%4] {
					continue
				}
				switch q {
				case 0:
					v[q] = edge(k[0], k[1], 2*k[0])
				case 1:
					v[q] = edge(k[1], k[2], 2*k[1]+1)
				case 2:
					v[q] = edge(k[3], k[2], 2*k[3])
				case 3:
					v[q] = edge(k[0], k[3], 2*k[0]+1)
				}
				xs = append(xs, q)
			}
			if len(pts) > lim.Vertices {
				return nil, nil, limitError{"number of contour vertices"}
			}
			corner := func(q int) complex128 { return g.At(i+(q%4+1)/2%2, j+q%4/2) }
			spoke := func(q int, to int32) { segs = append(segs, climbSeg{v[q], to, L[q], L[(q+1)%4]}) }
			// onChord is where winner w gives way along the outline's chord.
			onChord := func(from, to, w int32) int32 {
				p, q := pts[from], pts[to]
				return add(p + complex(leaves(p, q, w), 0)*(q-p))
			}
			switch len(xs) {
			case 2:
				spoke(xs[0], v[xs[1]])
			case 3:
				// Three winners meet, one holding two corners.
				var x int32
				zero := slices.Index(L[:], 0)
				if zero < 0 {
					x = add(c.meeting(corner, L))
				} else {
					// The chord runs from the outline's crossing into the
					// floor to the one out of it.
					var ends [2]int32
					var w int32
					for _, q := range xs {
						if L[(q+1)%4] == 0 && L[q] != 0 {
							ends[0], w = v[q], L[q]
						}
						if L[q] == 0 && L[(q+1)%4] != 0 {
							ends[1] = v[q]
						}
					}
					x = onChord(ends[0], ends[1], w)
				}
				for _, q := range xs {
					spoke(q, x)
				}
			case 4:
				// Opposite corners p and p+2 join, and cut off the others.
				p := c.joins(g, k, L, corner)
				if L[p] == L[p+2] {
					for _, q := range []int{p + 1, (p + 3) % 4} {
						segs = append(segs, climbSeg{v[q], v[q-1+4*b2i(q == 0)], L[q], L[p]})
					}
					continue
				}
				var mid complex128
				for q := range 4 {
					mid += pts[v[q]] / 4
				}
				var x [2]int32
				for s, q := range [2]int{p + 1, (p + 3) % 4} {
					b := (q + 3) % 4 // the crossing before corner q
					if L[q] == 0 {
						x[s] = onChord(v[b], v[q], L[b])
					} else {
						x[s] = add((pts[v[b]] + pts[v[q]] + mid) / 3)
					}
					spoke(b, x[s])
					spoke(q, x[s])
				}
				segs = append(segs, climbSeg{x[0], x[1], L[p], L[p+2]})
			}
		}
	}
	return pts, segs, nil
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

// joins says which opposite corners, 0 and 2 or 1 and 3, meet across a
// cell whose four neighbors all differ. The outline decides as the flat
// relief's does; inside it, the corner pair holding the center's winner,
// or else the higher pair.
func (c *climbField) joins(g *Grid, k [4]int, L [4]int32, corner func(int) complex128) int {
	z0, z1 := L[0] == 0 || L[2] == 0, L[1] == 0 || L[3] == 0
	if z0 || z1 {
		other := 0 // the pair without the floor
		if z0 {
			other = 1
		}
		if L[0] == L[2] && z0 || L[1] == L[3] && z1 {
			if (g.F[k[0]]+g.F[k[1]]+g.F[k[2]]+g.F[k[3]])/4 >= 0 {
				return 1 - other
			}
		}
		return other
	}
	x := (corner(0) + corner(2)) / 2
	w, _ := c.winner(x)
	switch {
	case w == L[0] || w == L[2]:
		return 0
	case w == L[1] || w == L[3]:
		return 1
	}
	if c.planes[L[0]].at(x)+c.planes[L[2]].at(x) >= c.planes[L[1]].at(x)+c.planes[L[3]].at(x) {
		return 0
	}
	return 1
}

// meeting is where three winners meet in a cell. Three creases meet where
// their planes are equal, if that is in the cell and their height stands
// there. Otherwise a band's edge takes part, and halving finds it: of the
// cell's quarters, the first whose corners still hold all three. Where none
// does, the last one's center.
func (c *climbField) meeting(corner func(int) complex128, L [4]int32) complex128 {
	a, b := corner(0), corner(2)
	lo, hi := a, b
	var three []int32
	for _, l := range L {
		if !slices.Contains(three, l) {
			three = append(three, l)
		}
	}
	d := (b - a) * climbClear
	within := func(x complex128) bool {
		return real(x) > real(a+d) && real(x) < real(b-d) && imag(x) > imag(a+d) && imag(x) < imag(b-d)
	}
	p, q, r := c.planes[three[0]], c.planes[three[1]], c.planes[three[2]]
	u, v := complex(p.gx-q.gx, p.gy-q.gy), complex(p.gx-r.gx, p.gy-r.gy)
	if det := cross(u, v); det != 0 {
		// u·x = e, v·x = f, about the cell's corner for accuracy.
		e, f := q.at(a)-p.at(a), r.at(a)-p.at(a)
		x := a + complex((e*imag(v)-f*imag(u))/det, (f*real(u)-e*real(v))/det)
		if within(x) {
			if _, z := c.winner(x); math.Abs(z-p.at(x)) < 1e-9 {
				return x
			}
		}
	}
	for range climbHalvings {
		mid := (lo + hi) / 2
		step := mid - lo
		found := false
		for q := range 4 {
			o := lo + complex(real(step)*float64(q%2), imag(step)*float64(q/2))
			held := [3]bool{}
			for s := range 4 {
				w, _ := c.winner(o + complex(real(step)*float64(s%2), imag(step)*float64(s/2)))
				if i := slices.Index(three, w); i >= 0 {
					held[i] = true
				}
			}
			if held == [3]bool{true, true, true} {
				lo, hi, found = o, o+step, true
				break
			}
		}
		if !found {
			break
		}
	}
	x := (lo + hi) / 2
	return complex(math.Max(real(a+d), math.Min(real(b-d), real(x))), math.Max(imag(a+d), math.Min(imag(b-d), imag(x))))
}

// slabs are a terraced climb's layers as separate solids, lowest first,
// as steppedParts' are (#750): the plan above each tread's height, from the
// tread below it. A border bounds a slab when it parts regions on either
// side of that height, so the slabs share the solid's own borders.
func (c *climbField) slabs(g *Grid, rest float64, lim Limits) ([]*Mesh, error) {
	pts, segs, err := c.partition(g, lim)
	if err != nil {
		return nil, err
	}
	segs = straightBorders(pts, segs)
	var out []*Mesh
	count, below := 0, rest
	for _, l := range c.tread {
		z := c.planes[l].z0
		within := func(l int32) bool { return l != 0 && c.planes[l].z0 >= z }
		var bound [][2]int32
		for _, s := range segs {
			switch {
			case within(s.l) && !within(s.r):
				bound = append(bound, [2]int32{s.a, s.b})
			case within(s.r) && !within(s.l):
				bound = append(bound, [2]int32{s.b, s.a})
			}
		}
		m, err := prism(pts, bound, below, z, &count, lim)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
		below = z
	}
	return out, nil
}

// climbSolid builds the partition's solid: the floor and bottom as
// Solidify's, a plane over each region, and upright walls where regions
// of different heights border.
func (c *climbField) climbSolid(g *Grid, b Base, rest float64, lim Limits) (*Mesh, *ClimbReport, error) {
	pts, segs, err := c.partition(g, lim)
	if err != nil {
		return nil, nil, err
	}
	z := func(p, l int32) float64 {
		if l == 0 {
			return rest
		}
		return c.planes[l].at(pts[p])
	}
	segs = straightBorders(pts, segs)
	// Where the higher side changes along a border, the border gets a point
	// of equal heights.
	for i := range segs {
		s := segs[i]
		d0, d1 := z(s.a, s.l)-z(s.a, s.r), z(s.b, s.l)-z(s.b, s.r)
		if s.l == 0 || s.r == 0 || !(d0 > climbWeld && d1 < -climbWeld || d0 < -climbWeld && d1 > climbWeld) {
			continue
		}
		pts = append(pts, pts[s.a]+complex(d0/(d0-d1), 0)*(pts[s.b]-pts[s.a]))
		x := int32(len(pts) - 1)
		segs[i].b = x
		segs = append(segs, climbSeg{x, s.b, s.l, s.r})
	}

	// Each point's heights, ascending, those within climbWeld of the next
	// made one, and which of them each region there has.
	type at struct{ p, l int32 }
	levels := make([][]float64, len(pts))
	level := map[at]int{}
	labels := make([][]int32, len(pts))
	for _, s := range segs {
		for _, p := range []int32{s.a, s.b} {
			for _, l := range []int32{s.l, s.r} {
				if !slices.Contains(labels[p], l) {
					labels[p] = append(labels[p], l)
				}
			}
		}
	}
	for p, ls := range labels {
		slices.SortFunc(ls, func(a, b int32) int {
			if d := z(int32(p), a) - z(int32(p), b); d != 0 {
				return int(math.Copysign(1, d))
			}
			return int(a - b)
		})
		from := 0
		for i := range ls {
			if i+1 < len(ls) && z(int32(p), ls[i+1])-z(int32(p), ls[i]) < climbWeld {
				continue
			}
			// The level one's height when one of them is level.
			h := z(int32(p), ls[from])
			for _, l := range ls[from : i+1] {
				if l == 0 || c.planes[l].level() {
					h = z(int32(p), l)
				}
			}
			for _, l := range ls[from : i+1] {
				level[at{int32(p), l}] = len(levels[p])
			}
			levels[p] = append(levels[p], h)
			from = i + 1
		}
	}

	m := &Mesh{}
	ids := map[[2]int32]int32{}
	vid := func(p int32, k int) int32 { // k = −1 is the bottom
		key := [2]int32{p, int32(k)}
		if v, ok := ids[key]; ok {
			return v
		}
		h := 0.0
		if k >= 0 {
			h = levels[p][k]
		}
		v := int32(len(m.V) / 3)
		ids[key] = v
		m.V = append(m.V, real(pts[p]), imag(pts[p]), h)
		return v
	}
	tri := func(a, b, c int32) error {
		m.T = append(m.T, a, b, c)
		if len(m.T)/3 > lim.Triangles {
			return fmt.Errorf("the solid would pass its ceiling of %d triangles: choose a smaller plaque, wider lines or a coarser grid step: %w", lim.Triangles, ErrLimit)
		}
		return nil
	}
	face := func(polys []Polygon, k func(p int32) int, down bool) error {
		for _, p := range polys {
			ts, err := Triangulate(pts, p)
			if err != nil {
				return err
			}
			for _, t := range ts {
				a, b, c := vid(t[0], k(t[0])), vid(t[1], k(t[1])), vid(t[2], k(t[2]))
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

	// Each region's top.
	bounds := make([][][2]int32, len(c.planes))
	for _, s := range segs {
		bounds[s.l] = append(bounds[s.l], [2]int32{s.a, s.b})
		bounds[s.r] = append(bounds[s.r], [2]int32{s.b, s.a})
	}
	rep := &ClimbReport{Low: c.low, High: c.high}
	for l := 1; l < len(bounds); l++ {
		if len(bounds[l]) == 0 {
			continue
		}
		loops, err := chainLoops(pts, bounds[l])
		if err != nil {
			return nil, nil, err
		}
		polys, orphans := Nest(pts, loops)
		if len(orphans) > 0 {
			return nil, nil, errors.New("a hole of a climbing region lies in no piece of it")
		}
		rep.Regions += len(polys)
		if err := face(polys, func(p int32) int { return level[at{p, int32(l)}] }, false); err != nil {
			return nil, nil, err
		}
	}

	// The floor and the bottom. Label 0 bounds the openings and, framed,
	// the outside of the plaque, whose loop is the edge.
	loops, err := chainLoops(pts, bounds[0])
	if err != nil {
		return nil, nil, err
	}
	var edge []int32
	onEdge := map[[2]int32]bool{}
	if b.Framed {
		best, e := 0.0, -1
		for i, l := range loops {
			if a := -Area(pts, l); a > best {
				best, e = a, i
			}
		}
		if e < 0 {
			return nil, nil, errors.New("a framed plaque needs its frame")
		}
		edge = append(edge, loops[e]...)
		slices.Reverse(edge)
		for k := range edge {
			onEdge[[2]int32{edge[k], edge[(k+1)%len(edge)]}] = true
		}
		loops = slices.Delete(loops, e, e+1)
	} else {
		if b.Segments < 3 {
			return nil, nil, errors.New("the plaque needs at least three sides")
		}
		for k := range b.Segments {
			p := int32(len(pts))
			pts = append(pts, cmplx.Rect(b.Radius, 2*math.Pi*float64(k)/float64(b.Segments)))
			levels = append(levels, []float64{rest})
			level[at{p, 0}] = 0
			edge = append(edge, p)
		}
		loops = append(loops, edge)
	}
	floors, orphans := Nest(pts, loops)
	if len(orphans) > 0 {
		return nil, nil, errors.New("the plan leaves the plaque")
	}
	if err := face(floors, func(p int32) int { return level[at{p, 0}] }, false); err != nil {
		return nil, nil, err
	}
	if err := face([]Polygon{{Outer: edge}}, func(int32) int { return -1 }, true); err != nil {
		return nil, nil, err
	}

	// wall joins a to b from levels la and lb up to ha and hb, facing
	// right of a → b, through every level between them.
	wall := func(a, b int32, la, lb, ha, hb int) error {
		h := func(p int32, k int) float64 {
			if k < 0 {
				return 0
			}
			return levels[p][k]
		}
		rep.Walls += cmplx.Abs(pts[b]-pts[a]) * (h(a, ha) - h(a, la) + h(b, hb) - h(b, lb)) / 2
		for la < ha || lb < hb {
			p, q := vid(a, la), vid(b, lb)
			var err error
			if lb == hb || la < ha && h(a, la+1) <= h(b, lb+1) {
				la++
				err = tri(p, q, vid(a, la))
			} else {
				lb++
				err = tri(p, q, vid(b, lb))
			}
			if err != nil {
				return err
			}
		}
		return nil
	}
	for _, s := range segs {
		a, b := s.a, s.b
		la, lb, ha, hb := level[at{a, s.r}], level[at{b, s.r}], level[at{a, s.l}], level[at{b, s.l}]
		switch {
		case onEdge[[2]int32{a, b}]:
			la, lb = -1, -1
		case onEdge[[2]int32{b, a}]:
			a, b, la, lb, ha, hb = b, a, -1, -1, lb, la
		case la > ha || lb > hb:
			a, b, la, lb, ha, hb = b, a, hb, ha, lb, la
		}
		if err := wall(a, b, la, lb, ha, hb); err != nil {
			return nil, nil, err
		}
	}
	if !b.Framed {
		for k := range edge {
			if err := wall(edge[k], edge[(k+1)%len(edge)], -1, -1, 0, 0); err != nil {
				return nil, nil, err
			}
		}
	}
	return m, rep, nil
}

// straightBorders drops, as Contours.dropStraight does, points within
// straight of their neighbors' chord, where the same two regions border on
// both sides. Both tops are planes, so the chord keeps their heights.
func straightBorders(pts []complex128, segs []climbSeg) []climbSeg {
	in, out := make([][]int32, len(pts)), make([][]int32, len(pts))
	for i, s := range segs {
		// Every border at a point, whichever way it runs.
		out[s.a] = append(out[s.a], int32(i))
		in[s.b] = append(in[s.b], int32(i))
	}
	dead := make([]bool, len(segs))
	swap := func(s *climbSeg) { s.a, s.b, s.l, s.r = s.b, s.a, s.r, s.l }
	joined := map[[2]int32]bool{}
	for _, s := range segs {
		joined[[2]int32{min(s.a, s.b), max(s.a, s.b)}] = true
	}
	replace := func(list []int32, from, to int32) {
		for k := range list {
			if list[k] == from {
				list[k] = to
			}
		}
	}
	for changed := true; changed; {
		changed = false
		for v := range int32(len(pts)) {
			if len(in[v])+len(out[v]) != 2 {
				continue
			}
			both := append(append([]int32(nil), in[v]...), out[v]...)
			i, j := both[0], both[1]
			p, q := segs[i], segs[j]
			if p.b != v {
				swap(&p)
			}
			if q.a != v {
				swap(&q)
			}
			if p.l != q.l || p.r != q.r || p.a == q.b || joined[[2]int32{min(p.a, q.b), max(p.a, q.b)}] {
				continue
			}
			a, x, b := pts[p.a], pts[v], pts[q.b]
			chord := b - a
			if d := math.Abs(cross(chord, x-a)) / cmplx.Abs(chord); !(d < straight && dot(x-a, b-x) > 0) {
				continue
			}
			delete(joined, [2]int32{min(p.a, v), max(p.a, v)})
			delete(joined, [2]int32{min(v, q.b), max(v, q.b)})
			joined[[2]int32{min(p.a, q.b), max(p.a, q.b)}] = true
			// i becomes a → b; its place at a may change sides.
			if segs[i].a == p.a {
				// already leaves a
			} else {
				out[p.a] = append(out[p.a], i)
				in[p.a] = slices.DeleteFunc(in[p.a], func(s int32) bool { return s == i })
			}
			segs[i] = climbSeg{p.a, q.b, p.l, p.r}
			if segs[j].b == q.b {
				replace(in[q.b], j, i)
			} else {
				out[q.b] = slices.DeleteFunc(out[q.b], func(s int32) bool { return s == j })
				in[q.b] = append(in[q.b], i)
			}
			dead[j] = true
			in[v], out[v] = nil, nil
			changed = true
		}
	}
	live := segs[:0]
	for i, s := range segs {
		if !dead[i] {
			live = append(live, s)
		}
	}
	return live
}

// sampledSolid is the comparison: every node of the footprint lifted to
// its winner's height, and each cell's part of the footprint filled
// between them.
func (c *climbField) sampledSolid(g *Grid, b Base, rest float64, lim Limits) (*Mesh, *ClimbReport, error) {
	n, m := g.NX, g.NY
	cs, err := g.contour(lim)
	if err != nil {
		return nil, nil, err
	}
	// The outline's point on each crossed edge, by place: the contour
	// makes one for each, and each lies on its own edge.
	find := map[complex128]int32{}
	for i, p := range cs.Points {
		find[p] = int32(i)
	}
	mesh := &Mesh{}
	vert := func(x complex128, z float64) int32 {
		mesh.V = append(mesh.V, real(x), imag(x), z)
		return int32(len(mesh.V)/3 - 1)
	}
	tri := func(a, b, c int32) error {
		mesh.T = append(mesh.T, a, b, c)
		if len(mesh.T)/3 > lim.Triangles {
			return fmt.Errorf("the solid would pass its ceiling of %d triangles: %w", lim.Triangles, ErrLimit)
		}
		return nil
	}
	top := make([]int32, len(cs.Points))
	foot := make([]int32, len(cs.Points))
	for i, p := range cs.Points {
		_, z := c.winner(p)
		top[i] = vert(p, z)
		foot[i] = -1
	}
	node := make([]int32, n*m)
	for k := range node {
		node[k] = -1
		if g.F[k] < 0 {
			x := g.At(k%n, k/n)
			_, z := c.winner(x)
			node[k] = vert(x, z)
		}
	}
	on := func(k, l int) int32 {
		p, q := g.At(k%n, k/n), g.At(l%n, l/n)
		t := g.F[k] / (g.F[k] - g.F[l])
		return top[find[p+complex(t, 0)*(q-p)]]
	}
	for j := 0; j < m-1; j++ {
		for i := 0; i < n-1; i++ {
			k := [4]int{j*n + i, j*n + i + 1, (j+1)*n + i + 1, (j+1)*n + i}
			var ring []int32
			inside, mean := 0, 0.0
			for q := range 4 {
				a, b := k[q], k[(q+1)%4]
				mean += g.F[a]
				if g.F[a] < 0 {
					inside++
					ring = append(ring, node[a])
				}
				if g.F[a] < 0 != (g.F[b] < 0) {
					ring = append(ring, on(min(a, b), max(a, b)))
				}
			}
			if inside == 0 {
				continue
			}
			if inside == 2 && len(ring) == 6 && mean >= 0 {
				// A saddle whose inside corners stay apart: each corner with
				// the crossings either side of it.
				if g.F[k[0]] < 0 {
					ring = append(ring[5:6:6], ring[0:5]...)
				}
				if err := tri(ring[0], ring[1], ring[2]); err != nil {
					return nil, nil, err
				}
				if err := tri(ring[3], ring[4], ring[5]); err != nil {
					return nil, nil, err
				}
				continue
			}
			for q := 2; q < len(ring); q++ {
				if err := tri(ring[0], ring[q-1], ring[q]); err != nil {
					return nil, nil, err
				}
			}
		}
	}
	// The floor, the bottom and the sides, over the outline's points as
	// they stand, none dropped.
	loops := cs.Loops
	edgeLoop := -1
	var edge []int32
	pts := cs.Points
	if b.Framed {
		best := 0.0
		for i, l := range loops {
			if a := Area(pts, l); a > best {
				best, edgeLoop = a, i
			}
		}
		edge = loops[edgeLoop]
	} else {
		for k := range b.Segments {
			pts = append(pts, cmplx.Rect(b.Radius, 2*math.Pi*float64(k)/float64(b.Segments)))
			edge = append(edge, int32(len(pts)-1))
			top = append(top, vert(pts[len(pts)-1], rest))
			foot = append(foot, top[len(top)-1])
		}
	}
	var around [][]int32
	for i, l := range loops {
		if i == edgeLoop {
			continue
		}
		r := slices.Clone(l)
		slices.Reverse(r)
		around = append(around, r)
		for _, p := range l {
			foot[p] = vert(pts[p], rest)
		}
	}
	if !b.Framed {
		around = append(around, edge)
	}
	floors, orphans := Nest(pts, around)
	if len(orphans) > 0 {
		return nil, nil, errors.New("the plan leaves the plaque")
	}
	for _, p := range floors {
		ts, err := Triangulate(pts, p)
		if err != nil {
			return nil, nil, err
		}
		for _, t := range ts {
			if err := tri(foot[t[0]], foot[t[1]], foot[t[2]]); err != nil {
				return nil, nil, err
			}
		}
	}
	bed := map[int32]int32{}
	for _, p := range edge {
		bed[p] = vert(pts[p], 0)
	}
	ts, err := Triangulate(pts, Polygon{Outer: edge})
	if err != nil {
		return nil, nil, err
	}
	for _, t := range ts {
		if err := tri(bed[t[0]], bed[t[2]], bed[t[1]]); err != nil {
			return nil, nil, err
		}
	}
	wall := func(l []int32, low func(int32) int32) error {
		for k := range l {
			a, b := l[k], l[(k+1)%len(l)]
			if err := tri(low(a), low(b), top[b]); err != nil {
				return err
			}
			if err := tri(low(a), top[b], top[a]); err != nil {
				return err
			}
		}
		return nil
	}
	for i, l := range loops {
		if i != edgeLoop {
			if err := wall(l, func(p int32) int32 { return foot[p] }); err != nil {
				return nil, nil, err
			}
		}
	}
	if err := wall(edge, func(p int32) int32 { return bed[p] }); err != nil {
		return nil, nil, err
	}
	return mesh, &ClimbReport{Low: c.low, High: c.high}, nil
}

// climbSamples is how many points of a line its profile holds.
const climbSamples = 257

// line reports one line from its source a to its target b, its progress
// s0 and s1 there.
func (c *climbField) line(id string, a, b complex128, s0, s1 float64) ClimbLine {
	l := ClimbLine{ID: id, From: [2]float64{real(a), imag(a)}, To: [2]float64{real(b), imag(b)}, Length: cmplx.Abs(b - a)}
	inside, shown := 0, 0
	for k := range climbSamples {
		u := float64(k) / (climbSamples - 1)
		x := a + complex(u, 0)*(b-a)
		if cmplx.Abs(x) > c.clip {
			l.Profile = append(l.Profile, 0)
			continue
		}
		_, z := c.winner(x)
		l.Profile = append(l.Profile, z)
		inside++
		if z <= c.top(s0+u*(s1-s0))+climbSame {
			shown++
		}
	}
	if inside > 0 {
		l.Shown = float64(shown) / float64(inside)
	}
	return l
}
