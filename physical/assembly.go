package physical

import (
	"math"
	"slices"
)

// Assembly routes for pieces printed separately (#639): each strand, with
// its foot, is a rigid piece seated in a pocket of the disk. A route takes
// a piece out of the assembly as one rigid motion, a straight lift out of
// its pocket and then a screw about a vertical axis, rising as it turns,
// until it is above everything left. Run backward, it is the insertion:
// screw down, then seat straight down.
//
// The pieces are bounded by conservative shapes: a strand by the capsules
// of radius r about its centerline segments (a swept tube's rings lie on
// them, and the hull of two rings lies inside their capsule), a foot by
// its vertical cylinder. Distances between them are exact. The motion is
// checked at poses no point of the moving piece travels more than step
// between, along an arc no longer than step, so between poses no point is
// farther than step/2 from where a pose put it: a route whose poses all
// keep need + step/2 keeps need throughout.

// routeCylinder is a vertical cylinder: a foot, or a pocket's reach.
type routeCylinder struct {
	c      [2]float64
	a      float64
	z0, z1 float64
}

// routePiece is a piece's bounding shape: capsules of radius r and its
// feet (one, or one per strand of strands printed together).
type routePiece struct {
	seg  [][2]vec3
	r    float64
	feet []routeCylinder
	// lo and hi are the piece's lowest and highest z.
	lo, hi float64
}

// Screw is the motion after the straight lift: a turn about the vertical
// line through Axis, rising Pitch millimeters per turn. Hand is +1 when the
// piece turns counterclockwise (seen from above, x toward y) as it rises,
// −1 clockwise, 0 for a straight lift with no turn.
type Screw struct {
	Axis  [2]float64 `json:"axis"`
	Pitch float64    `json:"pitch"`
	Hand  int        `json:"hand"`
}

// routeShape splits a centerline into capsule segments no longer than max.
func routeShape(p []vec3, r, max float64, foot routeCylinder) routePiece {
	out := routePiece{r: r, feet: []routeCylinder{foot}, lo: foot.z0, hi: foot.z1}
	for i := 0; i+1 < len(p); i++ {
		a, b := p[i], p[i+1]
		n := max1(int(math.Ceil(b.sub(a).norm() / max)))
		for k := range n {
			s0, s1 := float64(k)/float64(n), float64(k+1)/float64(n)
			out.seg = append(out.seg, [2]vec3{a.add(b.sub(a).mul(s0)), a.add(b.sub(a).mul(s1))})
		}
	}
	for _, q := range p {
		out.lo = math.Min(out.lo, q[2]-r)
		out.hi = math.Max(out.hi, q[2]+r)
	}
	return out
}

// together is pieces moved as one: their capsules and feet.
func together(ps ...routePiece) routePiece {
	out := routePiece{r: ps[0].r, lo: math.Inf(1), hi: math.Inf(-1)}
	for _, p := range ps {
		out.seg = append(out.seg, p.seg...)
		out.feet = append(out.feet, p.feet...)
		out.lo, out.hi = math.Min(out.lo, p.lo), math.Max(out.hi, p.hi)
	}
	return out
}

func max1(n int) int { return max(n, 1) }

// pointCylinder is the distance from a point to a vertical cylinder.
func pointCylinder(p vec3, c routeCylinder) float64 {
	dr := math.Max(0, math.Hypot(p[0]-c.c[0], p[1]-c.c[1])-c.a)
	dz := math.Max(0, math.Max(c.z0-p[2], p[2]-c.z1))
	return math.Hypot(dr, dz)
}

// segmentCylinder is the distance from a segment to a vertical cylinder:
// the distance to a convex set is convex along the segment, so a golden
// section search finds its least value.
func segmentCylinder(a, b vec3, c routeCylinder) float64 {
	f := func(s float64) float64 { return pointCylinder(a.add(b.sub(a).mul(s)), c) }
	lo, hi := 0., 1.
	g := (math.Sqrt(5) - 1) / 2
	x1, x2 := hi-g*(hi-lo), lo+g*(hi-lo)
	f1, f2 := f(x1), f(x2)
	for range 48 {
		if f1 <= f2 {
			hi, x2, f2 = x2, x1, f1
			x1 = hi - g*(hi-lo)
			f1 = f(x1)
		} else {
			lo, x1, f1 = x1, x2, f2
			x2 = lo + g*(hi-lo)
			f2 = f(x2)
		}
	}
	return math.Min(math.Min(f(0), f(1)), math.Min(f1, f2))
}

