package threebody

import (
	"errors"
	"math"
	"testing"

	"tangentgarden/engine"
)

// at is body i's position in a state y of dimension d, lifted to
// (x, y, lift·t) in the plane.
func at(d int, y []float64, i int, t, lift float64) [3]float64 {
	if d == 3 {
		return [3]float64{y[3*i], y[3*i+1], y[3*i+2]}
	}
	return [3]float64{y[2*i], y[2*i+1], lift * t}
}

// toPolyline is the distance from p to the polyline pts, by brute force.
func toPolyline(p [3]float64, pts [][3]float64) float64 {
	best := math.Inf(1)
	for k := 1; k < len(pts); k++ {
		a, b := pts[k-1], pts[k]
		ab, ap := sub3(b, a), sub3(p, a)
		s := 0.0
		if l := dot3(ab, ab); l > 0 {
			s = math.Max(0, math.Min(1, dot3(ap, ab)/l))
		}
		q := [3]float64{a[0] + s*ab[0], a[1] + s*ab[1], a[2] + s*ab[2]}
		best = math.Min(best, math.Sqrt(dot3(sub3(p, q), sub3(p, q))))
	}
	return best
}

func fieldOf(err error) string {
	var fe *engine.FieldError
	if errors.As(err, &fe) {
		return fe.Field
	}
	return ""
}

// Every point of a path is the history's own state at its time: the dense
// state at the interval's ends, bit for bit the study's sample at a sample
// time, and the planar position raised to z = λt for a braid. Times run
// strictly forward from the start to the end, and nothing lies outside.
func TestPathPointsAreTheHistorysStates(t *testing.T) {
	q := figureEight(30, 20000)
	h, err := q.Integrate()
	if err != nil {
		t.Fatal(err)
	}
	prepared, err := h.Sample(q.Samples)
	if err != nil {
		t.Fatal(err)
	}
	times := Times(q.Duration, q.Samples)
	// Neither end is a sample time.
	plan := PathPlan{Start: 1.23456, End: 12.3456, Lift: 0.4, Tolerance: 1e-4}
	p, err := h.Paths(q.Samples, plan)
	if err != nil {
		t.Fatal(err)
	}
	if p.Start != plan.Start || p.End != plan.End || p.Lift != plan.Lift || p.Final {
		t.Fatalf("plan echoed as %+v", p)
	}
	sampleAt := map[float64]int{}
	for k, s := range times {
		sampleAt[s] = k
	}
	for _, b := range p.Bodies {
		if len(b.Points) != len(b.Times) || len(b.Points) < 2 {
			t.Fatalf("body %d: %d points, %d times", b.Body, len(b.Points), len(b.Times))
		}
		if b.Times[0] != plan.Start || b.Times[len(b.Times)-1] != plan.End {
			t.Fatalf("body %d runs %v to %v", b.Body, b.Times[0], b.Times[len(b.Times)-1])
		}
		samples := 0
		for k, s := range b.Times {
			if k > 0 && !(s > b.Times[k-1]) {
				t.Fatalf("body %d: times not increasing at %d", b.Body, k)
			}
			y, ok := h.State(s)
			if !ok {
				t.Fatalf("no state at %v", s)
			}
			if want := at(2, y, b.Body, s, plan.Lift); b.Points[k] != want {
				t.Fatalf("body %d point %d at t = %v is %v, the state is %v", b.Body, k, s, b.Points[k], want)
			}
			if j, on := sampleAt[s]; on {
				samples++
				r := prepared.Paths[b.Body].Positions[j]
				if b.Points[k] != [3]float64{r.X, r.Y, plan.Lift * s} {
					t.Fatalf("body %d at sample %d differs from the study's sample", b.Body, j)
				}
			}
		}
		if samples == 0 {
			t.Fatalf("body %d keeps no sample", b.Body)
		}
	}
	// Equal plans give equal paths.
	again, _ := h.Paths(q.Samples, plan)
	for i := range p.Bodies {
		for k := range p.Bodies[i].Points {
			if again.Bodies[i].Points[k] != p.Bodies[i].Points[k] {
				t.Fatal("equal plans gave different paths")
			}
		}
	}
}

