package engine4

import (
	"fmt"
	"math"
	"sort"
)

// #550 research: the two physical readings of a dual pair (the 24-cell
// and its polar, or the tesseract and the 16-cell).
//
//   - PrintSection is one configuration's true section by one plane, the
//     same PairSection the notebook draws, with the inequalities it lies
//     in: a solid when it is three-dimensional.
//   - ProjectedFramework is a set of straight source segments carried
//     through the study's own rotation and projection. Its joints are the
//     pairs that meet in four dimensions, decided exactly on the integer
//     source coordinates; what the projection adds (shared shadows,
//     crossings, folds, edges seen end on) is reported apart, never joined.
//
// Neither reads a camera: the 3D view of the notebook is not an input.

// SectionSource is one plane's section of one configuration. Cell k is
// {x : Normals[k]·x = 1} after the rotation; the solid is the
// configuration's intersection with every Normals[k]·x ≤ 1 and w = Level.
type SectionSource struct {
	Object        string      `json:"object"`
	Configuration string      `json:"configuration"`
	Angles        [6]float64  `json:"angles"`
	Level         float64     `json:"level"`
	Circumradius  float64     `json:"circumradius"`
	Section       PairSection `json:"section"`
	Normals       []Vec4      `json:"normals"`
}

// PrintSection validates a one-plane section request of a dual pair and
// returns the chosen configuration's section.
func PrintSection(q Request, configuration string) (*SectionSource, error) {
	if q.Object != "cell24" && q.Object != "cell16" {
		return nil, fieldErr("object", "print a section of the 24-cell and its dual, or of the tesseract and the 16-cell")
	}
	if q.Mode != "section" {
		return nil, fieldErr("mode", "a printed section comes from parallel cross-sections")
	}
	if q.Count != 1 {
		return nil, fieldErr("count", "print one section: a family overlays different sections in one space, not one solid")
	}
	if configuration != "primal" && configuration != "dual" {
		return nil, fieldErr("configuration", "choose which configuration's section to print")
	}
	r, err := Compute(q)
	if err != nil {
		return nil, err
	}
	d := r.Polytope
	s := &SectionSource{Object: q.Object, Configuration: configuration, Angles: q.Angles, Level: q.Slice}
	// Sections come primal then dual for the one plane.
	if configuration == "primal" {
		s.Section, s.Normals, s.Circumradius = d.Sections[0], d.Dual.Rotated, d.Primal.Circumradius
	} else {
		s.Section, s.Normals, s.Circumradius = d.Sections[1], d.Primal.Rotated, d.Dual.Circumradius
	}
	return s, nil
}

// FrameworkMember is one straight source segment: an edge of either
// configuration, a diagonal of the selected cell, or a dual edge from its
// center (a spoke). Ends name its source points; Points are their drawn
// shadows and Four the rotated 4D points.
type FrameworkMember struct {
	ID     string    `json:"id"`
	Label  string    `json:"label"`
	Role   string    `json:"role"`
	Ends   [2]string `json:"ends"`
	Points [2]Vec3   `json:"points"`
	Four   [2]Vec4   `json:"four"`
}

// FrameworkJoint is a pair of members that meet in four dimensions, at the
// source point named.
type FrameworkJoint struct {
	Members [2]int `json:"members"`
	Point   string `json:"point"`
}

// Coincidence is something the projection adds, in source units:
//
//   - "point": an edge seen end on, its shadow a point;
//   - "vertices": distinct source points sharing a shadow;
//   - "edges": unjoined members whose shadows share a stretch;
//   - "vertex-edge": a source point's shadow on an unjoined member;
//   - "crossing": unjoined members whose shadows cross;
//   - "overlap": joined members whose shadows fold onto each other beyond
//     the point they share.
type Coincidence struct {
	Kind    string   `json:"kind"`
	Members []int    `json:"members"`
	Points  []string `json:"points,omitempty"`
	At      Vec3     `json:"at"`
}

// Framework is a projected framework and its provenance.
type Framework struct {
	Object       string            `json:"object"`
	Projection   string            `json:"projection"`
	Distance     float64           `json:"distance,omitempty"`
	Angles       [6]float64        `json:"angles"`
	Selected     int               `json:"selected"`
	Show         string            `json:"show"`
	Radius       float64           `json:"radius"`
	Band         float64           `json:"band"`
	Members      []FrameworkMember `json:"members"`
	Joints       []FrameworkJoint  `json:"joints"`
	Coincidences []Coincidence     `json:"coincidences"`
}

