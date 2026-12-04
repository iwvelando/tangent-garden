package engine4

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
)

// #550 research: the 4D sources a print reads. Expectations are written
// from the declared coordinates (the test files' own sets), independently
// of the engine's integer incidence.

// segment4Distance is the least distance between two 4D segments, by
// sampling-free projection: the closest points of two segments minimize a
// convex quadratic over [0, 1]², checked on its interior stationary point
// and on the four edges of the square.
func segment4Distance(p0, p1, q0, q1 Vec4) float64 {
	u, v, w := sub4(p1, p0), sub4(q1, q0), sub4(p0, q0)
	at := func(s, t float64) float64 {
		var d Vec4
		for i := range d {
			d[i] = w[i] + s*u[i] - t*v[i]
		}
		return math.Sqrt(dot4(d, d))
	}
	clamp := func(x float64) float64 { return math.Max(0, math.Min(1, x)) }
	best := math.Inf(1)
	a, b, c, d, e := dot4(u, u), dot4(u, v), dot4(v, v), dot4(u, w), dot4(v, w)
	if den := a*c - b*b; den > 1e-15 {
		s, t := (b*e-c*d)/den, (a*e-b*d)/den
		if s >= 0 && s <= 1 && t >= 0 && t <= 1 {
			best = at(s, t)
		}
	}
	for _, s := range []float64{0, 1} {
		// t minimizing |w + s u − t v| for fixed s.
		t := 0.
		if c > 0 {
			t = clamp((e + s*b) / c)
		}
		best = math.Min(best, at(s, t))
	}
	for _, t := range []float64{0, 1} {
		s := 0.
		if a > 0 {
			s = clamp((t*b - d) / a)
		}
		best = math.Min(best, at(s, t))
	}
	return best
}