// Lagrange's equal triangle turns rigidly, so each body's space-time path
// is the helix (R cos(ωt + φ), R sin(ωt + φ), λt): an independent check of
// the path error. The polyline stays within its declared error of the
// helix, the error stays within the tolerance, and simplification keeps
// far fewer points than the history has samples.
func TestBraidFollowsTheRigidRotation(t *testing.T) {
	c := caseNamed("lagrange-equal")
	q := Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}
	h, err := q.Integrate()
	if err != nil {
		t.Fatal(err)
	}
	omega := 2 * math.Pi / c.Period
	for _, tol := range []float64{3e-4, 1e-5} {
		plan := PathPlan{Start: 0, End: c.Period, Lift: 0.3, Tolerance: tol}
		p, err := h.Paths(q.Samples, plan)
		if err != nil {
			t.Fatal(err)
		}
		if math.Abs(p.Tolerance-tol*p.Extent) > 1e-15*p.Extent {
			t.Fatalf("tolerance %v, want %v of %v", p.Tolerance, tol, p.Extent)
		}
		for _, b := range p.Bodies {
			if b.Error > p.Tolerance || b.Error <= 0 {
				t.Fatalf("tolerance %v: body %d declares %v", p.Tolerance, b.Body, b.Error)
			}
			if b.Between > b.Error {
				t.Fatalf("body %d strays %v between samples, more than its error %v", b.Body, b.Between, b.Error)
			}
			if len(b.Points) > 2000 {
				t.Fatalf("tolerance %v: body %d keeps %d points", tol, b.Body, len(b.Points))
			}
			x0, y0 := c.Bodies[b.Body].Position.X, c.Bodies[b.Body].Position.Y
			worst := 0.0
			for k := 0; k <= 5000; k++ {
				s := c.Period * float64(k) / 5000
				cs, sn := math.Cos(omega*s), math.Sin(omega*s)
				helix := [3]float64{cs*x0 - sn*y0, sn*x0 + cs*y0, plan.Lift * s}
				worst = math.Max(worst, toPolyline(helix, b.Points))
			}
			// Within one period the history holds the rotation to 10⁻⁸.
			if worst > b.Error+1e-8 {
				t.Fatalf("tolerance %v: body %d is %v from the helix, declaring %v", tol, b.Body, worst, b.Error)
			}
		}
	}
}

// A spatial path is the history's own positions, with no time axis: a
// sample time's point is the study's spatial sample bit for bit.
func TestSpatialPathsAreTheSpatialSamples(t *testing.T) {
	c := spatialCaseNamed("inclined-triple")
	q := SpatialRequest{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}
	h, err := q.Integrate()
	if err != nil {
		t.Fatal(err)
	}
	prepared, err := h.SampleSpatial(q.Samples)
	if err != nil {
		t.Fatal(err)
	}
	times := Times(q.Duration, q.Samples)
	p, err := h.Paths(q.Samples, PathPlan{Start: 0, End: 7, Tolerance: 1e-4})
	if err != nil {
		t.Fatal(err)
	}
	sampleAt := map[float64]int{}
	for k, s := range times {
		sampleAt[s] = k
	}
	for _, b := range p.Bodies {
		for k, s := range b.Times {
			if j, on := sampleAt[s]; on {
				r := prepared.Paths[b.Body].Positions[j]
				if b.Points[k] != [3]float64{r.X, r.Y, r.Z} {
					t.Fatalf("body %d at sample %d differs from the study's sample", b.Body, j)
				}
			}
		}
		if b.Points[0] != [3]float64{c.Bodies[b.Body].Position.X, c.Bodies[b.Body].Position.Y, c.Bodies[b.Body].Position.Z} {
			t.Fatalf("body %d starts at %v", b.Body, b.Points[0])
		}
	}
}

// A path that reaches the terminal ends at the history's final state, bit
// for bit, and a plan past it is refused on its end, naming the terminal.
func TestPathsEndAtTheTerminal(t *testing.T) {
	c := caseNamed("head-on")
	q := Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}
	h, err := q.Integrate()
	if err != nil {
		t.Fatal(err)
	}
	if h.Terminal.Reason != "encounter" {
		t.Fatalf("head-on ends with %q", h.Terminal.Reason)
	}
	prepared, _ := h.Sample(q.Samples)
	p, err := h.Paths(q.Samples, PathPlan{Start: 0, End: h.End, Lift: 1, Tolerance: 1e-4})
	if err != nil {
		t.Fatal(err)
	}
	if !p.Final || p.Terminal != h.Terminal {
		t.Fatalf("final %v, terminal %+v", p.Final, p.Terminal)
	}
	for _, b := range p.Bodies {
		r := prepared.Final.Positions[b.Body]
		if last := b.Points[len(b.Points)-1]; last != [3]float64{r.X, r.Y, h.End} {
			t.Fatalf("body %d ends at %v, the final state is %v", b.Body, last, r)
		}
	}
	_, err = h.Paths(q.Samples, PathPlan{Start: 0, End: h.End * 1.01, Lift: 1, Tolerance: 1e-4})
	if fieldOf(err) != "plan.end" {
		t.Fatalf("a plan past the terminal: %v", err)
	}
}