// frameworkBand is the coincidence band relative to the framing radius:
// rotation and projection round a few ulps, and no generic shadow comes
// this close by accident.
const frameworkBand = 1e-12

// pairCoords are a pair's integer source coordinates, both configurations
// at one scale (the 24-cell's doubled, the tesseract's whole).
func pairCoords(object string) (primal, dual [][4]int) {
	if object == "cell24" {
		p, d := complexes()
		return p.coords[:], d.coords[:]
	}
	p, d := pair16()
	return p.coords, d.coords
}

// ProjectedFramework returns the members a dual pair's shadow shows: show
// is "cell" (the selected cell's edges, its diagonals and the dual edges
// from its center), "primal", "dual" or "both" (whole configurations).
func ProjectedFramework(q Request, show string) (*Framework, error) {
	if q.Object != "cell24" && q.Object != "cell16" {
		return nil, fieldErr("object", "a framework comes from the 24-cell and its dual, or the tesseract and the 16-cell")
	}
	if q.Mode != "orthographic" && q.Mode != "perspective" {
		return nil, fieldErr("mode", "a framework comes from an orthogonal or perspective shadow")
	}
	if show != "cell" && show != "primal" && show != "dual" && show != "both" {
		return nil, fieldErr("members", "print the selected cell, either configuration, or both")
	}
	r, err := Compute(q)
	if err != nil {
		return nil, err
	}
	d := r.Polytope
	f := &Framework{Object: q.Object, Projection: q.Mode, Angles: q.Angles, Selected: d.Selected, Show: show, Radius: r.Radius, Band: frameworkBand * r.Radius,
		Members: []FrameworkMember{}, Joints: []FrameworkJoint{}, Coincidences: []Coincidence{}}
	if q.Mode == "perspective" {
		f.Distance = q.Distance
	}
	names := map[string][2]string{"cell24": {"24-cell", "Dual 24-cell"}, "cell16": {"Tesseract", "16-cell"}}[q.Object]
	cellName := map[string]string{"cell24": "Cell", "cell16": "Cube"}[q.Object]
	pc, dc := pairCoords(q.Object)
	type end struct {
		dual bool
		id   int
	}
	var ends [][2]end
	add := func(id, label, role string, a, b end) {
		m := FrameworkMember{ID: id, Label: label, Role: role}
		for e, x := range [2]end{a, b} {
			p, part := d.Primal, "primal"
			if x.dual {
				p, part = d.Dual, "dual"
			}
			m.Ends[e] = fmt.Sprintf("%s/%s/vertex/%d", q.Object, part, x.id)
			m.Points[e], m.Four[e] = p.Points[x.id], p.Rotated[x.id]
		}
		f.Members = append(f.Members, m)
		ends = append(ends, [2]end{a, b})
	}
	edge := func(dual bool, j int, role string) {
		p, part, name := d.Primal, "primal", names[0]
		if dual {
			p, part, name = d.Dual, "dual", names[1]
		}
		e := p.Edges[j]
		label := fmt.Sprintf("%s edge %d", name, j+1)
		if role == "spoke" {
			n := e[0]
			if n == d.Selected {
				n = e[1]
			}
			label = fmt.Sprintf("Spoke to %s %d", map[string]string{"cell24": "cell", "cell16": "cube"}[q.Object], n+1)
		}
		add(fmt.Sprintf("%s/%s/edge/%d", q.Object, part, j), label, role, end{dual, e[0]}, end{dual, e[1]})
	}
	switch show {
	case "cell":
		for _, j := range d.CellEdges {
			edge(false, j, "edge")
		}
		for i := 0; 2*i+1 < len(d.CellVertices); i++ {
			add(fmt.Sprintf("%s/primal/cell/%d/diagonal/%d", q.Object, d.Selected, i), fmt.Sprintf("%s %d diagonal %d", cellName, d.Selected+1, i+1), "diagonal",
				end{false, d.CellVertices[2*i]}, end{false, d.CellVertices[2*i+1]})
		}
		for _, j := range d.NeighborEdges {
			edge(true, j, "spoke")
		}
	default:
		if show != "dual" {
			for j := range d.Primal.Edges {
				edge(false, j, "edge")
			}
		}
		if show != "primal" {
			for j := range d.Dual.Edges {
				edge(true, j, "dual")
			}
		}
	}

	// Exact incidence on the integer source coordinates, which rotation and
	// projection cannot change.
	coord := func(x end) [4]int {
		if x.dual {
			return dc[x.id]
		}
		return pc[x.id]
	}
	pointName := func(x end) string {
		part := "primal"
		if x.dual {
			part = "dual"
		}
		return fmt.Sprintf("%s/%s/vertex/%d", q.Object, part, x.id)
	}
	// A rational point num/den is named by the source point it equals.
	named := func(num [4]int, den int) string {
		for _, dual := range []bool{false, true} {
			cs := pc
			if dual {
				cs = dc
			}
			for i, c := range cs {
				same := true
				for k := range c {
					same = same && c[k]*den == num[k]
				}
				if same {
					return pointName(end{dual, i})
				}
			}
		}
		return ""
	}
	for a := range ends {
		for b := a + 1; b < len(ends); b++ {
			if p, ok := meet4(ends[a], ends[b], coord, named); ok {
				f.Joints = append(f.Joints, FrameworkJoint{Members: [2]int{a, b}, Point: p})
			}
		}
	}
	f.Coincidences = coincidences(f)
	return f, nil
}

