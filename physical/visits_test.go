package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
)

func cliffordMap() engine.Attractor {
	return engine.Attractor{Map: "clifford", A: -1.4, B: 1.6, C: 1, D: .7, Start: engine.Vec{X: .1, Y: .1}, Discard: 1000, Iterates: 100_000, Fit: true,
		Window: engine.Window{XMin: -2, XMax: 2, YMin: -1.7, YMax: 1.7}, Cells: 600}
}

func dejongMap() engine.Attractor {
	v := cliffordMap()
	v.Map, v.A, v.B, v.C, v.D = "dejong", 1.4, -2.3, 2.4, -2.1
	return v
}

func henonMap() engine.Attractor {
	v := cliffordMap()
	v.Map, v.A, v.B, v.C, v.D, v.Start = "henon", 1.4, .3, 0, 0, engine.Vec{}
	return v
}

// resting is de Jong's map without its coefficients: every point goes to (−1, −1),
// and stays.
func resting() engine.Attractor {
	v := dejongMap()
	v.A, v.B, v.C, v.D = 0, 0, 0, 0
	return v
}

// turning is Hénon's map with a = 0 and b = −1, a quarter turn about (½, −½): from
// (0, 0) it visits (1, 0), (1, −1), (0, −1) and (0, 0) in turn, exactly.
func turningMap() engine.Attractor {
	v := henonMap()
	v.A, v.B, v.Discard, v.Iterates, v.Cells = 0, -1, 0, 4000, 100
	return v
}

func visitsRequest(t testing.TB, v engine.Attractor, d Visits) PlanarSolidRequest {
	t.Helper()
	b, err := json.Marshal(map[string]any{"kind": "evolute", "samples": 64, "lines": 8, "nIncident": 1, "nTransmitted": 1,
		"curve": map[string]any{"format": "attractor", "attractor": v, "min": 0, "max": 1}})
	if err != nil {
		t.Fatal(err)
	}
	return PlanarSolidRequest{
		Source:   PlanarSource{Kind: PlanarAttractor, Name: "Visits", Studies: []json.RawMessage{b}},
		Diameter: 120, Design: Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2}, Profile: DefaultProfiles()[0], Visits: &d,
	}
}

// walked is the orbit's counted points from the maps written out again.
func walked(v engine.Attractor, n int) []complex128 {
	x, y := v.Start.X, v.Start.Y
	out := make([]complex128, 0, n)
	for k := range v.Discard + n {
		switch v.Map {
		case "clifford":
			x, y = math.Sin(v.A*y)+v.C*math.Cos(v.A*x), math.Sin(v.B*x)+v.D*math.Cos(v.B*y)
		case "dejong":
			x, y = math.Sin(v.A*y)-math.Cos(v.B*x), math.Sin(v.C*x)-math.Cos(v.D*y)
		default:
			x, y = 1-v.A*x*x+y, v.B*x
		}
		if k >= v.Discard {
			out = append(out, complex(x, y))
		}
	}
	return out
}

// Whole visits, bin by bin, against a histogram that sorts each visit by comparing it
// with the bins' own edges.
func TestVisitsAreCounted(t *testing.T) {
	for _, v := range []engine.Attractor{cliffordMap(), dejongMap(), henonMap()} {
		for _, disk := range []PlanarDisk{{Radius: 2.5}, {X: .3, Y: .2, Radius: .4}} {
			off := complex(.13, -.21)
			f, err := countVisits(v, 30_000, disk, 60, 57/disk.Radius, .7, 61, off, nil)
			if err != nil {
				t.Fatal(err)
			}
			if f.Side%2 != 1 || float64(f.Side)*.7/2 < 61 {
				t.Fatalf("%d bins a side", f.Side)
			}
			edges := make([]float64, f.Side+1)
			for i := range edges {
				edges[i] = (float64(i) - float64(f.Side)/2) * .7 // about off
			}
			want := make([]uint32, f.Side*f.Side)
			on := 0
			for _, z := range walked(v, 30_000) {
				x := (z - complex(disk.X, disk.Y)) * complex(57/disk.Radius, 0)
				if cmplx.Abs(x) <= 60 {
					on++
				}
				// The last edge at or below it.
				i, _ := slices.BinarySearch(edges, math.Nextafter(real(x-off), math.Inf(1)))
				j, _ := slices.BinarySearch(edges, math.Nextafter(imag(x-off), math.Inf(1)))
				if i >= 1 && i <= f.Side && j >= 1 && j <= f.Side {
					want[(j-1)*f.Side+i-1]++
				}
			}
			if !slices.Equal(f.Counts, want) {
				t.Fatalf("%s: counts differ", v.Map)
			}
			if f.Counted != 30_000 || f.On != on || f.Escape != 0 {
				t.Fatalf("%s: %d counted, %d on the plaque, want %d", v.Map, f.Counted, f.On, on)
			}
			if disk.Radius < 1 && f.On == f.Counted {
				t.Fatalf("%s: a crop left nothing off", v.Map)
			}
		}
	}
}

