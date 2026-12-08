package engine4

import (
	"errors"
	"math"
	"testing"
)

// The 4D atlas reserves the points Plan counts (#589). Plan runs the code
// that admits a root journey and stops where it has counted the points,
// before evaluating any, so the count is exactly what Compute returns: for
// the origin circle and translated ones at every degree, near both sides
// of the refused band, noncircular paths, traces in both directions and a
// point that has moved.
func TestPlanCountsWhatComputeEmits(t *testing.T) {
	var qs []Request
	for _, n := range []int{64, 2048, 4096} {
		for _, k := range []float64{0, 0.5, 0.95, 1.05, 2.5} {
			qs = append(qs, circleRequest(1.3, k, 0.4, "plus", n, 0, 4*math.Pi, 0.37),
				circleRequest(0.25, k, -2, "minus", n, 4*math.Pi, 0, 0.8))
		}
	}
	for _, c := range degreeCases {
		qs = append(qs, degreeRequest(c, 0, c.period(), 0.2), degreeRequest(c, c.period(), 1, 0.65))
	}
	for _, c := range pathCases {
		qs = append(qs, pathRequest(c, 0, c.period(), 0), pathRequest(c, c.period(), 0.5, 0.45))
	}
	for _, q := range qs {
		planned, err := Plan(q)
		if err != nil {
			t.Fatalf("%+v: %v", *q.Root, err)
		}
		r := rootCompute(t, q)
		if planned != r.EmittedPoints || planned > maxPoints {
			t.Fatalf("%+v at %d intervals: planned %d, emitted %d", *q.Root, q.Samples, planned, r.EmittedPoints)
		}
		// A preview turned by the atlas's rotation pair counts the same.
		q.Angles = [6]float64{1.1, -0.4, 2.9, 0.05, -3, 0.7}
		if turned, err := Plan(q); err != nil || turned != planned {
			t.Fatalf("%+v turned: planned %d (%v), unturned %d", *q.Root, turned, err, planned)
		}
	}
}

// Plan refuses what Compute refuses, with the same error: a field out of
// range, a path over the point budget, and any object but the root
// journey, which has no plan.
func TestPlanRefusesAsComputeDoes(t *testing.T) {
	small := circleRequest(1, 0, 0, "plus", 63, 0, 4*math.Pi, 0)
	over := pathRequest(pathCases[3], 0, 0, 0)
	over.Root.Ripple = 3
	for _, q := range []Request{small, over} {
		_, want := Compute(q)
		_, got := Plan(q)
		var fw, fg *FieldError
		if want == nil || !errors.As(want, &fw) || !errors.As(got, &fg) || *fg != *fw {
			t.Fatalf("Plan %v, Compute %v", got, want)
		}
	}
	if _, err := Plan(over); err.Error() != rootBudgetMessage {
		t.Fatalf("not over the budget: %v", err)
	}
	var f *FieldError
	if _, err := Plan(pairedRequest(.6, 12, 0)); !errors.As(err, &f) || f.Field != "object" {
		t.Fatalf("a weave planned: %v", err)
	}
}