// meet4 decides exactly whether two source segments meet, and names the
// point. Shared ends are the common case; otherwise s·u − t·v = w is solved
// by Cramer's rule on the Gram system and confirmed in all four
// coordinates.
func meet4[E comparable](a, b [2]E, coord func(E) [4]int, named func([4]int, int) string) (string, bool) {
	for _, x := range a {
		for _, y := range b {
			if x == y {
				return named(coord(x), 1), true
			}
		}
	}
	a0, a1, b0, b1 := coord(a[0]), coord(a[1]), coord(b[0]), coord(b[1])
	var u, v, w [4]int
	for k := range u {
		u[k], v[k], w[k] = a1[k]-a0[k], b1[k]-b0[k], b0[k]-a0[k]
	}
	uu, uv, vv, uw, vw := idot(u, u), idot(u, v), idot(v, v), idot(u, w), idot(v, w)
	det := uv*uv - uu*vv
	if det == 0 {
		// Parallel: distinct straight members of a polytope never share a
		// stretch, so parallel members do not meet.
		return "", false
	}
	ds, dt := uv*vw-uw*vv, uu*vw-uw*uv
	for k := range w {
		if det*w[k] != ds*u[k]-dt*v[k] {
			return "", false // skew in four dimensions
		}
	}
	within := func(n int) bool {
		if det > 0 {
			return n >= 0 && n <= det
		}
		return n <= 0 && n >= det
	}
	if !within(ds) || !within(dt) {
		return "", false
	}
	var num [4]int
	for k := range num {
		num[k] = det*a0[k] + ds*u[k]
	}
	return named(num, det), true
}