// A visit on the edge between two bins belongs to the one above it, and one on the
// rim to the plaque. The quarter turn's four places lie at ±½ about its center.
func TestVisitsOnAnEdge(t *testing.T) {
	// ½ is the edge between the bins centered on 0 and 1.
	f, err := countVisits(turningMap(), 4000, PlanarDisk{X: .5, Y: -.5, Radius: math.Sqrt2 / 2}, math.Sqrt2/2, 1, 1, 1, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	m := (f.Side - 1) / 2
	for _, c := range []struct{ i, j int }{{0, 0}, {1, 0}, {0, 1}, {1, 1}} {
		if n := f.Counts[(m+c.j)*f.Side+m+c.i]; n != 1000 {
			t.Fatalf("bin %v holds %d", c, n)
		}
	}
	if f.On != 4000 {
		t.Fatalf("%d on a plaque whose rim runs through them", f.On)
	}
	// Which bins the plaque holds: the center does, the corner does not.
	if !f.Holds(m, m) || f.Holds(0, 0) {
		t.Fatal("the plaque's own bins")
	}
}

// The blur shares every visit out and loses none, for a blur of a few bins and for one
// whose bins are many steps wide.
func TestVisitsAreKeptByTheBlur(t *testing.T) {
	v := cliffordMap()
	for _, c := range []struct{ blur, step float64 }{{1, .2}, {2.3, .37}, {25, .5}} {
		q := binSteps(c.blur, c.step)
		if q%2 != 1 || q > 1 && float64(q)*c.step > c.blur/6 {
			t.Fatalf("bins of %d steps", q)
		}
		f, err := countVisits(v, 20_000, PlanarDisk{Radius: 2.5}, 60, 57/2.5, float64(q)*c.step, 60+c.blur, complex(.4*c.step, .2*c.step), nil)
		if err != nil {
			t.Fatal(err)
		}
		n := 2*int(math.Ceil((60+2*c.blur)/c.step)) + 9
		g := f.spread(c.blur, c.step, n, 1)
		sum := 0.0
		for _, x := range g.rho {
			sum += x
		}
		if got := sum * c.step * c.step; math.Abs(got-20_000) > 1e-6 {
			t.Fatalf("blur %g: %g visits left of 20,000", c.blur, got)
		}
		// And reads as the kernel's own sum over the visits themselves.
		pts := walked(v, 20_000)
		worst, most := 0.0, 0.0
		for _, x := range []complex128{0, 10 + 5i, -30 + 8i, 12 - 20i, 31 - 14i, -20 + 21i} {
			i, j := int(math.Round(real(x)/c.step))+(n-1)/2, int(math.Round(imag(x)/c.step))+(n-1)/2
			at, want := g.at(i, j), 0.0
			for _, z := range pts {
				want += kernelAt(cmplx.Abs(z*complex(57/2.5, 0)-at), c.blur)
			}
			worst, most = math.Max(worst, math.Abs(g.rho[j*n+i]-want)), math.Max(most, want)
		}
		if worst > .04*most {
			t.Fatalf("blur %g: off by %g of %g", c.blur, worst, most)
		}
	}
}

func builtVisits(t testing.TB, q PlanarSolidRequest) *PlanarSolid {
	t.Helper()
	s, err := BuildPlanarSolid(q, PlanarLimits(q))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// The heights as defined, from the visits alone: a separate recurrence, kernel and
// logarithm, read back from the solid's own top.
func TestVisitsStandAsHigh(t *testing.T) {
	for v, bare := range map[engine.Attractor]complex128{cliffordMap(): -58i, dejongMap(): 12 + 42i} {
		q := visitsRequest(t, v, Visits{High: 6, Blur: 3, Iterates: 300_000, Contrast: 2})
		q.Grid = .3
		s := builtVisits(t, q)
		r := s.VisitReport
		if !s.Validated {
			t.Fatalf("%s: %+v", v.Map, s.Checks)
		}
		if r.Counted != 300_000 || r.On != 300_000 || r.Escape != 0 || r.Drawn != 100_000 {
			t.Fatalf("%+v", r)
		}
		// The study's cell, on the plaque.
		res, err := v.Density()
		if err != nil {
			t.Fatal(err)
		}
		w := res.Window
		cell := (w.XMax - w.XMin) / float64(res.Columns) * (w.YMax - w.YMin) / float64(res.Rows) * s.Scale * s.Scale
		if math.Abs(r.Cell-math.Sqrt(cell)) > 1e-9 {
			t.Fatalf("a cell of %g mm, want %g", r.Cell, math.Sqrt(cell))
		}
		pts := walked(v, 300_000)
		c := complex(s.Disk.X, s.Disk.Y)
		density := func(x complex128) float64 {
			sum := 0.0
			for _, z := range pts {
				sum += kernelAt(cmplx.Abs((z-c)*complex(s.Scale, 0)-x), 3)
			}
			return sum * cell * 100_000 / 300_000
		}
		top := heightsOf(s.Solid)
		tall := 0
		places := []complex128{0, 10 + 6i, -30 + 9i, 12 - 21i, 30 - 15i}
		for _, z := range pts[:12] {
			places = append(places, (z-c)*complex(s.Scale, 0)) // where the orbit goes
		}
		for _, x := range places {
			want := 1.6 + 6*math.Log1p(density(x)/2)/math.Log1p(r.Full/2)
			got, ok := top(x)
			if !ok || math.Abs(got-want) > .06 {
				t.Fatalf("%s at %v: %g high, want %g", v.Map, x, got, want)
			}
			if want > 2.6 {
				tall++
			}
		}
		if tall < 4 {
			t.Fatalf("only %d places stand a millimeter over the floor", tall)
		}
		// The busiest place stands at full height, and nothing is cut off.
		if !r.Automatic || r.Full != r.Peak || r.Clipped != 0 || math.Abs(s.Top-7.6) > 1e-9 {
			t.Fatalf("full %g, peak %g, cut %g, top %g", r.Full, r.Peak, r.Clipped, s.Top)
		}
		// Away from every visit the floor is bare, at its own height.
		if z, ok := top(bare); !ok || z != 1.6 {
			t.Fatalf("the ground stands at %g", z)
		}
		if r.Empty < .1 || r.Empty > .9 {
			t.Fatalf("%g of the plaque is bare", r.Empty)
		}
	}
}

// heightsOf reads a solid's top at a point from its triangles.
func heightsOf(m *Mesh) func(x complex128) (float64, bool) {
	return func(x complex128) (float64, bool) {
		best, found := math.Inf(-1), false
		for i := 0; i < len(m.T); i += 3 {
			a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
			d := (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
			if d <= 0 {
				continue
			}
			u := ((real(x)-a[0])*(c[1]-a[1]) - (imag(x)-a[1])*(c[0]-a[0])) / d
			v := ((b[0]-a[0])*(imag(x)-a[1]) - (b[1]-a[1])*(real(x)-a[0])) / d
			if u >= -1e-12 && v >= -1e-12 && u+v <= 1+1e-12 {
				best, found = math.Max(best, a[2]+u*(b[2]-a[2])+v*(c[2]-a[2])), true
			}
		}
		return best, found
	}
}

// The widest plaque holds the opening's folds: its step widens so that every triangle
// fits, and no further than its blur allows.
func TestVisitsOnTheWidestPlaque(t *testing.T) {
	d := &Visits{High: 6, Blur: 1}
	for _, c := range []struct{ diameter, blur, most float64 }{{120, 1, 1.0 / 6}, {300, 1, .25}, {300, .6, .15}} {
		d.Blur = c.blur
		step := visitStep(d, c.diameter, DensityLimits)
		if step > c.most+1e-3 || step > c.blur/4 {
			t.Errorf("%g mm at a blur of %g: a step of %g", c.diameter, c.blur, step)
		}
		if cells := math.Pi / 2 * c.diameter * c.diameter / (step * step); c.blur == 1 && cells > float64(DensityLimits.Triangles) {
			t.Errorf("%g mm at a blur of %g: %.0f triangles", c.diameter, c.blur, cells)
		}
	}
}

// A finer grid, a longer count and another plaque read the same density at the same
// places of the study.
func TestVisitsMeanTheSame(t *testing.T) {
	v := cliffordMap()
	base := visitsRequest(t, v, Visits{High: 6, Blur: 2, Iterates: 2_000_000, Full: 300})
	at := func(q PlanarSolidRequest) []float64 {
		s := builtVisits(t, q)
		out := []float64{}
		for k := 0; k < visitTurns; k += 15 {
			row := s.VisitReport.section(k)
			for i := range 9 {
				// Places as shares of the disk's radius, inside the border.
				out = append(out, row(float64(i-4)/5))
			}
		}
		return out
	}
	want := at(base)
	fine, long, wide := base, base, base
	fine.Grid = .1
	d := *base.Visits
	d.Iterates = 6_000_000
	long.Visits = &d
	wide.Diameter, wide.Border = 240, 6
	e := *base.Visits
	e.Blur = 4
	wide.Visits = &e
	for name, q := range map[string]PlanarSolidRequest{"a finer grid": fine, "a longer count": long, "twice the size": wide} {
		got := at(q)
		// The heights differ by the noise of the count, and no more.
		worst := 0.0
		for i := range got {
			worst = math.Max(worst, math.Abs(math.Log1p(got[i])-math.Log1p(want[i]))/math.Log1p(300))
		}
		if worst > .015 {
			t.Errorf("%s moves a place by %.3g of the rise", name, worst)
		}
	}
}

// Four places visited in turn, and one that never moves: posts on a bare floor.
func TestVisitsOfARepeatedOrbit(t *testing.T) {
	s := builtVisits(t, visitsRequest(t, turningMap(), Visits{High: 5, Blur: 2, Iterates: 40_000}))
	if !s.Validated {
		t.Fatalf("%+v", s.Checks)
	}
	top := heightsOf(s.Solid)
	n := 0
	for _, z := range []complex128{1, 1 - 1i, -1i, 0} {
		x := (z - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
		if got, ok := top(x); !ok || math.Abs(got-6.6) > .1 {
			t.Fatalf("%v stands at %g", z, got)
		}
		n++
	}
	if got, _ := top(0); got != 1.6 {
		t.Fatalf("%g between them", got)
	}
	still := builtVisits(t, visitsRequest(t, resting(), Visits{High: 5, Blur: 2}))
	post := complex(-1-still.Disk.X, -1-still.Disk.Y) * complex(still.Scale, 0)
	if got, _ := heightsOf(still.Solid)(post); !still.Validated || math.Abs(got-6.6) > .1 || still.VisitReport.Empty < .99 {
		t.Fatalf("one post at %g, %g bare, valid %v", got, still.VisitReport.Empty, still.Validated)
	}
}

// Rare against dense: a lower contrast lifts one visit, and moves neither the busiest
// place nor the ground.
func TestVisitsContrast(t *testing.T) {
	last := math.Inf(1)
	for _, u := range []float64{.01, .1, 1, 10, 100, 1e6} {
		s := builtVisits(t, visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2, Contrast: u}))
		r := s.VisitReport
		one := 3 / (math.Pi * 4) * r.Cell * r.Cell
		if want := 6 * math.Log1p(one/u) / math.Log1p(r.Full/u); math.Abs(r.Single-want) > 1e-9 {
			t.Fatalf("at %g one visit stands %g, want %g", u, r.Single, want)
		}
		if !(r.Single < last) || math.Abs(s.Top-7.6) > 1e-9 {
			t.Fatalf("at %g one visit stands %g, the top %g", u, r.Single, s.Top)
		}
		last = r.Single
		// Far past the busiest place, in proportion.
		if u == 1e6 && math.Abs(r.Single-6*one/r.Full) > 1e-3*r.Single {
			t.Fatalf("%g is not in proportion", r.Single)
		}
	}
	// Left out, it is one visit to a cell: the law the drawing shades by.
	a, b := builtVisits(t, visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2})), builtVisits(t, visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2, Contrast: 1}))
	if !slices.Equal(a.Solid.V, b.Solid.V) || a.VisitReport.Contrast != 1 {
		t.Fatal("the opening contrast")
	}
}

