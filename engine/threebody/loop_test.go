package threebody

import (
	"errors"
	"math"
	"strings"
	"testing"

	"tangentgarden/engine"
)

func eightRequest(periods float64) (Request, Case) {
	c := caseNamed("figure-eight")
	return Request{Bodies: c.Bodies, Duration: periods * c.Period, Samples: 2}, c
}

// The phases are the history's own states at t₀ + kT/N, by body, and the
// loop closes without repeating its first frame. The positions expected
// come from the independent Taylor integrator.
func TestLoopSamplesOnePeriodWithoutItsEnd(t *testing.T) {
	q, c := eightRequest(2)
	for _, start := range []float64{0, 0.37 * c.Period} {
		const n = 13
		l, err := q.Loop(LoopPlan{Start: start, Period: c.Period, Count: n})
		if err != nil {
			t.Fatal(err)
		}
		if !l.Eligible || l.Reason != "" {
			t.Fatalf("the figure-eight from %g is refused: %q", start, l.Reason)
		}
		if len(l.Frames) != n {
			t.Fatalf("%d frames, want %d", len(l.Frames), n)
		}
		// The published period is rounded; the orbit's own return is a little
		// later, and closes a hundred times better.
		if d := l.Period - c.Period; d < 5e-8 || d > 6.5e-8 || l.Asked < 2e-8 {
			t.Errorf("the period is %g past the published one, whose miss is %g", d, l.Asked)
		}
		times := []float64{0}
		for k := 0; k <= n; k++ {
			times = append(times, start+l.Period*float64(k)/n)
		}
		ref, _ := taylorRun(fromFloat, q.masses(), q.initial(), times, 1e-16, 24)
		for k, f := range l.Frames {
			if f.Time != times[k+1] {
				t.Fatalf("frame %d at %g, want %g", k, f.Time, times[k+1])
			}
			for i, p := range f.Positions {
				if d := math.Hypot(p.X-ref[k+1][2*i].Float(), p.Y-ref[k+1][2*i+1].Float()); d > 2e-9 {
					t.Errorf("frame %d body %d is %g from the reference", k, i+1, d)
				}
			}
		}
		// The state one step past the last frame is the first, so the strip
		// wraps; the last frame itself is a whole step short of it.
		for i := range 3 {
			a, b := l.Frames[0].Positions[i], ref[n+1][2*i:]
			if d := math.Hypot(a.X-b[0].Float(), a.Y-b[1].Float()); d > 2e-9 {
				t.Errorf("body %d misses the wrap by %g", i+1, d)
			}
			z := l.Frames[n-1].Positions[i]
			if d := math.Hypot(a.X-z.X, a.Y-z.Y); d < 0.1 {
				t.Errorf("body %d's last frame repeats the first (%g apart)", i+1, d)
			}
		}
		if l.Position > 2e-9 || l.Velocity > 2e-9 {
			t.Errorf("labeled closure %g, %g", l.Position, l.Velocity)
		}
	}
}

// After a third of a period the figure-eight's bodies have traded places:
// the picture returns, the bodies do not.
func TestLoopRefusesTradedPlaces(t *testing.T) {
	q, c := eightRequest(1)
	l, err := q.Loop(LoopPlan{Period: c.Period / 3, Count: 4})
	if err != nil {
		t.Fatal(err)
	}
	if l.Eligible || !strings.Contains(l.Reason, "traded places") {
		t.Fatalf("a third of a period: eligible %v, %q", l.Eligible, l.Reason)
	}
	// The moment reported is the trade's own.
	if d := l.Period - c.Period/3; math.Abs(d) > 1e-6 || math.Abs(l.Position-2) > 1e-6 {
		t.Errorf("traded %g past a third of the period, missing by %g", d, l.Position)
	}
	if l.Position < 1 || l.Unlabeled > 1e-8 {
		t.Errorf("labeled miss %g, unlabeled %g", l.Position, l.Unlabeled)
	}
	// Each body stands where another started: a cycle of all three.
	if l.Trade[0] == 0 || l.Trade[1] == 1 || l.Trade[2] == 2 || l.Trade[0] == l.Trade[1] {
		t.Errorf("trade %v", l.Trade)
	}
}