func framework(t *testing.T, q Request, members string) *Framework {
	t.Helper()
	f, err := ProjectedFramework(q, members)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// Every member is a source segment carried through the study's own
// rotation and projection: its ends are the result's vertices by ID.
func TestFrameworkMembersAreTheStudysSegments(t *testing.T) {
	angles := [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}
	for _, mode := range []string{"orthographic", "perspective"} {
		q := cell16Request(3, "crystal", angles)
		q.Mode, q.Distance = mode, 2.5
		r, d := cell16Result(t, q)
		f := framework(t, q, "both")
		if len(f.Members) != 32+24 {
			t.Fatalf("%s: %d members", mode, len(f.Members))
		}
		if f.Radius != r.Radius {
			t.Fatalf("framing radius %v, the study's %v", f.Radius, r.Radius)
		}
		for j, m := range f.Members {
			p, prefix, k := d.Primal, "cell16/primal", j
			if j >= 32 {
				p, prefix, k = d.Dual, "cell16/dual", j-32
			}
			if want := fmt.Sprintf("%s/edge/%d", prefix, k); m.ID != want {
				t.Fatalf("member %d is %s, want %s", j, m.ID, want)
			}
			ends := p.Edges[k]
			for e := range 2 {
				if m.Points[e] != p.Points[ends[e]] || m.Four[e] != p.Rotated[ends[e]] {
					t.Fatalf("%s end %d differs from the study's vertex %d", m.ID, e, ends[e])
				}
				if want := fmt.Sprintf("%s/vertex/%d", prefix, ends[e]); m.Ends[e] != want {
					t.Fatalf("%s end %d is %s, want %s", m.ID, e, m.Ends[e], want)
				}
			}
		}
	}
}

// Joints are exactly the member pairs whose source segments meet in four
// dimensions, measured on the declared, unrotated coordinates.
func TestFrameworkJointsAreSourceIncidence(t *testing.T) {
	cases := []struct {
		q       Request
		members string
	}{
		{cell16Request(3, "crystal", [6]float64{0, 0, 0, 0.25, 0, 0}), "both"},
		{cell16Request(5, "cell", [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}), "cell"},
		{cell24Request(11, "cell", [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}), "cell"},
		{cell24Request(0, "crystal", [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}), "both"},
	}
	for _, c := range cases {
		c.q.Mode, c.q.Distance = "perspective", 2.5
		f := framework(t, c.q, c.members)
		var zero [6]float64
		src := framework(t, func() Request { q := c.q; q.Mode, q.Angles = "orthographic", zero; return q }(), c.members)
		joined := map[[2]int]string{}
		for _, j := range f.Joints {
			if j.Members[0] >= j.Members[1] {
				t.Fatalf("joint %v is not ascending", j.Members)
			}
			joined[j.Members] = j.Point
		}
		for a := range f.Members {
			for b := a + 1; b < len(f.Members); b++ {
				ma, mb := src.Members[a], src.Members[b]
				meet := segment4Distance(ma.Four[0], ma.Four[1], mb.Four[0], mb.Four[1]) < 1e-12
				if _, ok := joined[[2]int{a, b}]; ok != meet {
					t.Fatalf("%s %s and %s: joint %v, meet in 4D %v", c.q.Object, ma.ID, mb.ID, ok, meet)
				}
			}
		}
		// The point a joint names is a source point both members pass through.
		for k, p := range joined {
			var at Vec4
			found := false
			for _, m := range src.Members {
				for e := range 2 {
					if m.Ends[e] == p {
						at, found = m.Four[e], true
					}
				}
			}
			if !found {
				t.Fatalf("joint %v names %s, which no member ends at", k, p)
			}
			for _, i := range k {
				m := src.Members[i]
				if segment4Distance(m.Four[0], m.Four[1], at, at) > 1e-12 {
					t.Fatalf("joint %v: %s does not pass through %s", k, m.ID, p)
				}
			}
		}
	}
}

// The selected cell's sparse framework: its edges, its diagonals crossing
// at its center, and the dual edges from that center. The diagonals and
// spokes meet at the center, a dual vertex; the spokes touch no edge of the
// cell.
func TestFrameworkCellView(t *testing.T) {
	angles := [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}
	for _, c := range []struct {
		q                          Request
		edges, diagonals, spokes   int
		center, edgePrefix, spoked string
	}{
		{cell24Request(4, "cell", angles), 12, 3, 8, "cell24/dual/vertex/4", "cell24/primal/edge/", "cell24/dual/edge/"},
		{cell16Request(2, "cell", angles), 12, 4, 6, "cell16/dual/vertex/2", "cell16/primal/edge/", "cell16/dual/edge/"},
	} {
		r := compute(t, c.q)
		d := r.Polytope
		f := framework(t, c.q, "cell")
		if len(f.Members) != c.edges+c.diagonals+c.spokes {
			t.Fatalf("%d members", len(f.Members))
		}
		roles := map[string]int{}
		for i, m := range f.Members {
			roles[m.Role]++
			switch m.Role {
			case "edge":
				if !strings.HasPrefix(m.ID, c.edgePrefix) || !slices.Contains(d.CellEdges, atoi(t, m.ID)) {
					t.Fatalf("%s is not an edge of the selected cell", m.ID)
				}
			case "spoke":
				if !strings.HasPrefix(m.ID, c.spoked) || !slices.Contains(d.NeighborEdges, atoi(t, m.ID)) {
					t.Fatalf("%s is not a dual edge from the center", m.ID)
				}
			case "diagonal":
				want := fmt.Sprintf("%s/primal/cell/%d/diagonal/%d", c.q.Object, d.Selected, roles["diagonal"]-1)
				if m.ID != want {
					t.Fatalf("%s, want %s", m.ID, want)
				}
				ends := d.CellVertices[2*(roles["diagonal"]-1):][:2]
				if m.Points[0] != d.Primal.Points[ends[0]] || m.Points[1] != d.Primal.Points[ends[1]] {
					t.Fatalf("%s ends", m.ID)
				}
			default:
				t.Fatalf("member %d role %q", i, m.Role)
			}
		}
		if roles["edge"] != c.edges || roles["diagonal"] != c.diagonals || roles["spoke"] != c.spokes {
			t.Fatalf("roles %v", roles)
		}
		// Every diagonal and spoke pair meets at the center; no spoke meets
		// an edge of the cell.
		centered := 0
		for _, j := range f.Joints {
			a, b := f.Members[j.Members[0]], f.Members[j.Members[1]]
			if a.Role == "spoke" && b.Role == "edge" || a.Role == "edge" && b.Role == "spoke" {
				t.Fatalf("%s and %s joined", a.ID, b.ID)
			}
			if a.Role != "edge" && b.Role != "edge" {
				if j.Point != c.center {
					t.Fatalf("%s and %s meet at %s, not the center", a.ID, b.ID, j.Point)
				}
				centered++
			}
		}
		n := c.diagonals + c.spokes
		if centered != n*(n-1)/2 {
			t.Fatalf("%d pairs meet at the center, want %d", centered, n*(n-1)/2)
		}
		// One connected framework.
		if pieces := frameworkPieces(f); pieces != 1 {
			t.Fatalf("%d pieces", pieces)
		}
	}
}

func atoi(t *testing.T, id string) int {
	t.Helper()
	var n int
	if _, err := fmt.Sscanf(id[strings.LastIndex(id, "/")+1:], "%d", &n); err != nil {
		t.Fatal(id)
	}
	return n
}

func frameworkPieces(f *Framework) int {
	parent := make([]int, len(f.Members))
	for i := range parent {
		parent[i] = i
	}
	var find func(int) int
	find = func(x int) int {
		for parent[x] != x {
			x = parent[x]
		}
		return x
	}
	for _, j := range f.Joints {
		parent[find(j.Members[0])] = find(j.Members[1])
	}
	n := 0
	for i := range parent {
		if find(i) == i {
			n++
		}
	}
	return n
}

// Unrotated orthogonal shadows are projection-singular: distinct vertices
// share a shadow, an edge along w becomes a point, and two edges from one
// vertex fold onto each other. A generic rotation has none of these.
func TestFrameworkProjectionCoincidences(t *testing.T) {
	var zero [6]float64
	kinds := func(f *Framework) map[string]int {
		out := map[string]int{}
		for _, c := range f.Coincidences {
			out[c.Kind]++
		}
		return out
	}
	// The 24-cell: (x, y, z, ±1) with x, y, z a unit axis pair up, six
	// pairs of primal vertices two apart, not joined. The octahedra at
	// w = ±1 fold onto each other edge for edge (12), and each vertex at
	// w = 0 sees its two edges to a pair fold together (24).
	q := cell24Request(0, "crystal", zero)
	f := framework(t, q, "primal")
	if k := kinds(f); k["vertices"] != 6 || k["edges"] != 12 || k["overlap"] != 24 || k["point"] != 0 || k["crossing"] != 0 {
		t.Fatalf("24-cell primal: %v", k)
	}
	for _, c := range f.Coincidences {
		if c.Kind != "vertices" {
			continue
		}
		a, b := vertexOf(t, f, c.Points[0]), vertexOf(t, f, c.Points[1])
		if a[0] != b[0] || a[1] != b[1] || a[2] != b[2] || a[3] != -b[3] || a[3] == 0 {
			t.Fatalf("%v and %v do not differ in w alone", a, b)
		}
	}
	// Its dual: the eight pairs (±½, ±½, ±½, ±½) differing in w are edges,
	// whose shadows are points.
	f = framework(t, q, "dual")
	if k := kinds(f); k["point"] != 8 {
		t.Fatalf("24-cell dual: %v", k)
	}
	// The 16-cell: ±e_w share the origin, and each edge to ±e_w folds onto
	// its partner from the same vertex.
	f = framework(t, cell16Request(0, "crystal", zero), "dual")
	k := kinds(f)
	if k["vertices"] != 1 || k["overlap"] != 6 || k["edges"] != 0 || k["point"] != 0 {
		t.Fatalf("16-cell: %v", k)
	}
	// Each fold is two edges from one axis vertex in xyz to +e_w and −e_w
	// (vertices 3 and 4), whose shadows run the same way to the origin.
	w := map[string]bool{"cell16/dual/vertex/3": true, "cell16/dual/vertex/4": true}
	for _, c := range f.Coincidences {
		if c.Kind != "overlap" {
			continue
		}
		if w[c.Points[0]] {
			t.Fatalf("a fold at %s", c.Points[0])
		}
		for _, i := range c.Members {
			m := f.Members[i]
			if !w[m.Ends[0]] && !w[m.Ends[1]] {
				t.Fatalf("%s folds but does not reach ±e_w", m.ID)
			}
		}
	}
	// Generic: none.
	generic := [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}
	for _, q := range []Request{cell24Request(0, "crystal", generic), cell16Request(0, "crystal", generic)} {
		for _, members := range []string{"primal", "dual"} {
			if f := framework(t, q, members); len(f.Coincidences) != 0 {
				t.Fatalf("%s %s: %v", q.Object, members, f.Coincidences)
			}
		}
	}
}

func vertexOf(t *testing.T, f *Framework, id string) Vec4 {
	t.Helper()
	for _, m := range f.Members {
		for e := range 2 {
			if m.Ends[e] == id {
				return m.Four[e]
			}
		}
	}
	t.Fatalf("no vertex %s", id)
	return Vec4{}
}

// Two configurations together keep each one's own coincidences, and every
// further one pairs a member of each: a shadow crossing between the two is
// never an incidence.
func TestFrameworkCrossingsBetweenConfigurations(t *testing.T) {
	for _, q := range []Request{
		func() Request {
			q := cell16Request(3, "crystal", [6]float64{0, 0, 0, 0.25, 0, 0})
			q.Mode, q.Distance = "perspective", 2.5
			return q
		}(),
		cell16Request(0, "crystal", [6]float64{}),
		cell24Request(0, "crystal", [6]float64{}),
		cell24Request(0, "crystal", [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}),
	} {
		both := framework(t, q, "both")
		key := func(f *Framework, c Coincidence) string {
			ids := []string{}
			for _, i := range c.Members {
				ids = append(ids, f.Members[i].ID)
			}
			if c.Kind == "vertices" {
				ids = append([]string(nil), c.Points...)
			}
			return c.Kind + " " + strings.Join(ids, " ")
		}
		own := map[string]bool{}
		for _, part := range []string{"primal", "dual"} {
			f := framework(t, q, part)
			for _, c := range f.Coincidences {
				own[key(f, c)] = true
			}
		}
		found := map[string]bool{}
		for _, c := range both.Coincidences {
			k := key(both, c)
			found[k] = true
			if own[k] {
				continue
			}
			if c.Kind == "overlap" || c.Kind == "point" {
				t.Fatalf("%s: a new %s in both", q.Object, k)
			}
			a, b := both.Members[c.Members[0]].ID, both.Members[c.Members[1]].ID
			if c.Kind == "vertices" {
				a, b = c.Points[0], c.Points[1]
			}
			if strings.Contains(a, "/primal/") == strings.Contains(b, "/primal/") {
				t.Fatalf("%s: %s within one configuration", q.Object, k)
			}
		}
		for k := range own {
			if !found[k] {
				t.Fatalf("%s: %s lost in both", q.Object, k)
			}
		}
		for _, j := range both.Joints {
			a, b := both.Members[j.Members[0]].ID, both.Members[j.Members[1]].ID
			if strings.Contains(a, "/primal/") != strings.Contains(b, "/primal/") {
				t.Fatalf("%s and %s joined across configurations", a, b)
			}
		}
	}
}

func TestFrameworkRefusals(t *testing.T) {
	var zero [6]float64
	for _, c := range []struct {
		q       Request
		members string
		field   string
	}{
		{Request{Object: "tesseract", Mode: "perspective", Distance: 3}, "primal", "object"},
		{func() Request { q := cell24Request(0, "crystal", zero); q.Mode = "section"; q.Count = 1; return q }(), "primal", "mode"},
		{cell24Request(0, "crystal", zero), "edges", "members"},
		{func() Request {
			q := cell24Request(0, "crystal", zero)
			q.Mode, q.Distance = "perspective", 1
			return q
		}(), "primal", "distance"},
	} {
		_, err := ProjectedFramework(c.q, c.members)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Fatalf("%v %s: %v, want a refusal of %s", c.q.Object, c.members, err, c.field)
		}
	}
}

