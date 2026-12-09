package threebody

import (
	"fmt"
	"math"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine3"
)

// follow advances a following to its end, in slices of n steps.
func follow(t *testing.T, f *Following, n int) {
	t.Helper()
	last := 0.0
	for !f.Advance(n) {
		p := f.Progress()
		if p.Fraction < last || p.Fraction > 1 {
			t.Fatalf("progress went from %g to %g", last, p.Fraction)
		}
		last = p.Fraction
	}
	if p := f.Progress(); p.Fraction != 1 {
		t.Fatalf("ended at progress %g", p.Fraction)
	}
}

// An integration taken in slices is the integration, bit for bit.
func TestIntegrationInSlices(t *testing.T) {
	for _, c := range Corpus() {
		q := Request{Bodies: c.Bodies, Duration: 40, Samples: 2}
		want, err := q.Integrate()
		if err != nil {
			t.Fatal(err)
		}
		r := begin(newSystem(q.masses()), 0, q.initial(), q.Duration, DefaultSettings(), nil)
		for !r.advance(137) {
		}
		h := r.h
		if h.Terminal != want.Terminal || h.Attempts != want.Attempts || h.End != want.End || len(h.ys) != len(want.ys) {
			t.Fatalf("%s: %+v after %d, want %+v after %d", c.Name, h.Terminal, h.Attempts, want.Terminal, want.Attempts)
		}
		for k := range h.ys {
			for j := range h.ys[k] {
				if h.ts[k] != want.ts[k] || h.ys[k][j] != want.ys[k][j] {
					t.Fatalf("%s: step %d differs", c.Name, k)
				}
			}
		}
	}
}

// Up to 100 a history is sampled; past it, its steps are kept. Either way
// the history is the same one.
func TestLongHistoriesContinueTheShortOnes(t *testing.T) {
	short, err := figureEight(100, 20000).Prepare()
	if err != nil || short.Kept != nil || len(short.Times) != 20000 {
		t.Fatalf("100: %d times, kept %d, %v", len(short.Times), len(short.Kept), err)
	}
	long, err := figureEight(100.5, 20000).Prepare()
	if err != nil || len(long.Kept) == 0 || len(long.Times) != 0 || len(long.Paths) != 0 || long.Final.Time != 100.5 {
		t.Fatalf("100.5: %d times, kept %d, %v", len(long.Times), len(long.Kept), err)
	}
	if len(long.Kept) != 13*long.Available {
		t.Errorf("%d numbers for %d kept steps", len(long.Kept), long.Available)
	}
	h, _ := figureEight(100, 2).Integrate()
	for k := 0; long.Kept[13*k] < 100; k++ {
		at := long.Kept[13*k]
		y, _ := h.State(at)
		if d := maxDiff(y, long.Kept[13*k+1:13*k+13], 0, 12); d != 0 {
			t.Fatalf("the step kept at %g is %g from the history", at, d)
		}
	}
	c := spatialCaseNamed("inclined-triple")
	s, err := SpatialRequest{Bodies: c.Bodies, Duration: 120, Samples: 20000}.Prepare()
	if err != nil || len(s.Kept) != 19*s.Available || s.Available < 100 || s.Final.Time != 120 {
		t.Fatalf("space: kept %d for %d, %v", len(s.Kept), s.Available, err)
	}
}

// Between two kept steps the cubic through them stays within the tolerance
// of the history, also off the steps it was checked at, and a close pair's
// tolerance is a fraction of its separation.
func TestKeptStepsFollowTheHistory(t *testing.T) {
	for _, name := range []string{"figure-eight", "hierarchical", "pythagorean", "broken-triangle", "head-on"} {
		q := Request{Bodies: caseNamed(name).Bodies, Duration: 60, Samples: 2}
		l := newKeeping(2, q.masses(), q.initial(), q.Duration, maxRetained)
		for !l.advance(5000) {
		}
		h, _ := q.Integrate()
		if len(l.nodes)*3 > len(h.ts) {
			t.Errorf("%s: kept %d of %d steps", name, len(l.nodes), len(h.ts))
		}
		last := l.nodes[len(l.nodes)-1]
		if last.t != h.End || l.r.h.Terminal != h.Terminal {
			t.Fatalf("%s: ends %+v at %v, want %+v at %v", name, l.r.h.Terminal, last.t, h.Terminal, h.End)
		}
		s := newSystem(q.masses())
		worst, k := 0.0, 0
		for j := 1; j < len(h.ts); j++ {
			at := (h.ts[j-1] + h.ts[j]) / 2
			for l.nodes[k+1].t < at {
				k++
			}
			y, _ := h.State(at)
			near, _ := s.closest(y)
			worst = math.Max(worst, cubicMiss(6, l.nodes[k], l.nodes[k+1], at, y)/math.Min(1e-5, 1e-4*near))
		}
		if worst > 1.5 {
			t.Errorf("%s: the cubics stray %.2f tolerances", name, worst)
		}
	}
}

