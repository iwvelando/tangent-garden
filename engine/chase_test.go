package engine

import (
	"math"
	"math/rand/v2"
	"testing"
)

func chaseCurve(p []Pursuer, capture, lo, hi float64) Curve {
	return Curve{Format: "pursuit", Pursuit: Pursuit{Pursuers: p, Capture: capture}, Min: lo, Max: hi}
}

func runChase(t *testing.T, c Curve) *ChaseRun {
	t.Helper()
	r, err := RunChase(c)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestChaseRunReadsBetweenSamples(t *testing.T) {
	center := Vec{.3, -.2}
	for _, n := range []int{2, 3, 7, 16} {
		v := 1.7
		r := runChase(t, chaseCurve(polygon(n, center, 1.5, .4, v), 1e-3, 0, 50))
		if r.Capture == nil || r.End != r.Capture.Time || r.Start != 0 {
			t.Fatalf("n=%d: %+v", n, r)
		}
		for _, u := range []float64{0, .123, .5, .9, .99} {
			at := u * r.End
			for j, p := range r.At(at) {
				if d := p.Sub(regular(n, j, center, 1.5, .4, v, at)).Norm(); d > 1e-9 {
					t.Errorf("n=%d pursuer %d at t = %g: %g off", n, j, at, d)
				}
			}
			if d := r.Apart(at); d > 1e-7 {
				t.Errorf("n=%d at t = %g: the two solutions are %g apart", n, at, d)
			}
		}
		if r.At(r.End+1e-6) != nil || r.At(-1e-6) != nil {
			t.Errorf("n=%d: a position outside the chase", n)
		}
	}
}

func TestChaseRunRefusals(t *testing.T) {
	good := polygon(3, Vec{}, 1, 0, 1)
	for field, c := range map[string]Curve{
		"format":           {Format: "parametric", X: "t", Y: "t", Max: 1},
		"max":              chaseCurve(good, 1e-3, 1, 0),
		"pursuit.capture":  chaseCurve(good, 0, 0, 1),
		"pursuit.pursuers": chaseCurve(good[:1], 1e-3, 0, 1),
	} {
		_, err := RunChase(c)
		if err == nil {
			t.Errorf("%s: not refused", field)
			continue
		}
		if fe, ok := err.(*FieldError); ok && fe.Field != field {
			t.Errorf("%s: refused under %q", field, fe.Field)
		}
	}
}

// Equal speeds close every loop, at the latest when the perimeter would run out
// at its least rate. From a regular polygon of four or more that is the moment
// itself, r₀ / (v sin(π/n)).
func TestChaseMeetsBy(t *testing.T) {
	for _, n := range []int{2, 4, 5, 7, 16} {
		v := 1.3
		r := runChase(t, chaseCurve(polygon(n, Vec{2, 1}, 1.5, .4, v), 1e-2, 3, 60))
		want := 3 + 1.5/(v*math.Sin(math.Pi/float64(n)))
		for _, at := range []float64{3, (3 + r.End) / 2, r.End} {
			if by, ok := r.MeetsBy(at); !ok || math.Abs(by-want) > 1e-8 {
				t.Errorf("n=%d from t = %g: met by %v, %v; want %g", n, at, by, ok, want)
			}
		}
	}
	if _, ok := runChase(t, chaseCurve([]Pursuer{{0, 0, 1}, {1, 0, 1.1}, {0, 1, 1}}, 1e-3, 0, 5)).MeetsBy(0); ok {
		t.Error("unequal speeds promise no meeting")
	}
	if _, ok := runChase(t, chaseCurve(polygon(3, Vec{}, 1, 0, 0), 1e-3, 0, 5)).MeetsBy(0); ok {
		t.Error("still pursuers promise no meeting")
	}
	// Random chases, each pursuer that catches another running on with it, all
	// meet by then.
	rng := rand.New(rand.NewPCG(786, 1))
	for range 12 {
		var p []Pursuer
		for range 2 + rng.IntN(9) {
			p = append(p, Pursuer{rng.Float64() * 3, rng.Float64() * 3, 1})
		}
		at, by := 0.0, math.NaN()
		for len(p) > 1 {
			r := runChase(t, chaseCurve(p, 1e-4, at, at+1000))
			if r.Capture == nil && !r.Exhausted {
				t.Fatalf("%d equal pursuers never closed", len(p))
			}
			if math.IsNaN(by) {
				by, _ = r.MeetsBy(at)
			}
			ends := r.At(r.End)
			at = r.End
			var left []Pursuer
			for i, q := range ends {
				// One that ran out of steps goes on from there with as many more.
				if r.Capture == nil || i != r.Capture.Pursuer {
					left = append(left, Pursuer{q.X, q.Y, 1})
				}
			}
			p = left
		}
		if at > by+1e-2 {
			t.Errorf("met at %g, promised by %g", at, by)
		}
	}
}