func TestPathRefusalsNameTheirField(t *testing.T) {
	planar, _ := figureEight(10, 20000).Integrate()
	c := spatialCaseNamed("inclined-triple")
	spatial, _ := SpatialRequest{Bodies: c.Bodies, Duration: 10, Samples: 20000}.Integrate()
	ok := PathPlan{Start: 0, End: 5, Lift: 1, Tolerance: 1e-4}
	for _, tc := range []struct {
		name  string
		h     *History
		plan  func(PathPlan) PathPlan
		field string
	}{
		{"start before 0", planar, func(p PathPlan) PathPlan { p.Start = -1; return p }, "plan.start"},
		{"start not finite", planar, func(p PathPlan) PathPlan { p.Start = math.NaN(); return p }, "plan.start"},
		{"end at the start", planar, func(p PathPlan) PathPlan { p.End = p.Start; return p }, "plan.end"},
		{"end before the start", planar, func(p PathPlan) PathPlan { p.Start, p.End = 4, 3; return p }, "plan.end"},
		{"end past the history", planar, func(p PathPlan) PathPlan { p.End = 10.5; return p }, "plan.end"},
		{"end not finite", planar, func(p PathPlan) PathPlan { p.End = math.Inf(1); return p }, "plan.end"},
		{"no time axis", planar, func(p PathPlan) PathPlan { p.Lift = 0; return p }, "plan.lift"},
		{"a falling time axis", planar, func(p PathPlan) PathPlan { p.Lift = -0.5; return p }, "plan.lift"},
		{"an excessive time axis", planar, func(p PathPlan) PathPlan { p.Lift = 100.5; return p }, "plan.lift"},
		{"a time axis not finite", planar, func(p PathPlan) PathPlan { p.Lift = math.NaN(); return p }, "plan.lift"},
		{"a time axis in space", spatial, func(p PathPlan) PathPlan { return p }, "plan.lift"},
		{"no tolerance", planar, func(p PathPlan) PathPlan { p.Tolerance = 0; return p }, "plan.tolerance"},
		{"a coarse tolerance", planar, func(p PathPlan) PathPlan { p.Tolerance = 0.2; return p }, "plan.tolerance"},
		{"a tolerance not finite", planar, func(p PathPlan) PathPlan { p.Tolerance = math.NaN(); return p }, "plan.tolerance"},
		{"no such body", planar, func(p PathPlan) PathPlan { p.Bodies = []int{3}; return p }, "plan.bodies"},
		{"a body twice", planar, func(p PathPlan) PathPlan { p.Bodies = []int{1, 1}; return p }, "plan.bodies"},
	} {
		_, err := tc.h.Paths(20000, tc.plan(ok))
		if got := fieldOf(err); got != tc.field {
			t.Errorf("%s: %v (field %q), want %q", tc.name, err, got, tc.field)
		}
	}
	// The limits themselves are admitted.
	for _, p := range []PathPlan{
		{Start: 0, End: 10, Lift: 100, Tolerance: 0.1},
		{Start: 9.999, End: 10, Lift: 1e-9, Tolerance: 1e-9},
	} {
		if _, err := planar.Paths(20000, p); err != nil {
			t.Errorf("%+v refused: %v", p, err)
		}
	}
	if _, err := spatial.Paths(20000, PathPlan{Start: 0, End: 10, Tolerance: 1e-4, Bodies: []int{2}}); err != nil {
		t.Errorf("a spatial plan refused: %v", err)
	}
}