// Densities no one would choose, but a link may hold, still make heights.
func TestVisitsAtTheEndsOfTheirRange(t *testing.T) {
	for _, d := range []Visits{{Contrast: 1e-310}, {Contrast: 5e-324, Terraces: 3}, {Contrast: 1e9, Full: 1e-320}, {Contrast: 5e-324, Full: 1e9}} {
		d.High, d.Blur = 6, 2
		s := builtVisits(t, visitsRequest(t, cliffordMap(), d))
		if !s.Validated || !(s.Top > 6) || s.Top > 7.6+1e-9 || !(s.VisitReport.Single > 0) {
			t.Fatalf("contrast %g, full %g: top %g, one visit %g, valid %v", d.Contrast, d.Full, s.Top, s.VisitReport.Single, s.Validated)
		}
		if top, ok := heightsOf(s.Solid)(-58i); !ok || top != 1.6 {
			t.Fatalf("contrast %g, full %g: the ground stands at %g", d.Contrast, d.Full, top)
		}
	}
	// As the contrast sinks past what a quotient can hold, a share moves smoothly on.
	a, b := (&Visits{Contrast: 1e-305}).share(.01, 20), (&Visits{Contrast: 1e-309}).share(.01, 20)
	if math.Abs(a-b) > 1e-3 || !(a < b) || !(b < 1) {
		t.Fatalf("%g, then %g", a, b)
	}
}