// A long history that fills the memory allowed says so, at the same moment
// however it is sliced.
func TestMemoryEndsALongHistory(t *testing.T) {
	q := figureEight(200, 2)
	budget := 112 * 300
	var ends []float64
	for _, n := range []int{1, 777, math.MaxInt} {
		l := newKeeping(2, q.masses(), q.initial(), q.Duration, budget)
		for !l.advance(n) {
		}
		last := l.nodes[len(l.nodes)-1]
		if w := (Terminal{Reason: "memory", Check: "kept steps", Time: last.t}); l.r.h.Terminal != w || l.r.h.End != last.t {
			t.Fatalf("slices of %d: %+v at %g", n, l.r.h.Terminal, l.r.h.End)
		}
		if b := l.bytes(); b > budget || b < budget-112 {
			t.Fatalf("slices of %d: %d bytes of %d", n, b, budget)
		}
		ends = append(ends, last.t)
	}
	if ends[0] != ends[1] || ends[1] != ends[2] || ends[0] < 20 || ends[0] > 199 {
		t.Errorf("ends at %v", ends)
	}
}

// A close approach is resolved as finely late in a long history as in a
// short one: the step floor stops growing with the duration at 100.
func TestStepFloorStopsGrowing(t *testing.T) {
	q := figureEight(10000, 2)
	for _, c := range []struct{ duration, floor float64 }{{10, 1e-11}, {100, 1e-10}, {10000, 1e-10}} {
		r := begin(newSystem(q.masses()), 0, q.initial(), c.duration, DefaultSettings(), nil)
		near(t, fmt.Sprintf("floor at %g", c.duration), r.floor, c.floor, 1e-24)
	}
}

// The step budget is 200,000 to 100 time units and 20 million past it.
func TestStepBudgetByDuration(t *testing.T) {
	// A pair 0.0025 apart spends 200,000 steps within 100 units.
	v := math.Sqrt(0.9 / 0.0025)
	bodies := []Body{
		{Mass: 0.45, Position: engine.Vec{X: -0.00125}, Velocity: engine.Vec{Y: -v / 2}},
		{Mass: 0.45, Position: engine.Vec{X: 0.00125}, Velocity: engine.Vec{Y: v / 2}},
		{Mass: 0.1, Position: engine.Vec{Y: 8}},
	}
	p, err := Request{Bodies: bodies, Duration: 100, Samples: 2}.Prepare()
	if err != nil || p.Terminal.Reason != "exhausted" || p.Attempts != 200000 {
		t.Fatalf("100: %+v after %d, %v", p.Terminal, p.Attempts, err)
	}
	f, err := Request{Bodies: bodies, Duration: 101, Samples: 2}.Follow()
	if err != nil {
		t.Fatal(err)
	}
	if f.Advance(300000) || f.Progress().Attempts != 300000 {
		t.Fatalf("101: stopped after %d", f.Progress().Attempts)
	}
	if got := longSettings().MaxAttempts; got != 20_000_000 {
		t.Errorf("a long history attempts %d steps", got)
	}
}