// One section of one configuration, with the inequalities it lies in.
func TestPrintSection(t *testing.T) {
	angles := [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}
	for _, c := range []struct {
		q                  Request
		primal, dual       map[[4]float64]bool
		configuration      string
		index, inequalites int
	}{
		{func() Request {
			q := cell24Request(0, "crystal", angles)
			q.Mode, q.Slice, q.Count = "section", 0.3, 1
			return q
		}(), declaredPrimal(), declaredDual(), "primal", 0, 24},
		{func() Request {
			q := cell24Request(0, "crystal", angles)
			q.Mode, q.Slice, q.Count = "section", 0.3, 1
			return q
		}(), declaredPrimal(), declaredDual(), "dual", 1, 24},
		{section16Request(angles, -0.4, 1, 0), declaredTesseract(), declaredCross(), "primal", 0, 8},
		{section16Request(angles, -0.4, 1, 0), declaredTesseract(), declaredCross(), "dual", 1, 16},
	} {
		s, err := PrintSection(c.q, c.configuration)
		if err != nil {
			t.Fatal(err)
		}
		r := compute(t, c.q)
		want := r.Polytope.Sections[c.index]
		if s.Section.ID != want.ID || len(s.Section.Points) != len(want.Points) || s.Section.Dimension != 3 {
			t.Fatalf("%s: section %s (%d) is not the study's %s", c.configuration, s.Section.ID, s.Section.Dimension, want.ID)
		}
		for i := range want.Points {
			if s.Section.Points[i] != want.Points[i] {
				t.Fatal("points differ from the study's")
			}
		}
		// The inequalities are the other configuration's declared vertices,
		// rotated: every vertex satisfies n·x ≤ 1, with equality on its cells.
		normals := c.dual
		if c.configuration == "dual" {
			normals = c.primal
		}
		if len(s.Normals) != c.inequalites || len(s.Normals) != len(normals) {
			t.Fatalf("%d inequalities", len(s.Normals))
		}
		for k, n := range s.Normals {
			src := rotated16Inverse(n, angles)
			var key [4]float64
			for i := range key {
				key[i] = math.Round(src[i]*2) / 2
				if math.Abs(src[i]-key[i]) > 1e-12 {
					t.Fatalf("normal %d is not a declared vertex: %v", k, src)
				}
			}
			if !normals[key] {
				t.Fatalf("normal %d %v is not a vertex of the other configuration", k, key)
			}
		}
		for i, p := range s.Section.FourPoints {
			for k, n := range s.Normals {
				v := dot4(n, p)
				on := slices.Contains(s.Section.VertexCells[i], k)
				if v > 1+1e-12 || on && math.Abs(v-1) > 1e-12 || !on && math.Abs(v-1) <= 1e-12 {
					t.Fatalf("vertex %d against inequality %d: %v (listed %v)", i, k, v, on)
				}
			}
		}
	}
}

