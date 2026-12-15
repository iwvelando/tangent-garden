package physical

// The geometry of the oloid's print (oloid.go): the inscribed mesh, the
// halves and their pins, the piece resting on a contact line, and the marks
// each leaves on the rolling track.

import (
	"fmt"
	"math"

	"tangentgarden/oloid"
)

// oloidBody is the oloid of circles of radius r as an inscribed mesh whose
// facets lie within tol of the analytic surface, and the gap reached. The
// gap is second order in the samples, so the first trial predicts the
// count. It gives up past maxOloidSamples rather than refine without end.
func oloidBody(r, tol float64) (oloidArcs, *Mesh, float64, error) {
	n := 4
	for {
		arcs := newOloidArcs(n, r)
		body := arcs.body()
		g := oloidGap(body, r)
		if g <= tol {
			return arcs, body, g, nil
		}
		next := int(math.Ceil(float64(n) * math.Sqrt(g/tol) * 1.02))
		n = max(n+2, next+next%2)
		// Not n ≤ limit, so a gap that is not a number stops it too.
		if !(g < math.Inf(1)) || n > maxOloidSamples || n < 0 {
			return oloidArcs{}, nil, 0, fmt.Errorf("%w: the oloid's facets cannot be refined to %s mm", ErrLimit, mm(tol))
		}
	}
}

// oloidArcs are the vertices on each circle's 240° arc: on C1 at
// t_i = π/3 + (2π/3)(i/N)², i ≤ N, mirrored past M1 (t_{2N−i} = 2π − t_i),
// and on C2 at s_j = t_j − π, the image of C1's under the oloid's
// symmetry, so the mesh keeps the body's symmetries. Vertex i is on C1,
// vertex 2N + 1 + j on C2.
type oloidArcs struct {
	n    int
	r    float64
	t, s []float64
	v    []float64
}

func newOloidArcs(n int, r float64) oloidArcs {
	a := oloidArcs{n: n, r: r, t: make([]float64, 2*n+1), s: make([]float64, 2*n+1)}
	const third, span = math.Pi / 3, 2 * math.Pi / 3
	for i := 0; i <= n; i++ {
		f := float64(i) / float64(n)
		a.t[i] = third + span*f*f
		a.t[2*n-i] = 2*math.Pi - a.t[i]
	}
	a.t[n] = math.Pi
	for j := range a.s {
		a.s[j] = a.t[j] - math.Pi
	}
	a.s[n] = 0
	for _, t := range a.t {
		a.v = append(a.v, r*(-0.5+math.Cos(t)), r*math.Sin(t), 0)
	}
	for _, s := range a.s {
		a.v = append(a.v, r*(0.5+math.Cos(s)), 0, r*math.Sin(s))
	}
	// The corners and midpoints exactly.
	h := r * math.Sqrt(3) / 2
	set := func(i int, x, y, z float64) { a.v[3*i], a.v[3*i+1], a.v[3*i+2] = x, y, z }
	set(0, 0, h, 0)
	set(2*n, 0, -h, 0)
	set(n, -1.5*r, 0, 0)
	c2 := 2*n + 1
	set(c2, 0, 0, -h)
	set(c2+2*n, 0, 0, h)
	set(c2+n, 1.5*r, 0, 0)
	return a
}

func (a oloidArcs) p(i int) vec3 { return vec3{a.v[3*i], a.v[3*i+1], a.v[3*i+2]} }

// band triangulates one sheet between a chain of C1 vertices and a chain
// of C2 vertices, both in the order the rulings pass them, starting and
// ending on the same rulings. Each step closes the quad ahead with the
// triangle that keeps the surface convex, the other chain's next vertex
// behind it; out is the side the sheet faces (its z for the C2 chain's
// sign, a corner's direction otherwise).
func (a oloidArcs) band(one, two []int, out vec3, tris []int32) []int32 {
	i, j := 0, 0
	emit := func(x, y, z int) {
		n := a.p(y).sub(a.p(x)).cross(a.p(z).sub(a.p(x)))
		if n.dot(out) < 0 {
			y, z = z, y
		}
		tris = append(tris, int32(x), int32(y), int32(z))
	}
	for i < len(one)-1 || j < len(two)-1 {
		advanceOne := j == len(two)-1
		if i < len(one)-1 && j < len(two)-1 {
			// Candidate: the triangle advancing C1, with the sheet's outward
			// side; take it if C2's next vertex is behind its plane.
			x, y, z := a.p(one[i]), a.p(one[i+1]), a.p(two[j])
			n := y.sub(x).cross(z.sub(x))
			if n.dot(out) < 0 {
				n = vec3{-n[0], -n[1], -n[2]}
			}
			advanceOne = n.dot(a.p(two[j+1]).sub(x)) <= 0
		}
		if advanceOne {
			emit(one[i], one[i+1], two[j])
			i++
		} else {
			emit(one[i], two[j+1], two[j])
			j++
		}
	}
	return tris
}