// A chosen full density cuts denser places off level, and says how much of the plaque.
func TestVisitsSaturate(t *testing.T) {
	q := visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2, Full: 1})
	s := builtVisits(t, q)
	r := s.VisitReport
	if r.Automatic || r.Full != 1 || !(r.Peak > 5) || r.Clipped < .02 || r.Clipped > .6 {
		t.Fatalf("%+v", r)
	}
	// All of it but the cells its edge runs through.
	flat := 0.0
	for i := 0; i < len(s.Solid.T); i += 3 {
		a, b, c := s.Solid.vertex(s.Solid.T[i]), s.Solid.vertex(s.Solid.T[i+1]), s.Solid.vertex(s.Solid.T[i+2])
		if a[2] == 7.6 && b[2] == 7.6 && c[2] == 7.6 {
			flat += ((b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])) / 2
		}
	}
	if share := flat / (math.Pi * 3600); share > r.Clipped || share < .8*r.Clipped {
		t.Fatalf("%g of the plaque is level at the top, reported %g", share, r.Clipped)
	}
}

// Visits off the plaque are counted apart, and an orbit that leaves says where.
func TestVisitsOffThePlaque(t *testing.T) {
	q := visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2})
	q.Disk = &PlanarDisk{X: 1, Y: .5, Radius: .3}
	s := builtVisits(t, q)
	on := 0
	for _, z := range walked(cliffordMap(), 100_000) {
		if cmplx.Abs(z-complex(1, .5))*s.Scale <= 60 {
			on++
		}
	}
	if r := s.VisitReport; r.Counted != 100_000 || r.On != on || on == 0 || on == 100_000 || s.Automatic {
		t.Fatalf("%d of %d on the plaque, want %d", r.On, r.Counted, on)
	}
	q.Disk = &PlanarDisk{X: 9, Radius: 1}
	refusedAt(t, q, "disk", "No visit")

	// From 1.5 the quadratic map leaves at its fourth iterate, two of them counted.
	far := henonMap()
	far.A, far.B, far.Start, far.Discard, far.Iterates = 2, 0, engine.Vec{X: 1.5}, 1, 10
	s = builtVisits(t, visitsRequest(t, far, Visits{High: 6, Blur: 2, Iterates: 50}))
	if r := s.VisitReport; r.Counted != 2 || r.Escape != 4 || r.Drawn != 2 {
		t.Fatalf("%+v", r)
	}
	i := slices.IndexFunc(s.Checks, func(c CheckItem) bool { return c.ID == "orbit" })
	if i < 0 || s.Checks[i].Status != StatusWarn || !strings.Contains(s.Checks[i].Detail, "iterate 4") {
		t.Fatalf("the escape is not told: %+v", s.Checks)
	}
	far.Discard = 9
	refusedAt(t, visitsRequest(t, far, Visits{High: 6, Blur: 2}), "source.studies.0.curve.attractor.discard", "iterate 4")
}

func refusedAt(t *testing.T, q PlanarSolidRequest, field, says string) {
	t.Helper()
	_, err := BuildPlanarSolid(q, PlanarLimits(q))
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != field || !strings.Contains(fe.Message, says) {
		t.Fatalf("got %v, want %s: …%s…", err, field, says)
	}
}

// The plaque opens on the least disk that holds every cell the study draws, a window's
// own part of the orbit when it has one.
func TestVisitsOpenOnTheDrawing(t *testing.T) {
	part := cliffordMap()
	part.Fit, part.Window = false, engine.Window{XMin: 0, XMax: 1, YMin: 0, YMax: .5}
	for _, v := range []engine.Attractor{cliffordMap(), dejongMap(), part} {
		s := builtVisits(t, visitsRequest(t, v, Visits{High: 6, Blur: 2}))
		res, err := v.Density()
		if err != nil {
			t.Fatal(err)
		}
		w, far := res.Window, 0.0
		dx, dy := (w.XMax-w.XMin)/float64(res.Columns), (w.YMax-w.YMin)/float64(res.Rows)
		var corners []complex128
		for k, n := range res.Counts {
			if n == 0 {
				continue
			}
			for c := range 4 {
				z := complex(w.XMin+float64(k%res.Columns+c&1)*dx, w.YMin+float64(k/res.Columns+c>>1)*dy)
				corners = append(corners, z)
				far = math.Max(far, cmplx.Abs(z-complex(s.Disk.X, s.Disk.Y)))
			}
		}
		_, least := smallestDisk([][]complex128{corners})
		if !s.Automatic || math.Abs(far-s.Disk.Radius) > 1e-9 || math.Abs(least-s.Disk.Radius) > 1e-9 {
			t.Fatalf("%s: radius %g, farthest %g, least %g", v.Map, s.Disk.Radius, far, least)
		}
	}
}

