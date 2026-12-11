package quaternion

import (
	"errors"
	"fmt"
	"math"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine/escape"
	"tangentgarden/engine3"
)

func request(c Quat, cells int) Request {
	return Request{C: c, Window: 2, Cells: cells, Cap: 256, Level: 8, Budget: MaxBudget, Sections: 1}
}

func compute(t *testing.T, q Request) *Slice {
	t.Helper()
	s, err := Compute(q)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// edgeUse counts each undirected edge's triangles and checks that every
// edge shared by two triangles runs once each way: a consistent winding.
func edgeUse(t *testing.T, m *engine3.ImplicitResult) map[[2]int32]int {
	t.Helper()
	directed := map[[2]int32]int{}
	use := map[[2]int32]int{}
	for f := 0; f < len(m.Triangles); f += 3 {
		for e := range 3 {
			a, b := m.Triangles[f+e], m.Triangles[f+(e+1)%3]
			directed[[2]int32{a, b}]++
			use[[2]int32{min(a, b), max(a, b)}]++
		}
	}
	for e, n := range use {
		if n > 2 {
			t.Fatalf("edge %v has %d triangles", e, n)
		}
		if n == 2 && (directed[e] != 1 || directed[[2]int32{e[1], e[0]}] != 1) {
			t.Fatalf("edge %v is wound the same way by both triangles", e)
		}
	}
	return use
}

// c = 0 has Φ = ln|q| / ln 1024 outside the unit ball, so its shell at
// level N is the 3-sphere |q| = 1024^(2^−N) exactly, and the slice at
// offset h its 2-sphere of radius √(ρ² − h²). The extracted shell is one
// closed sphere, every vertex within the interpolation's error of it, and
// every normal radial.
func TestUnitSphereShell(t *testing.T) {
	for _, tc := range []struct{ level, h float64 }{{4, 0}, {4, 0.9}, {5, 0.3}} {
		q := request(Quat{}, 48)
		q.Level, q.Slice = tc.level, tc.h
		s := compute(t, q)
		rho := math.Pow(1024, math.Exp2(-tc.level))
		r := math.Sqrt(rho*rho - tc.h*tc.h)
		m := s.Shell
		if len(m.Components) != 1 || !m.Components[0].Closed || m.Components[0].Euler != 2 {
			t.Fatalf("level %v, h %v: pieces %+v, want one closed sphere", tc.level, tc.h, m.Components)
		}
		edgeUse(t, m)
		// Linear interpolation of ν along an edge of length L ≤ √3·d
		// misplaces the root by at most (L²/8)·|∂²ν/∂s²| / |∂ν/∂s|. With
		// ν = log₂ ln 1024 − log₂ ln r, |ν″/ν′| = (ln r + 1)/(r ln r), and the
		// radius's own turn along a line adds 1/r; both are largest at the
		// edge's nearest end, r ≥ ρ − √3·d.
		d := s.Spacing
		near := rho - math.Sqrt(3)*d
		bound := 3 * d * d / 8 * ((math.Log(near)+1)/(near*math.Log(near)) + 1/near)
		worst := 0.0
		for v := 0; v < len(m.Positions)/3; v++ {
			p := [3]float64{m.Positions[3*v], m.Positions[3*v+1], m.Positions[3*v+2]}
			radius := math.Sqrt(p[0]*p[0] + p[1]*p[1] + p[2]*p[2])
			worst = math.Max(worst, math.Abs(radius-r))
			n := [3]float64{m.Normals[3*v], m.Normals[3*v+1], m.Normals[3*v+2]}
			if dot := (n[0]*p[0] + n[1]*p[1] + n[2]*p[2]) / radius; dot < 0.98 {
				t.Fatalf("vertex %v: normal %v is not radial (cos %v)", p, n, dot)
			}
		}
		if !(worst > 0) || worst > bound {
			t.Fatalf("level %v, h %v: a vertex lies %v from the sphere of radius %v (spacing %v)", tc.level, tc.h, worst, r, d)
		}
		if s.Counts.Interior == 0 || s.Counts.Escaped == 0 || s.Counts.Within == 0 {
			t.Fatalf("counts %+v", s.Counts)
		}
	}
}

// On the default slice, the grid plane z = 0 is the compatible complex
// plane span{1, i}: its samples are engine/escape's, bit for bit, so the
// equatorial section is the complex Julia set's own equipotential.
func TestEquatorIsTheComplexJuliaSet(t *testing.T) {
	for _, c := range [][2]float64{{-0.2, 0.6}, {-0.122561, 0.744862}, {-1, 0}, {0, 1}} {
		q := request(Quat{c[0], c[1], 0, 0}, 32)
		s := compute(t, q)
		z := escape.NewEvaluator(escape.Dynamical, engine.Vec{X: c[0], Y: c[1]}, q.Cap)
		m := mesher{n: q.Cells, window: q.Window}
		k := q.Cells / 2
		for j := 0; j <= q.Cells; j++ {
			for i := 0; i <= q.Cells; i++ {
				p := m.index(i, j, k)
				ref := z.Sample(m.coord(i), m.coord(j), q.Cap)
				// The independent complex sample, read by the same rule.
				phi := Sample{Class: ref.Class, Iterate: ref.Iterate, Smooth: ref.Smooth}.Count(q.Level+Clamp, q.Cap)
				if s.Classes[p] != int32(ref.Class) || !same(s.Value(p), q.Level-phi) {
					t.Fatalf("c = %v at (%v, %v): class %d F %v, complex %v F %v", c, m.coord(i), m.coord(j), s.Classes[p], q.Level-s.Value(p), ref.Class, phi)
				}
			}
		}
		sec := s.Shell.Sections
		if len(sec) != 1 || sec[0].Offset != 0 || len(sec[0].Paths) == 0 {
			t.Fatalf("c = %v: equatorial section %+v", c, sec)
		}
	}
}

// Every section point is a vertex of the shell: the section is the
// shell's own intersection with its grid plane, not a separate tracing.
func TestSectionsLieOnTheShell(t *testing.T) {
	q := request(Quat{-0.2, 0.6, 0, 0}, 32)
	q.Sections = 7
	s := compute(t, q)
	vertices := map[[3]float64]bool{}
	m := s.Shell
	for v := 0; v < len(m.Positions)/3; v++ {
		vertices[[3]float64{m.Positions[3*v], m.Positions[3*v+1], m.Positions[3*v+2]}] = true
	}
	points := 0
	for _, sec := range m.Sections {
		for _, path := range sec.Paths {
			if !path.Closed {
				t.Fatalf("section at %v has an open path inside the box", sec.Offset)
			}
			for _, p := range path.Points {
				points++
				if p.Z != sec.Offset || !vertices[[3]float64{p.X, p.Y, p.Z}] {
					t.Fatalf("section point %+v is not a shell vertex on its plane %v", p, sec.Offset)
				}
			}
		}
	}
	if len(m.Sections) != 7 || points == 0 {
		t.Fatalf("%d sections, %d points", len(m.Sections), points)
	}
}

// With c in span{1, i} the set is symmetric under turning the (j, k)
// plane, which is the notebook's zw rotation: the slice turned in zw is
// the same shell. And a real c makes the slice span{1, i, j} a body of
// revolution about x: the field at (x, y, z) is the complex set's at
// (x, √(y² + z²)).
func TestSymmetricSlices(t *testing.T) {
	q := request(Quat{-0.2, 0.6, 0, 0}, 32)
	base := compute(t, q)
	q.Angles[5] = 0.7
	turned := compute(t, q)
	if len(base.Shell.Triangles) != len(turned.Shell.Triangles) {
		t.Fatalf("turning zw changed the shell: %d triangles, then %d", len(base.Shell.Triangles)/3, len(turned.Shell.Triangles)/3)
	}
	for i, x := range base.Shell.Positions {
		if math.Abs(x-turned.Shell.Positions[i]) > 1e-9 {
			t.Fatalf("turning zw moved a vertex coordinate from %v to %v", x, turned.Shell.Positions[i])
		}
	}
	r := request(Quat{-1, 0, 0, 0}, 24)
	s := compute(t, r)
	z := escape.NewEvaluator(escape.Dynamical, engine.Vec{X: -1}, r.Cap)
	m := mesher{n: r.Cells, window: r.Window}
	for p := range s.Values {
		count := r.Level - s.Value(p)
		c := m.at(p)
		ref := z.Sample(c[0], math.Hypot(c[1], c[2]), r.Cap)
		if ref.Class == escape.Escaped && !math.IsNaN(ref.Smooth) && math.Abs(count-math.Min(ref.Smooth, r.Level+Clamp)) > smoothTolerance(ref.Smooth, 2*ref.Bound) {
			t.Fatalf("at %v: F %v, complex ν %v", c, count, ref.Smooth)
		}
	}
}

// A shell computed in full is closed and consistently wound, with no cut
// or open edge, for a genuinely quaternion c and a tilted slice.
func TestShellIsClosedAndWound(t *testing.T) {
	q := request(Quat{-0.291, -0.399, 0.339, 0.437}, 40)
	q.Angles = [6]float64{0.3, -0.2, 0.5, 0.8, -0.4, 0.25}
	q.Level = 10
	s := compute(t, q)
	m := s.Shell
	if len(m.Triangles) == 0 || len(m.Cut) != 0 || len(m.Open) != 0 || s.Stopped {
		t.Fatalf("%d triangles, cut %d, open %d, stopped %v", len(m.Triangles)/3, len(m.Cut)/2, len(m.Open)/2, s.Stopped)
	}
	use := edgeUse(t, m)
	for e, n := range use {
		if n != 2 {
			t.Fatalf("edge %v has %d triangles in a closed shell", e, n)
		}
	}
	for _, c := range m.Components {
		if !c.Closed || c.Euler%2 != 0 || c.Euler > 2 {
			t.Fatalf("piece %+v", c)
		}
	}
}

// A window narrower than the shell cuts it: the boundary is display
// clipping on the box's faces, never open.
func TestWindowCutIsDisplayClipping(t *testing.T) {
	q := request(Quat{-0.2, 0.6, 0, 0}, 32)
	q.Window, q.Level = 0.6, 6
	s := compute(t, q)
	m := s.Shell
	if len(m.Cut) == 0 || len(m.Open) != 0 {
		t.Fatalf("cut %d, open %d", len(m.Cut)/2, len(m.Open)/2)
	}
	for _, v := range m.Cut {
		p := [3]float64{m.Positions[3*v], m.Positions[3*v+1], m.Positions[3*v+2]}
		if math.Abs(p[0]) != q.Window && math.Abs(p[1]) != q.Window && math.Abs(p[2]) != q.Window {
			t.Fatalf("cut vertex %v is not on the box", p)
		}
	}
}

// An exhausted budget leaves samples pending and the shell open beside
// them: a partial classification never draws a closed shell there.
func TestBudgetLeavesTheShellOpen(t *testing.T) {
	q := request(Quat{-0.2, 0.6, 0, 0}, 32)
	full := compute(t, q)
	q.Budget = int(full.Counts.Attempts / 2)
	s := compute(t, q)
	if !s.Stopped || s.Counts.Pending == 0 || s.Counts.Attempts > int64(q.Budget) {
		t.Fatalf("stopped %v, counts %+v, budget %d", s.Stopped, s.Counts, q.Budget)
	}
	if len(s.Shell.Open) == 0 {
		t.Fatal("a shell cut short by the budget has no open edge")
	}
	for i, x := range s.Shell.Positions {
		if !finite(x) {
			t.Fatalf("coordinate %d of the shell is %v: a cube beside a pending sample was meshed", i, x)
		}
	}
	for _, c := range s.Shell.Components {
		if c.Closed && c.Triangles > len(full.Shell.Triangles)/6 {
			t.Fatalf("a large piece %+v is closed though the budget stopped", c)
		}
	}
}

// The budget bounds every attempt, the vertices' as well as the grid's:
// once it runs out while the shell is placed, the remaining vertices lie
// where the samples' linear interpolant crosses N, with the samples'
// normals, and are counted. The grid is whole, so the shell is the
// closed one, its topology unchanged.
func TestBudgetBoundsTheVertices(t *testing.T) {
	q := request(Quat{-0.2, 0.6, 0, 0}, 32)
	q.Solve = 8
	full := compute(t, q)
	if full.Counts.Unsolved != 0 {
		t.Fatalf("%d vertices unsolved within the whole budget", full.Counts.Unsolved)
	}
	q.Budget = int(full.Counts.Attempts + full.Counts.Solving/2)
	s := compute(t, q)
	spent := s.Counts.Attempts + s.Counts.Solving
	if s.Stopped || s.Counts.Unsolved == 0 || s.Counts.Unsolved >= s.Vertices || spent > int64(q.Budget)+int64(q.Cap)*4 {
		t.Fatalf("stopped %v, counts %+v of %d vertices, budget %d", s.Stopped, s.Counts, s.Vertices, q.Budget)
	}
	if len(s.Shell.Triangles) != len(full.Shell.Triangles) || len(s.Shell.Components) != len(full.Shell.Components) {
		t.Fatalf("%d triangles in %d pieces, want %d in %d", len(s.Shell.Triangles)/3, len(s.Shell.Components), len(full.Shell.Triangles)/3, len(full.Shell.Components))
	}
	for i, x := range s.Shell.Positions {
		if !finite(x) || !finite(s.Shell.Normals[i]) {
			t.Fatalf("coordinate %d: position %v, normal %v", i, x, s.Shell.Normals[i])
		}
	}
	// With no attempts left at all, every vertex is interpolated, as with
	// no solving steps.
	q.Budget = int(full.Counts.Attempts)
	none := compute(t, q)
	q.Solve = 0
	plain := compute(t, q)
	if none.Counts.Unsolved != none.Vertices || none.Counts.Solving != 0 {
		t.Fatalf("counts %+v of %d vertices", none.Counts, none.Vertices)
	}
	for i, x := range none.Shell.Positions {
		if x != plain.Shell.Positions[i] {
			t.Fatalf("coordinate %d: %v, interpolated %v", i, x, plain.Shell.Positions[i])
		}
	}
}

func TestValidation(t *testing.T) {
	ok := request(Quat{-0.2, 0.6, 0, 0}, 16)
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		field string
		edit  func(*Request)
	}{
		{"c.2", func(q *Request) { q.C[2] = math.NaN() }},
		{"c", func(q *Request) { q.C = Quat{3, 3, 0, 0} }},
		{"angles.4", func(q *Request) { q.Angles[4] = math.Inf(1) }},
		{"slice", func(q *Request) { q.Slice = 9 }},
		{"window", func(q *Request) { q.Window = 0 }},
		{"cells", func(q *Request) { q.Cells = 15 }},
		{"cells", func(q *Request) { q.Cells = MaxCells + 2 }},
		{"cap", func(q *Request) { q.Cap = MaxIterations + 1 }},
		{"level", func(q *Request) { q.Level = 254 }},
		{"level", func(q *Request) { q.Level = 0.5 }},
		{"budget", func(q *Request) { q.Budget = MaxBudget + 1 }},
		{"sections", func(q *Request) { q.Sections = 26 }},
	} {
		q := ok
		tc.edit(&q)
		var named *engine.FieldError
		if err := q.Validate(); !errors.As(err, &named) || named.Field != tc.field {
			t.Errorf("%s: %v", tc.field, err)
		}
	}
}