// body is the closed inscribed mesh: four sheets.
func (a oloidArcs) body() *Mesh {
	n := a.n
	c2 := 2*n + 1
	var tris []int32
	// Sheet 0: y ≥ 0, z ≥ 0, from the ruling E1+ M2 to M1 E2+.
	tris = a.band(span(0, n, 0), span(n, 2*n, c2), vec3{0, 1, 1}, tris)
	// Sheet 1: y ≤ 0, z ≥ 0, from M1 E2+ to E1− M2.
	tris = a.band(span(n, 2*n, 0), span(2*n, n, c2), vec3{0, -1, 1}, tris)
	// Sheet 2: y ≤ 0, z ≤ 0, from E1− M2 to M1 E2−.
	tris = a.band(span(2*n, n, 0), span(n, 0, c2), vec3{0, -1, -1}, tris)
	// Sheet 3: y ≥ 0, z ≤ 0, from M1 E2− to E1+ M2.
	tris = a.band(span(n, 0, 0), span(0, n, c2), vec3{0, 1, -1}, tris)
	return &Mesh{V: append([]float64(nil), a.v...), T: tris}
}

// oloidGap bounds how far the analytic body stands beyond an inscribed
// convex mesh: the largest h(n) − h_P(n) over directions n, h the body's
// closed-form support and h_P the mesh's. It is taken at each face's
// normal and along each edge's normal arc (seven directions between its
// two faces' normals), where a crease along a circle bulges past its
// chord by up to the chord's sagitta.
func oloidGap(m *Mesh, r float64) float64 {
	normal := func(f int) (vec3, bool) {
		a, b, c := m.vertex(m.T[f]), m.vertex(m.T[f+1]), m.vertex(m.T[f+2])
		n := b.sub(a).cross(c.sub(a))
		l := n.norm()
		return vec3{n[0] / l, n[1] / l, n[2] / l}, l > 0
	}
	gapAt := func(n vec3, x vec3) float64 {
		return r*oloid.Support(oloid.Vec(n)) - n.dot(x)
	}
	g := 0.0
	faces := map[[2]int32]int{}
	for f := 0; f < len(m.T); f += 3 {
		n, ok := normal(f)
		if !ok {
			continue
		}
		g = math.Max(g, gapAt(n, m.vertex(m.T[f])))
		for e := range 3 {
			a, b := m.T[f+e], m.T[f+(e+1)%3]
			if o, seen := faces[[2]int32{b, a}]; seen {
				n2, _ := normal(o)
				for k := 1; k < 8; k++ {
					w := float64(k) / 8
					d := vec3{(1-w)*n[0] + w*n2[0], (1-w)*n[1] + w*n2[1], (1-w)*n[2] + w*n2[2]}
					l := d.norm()
					if l < 1e-12 {
						continue
					}
					g = math.Max(g, gapAt(vec3{d[0] / l, d[1] / l, d[2] / l}, m.vertex(a)))
				}
			} else {
				faces[[2]int32{a, b}] = f
			}
		}
	}
	return g
}

// span lists base+from … base+to in order, either way.
func span(from, to, base int) []int {
	var out []int
	step := 1
	if to < from {
		step = -1
	}
	for k := from; ; k += step {
		out = append(out, base+k)
		if k == to {
			return out
		}
	}
}

// round2 rounds a length to a hundredth of a millimeter.
func round2(v float64) float64 { return math.Round(100*v) / 100 }

// fittedPins are the pins for a size: 2/15 of the circles' radius across, up
// to 4 mm, in holes 1.25 times as deep. They only locate the halves, and a
// wider hole's roof is wide enough that a slicer puts supports in it, where
// nothing can reach them (oloidRoof). They are no thinner than the printer's
// finest raised line.
func fittedPins(r float64, p Profile) OloidPins {
	d := math.Max(math.Min(2*r/15, 4), math.Max(p.Strut, p.XYDetail))
	return OloidPins{Diameter: round2(d), Depth: round2(1.25 * d)}
}

// outerFace is a facet of the half's outside: its unit normal and distance.
type outerFace struct {
	n vec3
	d float64
}