// The diagnostics a long history carries agree with the sampled ones.
func TestLongDiagnostics(t *testing.T) {
	c := spatialCaseNamed("inclined-triple")
	a, err := SpatialRequest{Bodies: c.Bodies, Duration: 100, Samples: 20000}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	f, _ := SpatialRequest{Bodies: c.Bodies, Duration: 100, Samples: 20000}.follow(maxRetained)
	follow(t, f, 1000)
	b := f.Result().(*SpatialPrepared)
	da, db := a.Diagnostics, b.Diagnostics
	if a.Accepted != b.Accepted || a.Attempts != b.Attempts || a.Terminal != b.Terminal || da.Closest != db.Closest || da.ClosestTime != db.ClosestTime || da.Energy != db.Energy {
		t.Errorf("sampled %+v, kept %+v", da, db)
	}
	for _, x := range [][3]float64{
		// The plane fitted to the kept steps differs a little.
		{da.Thickness, db.Thickness, 5e-3},
		{da.EnergyError, db.EnergyError, 1e-11},
		{da.AngularError, db.AngularError, 1e-12},
		{da.CenterError, db.CenterError, 1e-12},
		{da.Plane.Normal.X, db.Plane.Normal.X, 1e-2},
		{da.Plane.Normal.Y, db.Plane.Normal.Y, 1e-2},
		{da.Plane.Normal.Z, db.Plane.Normal.Z, 1e-2},
	} {
		near(t, "diagnostic", x[1], x[0], x[2])
	}
	// Burrau's close passes keep far more steps than the calm between them,
	// so the plane follows time and not their count.
	burrau := SpatialRequest{Bodies: spatialCaseNamed("spatial-pythagorean").Bodies, Duration: 20, Samples: 20000}
	p, _ := burrau.Prepare()
	g, _ := burrau.follow(maxRetained)
	k := g.wait().(*SpatialPrepared)
	n, m := p.Diagnostics.Plane.Normal, k.Diagnostics.Plane.Normal
	if c := math.Abs(n.X*m.X + n.Y*m.Y + n.Z*m.Z); c < 0.99999 {
		t.Errorf("sampled normal %v, kept %v (cosine %.7f)", n, m, c)
	}
	if db.StepError <= 0 || db.StepError > 1 {
		t.Errorf("step error %g", db.StepError)
	}
	if db.AngularMomentum != da.AngularMomentum || db.RetainedBytes != 160*b.Available {
		t.Errorf("angular momentum %v, %d bytes for %d", db.AngularMomentum, db.RetainedBytes, b.Available)
	}
	if b.Final.Time != 100 || b.Final.Positions[2] != a.Final.Positions[2] {
		t.Errorf("final %+v, want %+v", b.Final, a.Final)
	}
}

// A long twin is compared at both histories' kept times, so the separation
// is the integration's and far below the cubics' tolerance.
func TestLongComparisonIsTheIntegrations(t *testing.T) {
	q := PairRequest{Request: figureEight(150, 2000), Twin: Twin{Body: 0, Kind: "velocity", Axis: "x", Size: 1e-9, Conserve: true}}
	f, err := q.Follow()
	if err != nil {
		t.Fatal(err)
	}
	follow(t, f, 1000)
	p := f.Result().(*Pair)
	c := p.Comparison
	if c.End != 150 || c.Common != p.Reference.Available || c.Common != p.Twin.Available || len(c.Separation) != c.Common || !(c.Largest > 1e-9 && c.Largest < 1e-6) {
		t.Fatalf("common %d to %v, largest %g", c.Common, c.End, c.Largest)
	}
	a, _ := Request{Bodies: q.Request.Bodies, Duration: 150, Samples: 2}.integrate(longSettings())
	b, _ := Request{Bodies: p.Bodies, Duration: 150, Samples: 2}.integrate(longSettings())
	for k := 0; k < c.Common; k++ {
		at := p.Reference.Kept[13*k]
		if at != p.Twin.Kept[13*k] {
			t.Fatalf("step %d at %g and %g", k, at, p.Twin.Kept[13*k])
		}
		ya, _ := a.State(at)
		yb, _ := b.State(at)
		sep := 0.0
		for i := 0; i < 3; i++ {
			sep = math.Max(sep, math.Hypot(yb[2*i]-ya[2*i], yb[2*i+1]-ya[2*i+1]))
		}
		near(t, "separation", c.Separation[k], sep, 1e-14)
	}
	// Prepared at once, the same.
	whole, err := q.Prepare()
	if err != nil || whole.Comparison.Largest != c.Largest || whole.Comparison.Common != c.Common {
		t.Errorf("prepared %+v, %v", whole.Comparison.Largest, err)
	}
}