// The shell is meshed from the smoothed escape count clamped at N + 2,
// F = min(ν, N + 2). A sample decided without a smoothed escape bounds
// its own count: its exact orbit stayed within R + ¼ (< 1,024) through
// iterate b − 1 of its decision iterate b, so ν ≥ b − 1. Where that bound
// reaches the clamp, F is exactly N + 2; otherwise F is undefined.
func TestClampedCountOfEverySample(t *testing.T) {
	const ceiling = 10.0
	for _, tc := range []struct {
		s    Sample
		want float64
	}{
		{Sample{Class: escape.Precision, Iterate: 40, Smooth: math.NaN()}, ceiling},
		{Sample{Class: escape.Precision, Iterate: 11, Smooth: math.NaN()}, ceiling},
		{Sample{Class: escape.Precision, Iterate: 10, Smooth: math.NaN()}, math.NaN()},
		{Sample{Class: escape.Precision, Iterate: 3, Smooth: math.NaN()}, math.NaN()},
		{Sample{Class: escape.Undecided, Iterate: 256, Smooth: math.NaN()}, ceiling},
		{Sample{Class: escape.Escaped, Iterate: 250, Smooth: math.NaN()}, ceiling},
		{Sample{Class: escape.Interior, Iterate: 2, Smooth: math.NaN()}, ceiling},
		{Sample{Class: escape.Pending, Iterate: 0, Smooth: math.NaN()}, math.NaN()},
		{Sample{Class: escape.Escaped, Iterate: 3, Smooth: 4.5}, 4.5},
		{Sample{Class: escape.Escaped, Iterate: 9, Smooth: 12.25}, ceiling},
	} {
		if got := tc.s.Count(ceiling, 256); !same(got, tc.want) {
			t.Errorf("%v at %d: F %v, want %v", tc.s.Class, tc.s.Iterate, got, tc.want)
		}
	}
	// The dendrite c = i has no interior; its samples on the Julia set
	// lose precision late, deep inside the shell, which stays closed.
	q := request(Quat{0, 1, 0, 0}, 32)
	q.Window = 1.6
	s := compute(t, q)
	if s.Counts.Precision == 0 || len(s.Shell.Open) != 0 {
		t.Fatalf("precision %d, open edges %d", s.Counts.Precision, len(s.Shell.Open)/2)
	}
}