// holeWall is the narrowest wall between a hole of radius rc and the given
// depth, centered at x on the cut, and the half's outside. The half is
// convex, so that is the least distance from the hole to a facet's plane.
func holeWall(faces []outerFace, x, rc, depth float64) float64 {
	w := math.Inf(1)
	for _, f := range faces {
		w = math.Min(w, f.d-f.n[0]*x-rc*math.Hypot(f.n[0], f.n[1])-math.Max(0, f.n[2])*depth)
	}
	return w
}

// placeHoles puts the two holes as far apart on the cut's axis as leaves
// wall beside each: the farther apart, the less the pins' play turns one
// half against the other. When the half has no room for that wall, it
// takes the widest wall it can. ok is false when the holes break through
// or meet.
func placeHoles(faces []outerFace, r, rc, depth, wall float64) (xs [2]float64, ok bool) {
	at := func(x float64) float64 { return holeWall(faces, x, rc, depth) }
	// The wall is the least of affine functions of x, so concave: its peak
	// by ternary search, then each side by bisection.
	lo, hi := -1.5*r, 1.5*r
	for range 100 {
		a, b := lo+(hi-lo)/3, hi-(hi-lo)/3
		if at(a) < at(b) {
			lo = a
		} else {
			hi = b
		}
	}
	peak := (lo + hi) / 2
	top := at(peak)
	reach := func(w float64) [2]float64 {
		side := func(end float64) float64 {
			in, out := peak, end
			for range 60 {
				if mid := (in + out) / 2; at(mid) >= w {
					in = mid
				} else {
					out = mid
				}
			}
			return in
		}
		return [2]float64{side(-1.5 * r), side(1.5 * r)}
	}
	fits := func(w float64) bool {
		if w > top {
			return false
		}
		x := reach(w)
		return x[1]-x[0] >= 2*rc+w
	}
	if !fits(wall) {
		if !fits(0) {
			return xs, false
		}
		in, out := 0.0, wall
		for range 60 {
			if mid := (in + out) / 2; fits(mid) {
				in = mid
			} else {
				out = mid
			}
		}
		wall = in
	}
	return reach(wall), wall > 1e-9*r
}

// seamSteps are the largest steps across the seam, perpendicular to it
// within the cut, that the pins' play allows: over the two contact lines
// E1± to M2, and over C1's arc. A pin loose by fit on its diameter lets its
// two holes' centers part by up to fit. One half then moves over the other
// by (δx, a) at the first pin and (δx, b) at the second, each within fit,
// and by the rigid motion between. At p with normal m that is
// δx m_x + aA + bB, A = m_y(1 − s) + m_x y/L, B = m_y s − m_x y/L and
// s = (x − x₁)/L, whose largest value is fit · √(m_x² + (|A| + |B|)²). Along
// a line it is convex, so its ends suffice.
func seamSteps(r float64, xs [2]float64, fit float64) (lines, arc float64) {
	l := xs[1] - xs[0]
	step := func(x, y, mx, my float64) float64 {
		s := (x - xs[0]) / l
		a, b := my*(1-s)+mx*y/l, my*s-mx*y/l
		return fit * math.Hypot(mx, math.Abs(a)+math.Abs(b))
	}
	h := math.Sqrt(3) / 2
	lines = math.Max(step(0, h*r, 0.5, h), step(1.5*r, 0, 0.5, h))
	const n = 720
	for i := 0; i <= n; i++ {
		t := math.Pi/3 + 2*math.Pi/3*float64(i)/n
		arc = math.Max(arc, step(r*(-0.5+math.Cos(t)), r*math.Sin(t), math.Cos(t), math.Sin(t)))
	}
	return lines, arc
}