// near is a lower bound on a segment's distance from a cylinder: its
// midpoint's distance less half its length.
func near(s [2]vec3, c routeCylinder) float64 {
	return pointCylinder(s[0].add(s[1]).mul(0.5), c) - s[1].sub(s[0]).norm()/2
}

// cylinderCylinder is the distance between two vertical cylinders.
func cylinderCylinder(p, q routeCylinder) float64 {
	dr := math.Max(0, math.Hypot(p.c[0]-q.c[0], p.c[1]-q.c[1])-p.a-q.a)
	dz := math.Max(0, math.Max(p.z0-q.z1, q.z0-p.z1))
	return math.Hypot(dr, dz)
}

// routeField is the stationary pieces, their capsules on a bucket grid.
type routeField struct {
	cell  float64
	grid  map[[3]int64][]int32
	seg   [][2]vec3
	r     []float64
	feet  []routeCylinder
	top   float64
	maxR  float64
	tests int
}

func newRouteField(pieces []routePiece, cell float64) *routeField {
	f := &routeField{cell: cell, grid: map[[3]int64][]int32{}, top: math.Inf(-1)}
	for _, p := range pieces {
		f.feet = append(f.feet, p.feet...)
		f.top = math.Max(f.top, p.hi)
		for _, s := range p.seg {
			id := int32(len(f.seg))
			f.seg = append(f.seg, s)
			f.r = append(f.r, p.r)
			f.maxR = math.Max(f.maxR, p.r)
			lo, hi := s[0], s[0]
			for k := range 3 {
				lo[k], hi[k] = math.Min(s[0][k], s[1][k]), math.Max(s[0][k], s[1][k])
			}
			for x := f.key(lo[0]); x <= f.key(hi[0]); x++ {
				for y := f.key(lo[1]); y <= f.key(hi[1]); y++ {
					for z := f.key(lo[2]); z <= f.key(hi[2]); z++ {
						f.grid[[3]int64{x, y, z}] = append(f.grid[[3]int64{x, y, z}], id)
					}
				}
			}
		}
	}
	return f
}

func (f *routeField) key(x float64) int64 { return int64(math.Floor(x / f.cell)) }

// gap is the least surface distance between the moving piece, its
// segments already placed, and the field, looking no farther than reach:
// a gap of reach or more reads as reach. It stops early below stop.
func (f *routeField) gap(seg [][2]vec3, r float64, feet []routeCylinder, reach, stop float64) float64 {
	best := reach
	seen := map[int32]bool{}
	for _, s := range seg {
		lo, hi := s[0], s[0]
		for k := range 3 {
			lo[k], hi[k] = math.Min(s[0][k], s[1][k]), math.Max(s[0][k], s[1][k])
		}
		pad := best + r + f.maxR
		clear(seen)
		for x := f.key(lo[0] - pad); x <= f.key(hi[0]+pad); x++ {
			for y := f.key(lo[1] - pad); y <= f.key(hi[1]+pad); y++ {
				for z := f.key(lo[2] - pad); z <= f.key(hi[2]+pad); z++ {
					for _, id := range f.grid[[3]int64{x, y, z}] {
						if seen[id] {
							continue
						}
						seen[id] = true
						f.tests++
						t := f.seg[id]
						d, _, _ := segmentDistance3(s[0], s[1], t[0], t[1])
						if g := d - r - f.r[id]; g < best {
							best = g
							if best < stop {
								return best
							}
						}
					}
				}
			}
		}
		for _, c := range f.feet {
			if near(s, c)-r >= best {
				continue
			}
			if g := segmentCylinder(s[0], s[1], c) - r; g < best {
				best = g
				if best < stop {
					return best
				}
			}
		}
	}
	for _, foot := range feet {
		for _, c := range f.feet {
			best = math.Min(best, cylinderCylinder(foot, c))
		}
		for id, t := range f.seg {
			if near(t, foot)-f.r[id] >= best {
				continue
			}
			if g := segmentCylinder(t[0], t[1], foot) - f.r[id]; g < best {
				best = g
				if best < stop {
					return best
				}
			}
		}
	}
	return best
}