// Solving each vertex on the escape count itself puts it on the exact
// equipotential: for c = 0 the sphere |q| = 1024^(2^−N), to the solver's
// tolerance, with the exact normal ∇ν, radial, from the orbit's own
// derivative. Sections stay the shell's own vertices.
func TestSolvedVerticesLieOnTheEquipotential(t *testing.T) {
	q := request(Quat{}, 32)
	q.Level, q.Slice, q.Solve, q.Sections = 4, 0.4, 12, 5
	s := compute(t, q)
	rho := math.Pow(1024, math.Exp2(-q.Level))
	r := math.Sqrt(rho*rho - q.Slice*q.Slice)
	m := s.Shell
	vertices := map[[3]float64]bool{}
	for v := 0; v < len(m.Positions)/3; v++ {
		p := [3]float64{m.Positions[3*v], m.Positions[3*v+1], m.Positions[3*v+2]}
		vertices[p] = true
		radius := math.Sqrt(p[0]*p[0] + p[1]*p[1] + p[2]*p[2])
		if math.Abs(radius-r) > 1e-5*s.Spacing {
			t.Fatalf("vertex %v lies %v from the sphere", p, radius-r)
		}
		n := [3]float64{m.Normals[3*v], m.Normals[3*v+1], m.Normals[3*v+2]}
		if dot := (n[0]*p[0] + n[1]*p[1] + n[2]*p[2]) / radius; dot < 1-1e-9 {
			t.Fatalf("vertex %v: normal %v is not radial (cos %v)", p, n, dot)
		}
	}
	if s.Counts.Solving == 0 {
		t.Fatal("no solving attempts were counted")
	}
	for _, sec := range m.Sections {
		for _, path := range sec.Paths {
			for _, p := range path.Points {
				if !vertices[[3]float64{p.X, p.Y, p.Z}] {
					t.Fatalf("section point %+v is not a shell vertex", p)
				}
			}
		}
	}
	// Each step is bounded: at most Solve evaluations per vertex, each of
	// at most N + Clamp + 1 attempts, beside the normal's one orbit.
	if limit := int64(s.Vertices) * int64(q.Solve+1) * int64(q.Level+Clamp+1); s.Counts.Solving > limit {
		t.Fatalf("solving spent %d attempts, beyond %d", s.Counts.Solving, limit)
	}
}