// The tolerance is a fraction of the kept bodies' largest extent, and
// each kept point set has exactly that extent: simplification keeps every
// body's extremes, so the solid's scale is the one the paths were built
// for. Bodies left out are still returned, sampled to the same tolerance.
func TestPathToleranceFollowsTheKeptBodies(t *testing.T) {
	c := spatialCaseNamed("inclined-triple")
	h, _ := SpatialRequest{Bodies: c.Bodies, Duration: 20, Samples: 20000}.Integrate()
	extent := func(p *HistoryPaths, kept []int) float64 {
		lo := [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}
		hi := [3]float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
		for _, i := range kept {
			for _, v := range p.Bodies[i].Points {
				for k := range 3 {
					lo[k], hi[k] = math.Min(lo[k], v[k]), math.Max(hi[k], v[k])
				}
			}
		}
		return math.Max(hi[0]-lo[0], math.Max(hi[1]-lo[1], hi[2]-lo[2]))
	}
	all, err := h.Paths(20000, PathPlan{Start: 0, End: 20, Tolerance: 1e-4})
	if err != nil {
		t.Fatal(err)
	}
	one, err := h.Paths(20000, PathPlan{Start: 0, End: 20, Tolerance: 1e-4, Bodies: []int{0}})
	if err != nil {
		t.Fatal(err)
	}
	if all.Extent != extent(all, []int{0, 1, 2}) || one.Extent != extent(one, []int{0}) {
		t.Fatalf("extents %v and %v, the kept points span %v and %v", all.Extent, one.Extent, extent(all, []int{0, 1, 2}), extent(one, []int{0}))
	}
	if !(one.Extent < all.Extent) {
		t.Fatalf("body 1 alone spans %v, all three %v", one.Extent, all.Extent)
	}
	for _, p := range []*HistoryPaths{all, one} {
		if len(p.Bodies) != 3 {
			t.Fatalf("%d bodies returned", len(p.Bodies))
		}
		for _, b := range p.Bodies {
			if b.Error > p.Tolerance {
				t.Fatalf("body %d declares %v over the tolerance %v", b.Body, b.Error, p.Tolerance)
			}
		}
	}
	if !one.Bodies[0].Kept || one.Bodies[1].Kept || one.Bodies[2].Kept {
		t.Fatalf("kept %v %v %v", one.Bodies[0].Kept, one.Bodies[1].Kept, one.Bodies[2].Kept)
	}
}

// Near Burrau's close approaches a chord between samples cuts far inside
// the path, so points are added there from the dense solution; the paths
// still stay within the tolerance of every evaluated state, and between
// samples the dense solution, checked independently at many times, stays
// close to the polyline.
func TestPathsFollowCloseApproaches(t *testing.T) {
	c := caseNamed("pythagorean")
	q := Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}
	h, _ := q.Integrate()
	plan := PathPlan{Start: 0, End: 23, Lift: 0.5, Tolerance: 1e-4}
	p, err := h.Paths(q.Samples, plan)
	if err != nil {
		t.Fatal(err)
	}
	if p.Added == 0 {
		t.Fatal("no points were added between samples")
	}
	for _, b := range p.Bodies {
		if b.Error > p.Tolerance {
			t.Fatalf("body %d declares %v over %v", b.Body, b.Error, p.Tolerance)
		}
		worst := 0.0
		for k := 0; k <= 40000; k++ {
			s := plan.End * float64(k) / 40000
			y, _ := h.State(s)
			worst = math.Max(worst, toPolyline(at(2, y, b.Body, s, plan.Lift), b.Points))
		}
		// Sampled evidence: an independent, denser sampling of the dense
		// solution stays within twice the declared error.
		if worst > 2*b.Error {
			t.Fatalf("body %d is %v from the dense solution, declaring %v", b.Body, worst, b.Error)
		}
	}
}

// The dense evaluations are bounded, and a plan that would pass the bound
// is refused on its tolerance.
func TestPathEvaluationsAreBounded(t *testing.T) {
	c := caseNamed("pythagorean")
	h, _ := Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}.Integrate()
	plan := PathPlan{Start: 0, End: 23, Lift: 0.5, Tolerance: 1e-4}
	p, err := h.Paths(20000, plan)
	if err != nil {
		t.Fatal(err)
	}
	if p.Evaluations <= 0 || p.Evaluations > maxPathEvaluations {
		t.Fatalf("%d evaluations", p.Evaluations)
	}
	defer func(n int) { maxPathEvaluations = n }(maxPathEvaluations)
	maxPathEvaluations = p.Evaluations - 1
	if _, err := h.Paths(20000, plan); fieldOf(err) != "plan.tolerance" {
		t.Fatalf("past the bound: %v", err)
	}
}

// A request's paths are its history's.
func TestRequestPathsIntegrateTheirHistory(t *testing.T) {
	q := figureEight(5, 20000)
	plan := PathPlan{Start: 0, End: 5, Lift: 1, Tolerance: 1e-4}
	p, err := q.Paths(plan)
	if err != nil {
		t.Fatal(err)
	}
	h, _ := q.Integrate()
	want, _ := h.Paths(q.Samples, plan)
	if len(p.Bodies[0].Points) != len(want.Bodies[0].Points) || p.Bodies[0].Points[3] != want.Bodies[0].Points[3] {
		t.Fatal("a request's paths differ from its history's")
	}
	bad := q
	bad.Duration = 0
	if _, err := bad.Paths(plan); fieldOf(err) != "duration" {
		t.Fatalf("an invalid request: %v", err)
	}
	c := spatialCaseNamed("twisted-eight")
	sq := SpatialRequest{Bodies: c.Bodies, Duration: 5, Samples: 20000}
	if _, err := sq.Paths(PathPlan{Start: 0, End: 5, Tolerance: 1e-4}); err != nil {
		t.Fatal(err)
	}
}