// routeTrial is one candidate route's outcome: the least gap kept, and
// how far it went.
type routeTrial struct {
	Screw Screw   `json:"screw"`
	Lift  float64 `json:"lift"`
	Turns float64 `json:"turns"`
	Gap   float64 `json:"gap"`
	Poses int     `json:"poses"`
	Clear bool    `json:"clear"`
}

// tryRoute moves piece p out of field f: a straight lift by lift, then the
// screw, posed so that no point travels more than step between poses,
// until p's lowest point is need above the field's top. It stops at the
// first pose nearer than stop.
func tryRoute(p routePiece, f *routeField, lift float64, s Screw, step, need, stop, reach float64) routeTrial {
	out := routeTrial{Screw: s, Lift: lift, Gap: reach}
	// The farthest any point of the piece is from the axis.
	R := 0.
	for _, g := range p.seg {
		for _, q := range g {
			R = math.Max(R, math.Hypot(q[0]-s.Axis[0], q[1]-s.Axis[1]))
		}
	}
	for _, c := range p.feet {
		R = math.Max(R, math.Hypot(c.c[0]-s.Axis[0], c.c[1]-s.Axis[1])+c.a)
	}
	pose := func(theta, rise float64) float64 {
		sn, cs := math.Sincos(theta)
		at := func(q vec3) vec3 {
			x, y := q[0]-s.Axis[0], q[1]-s.Axis[1]
			return vec3{s.Axis[0] + cs*x - sn*y, s.Axis[1] + sn*x + cs*y, q[2] + rise}
		}
		seg := make([][2]vec3, len(p.seg))
		for i, g := range p.seg {
			seg[i] = [2]vec3{at(g[0]), at(g[1])}
		}
		feet := make([]routeCylinder, len(p.feet))
		for i, fc := range p.feet {
			c := at(vec3{fc.c[0], fc.c[1], 0})
			fc.c = [2]float64{c[0], c[1]}
			fc.z0 += rise
			fc.z1 += rise
			feet[i] = fc
		}
		out.Poses++
		return f.gap(seg, p.r, feet, reach, stop)
	}
	// The straight lift: the piece leaves its own pocket.
	n := max1(int(math.Ceil(lift / step)))
	for k := 0; k <= n; k++ {
		g := pose(0, lift*float64(k)/float64(n))
		out.Gap = math.Min(out.Gap, g)
		if g < stop {
			return out
		}
	}
	rise := f.top + need - p.lo - lift
	if rise <= 0 {
		out.Clear = true
		return out
	}
	if s.Hand == 0 {
		n := max1(int(math.Ceil(rise / step)))
		for k := 1; k <= n; k++ {
			g := pose(0, lift+rise*float64(k)/float64(n))
			out.Gap = math.Min(out.Gap, g)
			if g < stop {
				return out
			}
		}
		out.Clear = true
		return out
	}
	total := 2 * math.Pi * rise / s.Pitch
	per := math.Hypot(R, s.Pitch/(2*math.Pi)) // travel per radian
	n = max1(int(math.Ceil(total * per / step)))
	for k := 1; k <= n; k++ {
		th := total * float64(k) / float64(n)
		g := pose(float64(s.Hand)*th, lift+s.Pitch*th/(2*math.Pi))
		out.Gap = math.Min(out.Gap, g)
		out.Turns = th / (2 * math.Pi)
		if g < stop {
			return out
		}
	}
	out.Clear = true
	return out
}