// Terraces stand at the nearest of even heights to the smooth relief, on whole layers.
func TestVisitsInTerraces(t *testing.T) {
	d := Visits{High: 6, Blur: 3, Iterates: 1_000_000}
	smooth := builtVisits(t, visitsRequest(t, cliffordMap(), d))
	d.Terraces = 5
	q := visitsRequest(t, cliffordMap(), d)
	s := builtVisits(t, q)
	if !s.Validated {
		t.Fatalf("%+v", s.Checks)
	}
	c := s.ClimbReport
	if c == nil || c.Levels != 5 || len(c.Landings) != 5 || s.VisitReport.Terraces != 5 {
		t.Fatalf("%+v", c)
	}
	// 1.2 mm apart over a 1.6 mm floor, layers of 0.2 mm.
	for k, l := range c.Landings {
		if math.Abs(l.Top-(2.8+1.2*float64(k))) > 1e-9 || l.Layer != 14+6*k || !(l.Area > 0) {
			t.Fatalf("landing %d: %+v", k+1, l)
		}
	}
	at, over := heightsOf(s.Solid), heightsOf(smooth.Solid)
	seen := map[int]int{}
	for i := range 700 {
		x := cmplx.Rect(56*math.Sqrt((float64(i)+.5)/700), 2.399963*float64(i))
		z, _ := at(x)
		h, _ := over(x)
		share := (h - 1.6) / 6 * 5
		if math.Abs(share-math.Floor(share)-.5) < .06 {
			continue // on a step's edge
		}
		k := int(math.Floor(share + .5))
		if want := 1.6 + 1.2*float64(k); math.Abs(z-want) > 1e-9 {
			if s.VisitReport.Changed > 0 && math.Abs(z-want) < 1.3 {
				seen[-1]++
				continue
			}
			t.Fatalf("at %v: %g, want %g for %g", x, z, want, h)
		}
		seen[k]++
	}
	if seen[0] < 50 || seen[2] < 20 || seen[3] < 20 || seen[-1] > 7 {
		t.Fatalf("places by terrace: %v", seen)
	}
	// Every top and the floor lie level, and every wall is upright.
	for i := 0; i < len(s.Solid.T); i += 3 {
		a, b, e := s.Solid.vertex(s.Solid.T[i]), s.Solid.vertex(s.Solid.T[i+1]), s.Solid.vertex(s.Solid.T[i+2])
		nz := (b[0]-a[0])*(e[1]-a[1]) - (b[1]-a[1])*(e[0]-a[0])
		if math.Abs(nz) > 1e-9 && (a[2] != b[2] || b[2] != e[2]) {
			t.Fatalf("a slope at %v", a)
		}
	}
	// A grainy count leaves specks, and they are told.
	grain := visitsRequest(t, dejongMap(), Visits{High: 6, Blur: 1, Terraces: 6})
	if r := builtVisits(t, grain).VisitReport; r.Removed < 10 || r.Filled < 10 || !(r.Changed > 0) || r.Changed > .1 {
		t.Fatalf("%d islands, %d pits, %g of the plaque", r.Removed, r.Filled, r.Changed)
	}
	// Their filaments make a second package, and the first is unchanged.
	q.Colors = &StepColors{Filaments: 3, Base: true}
	if inks := builtVisits(t, q); inks.Project == nil || inks.Colors == nil || inks.Colors.Changes != 5 || string(inks.Package) != string(s.Package) {
		t.Fatalf("%+v", inks.Colors)
	}
}

// A place midway between two levels takes the higher.
func TestVisitsTakeTheNearestTerrace(t *testing.T) {
	for _, c := range []struct {
		share float64
		n     int
		want  int
	}{{0, 5, 0}, {.0999, 5, 0}, {.1, 5, 1}, {.2999, 5, 1}, {.3, 5, 2}, {.25, 2, 1}, {.75, 2, 2}, {.7499, 2, 1}, {1, 5, 5}, {.5, 1, 1}, {.4999, 1, 0}} {
		if got := bandOf(c.share, c.n); got != c.want {
			t.Errorf("%g of %d: %d, want %d", c.share, c.n, got, c.want)
		}
	}
}

// Low terraces that nothing stands on, where the ground rises at once to higher ones,
// are left out, and the rest keep their heights.
func TestVisitsOverEmptyTerraces(t *testing.T) {
	q := visitsRequest(t, cliffordMap(), Visits{High: 9, Blur: 1, Contrast: 1e-9, Iterates: 3_000_000, Terraces: 15})
	q.Grid = .25
	s := builtVisits(t, q)
	c := s.ClimbReport
	if len(c.Empty) == 0 || c.Empty[0] != 1 || len(c.Empty)+len(c.Landings) != 15 {
		t.Fatalf("empty %v beside %d landings", c.Empty, len(c.Landings))
	}
	for _, l := range c.Landings {
		if math.Abs(l.Top-(1.6+.6*float64(l.From))) > 1e-9 || l.From != l.To {
			t.Fatalf("%+v", l)
		}
	}
	// Each wall stands where the smooth surface passes the middle of the levels it
	// joins, found on the same grid.
	g := gridOfVisits(t, q)
	ends := map[complex128][2]float64{}
	for i := 0; i < len(s.Solid.V); i += 3 {
		x, z := complex(s.Solid.V[i], s.Solid.V[i+1]), s.Solid.V[i+2]
		if z < 1.6 || cmplx.Abs(x) > 56 {
			continue
		}
		e, ok := ends[x]
		if !ok {
			e = [2]float64{z, z}
		}
		ends[x] = [2]float64{math.Min(e[0], z), math.Max(e[1], z)}
	}
	walls, off := 0, 0.0
	for x, e := range ends {
		lo, hi := int(math.Round((e[0]-1.6)/.6)), int(math.Round((e[1]-1.6)/.6))
		if lo == hi {
			continue
		}
		walls++
		// A crossing keeps a hundredth of a step from a node, along which the surface may
		// rise by several terraces.
		x -= g.off
		i, j := int(math.Floor(real(x)/g.step+float64(g.n-1)/2)), int(math.Floor(imag(x)/g.step+float64(g.n-1)/2))
		x += g.off
		least, most := math.Inf(1), math.Inf(-1)
		for dj := -1; dj <= 2; dj++ {
			for di := -1; di <= 2; di++ {
				v := 15 * g.rho[(j+dj)*g.n+i+di]
				least, most = math.Min(least, v), math.Max(most, v)
			}
		}
		if d := math.Abs(g.between(x)*15 - (float64(lo+(hi-lo+1)/2) - .5)); d > .001+.011*(most-least) {
			off = math.Max(off, d)
		}
	}
	if walls < 1000 || off > 0 {
		t.Fatalf("%d walls, off by up to %g terraces", walls, off)
	}
}