// halves builds the half (sheets 0 and 1, over C1's plane) with its two
// holes, the pin, their joint, the bed's layout and the assembled body.
func (s *OloidSolid) halves(a oloidArcs, lim Limits) error {
	q, n, r := s.Settings, a.n, a.r
	c2 := 2*n + 1
	tris := a.band(span(0, n, 0), span(n, 2*n, c2), vec3{0, 1, 1}, nil)
	tris = a.band(span(n, 2*n, 0), span(2*n, n, c2), vec3{0, -1, 1}, tris)
	faces := make([]outerFace, 0, len(tris)/3)
	for k := 0; k < len(tris); k += 3 {
		p, u, v := a.p(int(tris[k])), a.p(int(tris[k+1])), a.p(int(tris[k+2]))
		m := u.sub(p).cross(v.sub(p))
		if l := m.norm(); l > 0 {
			m = m.mul(1 / l)
			faces = append(faces, outerFace{m, m.dot(p)})
		}
	}

	j := &OloidJoint{Fitted: q.Pins == nil}
	pins := fittedPins(r, q.Profile)
	if q.Pins != nil {
		pins = *q.Pins
	}
	// Holes no deeper than the room at a pin's ends leave it no length. Set by
	// hand, such a depth was refused as the request was read.
	if pins.Depth <= oloidEndGap {
		return &FieldError{"radius", fmt.Sprintf("At %s mm the halves are too small for pins. Enlarge the oloid, or print it in one piece.", mm(r))}
	}
	j.Pin, j.Depth, j.Length = pins.Diameter, pins.Depth, 2*(pins.Depth-oloidEndGap)
	// Each hole is a polygon about its circle, so a pin always passes.
	rh := (pins.Diameter + q.Fit) / 2
	sides := 48
	if q.Tolerance < rh {
		sides = max(sides, int(math.Ceil(math.Pi/math.Acos(1-q.Tolerance/rh))))
	}
	rc := rh / math.Cos(math.Pi/float64(sides))
	j.Hole = 2 * rh
	need := WallNeed(q.Profile)
	xs, ok := placeHoles(faces, r, rc, pins.Depth, math.Max(1.25*need, r/10))
	if !ok {
		if q.Pins == nil {
			return &FieldError{"radius", fmt.Sprintf("At %s mm the halves have no room for %s mm pins. Enlarge the oloid, or print it in one piece.", mm(r), mm(pins.Diameter))}
		}
		if _, thin := placeHoles(faces, r, rc, 1e-6*r, 1e-6*r); thin {
			return &FieldError{"pins.depth", "Holes this deep break through the half. Make them shallower."}
		}
		return &FieldError{"pins.diameter", "Pins this wide break through the half. Make them narrower."}
	}
	j.Holes = xs
	half, wall, cut, err := a.half(tris, faces, xs, rc, pins.Depth, sides)
	if err != nil {
		return err
	}
	j.Wall, j.CutArea = wall, cut
	j.Step, j.Edge = seamSteps(r, xs, q.Fit)
	// The rims: C1's vertices and M2, against their own images under the
	// half turn (x, y, z) ↦ (x, −y, −z) that makes the second half.
	for i := 0; i <= 2*n; i++ {
		p, w := a.p(i), a.p(2*n-i)
		j.Seam = math.Max(j.Seam, math.Hypot(p[0]-w[0], p[1]+w[1]))
	}
	pin := diskMesh(pins.Diameter/2, j.Length, math.Min(q.Tolerance, pins.Diameter/8))
	s.Joint = j

	s.layout(half, pin)
	repHalf, repPin := Check(half, lim), Check(pin, lim)
	s.Stats.PairTests = repHalf.PairTests + repPin.PairTests
	s.Stats.Triangles = len(half.T) / 3
	s.solidItem("each half", repHalf)
	if !repPin.Valid() {
		s.solidItem("each pin", repPin)
	}
	s.together(half, pin)

	s.check(CheckItem{ID: "seam", Label: "Halves meet", Required: true, Evidence: Measured, Status: pass(j.Seam <= 1e-9*r && j.Length < 2*j.Depth), Value: j.Seam, Limit: 1e-9 * r,
		Detail: fmt.Sprintf("the halves are one part turned half a turn, with the same rim; the %s mm pins leave %s mm at each end, so the cut faces meet first", mm(j.Length), mm(oloidEndGap))})
	s.check(CheckItem{ID: "pin-wall", Label: "Wall beside the holes", Required: true, Evidence: Measured, Status: pass(wall >= need), Value: wall, Limit: need,
		Detail: fmt.Sprintf("%s mm at its narrowest, against the profile's %s mm wall", mm(wall), mm(need)),
		Hint:   hintIf(wall < need, "Choose narrower or shallower pins, or enlarge the oloid.")})
	strut := math.Max(q.Profile.Strut, q.Profile.XYDetail)
	s.check(CheckItem{ID: "pin", Label: "Pins", Required: true, Evidence: Exact, Status: pass(j.Pin >= strut), Value: j.Pin, Limit: strut,
		Detail: fmt.Sprintf("two pins %s mm across, against the profile's %s mm", mm(j.Pin), mm(strut)), Hint: hintIf(j.Pin < strut, "Widen the pins.")})
	s.envelope("Reduce the size, or print one piece.")
	play := CheckItem{ID: "seam-step", Label: "Seam under the roll", Evidence: Exact, Status: StatusWarn, Value: j.Step,
		Detail: fmt.Sprintf("every contact line ends on the seam at C1, and twice a cycle a whole line lies in it; loose pins allow a step of up to %s mm there and %s mm along C1", mm(j.Step), mm(j.Edge)),
		Hint:   "Press the rims flush while the glue sets, then sand the seam."}
	if j.Step == 0 {
		play.Detail = "every contact line ends on the seam at C1, and twice a cycle a whole line lies in it; with no clearance the pins allow no step, if they go in"
	}
	s.check(play)
	sup := CheckItem{ID: "supports", Label: "Supports", Evidence: Exact, Status: StatusPass, Value: j.Hole, Limit: oloidRoof,
		Detail: fmt.Sprintf("none: each half stands on its flat cut and narrows upward, and the %s mm holes' roofs bridge", mm(j.Hole))}
	if j.Hole > oloidRoof {
		sup.Status = StatusWarn
		sup.Detail = fmt.Sprintf("none on the track, but a slicer may fill the %s mm holes: their roofs are wider than the %s mm it bridges", mm(j.Hole), mm(oloidRoof))
		sup.Hint = "Turn supports off for the halves, or choose narrower pins."
	}
	s.check(sup)
	for _, phi := range []float64{0, 2} {
		s.Track.Marks = append(s.Track.Marks, OloidMark{OloidMarkSeam, phi, phi})
	}
	return nil
}