// A near return is not a loop, even searched for; nor is a history that
// stops first. The frames are withheld in each case.
func TestLoopRefusesNearReturnsAndInterruptions(t *testing.T) {
	q, c := eightRequest(1.5)
	for _, size := range []float64{1e-6, 1e-3, 0.02} {
		p := q
		p.Bodies = Twin{Body: 0, Kind: "velocity", Axis: "x", Size: size, Conserve: true}.Apply(q.Bodies)
		l, err := p.Loop(LoopPlan{Period: c.Period, Count: 12})
		if err != nil {
			t.Fatal(err)
		}
		if l.Eligible || len(l.Frames) != 0 || !strings.Contains(l.Reason, "does not return") {
			t.Errorf("nudged %g: eligible %v, %q", size, l.Eligible, l.Reason)
		}
		// The return found is nearer than the one asked for, and still misses
		// by some 12 times the nudge.
		if l.Position > l.Asked || l.Position < 10*size || l.Position > 14*size {
			t.Errorf("nudged %g: miss %g, %g at the period asked for", size, l.Position, l.Asked)
		}
	}
	short := q
	short.Duration = 0.9 * c.Period
	l, err := short.Loop(LoopPlan{Period: c.Period, Count: 12})
	if err != nil {
		t.Fatal(err)
	}
	if l.Eligible || len(l.Frames) != 0 || !strings.Contains(l.Reason, "ends at") {
		t.Errorf("a short history: eligible %v, %q", l.Eligible, l.Reason)
	}
	h := caseNamed("head-on")
	l, err = Request{Bodies: h.Bodies, Duration: h.Duration, Samples: 2}.Loop(LoopPlan{Period: 1, Count: 12})
	if err != nil {
		t.Fatal(err)
	}
	if l.Eligible || !strings.Contains(l.Reason, "encounter") {
		t.Errorf("a collision: eligible %v, %q", l.Eligible, l.Reason)
	}
}

// Bodies back where they were, moving the other way, have not returned:
// an equal triangle thrown outward falls back through its start.
func TestLoopNeedsVelocitiesToReturn(t *testing.T) {
	const v = 0.1
	bodies := caseNamed("lagrange-equal").Bodies
	for i, b := range bodies {
		r := math.Hypot(b.Position.X, b.Position.Y)
		bodies[i].Velocity = engine.Vec{X: v * b.Position.X / r, Y: v * b.Position.Y / r}
	}
	// Each is pulled inward by 1/(√3 s²) with side s = √3.
	l, err := Request{Bodies: bodies, Duration: 2, Samples: 2}.Loop(LoopPlan{Period: 2 * v * 3 * math.Sqrt(3), Count: 12})
	if err != nil {
		t.Fatal(err)
	}
	if l.Position > LoopTolerance || math.Abs(l.Velocity-2*v) > 1e-6 || l.Eligible {
		t.Errorf("thrown triangle: position %g, velocity %g, eligible %v", l.Position, l.Velocity, l.Eligible)
	}
}

func TestLoopNamesItsFields(t *testing.T) {
	q, c := eightRequest(1)
	for field, p := range map[string]LoopPlan{
		"loop.start":  {Start: -1, Period: c.Period, Count: 12},
		"loop.period": {Period: 0, Count: 12},
		"loop.count":  {Period: c.Period, Count: 1},
	} {
		_, err := q.Loop(p)
		var fe *engine.FieldError
		if !errors.As(err, &fe) || fe.Field != field {
			t.Errorf("%v: %v, want a refusal under %s", p, err, field)
		}
	}
}