// The shell depends only on F = min(ν, N + Clamp): a sample that has not
// escaped and smoothed by iterate ⌈N + Clamp⌉ + 1 is at the clamp however
// it is later classified. So a cap of ⌈N⌉ + Clamp + 1 draws the same
// shell, bit for bit, as the full cap; the full cap only sorts the inside
// into interior and undecided.
func TestShellNeedsOnlyTheClampedCount(t *testing.T) {
	for _, c := range []Quat{{0.25, 0, 0, 0}, {-0.122561, 0.744862, 0, 0}, {-0.291, -0.399, 0.339, 0.437}} {
		q := request(c, 24)
		q.Level, q.Solve, q.Sections = 11.5, 8, 3
		q.Angles = [6]float64{0, 0, 0, 0.4, 0, 0}
		full := compute(t, q)
		q.Cap = int(math.Ceil(q.Level)) + Clamp + 1
		short := compute(t, q)
		a, b := full.Shell, short.Shell
		if len(a.Triangles) == 0 || len(a.Positions) != len(b.Positions) || len(a.Triangles) != len(b.Triangles) {
			t.Fatalf("c = %v: %d and %d triangles", c, len(a.Triangles)/3, len(b.Triangles)/3)
		}
		for i := range a.Positions {
			if a.Positions[i] != b.Positions[i] || a.Normals[i] != b.Normals[i] {
				t.Fatalf("c = %v: coordinate %d differs: %v, %v", c, i, a.Positions[i], b.Positions[i])
			}
		}
		for i := range a.Triangles {
			if a.Triangles[i] != b.Triangles[i] {
				t.Fatalf("c = %v: triangle index %d differs", c, i)
			}
		}
		if short.Counts.Attempts >= full.Counts.Attempts {
			t.Fatalf("c = %v: the short cap spent %d attempts, the full %d", c, short.Counts.Attempts, full.Counts.Attempts)
		}
	}
}