// half closes the outside (tris, over the arcs' vertices) with its cut
// face, holed at xs, and the holes' walls and roofs. It returns the wall
// measured from the holes' own corners, and the cut's area.
func (a oloidArcs) half(tris []int32, faces []outerFace, xs [2]float64, rc, depth float64, sides int) (*Mesh, float64, float64, error) {
	n := a.n
	c2 := 2*n + 1
	m := &Mesh{V: append([]float64(nil), a.v...), T: append([]int32(nil), tris...)}
	// The rim from E1+ through M1 to E1−, then M2: counterclockwise from
	// above. The holes run clockwise.
	var pts []complex128
	var idx []int32
	for _, i := range append(span(0, 2*n, 0), c2+n) {
		pts = append(pts, complex(a.v[3*i], a.v[3*i+1]))
		idx = append(idx, int32(i))
	}
	poly := Polygon{}
	for k := range idx {
		poly.Outer = append(poly.Outer, int32(k))
	}
	wall := math.Inf(1)
	for _, x := range xs {
		var hole []int32
		base := int32(len(m.V) / 3)
		for _, z := range []float64{0, depth} {
			for k := range sides {
				sn, cs := math.Sincos(-2 * math.Pi * float64(k) / float64(sides))
				p := vec3{x + rc*cs, rc * sn, z}
				m.V = append(m.V, p[0], p[1], p[2])
				for _, f := range faces {
					wall = math.Min(wall, f.d-f.n.dot(p))
				}
				if z == 0 {
					hole = append(hole, int32(len(pts)))
					pts = append(pts, complex(p[0], p[1]))
					idx = append(idx, base+int32(k))
				}
			}
		}
		poly.Holes = append(poly.Holes, hole)
		mid := int32(len(m.V) / 3)
		m.V = append(m.V, x, 0, depth)
		for k := range int32(sides) {
			k1 := (k + 1) % int32(sides)
			b0, b1 := base, base+int32(sides)
			m.T = append(m.T, b0+k, b0+k1, b1+k, b0+k1, b1+k1, b1+k, mid, b1+k, b1+k1)
		}
	}
	cut, err := Triangulate(pts, poly)
	if err != nil {
		return nil, 0, 0, err
	}
	area := 0.0
	for _, t := range cut {
		// Counterclockwise from above; the cut faces down.
		m.T = append(m.T, idx[t[0]], idx[t[2]], idx[t[1]])
		area += math.Abs(cross(pts[t[1]]-pts[t[0]], pts[t[2]]-pts[t[0]])) / 2
	}
	compact(m)
	return m, wall, area, nil
}

// quarter turns a mesh a quarter turn about z, exactly.
func quarter(m *Mesh) *Mesh {
	out := &Mesh{V: make([]float64, len(m.V)), T: m.T}
	for i := 0; i < len(m.V); i += 3 {
		out.V[i], out.V[i+1], out.V[i+2] = -m.V[i+1], m.V[i], m.V[i+2]
	}
	return out
}

// shifted moves a mesh.
func shifted(m *Mesh, d vec3) *Mesh {
	out := &Mesh{V: make([]float64, len(m.V)), T: m.T}
	for i := range m.V {
		out.V[i] = m.V[i] + d[i%3]
	}
	return out
}