// naturalPitch is the pitch at which a centerline winds about the
// vertical line through axis, from the first fraction of its length: the
// rise over the turning angle, fit by least squares through its unwrapped
// angles. It is 0 when the centerline does not turn.
func naturalPitch(p []vec3, axis [2]float64, fraction float64) float64 {
	n := max(2, int(float64(len(p))*fraction))
	var th, z []float64
	last, acc := 0., 0.
	for i := range min(n, len(p)) {
		a := math.Atan2(p[i][1]-axis[1], p[i][0]-axis[0])
		if i > 0 {
			d := a - last
			for d > math.Pi {
				d -= 2 * math.Pi
			}
			for d < -math.Pi {
				d += 2 * math.Pi
			}
			acc += d
		}
		last = a
		th = append(th, acc)
		z = append(z, p[i][2])
	}
	var mt, mz float64
	for i := range th {
		mt += th[i]
		mz += z[i]
	}
	mt /= float64(len(th))
	mz /= float64(len(th))
	var stt, stz float64
	for i := range th {
		stt += (th[i] - mt) * (th[i] - mt)
		stz += (th[i] - mt) * (z[i] - mz)
	}
	if stt == 0 || math.Abs(th[len(th)-1]-th[0]) < math.Pi/2 {
		return 0
	}
	// dz/dθ, signed: positive when z rises with counterclockwise turning.
	return 2 * math.Pi * stz / stt
}

// mirrored is a piece turned upside down, z ↦ −z: a route that rises out
// of a mirrored field descends out of the real one, as a strand threaded
// off the disk may.
func (p routePiece) mirrored() routePiece {
	out := routePiece{r: p.r, lo: -p.hi, hi: -p.lo}
	for _, s := range p.seg {
		out.seg = append(out.seg, [2]vec3{{s[0][0], s[0][1], -s[0][2]}, {s[1][0], s[1][1], -s[1][2]}})
	}
	for _, c := range p.feet {
		out.feet = append(out.feet, routeCylinder{c: c.c, a: c.a, z0: -c.z1, z1: -c.z0})
	}
	return out
}

// AssemblyStep is one piece's insertion: a screw down from above the
// pieces already placed, Turns turns at Pitch millimeters per turn about
// the vertical through Screw.Axis (none when Screw.Hand is 0), then
// straight down Lift into its pocket. Hand is the turn's sense while
// rising, seen from above; inserting reverses it. Gap is the least
// distance the route keeps from everything already placed, verified.
type AssemblyStep struct {
	Piece int     `json:"piece"`
	Screw Screw   `json:"screw"`
	Turns float64 `json:"turns"`
	Rise  float64 `json:"rise"`
	Lift  float64 `json:"lift"`
	Gap   float64 `json:"gap"`
}

// Assembly is a route that seats every piece, in order, or the pieces no
// route was found for.
type Assembly struct {
	Found   bool           `json:"found"`
	Steps   []AssemblyStep `json:"steps"`
	Blocked []int          `json:"blocked"`
	Need    float64        `json:"need"`
	Step    float64        `json:"step"`
	Tests   int            `json:"tests"`
}

// routeSearch is the search's settings: the gap a route must keep, the
// straight seating lift, the candidate axes, and a budget of distance
// tests.
type routeSearch struct {
	need, lift float64
	axes       [][2]float64
	budget     int
	tests      int
	// stopped is set when the budget ended a search early.
	stopped bool
}

