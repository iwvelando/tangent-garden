package engine

import (
	"math"
	"testing"
)

func fieldCurve(x, y string, seeds []Seed, escape, lo, hi float64) Curve {
	return Curve{Format: "field", Field: VectorField{X: x, Y: y, Seeds: seeds, Escape: escape}, Min: lo, Max: hi}
}

func runFlow(t *testing.T, c Curve, from, to float64) *FlowRun {
	t.Helper()
	r, err := RunFlow(c, from, to)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// follow compares a line with its closed form, its speed and the distance it has
// run from its first moment, over the whole of it.
func follow(t *testing.T, l *FlowLine, exact func(t float64) Vec, speed, run func(t float64) float64, tol float64) {
	t.Helper()
	for k := range 41 {
		at := l.From + (l.To-l.From)*float64(k)/40
		if k == 40 {
			at = l.To // which the sum can round past
		}
		p, v, ok := l.At(at)
		if !ok {
			t.Fatalf("no place at t = %g in %g–%g", at, l.From, l.To)
		}
		if d := p.Sub(exact(at)).Norm(); d > tol {
			t.Errorf("at t = %g: %v, want %v", at, p, exact(at))
		}
		if d := math.Abs(v.Norm() - speed(at)); d > tol*10 {
			t.Errorf("at t = %g: speed %g, want %g", at, v.Norm(), speed(at))
		}
		if d := math.Abs(l.Run(l.From, at) - run(at) + run(l.From)); d > tol*10 {
			t.Errorf("at t = %g it has run %g, want %g", at, l.Run(l.From, at), run(at)-run(l.From))
		}
	}
	if _, _, ok := l.At(l.To + 1e-6); ok {
		t.Error("a place after its end")
	}
	if _, _, ok := l.At(l.From - 1e-6); ok {
		t.Error("a place before its start")
	}
}

// Circles of three radii, one turn a 2π of time whatever the radius, followed back
// from their seeds and on.
func TestFlowRunBothWays(t *testing.T) {
	const w = 1.7
	seeds := []Seed{{1, 0}, {0, 2}, {-.5, 0}}
	r := runFlow(t, fieldCurve("-1.7*y", "1.7*x", seeds, 10, .5, 4), -3, 2.5)
	if r.Seed != .5 || r.From != -3 || r.To != 2.5 || r.Timed {
		t.Fatalf("%+v", r)
	}
	for i, l := range r.Lines {
		s := seeds[i]
		rad, a := math.Hypot(s.X, s.Y), math.Atan2(s.Y, s.X)
		if l.None != "" || l.From != -3 || l.To != 2.5 || l.Back != FlowReached || l.Ahead != FlowReached {
			t.Fatalf("line %d: %+v", i, l)
		}
		follow(t, l, func(t float64) Vec {
			return Vec{rad * math.Cos(a+w*(t-.5)), rad * math.Sin(a+w*(t-.5))}
		}, func(float64) float64 { return rad * w }, func(t float64) float64 { return rad * w * t }, 1e-8)
		fast, slow := l.Extremes(l.From, l.To)
		if math.Abs(fast.Speed-rad*w) > 1e-8 || math.Abs(slow.Speed-rad*w) > 1e-8 {
			t.Errorf("line %d runs at %+v to %+v", i, slow, fast)
		}
	}
}

// A field that changes with t is read at its own times, before the seed as after.
func TestFlowRunTimed(t *testing.T) {
	r := runFlow(t, fieldCurve("cos(t)", "0.5*t", []Seed{{.2, -.1}}, 50, 1, 3), -2, 5)
	if !r.Timed {
		t.Error("the field reads t")
	}
	l := r.Lines[0]
	follow(t, l, func(t float64) Vec {
		return Vec{.2 + math.Sin(t) - math.Sin(1), -.1 + (t*t-1)/4}
	}, func(t float64) float64 { return math.Hypot(math.Cos(t), t/2) }, func(t float64) float64 {
		sum := 0.0 // a fine midpoint rule, apart from the engine's
		const n = 20000
		for k := range n {
			u := -2 + (t+2)*(float64(k)+.5)/n
			sum += math.Hypot(math.Cos(u), u/2)
		}
		return sum * (t + 2) / n
	}, 1e-7)
	// Its least speed is where t² + 4cos²t is least.
	_, slow := l.Extremes(l.From, l.To)
	best := math.Inf(1)
	for u := -2.0; u <= 5; u += 1e-6 {
		best = math.Min(best, math.Hypot(math.Cos(u), u/2))
	}
	if math.Abs(slow.Speed-best) > 1e-9 {
		t.Errorf("the slowest is %g at t = %g, want %g", slow.Speed, slow.T, best)
	}
}

// Each way ends for its own reason, at its own time.
func TestFlowRunEnds(t *testing.T) {
	// e^t from (1, 0): the origin takes forever backward, the circle of radius e
	// one unit forward.
	r := runFlow(t, fieldCurve("x", "y", []Seed{{1, 0}}, math.E, 0, 3), -4, 3)
	l := r.Lines[0]
	if l.Back != FlowReached || l.From != -4 || l.Ahead != "escape" || math.Abs(l.To-1) > 1e-9 {
		t.Errorf("growth: %+v", l)
	}
	follow(t, l, func(t float64) Vec { return Vec{math.Exp(t), 0} }, math.Exp, math.Exp, 1e-8)
	// The same field run the other way escapes backward.
	l = runFlow(t, fieldCurve("-x", "-y", []Seed{{1, 0}}, math.E, 0, 3), -4, 3).Lines[0]
	if l.Back != "escape" || math.Abs(l.From+1) > 1e-9 || l.Ahead != FlowReached || l.To != 3 {
		t.Errorf("decay: %+v", l)
	}
	// x = √(1 − 2t) meets its pole at t = ½, and x = √(1 + 2t) had it at −½.
	l = runFlow(t, fieldCurve("-1/x", "0", []Seed{{1, 0}}, 10, 0, 1), -1, 1).Lines[0]
	if l.Ahead != "singular" || math.Abs(l.To-.5) > 1e-6 || l.From != -1 {
		t.Errorf("a pole ahead: %+v", l)
	}
	l = runFlow(t, fieldCurve("1/x", "0", []Seed{{1, 0}}, 10, 0, 1), -1, 1).Lines[0]
	if l.Back != "singular" || math.Abs(l.From+.5) > 1e-6 || l.To != 1 {
		t.Errorf("a pole behind: %+v", l)
	}
	saved := maxFieldSteps
	defer func() { maxFieldSteps = saved }()
	maxFieldSteps = 40
	l = runFlow(t, fieldCurve(spinX, spinY, []Seed{{1, 0}}, 10, 0, 50), -50, 50).Lines[0]
	if l.Back != "exhausted" || l.Ahead != "exhausted" || !(l.From > -50 && l.From < 0 && l.To > 0 && l.To < 50) {
		t.Errorf("out of steps: %+v", l)
	}
}

// A line that lasts reaches the end asked for exactly, though −3.9 + (0.7 − (−3.9)) falls
// a rounding short of 0.7, and 0.3 − (0.3 − (−0.1)) misses −0.1.
func TestFlowRunReachesItsEnds(t *testing.T) {
	for _, c := range [][4]float64{{-3.9, .7, -3.9, .7}, {3.7, 12.6, 3.6, 12.6}, {4.4, 9, 4.4, 20.8}, {-4.8, 7.1, -4.8, 7.1}, {.3, 1, -.1, .7}, {.1, 2, .1, .7}} {
		l := runFlow(t, fieldCurve("1", "0", []Seed{{0, 0}}, 100, c[0], c[1]), c[2], c[3]).Lines[0]
		if l.Back != FlowReached || l.Ahead != FlowReached || l.From != c[2] || l.To != c[3] {
			t.Errorf("%v: %+v", c, l)
		}
		for _, at := range c[2:] {
			if p, _, ok := l.At(at); !ok || math.Abs(p.X-(at-c[0])) > 1e-9 {
				t.Errorf("%v: at t = %g it is at %v, %v", c, at, p, ok)
			}
		}
	}
}

// A seed with nothing to follow says why, and stops no other.
func TestFlowRunNoLine(t *testing.T) {
	r := runFlow(t, fieldCurve("1/x", "1", []Seed{{0, 0}, {5, 0}, {1, 0}}, 3, 0, 1), 0, 1)
	for i, want := range []string{FlowUndefined, FlowOutside, ""} {
		if l := r.Lines[i]; l.None != want {
			t.Errorf("seed %d: %+v, want %q", i, l, want)
		}
	}
	// One that has left before the interval starts, and one still to come.
	c := fieldCurve("1", "0", []Seed{{0, 0}, {-2.5, 0}}, 3, 0, 10)
	if r = runFlow(t, c, 4, 6); r.Lines[0].None != FlowGone || r.Lines[1].None != "" || r.Lines[1].From != 4 || r.Lines[1].Back != FlowReached {
		t.Errorf("after the escape: %+v %+v", r.Lines[0], r.Lines[1])
	}
	if r = runFlow(t, c, -4, -2); r.Lines[0].None != "" || r.Lines[0].To != -2 || r.Lines[1].None != FlowGone {
		t.Errorf("before the seeds: %+v %+v", r.Lines[0], r.Lines[1])
	}
	// A seed at rest is a line of no length.
	l := runFlow(t, fieldCurve("-y", "x", []Seed{{0, 0}}, 3, 0, 1), -1, 1).Lines[0]
	if l.None != "" || l.Run(-1, 1) != 0 || l.From != -1 || l.To != 1 {
		t.Errorf("at rest: %+v", l)
	}
}

// Read forward it is the notebook's own trajectory, sample for sample, whatever
// part of it is asked for.
func TestFlowRunIsTheStudys(t *testing.T) {
	q := fieldRequest("y", "(1-x^2)*y-x", []Seed{{.1, 0}, {3, 3}}, 10, 0, 30)
	q.Samples = 301
	res := flow(t, q)
	for _, c := range [][2]float64{{0, 30}, {-2, 17}, {0, 5}, {3, 30}} {
		r := runFlow(t, q.Curve, c[0], c[1])
		for i, path := range res.Paths {
			for j, p := range path {
				at := float64(j) / 10
				if at < c[0] || at > c[1] {
					continue
				}
				if got, _, ok := r.Lines[i].At(at); !ok || p == nil || got.Sub(*p).Norm() > 1e-13 {
					t.Fatalf("%v, seed %d at t = %g: %v, the study's %v", c, i, at, got, p)
				}
			}
		}
	}
}

// The looser solution says how far the first is off.
func TestFlowRunApart(t *testing.T) {
	l := runFlow(t, fieldCurve(spinX, spinY, []Seed{{1.2, -.3}}, 10, 0, 20), -20, 20).Lines[0]
	for _, at := range []float64{-20, -7, 0, 7, 20} {
		p, _, _ := l.At(at)
		off, apart := p.Sub(spinAt(Seed{1.2, -.3}, at)).Norm(), l.Apart(at)
		if off > apart+1e-9 || apart > 1e-4 {
			t.Errorf("at t = %g it is %g off, and %g from the looser one", at, off, apart)
		}
	}
	if l.Apart(20) == 0 {
		t.Error("the two solutions are the same one")
	}
}

func TestFlowRunRefusals(t *testing.T) {
	ok := []Seed{{1, 0}}
	for field, c := range map[string]Curve{
		"format":       {Format: "parametric", X: "t", Y: "t", Max: 1},
		"max":          fieldCurve("x", "y", ok, 1, 1, 0),
		"field.x":      fieldCurve("x+", "y", ok, 1, 0, 1),
		"field.y":      fieldCurve("x", "z", ok, 1, 0, 1),
		"field.escape": fieldCurve("x", "y", ok, 0, 0, 1),
	} {
		_, err := RunFlow(c, 0, 1)
		if fe, ok := err.(*FieldError); !ok || fe.Field != field {
			t.Errorf("%s: %v", field, err)
		}
	}
	for _, c := range [][2]float64{{1, 1}, {2, 1}, {math.NaN(), 1}, {0, math.Inf(1)}} {
		if _, err := RunFlow(fieldCurve("x", "y", ok, 1, 0, 1), c[0], c[1]); err == nil {
			t.Errorf("%v: not refused", c)
		}
	}
}