// layout lays the halves and pins on the bed, centered: both halves side by
// side when they fit, turned a quarter turn if that is what fits, and
// otherwise one half, to print twice. The pins stand in the corners beside
// the halves' tips.
func (s *OloidSolid) layout(half, pin *Mesh) {
	r, d, env := s.Settings.Radius, s.Joint.Pin, s.Settings.Profile.Envelope
	// A pin in the corner at the tip clears the half's slanted side by this.
	x, beside := 1.5*r-d/2, math.Sqrt(3)/2*r-1.183*d >= 2
	wide := 3 * r
	if !beside {
		x = 1.5*r + oloidBedGap + d/2
		wide += oloidBedGap + d
	}
	fits := func(w, h float64) (turn, ok bool) {
		if w <= env[0] && h <= env[1] {
			return false, true
		}
		return true, h <= env[0] && w <= env[1]
	}
	pair := 4*r + oloidBedGap
	turn, ok := fits(wide, pair)
	s.Joint.Copies = 1
	tall := pair
	if !ok {
		s.Joint.Copies, tall = 2, 2*r
		if turn, ok = fits(wide, tall); !ok {
			turn = false
		}
	}
	shift := (wide - 3*r) / 2
	type laid struct {
		name, role string
		mesh       *Mesh
		at         [2]float64
	}
	y := tall / 2
	parts := []laid{{"Half A", "half", half, [2]float64{-shift, y - r}}}
	if s.Joint.Copies == 1 {
		parts = append(parts, laid{"Half B", "half", half, [2]float64{-shift, r - y}})
	} else {
		parts[0].name = "Half, print twice"
	}
	parts = append(parts, laid{"Pin 1", "pin", pin, [2]float64{x - shift, y - d/2}}, laid{"Pin 2", "pin", pin, [2]float64{x - shift, d/2 - y}})

	s.Solid = &Mesh{}
	for k, p := range parts {
		m, at := p.mesh, vec3{p.at[0], p.at[1], 0}
		if turn {
			m, at = quarter(m), vec3{-at[1], at[0], 0}
		}
		s.objects = append(s.objects, Object3MF{Name: p.name, Parts: []*Mesh{m}, Translate: at})
		part := int32(OloidPartPin)
		if p.role == "half" {
			part = int32(k)
		}
		s.add(&s.Solid, &s.Parts, shifted(m, at), part)
	}
	s.Dimensions = [3]float64{wide, tall, math.Max(r, s.Joint.Length)}
	if turn {
		s.Dimensions[0], s.Dimensions[1] = tall, wide
	}

	// Each object's way back to the body: undo the quarter turn, then the
	// second half turns half a turn about x and each pin moves to its hole.
	place := func(object, role string, flip float64, at vec3) {
		a := [12]float64{1, 0, 0, 0, flip, 0, 0, 0, flip, at[0], at[1], at[2]}
		if turn {
			// Rows are the images of the object's axes: its x is the part's
			// −y, its y the part's x.
			a = [12]float64{0, -flip, 0, 1, 0, 0, 0, 0, flip, at[0], at[1], at[2]}
		}
		s.toBody = append(s.toBody, OloidPlacement{object, role, a})
	}
	second := parts[0].name
	if s.Joint.Copies == 1 {
		second = parts[1].name
	}
	place(parts[0].name, "half", 1, vec3{})
	place(second, "half", -1, vec3{})
	place("Pin 1", "pin", 1, vec3{s.Joint.Holes[0], 0, -s.Joint.Length / 2})
	place("Pin 2", "pin", 1, vec3{s.Joint.Holes[1], 0, -s.Joint.Length / 2})
}

// add appends a mesh to a drawn one, naming its triangles' part.
func (s *OloidSolid) add(to **Mesh, parts *[]int32, m *Mesh, part int32) {
	if *to == nil {
		*to = &Mesh{}
	}
	(*to).append(m)
	for range len(m.T) / 3 {
		*parts = append(*parts, part)
	}
}

// together is the assembled body, its pins in place.
func (s *OloidSolid) together(half, pin *Mesh) {
	other := &Mesh{V: make([]float64, len(half.V)), T: half.T}
	for i := 0; i < len(half.V); i += 3 {
		other.V[i], other.V[i+1], other.V[i+2] = half.V[i], -half.V[i+1], -half.V[i+2]
	}
	s.add(&s.Together, &s.TogetherParts, half, OloidPartSurface)
	s.add(&s.Together, &s.TogetherParts, other, OloidPartOther)
	for _, x := range s.Joint.Holes {
		s.add(&s.Together, &s.TogetherParts, shifted(pin, vec3{x, 0, -s.Joint.Length / 2}), OloidPartPin)
	}
}

// restPhi is the contact line one piece rests on.
func (s *OloidSolid) restPhi() float64 {
	if s.Settings.Rest == OloidRestMiddle {
		return 0.5
	}
	return 0
}