// Marching allocates nothing per tetrahedron or section cell: in
// WebAssembly each allocation costs more than the arithmetic around it. A
// 48-cell grid marches eight times the tetrahedra of a 24-cell one, about
// 580,000 more, and allocates only for its larger maps and arrays. Before
// fixed arrays replaced each tetrahedron's corner lists, polygon and
// closure, the difference was about 109,000.
func TestMarchingAllocatesPerGridNotPerTetrahedron(t *testing.T) {
	allocs := func(cells int) float64 {
		q := Request{C: Quat{-0.122561, 0.744862}, Angles: [6]float64{0, 0, 0, 0.5, 0, 0}, Window: 1.6, Cells: cells, Cap: 15, Level: 12, Budget: MaxBudget, Sections: 7, Solve: 8}
		return testing.AllocsPerRun(2, func() {
			if _, err := Compute(q); err != nil {
				t.Fatal(err)
			}
		})
	}
	small, large := allocs(24), allocs(48)
	if large-small > 2000 {
		t.Fatalf("a 48-cell frame allocates %v times, a 24-cell one %v", large, small)
	}
}

// Grid samples clearly outside the shell, escaped past 1,024 before
// iterate N, keep their exact smoothed count until something reads it: a
// crossed edge's end, a neighbor of a vertex whose normal falls back to
// the samples, or Value. The shell, its sections, the counts and every
// sample's value are the eager computation's, bit for bit, and most
// escaped samples were never smoothed.
func TestDeferredSmoothingIsExact(t *testing.T) {
	defer func() { deferOutside = true }()
	for _, tc := range []struct {
		c      Quat
		angles [6]float64
		level  float64
		cap    int
		solve  int
	}{
		{Quat{-0.122561, 0.744862}, [6]float64{0, 0, 0, 0.5, 0, 0}, 12, 15, 8},
		{Quat{-0.291, -0.399, 0.339, 0.437}, [6]float64{0, 0, 0, 0, 0.4, 0}, 12, 256, 8},
		{Quat{0, 1}, [6]float64{}, 4 * math.E, 256, 8},
		{Quat{-1}, [6]float64{0, 0, 0, 0.9, 0, 0}, 6, 9, 8},
		// Without solving, every normal is the samples' central difference,
		// which reads the vertex's neighbors.
		{Quat{-0.122561, 0.744862}, [6]float64{0, 0, 0, 0.5, 0, 0}, 12, 15, 0},
	} {
		q := Request{C: tc.c, Angles: tc.angles, Window: 1.6, Cells: 32, Cap: tc.cap, Level: tc.level, Budget: MaxBudget, Sections: 5, Solve: tc.solve}
		deferOutside = false
		eager := compute(t, q)
		deferOutside = true
		lazy := compute(t, q)
		pending := 0
		for _, g := range lazy.Values {
			if math.IsInf(g, 1) {
				pending++
			}
		}
		if pending < lazy.Counts.Escaped/2 {
			t.Fatalf("c %v: %d of %d escaped samples deferred", tc.c, pending, lazy.Counts.Escaped)
		}
		e, l := eager.Shell, lazy.Shell
		for name, pair := range map[string][2][]float64{"positions": {e.Positions, l.Positions}, "normals": {e.Normals, l.Normals}} {
			if len(pair[0]) != len(pair[1]) {
				t.Fatalf("c %v: %d %s, eager %d", tc.c, len(pair[1]), name, len(pair[0]))
			}
			for i := range pair[0] {
				if math.Float64bits(pair[0][i]) != math.Float64bits(pair[1][i]) {
					t.Fatalf("c %v: %s %d is %v, eager %v", tc.c, name, i, pair[1][i], pair[0][i])
				}
			}
		}
		if fmt.Sprint(e.Triangles, e.Cut, e.Open, e.Components, e.Sections) != fmt.Sprint(l.Triangles, l.Cut, l.Open, l.Components, l.Sections) {
			t.Fatalf("c %v: the shells' topology or sections differ", tc.c)
		}
		ec, lc := eager.Counts, lazy.Counts
		ec.Solving, lc.Solving = 0, 0
		if ec != lc {
			t.Fatalf("c %v: counts %+v, eager %+v", tc.c, lc, ec)
		}
		for p, g := range eager.Values {
			if v := lazy.Value(p); math.Float64bits(v) != math.Float64bits(g) && !(math.IsNaN(v) && math.IsNaN(g)) {
				t.Fatalf("c %v: sample %d is %v, eager %v", tc.c, p, v, g)
			}
		}
	}
}