// gridOfVisits is the shares of the high rise a request's terraces are cut from.
func gridOfVisits(t *testing.T, q PlanarSolidRequest) *densityGrid {
	t.Helper()
	d := q.Visits
	o, err := d.visits(&q, 60, 57, nil)
	if err != nil {
		t.Fatal(err)
	}
	r := builtVisits(t, q).VisitReport
	g := o.field.spread(d.Blur, q.Grid, densityNodes(120, q.Grid), r.Cell*r.Cell*float64(r.Drawn)/float64(r.Counted))
	for k, v := range g.rho {
		g.rho[k] = d.share(v, r.Full)
	}
	least := q.Profile.XYDetail
	clearSpecks(g, d.Terraces, int(math.Ceil(math.Pi/4*least*least/(q.Grid*q.Grid))), 57)
	return g
}

// keepsSeamsOffTheMiddle looks out from the middle of a solid at half its height, along
// the axes and diagonals, as Bambu Studio does for faces turned the wrong way. Its rays
// lose a crossing that lies on the seam of two triangles, and it then takes a sound file
// for a broken one. No smooth relief's seams lie there.
func keepsSeamsOffTheMiddle(t *testing.T, s *PlanarSolid) {
	t.Helper()
	z, crossed := s.Top/2, 0
	for k := range 8 {
		along := cmplx.Rect(1, float64(k)*math.Pi/4)
		for i := 0; i < len(s.Solid.T); i += 3 {
			a, b, e := s.Solid.vertex(s.Solid.T[i]), s.Solid.vertex(s.Solid.T[i+1]), s.Solid.vertex(s.Solid.T[i+2])
			if max(a[2], b[2], e[2]) < z || min(a[2], b[2], e[2]) > z {
				continue
			}
			// In the plane across the ray: how far to its left, and how high.
			at := func(p [3]float64) complex128 {
				return complex(imag(complex(p[0], p[1])*cmplx.Conj(along)), p[2]-z)
			}
			A, B, E := at(a), at(b), at(e)
			u, v, w := cross(B, E), cross(E, A), cross(A, B)
			area := u + v + w
			if math.Abs(area) < 1e-12 {
				continue
			}
			least := min(u/area, v/area, w/area)
			ahead := (u*real(complex(a[0], a[1])*cmplx.Conj(along)) + v*real(complex(b[0], b[1])*cmplx.Conj(along)) + w*real(complex(e[0], e[1])*cmplx.Conj(along))) / area
			if least < -1e-9 || ahead < 0 {
				continue
			}
			if crossed++; least < 1e-4 {
				t.Errorf("%g mm: looking %d eighths round, a seam is crossed %.4g mm out", 2*s.Radius, k, ahead)
				return
			}
		}
	}
	if crossed == 0 {
		t.Error("nothing stands at half height on any of these lines")
	}
}

func TestVisitsKeepSeamsOffTheMiddle(t *testing.T) {
	for _, c := range []struct {
		v              engine.Attractor
		blur, diameter float64
	}{{cliffordMap(), 1, 120}, {dejongMap(), 1, 120}, {henonMap(), 2, 90}, {cliffordMap(), 3, 200}} {
		q := visitsRequest(t, c.v, Visits{High: 6, Blur: c.blur, Contrast: 5, Iterates: 2_000_000})
		q.Diameter = c.diameter
		keepsSeamsOffTheMiddle(t, builtVisits(t, q))
	}
}

// Terraces of a crop stop at the border, whose floor is bare, on the solid and in its
// section alike.
func TestVisitsInCroppedTerraces(t *testing.T) {
	q := visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 3, Contrast: .1, Iterates: 2_000_000, Terraces: 3})
	q.Disk = &PlanarDisk{X: -.3, Y: .9, Radius: .3}
	s := builtVisits(t, q)
	if !s.Validated {
		t.Fatalf("%+v", s.Checks)
	}
	top, r := heightsOf(s.Solid), s.VisitReport
	n := len(r.Sections) / visitTurns / 3
	edge, raised, wrong := 0, 0, 0
	for k := 0; k < visitTurns; k += 20 {
		for i := range n {
			u := 60 * (2*float64(i)/float64(n-1) - 1)
			said := r.Sections[3*(k*n+i)+2]
			z, ok := top(cmplx.Rect(u, float64(k)*math.Pi/visitTurns))
			switch {
			case !ok || math.Abs(math.Abs(u)-57) < .4:
			case math.Abs(u) > 57:
				if edge++; z != 1.6 || said != 1.6 {
					t.Fatalf("%g from the center the border stands %g, and the section says %g", u, z, said)
				}
			default:
				if z > 1.6 {
					raised++
				}
				if z != said {
					wrong++
				}
			}
		}
	}
	if edge < 20 || raised < 500 || wrong > raised/20 {
		t.Fatalf("%d on the border, %d raised, %d told wrong", edge, raised, wrong)
	}
}