// rotated16Inverse undoes the ordered plane rotations, independently of
// rotate().
func rotated16Inverse(v Vec4, angles [6]float64) Vec4 {
	pairs := [6][2]int{{0, 1}, {0, 2}, {1, 2}, {0, 3}, {1, 3}, {2, 3}}
	for i := 5; i >= 0; i-- {
		a, b := pairs[i][0], pairs[i][1]
		c, s := math.Cos(angles[i]), math.Sin(angles[i])
		v[a], v[b] = c*v[a]+s*v[b], -s*v[a]+c*v[b]
	}
	return v
}

func TestPrintSectionRefusals(t *testing.T) {
	var zero [6]float64
	base := func() Request { q := cell24Request(0, "crystal", zero); q.Mode, q.Count = "section", 1; return q }
	for _, c := range []struct {
		q             Request
		configuration string
		field         string
	}{
		{Request{Object: "tesseract", Mode: "section", Count: 1}, "primal", "object"},
		{func() Request { q := base(); q.Mode = "orthographic"; return q }(), "primal", "mode"},
		{func() Request { q := base(); q.Count, q.Spread = 3, 0.5; return q }(), "primal", "count"},
		{base(), "both", "configuration"},
		{func() Request { q := base(); q.Slice = 9; return q }(), "primal", "slice"},
	} {
		_, err := PrintSection(c.q, c.configuration)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Fatalf("%v: %v, want a refusal of %s", c.q, err, c.field)
		}
	}
}