// removal finds a route taking piece p out of the pieces in field, trying
// the simplest first: a straight lift; then, axis by axis in the order
// given, screws at the pitches the strands themselves wind at about that
// axis, and steps of half a percent about them; then a coarse range of
// pitches about each axis, and last the pitches of the strands already gone.
// So every set of pieces left is searched over the same candidates. Each
// candidate is posed coarsely, at 2 mm; the
// first that clears is posed again at 0.25 mm and taken if it keeps
// need + 0.125 mm, so that it keeps need between poses.
func (rs *routeSearch) removal(p routePiece, field, gone []routePiece) (AssemblyStep, bool) {
	f := newRouteField(field, 4)
	const reach = 3.
	defer func() { rs.tests += f.tests }()
	try := func(s Screw) (AssemblyStep, bool) {
		if rs.tests+f.tests > rs.budget {
			rs.stopped = true
			return AssemblyStep{}, false
		}
		if !tryRoute(p, f, rs.lift, s, 2, rs.need, rs.need, reach).Clear {
			return AssemblyStep{}, false
		}
		fine := tryRoute(p, f, rs.lift, s, 0.25, rs.need, rs.need+0.125, reach)
		if !fine.Clear {
			return AssemblyStep{}, false
		}
		rise := 0.
		if s.Hand != 0 {
			rise = fine.Turns * s.Pitch
		}
		return AssemblyStep{Screw: s, Turns: fine.Turns, Rise: rise, Lift: rs.lift, Gap: fine.Gap - 0.125}, true
	}
	if st, ok := try(Screw{}); ok {
		return st, true
	}
	// wound tries the pitches the strands of all wind at about one axis.
	wound := func(a [2]float64, all []routePiece) (AssemblyStep, bool) {
		var pitches []float64
		hands := map[float64]int{}
		for _, fr := range []float64{1, 0.5} {
			for _, q := range all {
				pts := make([]vec3, 0, len(q.seg))
				for _, sg := range q.seg {
					pts = append(pts, sg[0])
				}
				np := naturalPitch(pts, a, fr)
				if np == 0 {
					continue
				}
				hand := 1
				if np < 0 {
					hand, np = -1, -np
				}
				pitches = append(pitches, np)
				hands[np] = hand
			}
		}
		for _, k := range []float64{0, 1, -1, 2, -2, 3, -3, 4, -4} {
			for _, np := range pitches {
				if st, ok := try(Screw{Axis: a, Pitch: np * (1 + 0.005*k), Hand: hands[np]}); ok {
					return st, true
				}
			}
		}
		return AssemblyStep{}, false
	}
	all := append([]routePiece{p}, field...)
	for _, a := range rs.axes {
		if st, ok := wound(a, all); ok {
			return st, true
		}
	}
	for _, a := range rs.axes {
		for k := range 16 {
			pitch := 10 * math.Pow(40, float64(k)/15)
			for _, hand := range []int{1, -1} {
				if st, ok := try(Screw{Axis: a, Pitch: pitch, Hand: hand}); ok {
					return st, true
				}
			}
		}
	}
	for _, a := range rs.axes {
		if st, ok := wound(a, gone); ok {
			return st, true
		}
	}
	return AssemblyStep{}, false
}

// assemble finds an order that seats every piece: the last piece seated
// is the first taken out of the whole assembly, and so on down to the
// first, which only the disk holds. Pieces are tried in their order, and
// the first that comes out goes. No other order need be tried: a route
// clear of every piece left is clear of any fewer, so a piece that comes
// out now still would later, and taking it blocks nothing. When pieces
// remain that no removal separates, they are the same whatever the order,
// and Blocked.
func (rs *routeSearch) assemble(pieces []routePiece) Assembly {
	out := Assembly{Need: rs.need, Step: 0.25, Steps: []AssemblyStep{}, Blocked: []int{}}
	// removal takes piece i from the others of left.
	removal := func(i int, left []int) *AssemblyStep {
		var field, gone []routePiece
		for j := range pieces {
			switch {
			case j == i:
			case slices.Contains(left, j):
				field = append(field, pieces[j])
			default:
				gone = append(gone, pieces[j])
			}
		}
		if len(field) == 0 {
			return &AssemblyStep{Piece: i, Lift: rs.lift}
		}
		st, ok := rs.removal(pieces[i], field, gone)
		if !ok {
			return nil
		}
		st.Piece = i
		return &st
	}
	// holder is a piece that alone keeps another in, by the same argument as
	// long as it is there. Among more than three it is looked for first, since a
	// search that fails is the long one and would be repeated as the others go.
	holder, cleared := map[int]int{}, map[[2]int]bool{}
	held := func(i int, left []int) bool {
		if k, ok := holder[i]; ok {
			return slices.Contains(left, k)
		}
		if len(left) <= 3 {
			return false
		}
		for _, k := range left {
			if k == i || cleared[[2]int{i, k}] {
				continue
			}
			if removal(i, []int{i, k}) == nil && !rs.stopped {
				holder[i] = k
				return true
			}
			cleared[[2]int{i, k}] = true
		}
		return false
	}
	left := make([]int, len(pieces))
	for i := range left {
		left[i] = i
	}
	for len(left) > 0 {
		at := slices.IndexFunc(left, func(i int) bool {
			if held(i, left) {
				return false
			}
			st := removal(i, left)
			if st != nil {
				out.Steps = append(out.Steps, *st)
			}
			return st != nil
		})
		if at < 0 {
			break
		}
		left = slices.Delete(left, at, at+1)
	}
	out.Tests = rs.tests
	if len(left) > 0 {
		out.Steps, out.Blocked = []AssemblyStep{}, left
		return out
	}
	slices.Reverse(out.Steps)
	out.Found = true
	return out
}