// A crop's visits run on past its plaque. Only the specks inside its border are
// cleared and counted, and a piece the border cuts to a speck is one of them.
func TestVisitsClearACropsOwnSpecks(t *testing.T) {
	q := visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 1, Contrast: 1, Iterates: 1_000_000, Terraces: 1})
	q.Disk, q.Grid = &PlanarDisk{X: -.3, Y: .9, Radius: .2}, .25
	r := builtVisits(t, q).VisitReport
	o, err := q.Visits.visits(&q, 60, 57, nil)
	if err != nil {
		t.Fatal(err)
	}
	g := o.field.spread(1, .25, densityNodes(120, .25), r.Cell*r.Cell*float64(r.Drawn)/float64(r.Counted))
	// The pieces that stand inside the border, by their nodes, and the same of the
	// whole grid.
	small := func(radius float64) int {
		left := map[int]bool{}
		for k, v := range g.rho {
			if cmplx.Abs(g.at(k%g.n, k/g.n)) < radius && q.Visits.share(v, r.Full) >= .5 {
				left[k] = true
			}
		}
		n := 0
		var take func(k int) int
		take = func(k int) int {
			if !left[k] {
				return 0
			}
			delete(left, k)
			return 1 + take(k+1) + take(k-1) + take(k+g.n) + take(k-g.n)
		}
		for k := range g.rho {
			// A spot as wide as the finest wall, by its area.
			if size := take(k); size > 0 && float64(size)*.25*.25 < math.Pi/4*q.Profile.XYDetail*q.Profile.XYDetail {
				n++
			}
		}
		return n
	}
	on, all := small(57), small(math.Inf(1))
	if on < 5 || all < on+5 {
		t.Fatalf("a crop with %d specks on it, %d in all, tells nothing", on, all)
	}
	if r.Removed != on {
		t.Fatalf("%d islands told, want the %d on the plaque of %d", r.Removed, on, all)
	}
}

// Islands and pits smaller than a printed spot take the level around them.
func TestVisitsClearSpecks(t *testing.T) {
	// Nodes count from 10 inside the grid, whose middle is (20, 20).
	n := 61
	g := &densityGrid{n: n, step: 1, rho: make([]float64, n*n)}
	at := func(i, j int) *float64 { return &g.rho[(j+10)*n+i+10] }
	set := func(i0, j0, i1, j1 int, v float64) {
		for j := j0; j < j1; j++ {
			for i := i0; i < i1; i++ {
				*at(i, j) = v
			}
		}
	}
	// A field at the first level of two with a hole of 4 nodes and one of 25, an
	// island of 6 and one of 30, and an island of 4 with its own peak far out.
	set(3, 3, 25, 25, .5)
	set(5, 5, 7, 7, 0)
	set(10, 5, 15, 10, 0)
	set(5, 15, 8, 17, 1)
	set(15, 15, 21, 20, 1)
	set(32, 32, 34, 34, 1)
	set(30, 10, 33, 13, .5) // nine, just enough
	// Where the terraces end, 26 from the middle: an island of 16 with 6 inside, one of
	// 4 outside, and a hole of 4 with one outside, which leaves it open.
	set(37, 37, 41, 41, 1)
	set(0, 39, 2, 41, 1)
	set(34, 0, 41, 8, .5)
	set(37, 1, 39, 3, 0)
	removed, filled, changed := clearSpecks(g, 2, 9, 26)
	if removed != 3 || filled != 1 {
		t.Fatalf("%d removed, %d filled", removed, filled)
	}
	if changed != 4+6+4+6 {
		t.Fatalf("%d nodes changed", changed)
	}
	band := func(i, j int) int { return bandOf(*at(i, j), 2) }
	for _, c := range []struct{ i, j, want int }{{5, 5, 1}, {12, 7, 0}, {6, 15, 1}, {17, 17, 2}, {32, 32, 0}, {20, 5, 1}, {30, 5, 0}, {31, 11, 1}, {38, 38, 0}, {40, 40, 2}, {0, 40, 2}, {37, 2, 0}} {
		if got := band(c.i, c.j); got != c.want {
			t.Errorf("node %d, %d in band %d, want %d", c.i, c.j, got, c.want)
		}
	}
}

// The section: at each place its density, the visits near it and the surface.
func TestVisitsSection(t *testing.T) {
	for _, terraces := range []int{0, 4} {
		q := visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2, Iterates: 200_000, Terraces: terraces})
		s := builtVisits(t, q)
		r := s.VisitReport
		across := len(r.Sections) / visitTurns / 3
		if across < 257 || across%2 != 1 {
			t.Fatalf("%d places across", across)
		}
		top := heightsOf(s.Solid)
		pts := walked(cliffordMap(), 200_000)
		checked := 0
		for _, k := range []int{0, 37, 90, 150} {
			for i := 11; i < across-11; i += 23 {
				u := 2*float64(i)/float64(across-1) - 1
				x := cmplx.Rect(60*u, float64(k)*math.Pi/visitTurns)
				row := r.Sections[3*(k*across+i):]
				if z, _ := top(x); math.Abs(z-row[2]) > .08 && terraces == 0 {
					t.Fatalf("the surface at %v is %g, the section says %g", x, z, row[2])
				}
				near, wide := 0, 0
				for _, z := range pts {
					d := cmplx.Abs((z-complex(s.Disk.X, s.Disk.Y))*complex(s.Scale, 0) - x)
					if d <= 2-.75*r.Bin {
						near++
					}
					if d <= 2+.75*r.Bin {
						wide++
					}
				}
				if row[1] != math.Trunc(row[1]) || int(row[1]) < near || int(row[1]) > wide {
					t.Fatalf("%g visits near %v, want %d–%d", row[1], x, near, wide)
				}
				if near > 50 {
					checked++
				}
			}
		}
		if checked < 8 {
			t.Fatalf("only %d busy places", checked)
		}
	}
}