// The notebook's own tesseract and the 16-cell pair's primal are the same
// solid with the same rotation: their sections have the same vertices.
func TestTesseractSectionIsThePairsPrimal(t *testing.T) {
	for _, c := range []struct {
		angles [6]float64
		h      float64
	}{
		{[6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}, 0.4},
		{[6]float64{0, 0, 0, math.Pi / 4, math.Asin(1 / math.Sqrt(3)), math.Pi / 6}, 0},
		{[6]float64{0, 0, 0, 0, 0, 0}, 0.5},
	} {
		legacy := compute(t, Request{Object: "tesseract", Mode: "section", Angles: c.angles, Slice: c.h, Count: 1})
		var points []Vec3
		for _, p := range legacy.Paths {
			points = append(points, p.Points...)
		}
		s, err := PrintSection(section16Request(c.angles, c.h, 1, 0), "primal")
		if err != nil {
			t.Fatal(err)
		}
		for _, p := range points {
			best := math.Inf(1)
			for _, q := range s.Section.Points {
				d := sub(p, q)
				best = math.Min(best, math.Sqrt(dot(d, d)))
			}
			if best > 1e-9 {
				t.Fatalf("legacy vertex %v is not a pair section vertex (%g)", p, best)
			}
		}
		for _, q := range s.Section.Points {
			best := math.Inf(1)
			for _, p := range points {
				d := sub(p, q)
				best = math.Min(best, math.Sqrt(dot(d, d)))
			}
			if best > 1e-9 {
				t.Fatalf("pair vertex %v is not a legacy vertex (%g)", q, best)
			}
		}
	}
}