// whole poses the body on its resting line as the roll does, on the bed and
// centered there, and marks what the bed and the supports touch.
func (s *OloidSolid) whole(body *Mesh, roll *oloid.Roll, lim Limits) error {
	q, r := s.Settings, s.Settings.Radius
	phi := s.restPhi()
	R := roll.PoseAt(phi).R
	m := &Mesh{V: make([]float64, len(body.V)), T: body.T}
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i := 0; i < len(body.V); i += 3 {
		for k := range 3 {
			v := R[3*k]*body.V[i] + R[3*k+1]*body.V[i+1] + R[3*k+2]*body.V[i+2]
			m.V[i+k] = v
			lo[k], hi[k] = math.Min(lo[k], v), math.Max(hi[k], v)
		}
	}
	d := vec3{(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]}
	for i := range m.V {
		m.V[i] -= d[i%3]
	}
	// posed = R·body − d, so body = Rᵀ(posed + d): as a 3MF transform, R's
	// rows and Rᵀd.
	a := [12]float64{R[0], R[1], R[2], R[3], R[4], R[5], R[6], R[7], R[8]}
	for k := range 3 {
		a[9+k] = R[k]*d[0] + R[3+k]*d[1] + R[6+k]*d[2]
	}
	size := hi.sub(lo)
	env := q.Profile.Envelope
	if (size[0] > env[0] || size[1] > env[1]) && size[1] <= env[0] && size[0] <= env[1] {
		m = quarter(m)
		size[0], size[1] = size[1], size[0]
		// The turned object's x is the posed −… y: undo it first.
		a[0], a[1], a[2], a[3], a[4], a[5] = -a[3], -a[4], -a[5], a[0], a[1], a[2]
	}
	s.toBody = []OloidPlacement{{"Oloid", "body", a}}
	s.Dimensions = size
	limit := math.Cos(q.Support * math.Pi / 180)
	for t := 0; t < len(m.T); t += 3 {
		x, y, z := m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])
		n := y.sub(x).cross(z.sub(x))
		part := int32(OloidPartSurface)
		if -n[2] > limit*n.norm() {
			part = OloidPartSupported
		}
		s.Parts = append(s.Parts, part)
	}
	s.Solid, s.Together, s.TogetherParts = m, body, s.Parts
	rep := Check(m, lim)
	s.Stats.PairTests, s.Stats.Triangles = rep.PairTests, len(m.T)/3
	s.solidItem("one piece", rep)
	s.envelope("Reduce the size, or print two halves.")

	tr := &s.Track
	tr.Marks = append(tr.Marks, OloidMark{OloidMarkRest, phi, phi})
	tr.StripArea = bedSection(m, q.Profile.FirstLayer/2)
	tr.Strip = tr.StripArea / (math.Sqrt(3) * r)
	ranges := supportedLines(phi, q.Support)
	for _, f := range ranges {
		tr.Marks = append(tr.Marks, OloidMark{OloidMarkSupport, f[0], f[1]})
	}
	tr.Supported = trackShare(ranges)
	s.check(CheckItem{ID: "contact", Label: "Bed strip", Evidence: Measured, Status: StatusWarn, Value: tr.StripArea,
		Detail: fmt.Sprintf("it stands on one contact line %s mm long; the first layer flattens a strip about %s mm wide there, %s mm² of rolling surface", mm(math.Sqrt(3)*r), mm(tr.Strip), mm(tr.StripArea)),
		Hint:   "Print with a brim, and sand the strip round."})
	c := CheckItem{ID: "supports", Label: "Supports", Evidence: Exact, Status: StatusWarn, Value: tr.Supported,
		Detail: fmt.Sprintf("%s%% of the rolling surface faces down within %s° of horizontal, where supports touch and scar it; the body is convex, so all of it can be reached from outside", mm(100*tr.Supported), mm(q.Support)),
		Hint:   "Print two halves to keep supports off the track."}
	if len(ranges) == 0 {
		c.Status, c.Hint, c.Detail = StatusWarn, "Turn supports on in the slicer.", "at a support angle of 0° nothing is supported, and the lower sheets would print in the air"
	}
	s.check(c)
	return nil
}

// supportedLines are the ranges of φ in [0, 4] whose surface, with the body
// resting on the line at rest, faces down within angle degrees of
// horizontal. The body is developable: one plane supports it all along a
// contact line, so a line is supported whole or not at all.
func supportedLines(rest, angle float64) [][2]float64 {
	down := oloid.RulingAt(rest).Normal
	limit := math.Cos(angle * math.Pi / 180)
	return phiRanges(2000, func(phi float64) float64 {
		n := oloid.RulingAt(phi).Normal
		return n[0]*down[0] + n[1]*down[1] + n[2]*down[2] - limit
	})
}