// A comparison ends with the earlier history, and neither runs past its
// own end at the other's times.
func TestLongComparisonEndsWithTheEarlierHistory(t *testing.T) {
	// The twin of the turning figure-eight collides near t = 364.
	bodies := Twin{Body: 0, Kind: "velocity", Axis: "x", Size: .02, Conserve: true}.Apply(caseNamed("figure-eight").Bodies)
	q := PairRequest{Request: Request{Bodies: bodies, Duration: 450, Samples: 2}, Twin: Twin{Body: 0, Kind: "velocity", Axis: "x", Size: .01, Conserve: true}}
	p, err := q.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	if p.Reference.Terminal.Reason != "end" || p.Twin.Terminal.Reason != "encounter" {
		t.Fatalf("terminals %+v and %+v", p.Reference.Terminal, p.Twin.Terminal)
	}
	c := p.Comparison
	if c.End != p.Twin.Final.Time || c.Common != p.Twin.Available || p.Reference.Available <= c.Common {
		t.Errorf("compared %d steps to %g; the twin has %d to %g", c.Common, c.End, p.Twin.Available, p.Twin.Final.Time)
	}
	// Both histories together fit the memory allowed: each stops at its
	// share, where the comparison would no longer fit, and says so.
	f, err := q.follow(112 * 1000)
	if err != nil {
		t.Fatal(err)
	}
	follow(t, f, 500)
	p = f.Result().(*Pair)
	if p.Reference.Terminal.Reason != "memory" || p.Twin.Terminal.Reason != "memory" {
		t.Fatalf("terminals %+v and %+v", p.Reference.Terminal, p.Twin.Terminal)
	}
	for _, h := range []*Prepared{p.Reference, p.Twin} {
		if last := h.Kept[13*(h.Available-1)]; last != h.Terminal.Time || h.Final.Time != last {
			t.Errorf("runs to %g, past its end at %g", last, h.Terminal.Time)
		}
	}
	if b := p.Comparison.RetainedBytes; b > 112*1000 || b < 112*500 {
		t.Errorf("%d bytes retained of %d", b, 112*1000)
	}
}

// A long print is cut from the history itself, however late.
func TestLongPaths(t *testing.T) {
	q := figureEight(400, 2000)
	plan := PathPlan{Start: 380, End: 391, Lift: .4, Tolerance: 1e-3}
	p, err := q.Paths(plan)
	if err != nil {
		t.Fatal(err)
	}
	set := longSettings()
	h := integrate(newSystem(q.masses()), 0, q.initial(), q.Duration, set)
	for _, b := range p.Bodies {
		if b.Times[0] != 380 || b.Times[len(b.Times)-1] != 391 {
			t.Fatalf("body %d runs %g to %g", b.Body, b.Times[0], b.Times[len(b.Times)-1])
		}
		for k, at := range b.Times {
			y, _ := h.State(at)
			if d := math.Hypot(b.Points[k][0]-y[2*b.Body], b.Points[k][1]-y[2*b.Body+1]); d != 0 {
				t.Fatalf("body %d at %v is %g off", b.Body, at, d)
			}
		}
		// Every moment stays within the tolerance of the polyline.
		for j := 0; j < 500; j++ {
			at := 380 + 11*float64(j)/499
			y, _ := h.State(at)
			r := [3]float64{y[2*b.Body], y[2*b.Body+1], .4 * at}
			best := math.Inf(1)
			for k := 1; k < len(b.Points); k++ {
				best = math.Min(best, segmentDistance(r, b.Points[k-1], b.Points[k]))
			}
			if best > 1.05*p.Tolerance {
				t.Fatalf("body %d at %g is %g from its path, tolerance %g", b.Body, at, best, p.Tolerance)
			}
		}
	}
	// Its states start from the kept steps the interval crosses.
	if p.Samples < 20 || p.Samples > 200 {
		t.Errorf("%d kept steps", p.Samples)
	}
	// The history goes on past the interval, so nothing is known of its end.
	if p.Final || p.Terminal.Reason != "" {
		t.Errorf("an interval inside the history reports its end: %+v", p.Terminal)
	}
	// At its end, it is.
	plan.Start, plan.End = 395, 400
	if p, err = q.Paths(plan); err != nil || !p.Final || p.Terminal.Reason != "end" {
		t.Errorf("at the end: final %v, %+v, %v", p.Final, p.Terminal, err)
	}
	plan.End = 400.5
	if _, err = q.Paths(plan); fieldOf(err) != "plan.end" {
		t.Errorf("past the end: %v", err)
	}
	c := spatialCaseNamed("twisted-eight")
	s := SpatialRequest{Bodies: c.Bodies, Duration: 150, Samples: 20000}
	if sp, err := s.Paths(PathPlan{Start: 120, End: 131, Tolerance: 1e-4}); err != nil || len(sp.Bodies) != 3 {
		t.Errorf("space: %v", err)
	}
	// A plan no history could satisfy is refused without integrating one.
	if _, err = figureEight(10000, 2).Paths(PathPlan{Start: 5, End: 4, Lift: 1, Tolerance: 1e-3}); fieldOf(err) != "plan.end" {
		t.Errorf("a backward interval: %v", err)
	}
	// An interval whose steps do not fit the memory allowed is refused.
	plan.Start, plan.End = 380, 391
	if _, err = q.paths(plan, 112*1000); err != nil {
		t.Errorf("a late interval that fits: %v", err)
	}
	if _, err = q.paths(PathPlan{Start: 0, End: 400, Lift: 1, Tolerance: 1e-3}, 112*1000); fieldOf(err) != "plan.end" {
		t.Errorf("past the memory: %v", err)
	}
}