// A draft follows a control: the same relief on a coarser grid, unchecked, and counted
// once for as long as its bins stay.
func TestVisitsDraft(t *testing.T) {
	d := Visits{High: 6, Blur: 3, Iterates: 20_000_000, Draft: true}
	s := builtVisits(t, visitsRequest(t, cliffordMap(), d))
	if s.Package != nil || s.Validated || len(s.Checks) != 0 || s.VisitReport.Counted != draftVisits {
		t.Fatalf("%d counted", s.VisitReport.Counted)
	}
	// One visit is worth what it will be of all of them.
	if one := s.VisitReport; math.Abs(one.Single-6*math.Log1p(3/(math.Pi*9)*one.Cell*one.Cell/200)/math.Log1p(one.Full)) > 1e-9 {
		t.Fatalf("one visit stands %g", one.Single)
	}
	before := walks.Load()
	d.Contrast, d.High = 4, 9
	if builtVisits(t, visitsRequest(t, cliffordMap(), d)); walks.Load() != before {
		t.Fatal("counted again for another contrast")
	}
	// Terraces stand on bins of their own.
	d.Terraces = 5
	builtVisits(t, visitsRequest(t, cliffordMap(), d))
	before = walks.Load()
	d.Terraces = 7
	if builtVisits(t, visitsRequest(t, cliffordMap(), d)).ClimbReport == nil || walks.Load() != before {
		t.Fatal("counted again for more terraces")
	}
	v := cliffordMap()
	v.A = -1.5
	if other := builtVisits(t, visitsRequest(t, v, d)); walks.Load() == before || other.Disk == s.Disk {
		t.Fatal("another map took the last one's count")
	}
}

// A seat, and the file's own settings, which make the same solid again.
func TestVisitsWithASeat(t *testing.T) {
	for _, terraces := range []int{0, 4} {
		q := visitsRequest(t, dejongMap(), Visits{High: 6, Blur: 2, Iterates: 300_000, Contrast: 3, Terraces: terraces})
		mount := *issueSeat(panHead)
		mount.Seat, mount.Thicken = nil, true
		q.Mount = &mount
		s := builtVisits(t, q)
		validated(t, s)
		if s.Keyhole == nil || !(s.Levels.Rest > 1.6) {
			t.Fatalf("%+v %+v", s.Keyhole, s.Levels)
		}
		again, err := ParsePlanarSolidRequest(s.Settings)
		if err != nil {
			t.Fatal(err)
		}
		if again.Design.Floor != 1.6 || again.Visits == nil || *again.Visits != *q.Visits {
			t.Errorf("recorded %+v", again.Visits)
		}
		if b := builtVisits(t, again); !slices.Equal(b.Solid.V, s.Solid.V) || !slices.Equal(b.Solid.T, s.Solid.T) {
			t.Error("the recorded request makes another solid")
		}
	}
}

func TestVisitsRefusals(t *testing.T) {
	for _, c := range []struct {
		field, says string
		change      func(q *PlanarSolidRequest)
	}{
		{"visits.blur", "0.2–300", func(q *PlanarSolidRequest) { q.Visits.Blur = .19 }},
		{"visits.blur", "0.2–300", func(q *PlanarSolidRequest) { q.Visits.Blur = math.NaN() }},
		{"visits.high", "above 0", func(q *PlanarSolidRequest) { q.Visits.High = 0 }},
		{"visits.contrast", "above 0", func(q *PlanarSolidRequest) { q.Visits.Contrast = -1 }},
		{"visits.contrast", "1,000,000,000", func(q *PlanarSolidRequest) { q.Visits.Contrast = 2e9 }},
		{"visits.full", "above 0", func(q *PlanarSolidRequest) { q.Visits.Full = math.Inf(1) }},
		{"visits.iterates", "1–1,000,000,000", func(q *PlanarSolidRequest) { q.Visits.Iterates = 1_000_000_001 }},
		{"visits.iterates", "1–1,000,000,000", func(q *PlanarSolidRequest) { q.Visits.Iterates = -1 }},
		{"visits.terraces", "1–1,000", func(q *PlanarSolidRequest) { q.Visits.Terraces = 1001 }},
		{"visits.terraces", "layer each", func(q *PlanarSolidRequest) { q.Visits.Terraces = 31 }},
		{"visits.full", "dense enough", func(q *PlanarSolidRequest) { q.Visits.Terraces, q.Visits.Full, q.Visits.Contrast = 5, 1e6, 1e6 }},
		{"visits", "how high", func(q *PlanarSolidRequest) { q.Visits = nil }},
		{"design.treatment", "raised", func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }},
		{"design.floor", "floor", func(q *PlanarSolidRequest) { q.Design.Floor = 0 }},
		{"design.faceDown", "face up", func(q *PlanarSolidRequest) { q.Design.FaceDown = true }},
		{"rim", "frame", func(q *PlanarSolidRequest) { q.Rim = RimFrame }},
		{"colors", "terraces", func(q *PlanarSolidRequest) { q.Colors = &StepColors{Filaments: 2} }},
		{"density", "", func(q *PlanarSolidRequest) { q.Density = &Density{Blur: 2, High: 6} }},
		{"climb", "", func(q *PlanarSolidRequest) { q.Climb = &Climb{High: 6} }},
		{"source.studies.0.curve.format", "iterated map", func(q *PlanarSolidRequest) {
			q.Source.Studies = densityRequest(t, 9, Density{}).Source.Studies
		}},
		{"source.studies.0.curve.attractor.a", "coefficients", func(q *PlanarSolidRequest) {
			v := cliffordMap()
			v.A = 1001
			q.Source.Studies = visitsRequest(t, v, Visits{}).Source.Studies
		}},
		{"source.studies.0.curve.attractor.iterates", "counts no", func(q *PlanarSolidRequest) {
			v := cliffordMap()
			v.Iterates = 0
			q.Source.Studies = visitsRequest(t, v, Visits{}).Source.Studies
		}},
		{"source.studies.0.curve.attractor.window", "window", func(q *PlanarSolidRequest) {
			v := cliffordMap()
			v.Fit, v.Window = false, engine.Window{XMin: 10, XMax: 11, YMin: 10, YMax: 11}
			q.Source.Studies = visitsRequest(t, v, Visits{}).Source.Studies
		}},
	} {
		q := visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2})
		c.change(&q)
		t.Run(fmt.Sprintf("%s %s", c.field, c.says), func(t *testing.T) { refusedAt(t, q, c.field, c.says) })
	}
	q := densityRequest(t, 9, Density{Blur: 2, High: 6})
	q.Density, q.Visits = nil, &Visits{High: 6, Blur: 2}
	refusedAt(t, q, "visits", "iterated map")
}