// phiRanges are the maximal ranges of [0, 4] where f > 0, scanned at n
// points a sheet and closed by bisection.
func phiRanges(n int, f func(float64) float64) [][2]float64 {
	var out [][2]float64
	edge := func(a, b float64) float64 {
		up := f(b) > 0
		for range 40 {
			if m := (a + b) / 2; (f(m) > 0) == up {
				b = m
			} else {
				a = m
			}
		}
		return (a + b) / 2
	}
	was, open := false, 0.0
	for i := 0; i <= 4*n; i++ {
		phi := float64(i) / float64(n)
		on := f(phi) > 0
		switch {
		case on && !was && i > 0:
			open = edge(float64(i-1)/float64(n), phi)
		case on && i == 0:
			open = 0
		case !on && was:
			out = append(out, [2]float64{open, edge(float64(i-1)/float64(n), phi)})
		}
		was = on
	}
	if was {
		out = append(out, [2]float64{open, 4})
	}
	return out
}

// trackShare is the part of the rolling surface, 4π r² in all, that the
// ranges of contact lines sweep.
func trackShare(ranges [][2]float64) float64 {
	area := 0.0
	tri := func(a, b, c oloid.Vec) float64 {
		return vec3(b).sub(vec3(a)).cross(vec3(c).sub(vec3(a))).norm() / 2
	}
	for _, f := range ranges {
		n := int(math.Ceil(512*(f[1]-f[0]))) + 1
		p := oloid.RulingAt(f[0])
		for i := 1; i <= n; i++ {
			w := oloid.RulingAt(f[0] + (f[1]-f[0])*float64(i)/float64(n))
			area += tri(p.P1, w.P1, w.P2) + tri(p.P1, w.P2, p.P2)
			p = w
		}
	}
	return area / (4 * math.Pi)
}

// bedSection is the area of a convex mesh's section at height h.
func bedSection(m *Mesh, h float64) float64 {
	// Each crossing triangle gives one edge of the section, directed by its
	// outward normal; the edges' moments about a point sum to the area.
	area := 0.0
	for t := 0; t < len(m.T); t += 3 {
		p := [3]vec3{m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])}
		var in, out complex128
		hits := 0
		for k := range 3 {
			a, b := p[k], p[(k+1)%3]
			if (a[2] > h) == (b[2] > h) {
				continue
			}
			w := (h - a[2]) / (b[2] - a[2])
			x := complex(a[0]+w*(b[0]-a[0]), a[1]+w*(b[1]-a[1]))
			if a[2] > h {
				in = x
			} else {
				out = x
			}
			hits++
		}
		if hits == 2 {
			area += cross(in, out) / 2
		}
	}
	return math.Abs(area)
}

// facetMarks are the lines whose own supporting plane stands more than
// limit outside the facets. The mesh's gap bounds every line's, so a mesh
// within the limit has none.
func facetMarks(body *Mesh, r, gap float64, n int, limit float64) []OloidMark {
	if gap <= limit {
		return nil
	}
	var out []OloidMark
	for _, f := range phiRanges(32*n, func(phi float64) float64 {
		d := oloid.RulingAt(phi).Normal
		return r*oloid.Support(d) - reach(body, vec3(d)) - limit
	}) {
		out = append(out, OloidMark{OloidMarkFacets, f[0], f[1]})
	}
	return out
}

// reach is the largest n·x over a mesh's vertices.
func reach(m *Mesh, n vec3) float64 {
	h := math.Inf(-1)
	for i := 0; i < len(m.V); i += 3 {
		h = math.Max(h, n[0]*m.V[i]+n[1]*m.V[i+1]+n[2]*m.V[i+2])
	}
	return h
}

// rollOf poses the assembled print by the roll and compares its support
// along each floor axis with the body's own.
func rollOf(m *Mesh, r float64, roll *oloid.Roll) OloidRoll {
	out := OloidRoll{Phases: 4*oloidPhases + 1}
	for i := range out.Phases {
		p := roll.PoseAt(float64(i) / oloidPhases)
		for axis := range 3 {
			for _, side := range []float64{-1, 1} {
				n := vec3{side * p.R[3*axis], side * p.R[3*axis+1], side * p.R[3*axis+2]}
				got := reach(m, n)
				if axis == 2 && side < 0 {
					out.Height = math.Max(out.Height, math.Abs(r*p.T[2]-got))
				} else {
					out.Extent = math.Max(out.Extent, math.Abs(r*oloid.Support(oloid.Vec(n))-got))
				}
			}
		}
	}
	return out
}