// Every admission limit, by field: the value it admits and the nearest it
// refuses, in the plane and in space, sampled and long.
func TestAdmissionBoundaries(t *testing.T) {
	for _, duration := range []float64{10, 500} {
		base := func() []SpatialBody {
			return []SpatialBody{
				{Mass: 0.5, Position: engine3.Vec3{X: -1}, Velocity: engine3.Vec3{Y: -.4}},
				{Mass: 0.3, Position: engine3.Vec3{X: 1}, Velocity: engine3.Vec3{Y: .4}},
				{Mass: 0.2, Position: engine3.Vec3{Y: 5}},
			}
		}
		up := func(x float64) float64 { return x + math.Max(1e-9, x*1e-9) }
		for _, c := range []struct {
			field     string
			at        float64
			past      float64
			set       func(b []SpatialBody, x float64)
			spaceOnly bool
		}{
			{"bodies.2.mass", 1e-9, 9.9e-10, func(b []SpatialBody, x float64) { b[0].Mass, b[2].Mass = 0.7-x, x }, false},
			{"bodies.2.position.x", 100, up(100), func(b []SpatialBody, x float64) { b[2].Position.X = x }, false},
			{"bodies.2.position.y", -100, -up(100), func(b []SpatialBody, x float64) { b[2].Position.Y = x }, false},
			{"bodies.2.position.z", 100, up(100), func(b []SpatialBody, x float64) { b[2].Position.Z = x }, true},
			{"bodies.1.velocity", 100, up(100), func(b []SpatialBody, x float64) { b[1].Velocity = engine3.Vec3{X: .6 * x, Y: .8 * x} }, false},
			{"bodies.1.velocity", 100, up(100), func(b []SpatialBody, x float64) { b[1].Velocity = engine3.Vec3{X: .6 * x, Z: .8 * x} }, true},
			{"bodies.2.position", 0.001, 0.000999, func(b []SpatialBody, x float64) { b[1].Position = engine3.Vec3{}; b[2].Position = engine3.Vec3{X: x} }, false},
			{"bodies.2.position", 0.001, 0.000999, func(b []SpatialBody, x float64) { b[1].Position = engine3.Vec3{}; b[2].Position = engine3.Vec3{Z: x} }, true},
		} {
			for _, x := range []float64{c.at, c.past} {
				b := base()
				c.set(b, x)
				want := ""
				if x == c.past {
					want = c.field
				}
				if got := fieldOf(SpatialRequest{Bodies: b, Duration: duration, Samples: 20000}.Validate()); got != want {
					t.Errorf("space, %g: %s at %g refused under %q", duration, c.field, x, got)
				}
				if c.spaceOnly {
					continue
				}
				var plane []Body
				for _, s := range b {
					plane = append(plane, Body{s.Mass, engine.Vec{X: s.Position.X, Y: s.Position.Y}, engine.Vec{X: s.Velocity.X, Y: s.Velocity.Y}})
				}
				if got := fieldOf(Request{Bodies: plane, Duration: duration, Samples: 20000}.Validate()); got != want {
					t.Errorf("plane, %g: %s at %g refused under %q", duration, c.field, x, got)
				}
			}
		}
	}
	for _, c := range []struct {
		duration float64
		field    string
	}{{10000, ""}, {math.Nextafter(10000, 1e9), "duration"}, {0, "duration"}} {
		q := figureEight(c.duration, 2)
		if got := fieldOf(q.Validate()); got != c.field {
			t.Errorf("duration %v refused under %q", c.duration, got)
		}
		if got := fieldOf(SpatialRequest{Bodies: embed(q.Bodies), Duration: c.duration, Samples: 2}.Validate()); got != c.field {
			t.Errorf("duration %v in space refused under %q", c.duration, got)
		}
	}
	// A long history's twin is refused under its own field.
	q := PairRequest{Request: figureEight(500, 2), Twin: Twin{Body: 0, Kind: "position", Axis: "x", Size: 0.11}}
	if _, err := q.Follow(); fieldOf(err) != "twin.size" {
		t.Errorf("a long twin past 0.1: %v", err)
	}
	q.Request.Bodies = append([]Body{}, q.Request.Bodies...)
	q.Request.Bodies[0].Position.X, q.Twin.Size = -99.99, -0.05
	if _, err := q.Follow(); fieldOf(err) != "twin.size" {
		t.Errorf("a long twin out of range: %v", err)
	}
}