// closest3 is the closest pair of points of two 3D segments (Ericson,
// Real-Time Collision Detection, 5.1.9), with their parameters.
func closest3(p0, p1, q0, q1 Vec3) (s, t float64, a, b Vec3) {
	d1, d2, r := sub(p1, p0), sub(q1, q0), sub(p0, q0)
	aa, e, ff := dot(d1, d1), dot(d2, d2), dot(d2, r)
	clamp := func(x float64) float64 { return math.Max(0, math.Min(1, x)) }
	switch {
	case aa == 0 && e == 0:
	case aa == 0:
		t = clamp(ff / e)
	default:
		c := dot(d1, r)
		if e == 0 {
			s = clamp(-c / aa)
		} else {
			bb := dot(d1, d2)
			if den := aa*e - bb*bb; den > 0 {
				s = clamp((bb*ff - c*e) / den)
			}
			t = (bb*s + ff) / e
			if t < 0 {
				t, s = 0, clamp(-c/aa)
			} else if t > 1 {
				t, s = 1, clamp((bb-c)/aa)
			}
		}
	}
	return s, t, add3(p0, mul3(d1, s)), add3(q0, mul3(d2, t))
}
func add3(a, b Vec3) Vec3 { return Vec3{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func len3(a Vec3) float64 { return math.Sqrt(dot(a, a)) }

// coincidences finds what the projection adds, within the band.
func coincidences(f *Framework) []Coincidence {
	band := f.Band
	out := []Coincidence{}
	seen := map[string]bool{}
	push := func(key string, c Coincidence) {
		if !seen[key] {
			seen[key] = true
			out = append(out, c)
		}
	}
	joined := map[[2]int]string{}
	for _, j := range f.Joints {
		joined[j.Members] = j.Point
	}
	ms := f.Members
	for i, m := range ms {
		if len3(sub(m.Points[1], m.Points[0])) <= band {
			push(fmt.Sprintf("point %d", i), Coincidence{Kind: "point", Members: []int{i}, Points: []string{m.Ends[0], m.Ends[1]}, At: m.Points[0]})
		}
	}
	for a := range ms {
		for b := a + 1; b < len(ms); b++ {
			p, q := ms[a], ms[b]
			u, v := sub(p.Points[1], p.Points[0]), sub(q.Points[1], q.Points[0])
			lu, lv := len3(u), len3(v)
			s, t, x, y := closest3(p.Points[0], p.Points[1], q.Points[0], q.Points[1])
			if point, ok := joined[[2]int{a, b}]; ok {
				// Joined members fold together when an arm of each leaves
				// the point they share in the same direction.
				at := mul3(add3(x, y), 0.5)
				var arms [2][]Vec3
				for k, m := range [2]FrameworkMember{p, q} {
					for _, e := range m.Points {
						if arm := sub(e, at); len3(arm) > band {
							arms[k] = append(arms[k], arm)
						}
					}
				}
				fold := false
				for _, g := range arms[0] {
					for _, h := range arms[1] {
						if len3(cross(g, h)) <= band*math.Max(len3(g), len3(h)) && dot(g, h) > 0 {
							fold = true
						}
					}
				}
				if fold {
					push(fmt.Sprintf("overlap %d %d", a, b), Coincidence{Kind: "overlap", Members: []int{a, b}, Points: []string{point}, At: at})
				}
				continue
			}
			if len3(sub(x, y)) > band {
				continue
			}
			// Shadows sharing a stretch: parallel, and overlapping by more
			// than the band.
			if lu > band && lv > band && len3(cross(u, v)) <= band*math.Max(lu, lv) {
				t0 := dot(sub(q.Points[0], p.Points[0]), u) / (lu * lu)
				t1 := dot(sub(q.Points[1], p.Points[0]), u) / (lu * lu)
				lo, hi := math.Max(0, math.Min(t0, t1)), math.Min(1, math.Max(t0, t1))
				if (hi-lo)*lu > band {
					push(fmt.Sprintf("edges %d %d", a, b), Coincidence{Kind: "edges", Members: []int{a, b}, Points: []string{p.Ends[0], p.Ends[1], q.Ends[0], q.Ends[1]}, At: add3(p.Points[0], mul3(u, (lo+hi)/2))})
					continue
				}
			}
			endOf := func(m FrameworkMember, s, l float64) (string, bool) {
				switch {
				case l <= band || s*l <= band:
					return m.Ends[0], true
				case (1-s)*l <= band:
					return m.Ends[1], true
				}
				return "", false
			}
			ea, atA := endOf(p, s, lu)
			eb, atB := endOf(q, t, lv)
			switch {
			case atA && atB:
				if ea == eb {
					continue
				}
				pair := []string{ea, eb}
				sort.Strings(pair)
				push("vertices "+pair[0]+" "+pair[1], Coincidence{Kind: "vertices", Members: []int{a, b}, Points: pair, At: x})
			case atA:
				push(fmt.Sprintf("vertex-edge %s %d", ea, b), Coincidence{Kind: "vertex-edge", Members: []int{a, b}, Points: []string{ea}, At: x})
			case atB:
				push(fmt.Sprintf("vertex-edge %s %d", eb, a), Coincidence{Kind: "vertex-edge", Members: []int{b, a}, Points: []string{eb}, At: y})
			default:
				push(fmt.Sprintf("crossing %d %d", a, b), Coincidence{Kind: "crossing", Members: []int{a, b}, At: x})
			}
		}
	}
	return out
}
