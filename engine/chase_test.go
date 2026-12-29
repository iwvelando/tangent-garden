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
// at its least rate. From two pursuers, or a regular polygon of seven or more,
// that is the moment itself, r₀ / (v sin(π/n)).
func TestChaseMeetsBy(t *testing.T) {
	for _, n := range []int{2, 3, 4, 5, 6, 7, 16} {
		v := 1.3
		r := runChase(t, chaseCurve(polygon(n, Vec{2, 1}, 1.5, .4, v), 1e-2, 3, 60))
		want := 3 + 1.5/(v*math.Sin(math.Pi/float64(n)))
		for _, at := range []float64{3, (3 + r.End) / 2, r.End} {
			by, ok := r.MeetsBy(at)
			if exact := n == 2 || n >= 7; !ok || by < want-1e-8 || exact && by > want+1e-8 {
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
	// Four whose perimeter falls more slowly than a square's: one is far off, and
	// the turns are nearly π, π/3, π/3 and π/3. They meet later than L/4v.
	late := []Pursuer{{.5548, .3084, 1}, {.6673, .101, 1}, {.9738, .1108, 1}, {.6209, 1.323, 1}}
	long := 0.0
	for i, p := range late {
		q := late[(i+1)%4]
		long += math.Hypot(q.X-p.X, q.Y-p.Y)
	}
	if at, by := meeting(t, late); at < 1.02*long/4 || at > by {
		t.Errorf("met at %g, promised by %g, with a quarter of the perimeter %g", at, by, long/4)
	}
	// Random chases, each pursuer that catches another running on with it, all
	// meet by then.
	rng := rand.New(rand.NewPCG(786, 1))
	for range 12 {
		var p []Pursuer
		for range 2 + rng.IntN(9) {
			p = append(p, Pursuer{rng.Float64() * 3, rng.Float64() * 3, 1})
		}
		if at, by := meeting(t, p); at > by+1e-2 {
			t.Errorf("met at %g, promised by %g", at, by)
		}
	}
}

// No closed polygon's perimeter falls more slowly than MeetsBy allows, however
// its corners turn.
func TestChaseMeetsByAtTheLeastRate(t *testing.T) {
	for n := 2; n <= maxPursuers; n++ {
		rate := func(turns []float64) (sum float64) {
			for _, a := range turns {
				sum += 1 - math.Cos(a)
			}
			return sum
		}
		// One turn of any size and the rest equal, 2π in all, holds the least.
		least := math.Inf(1)
		for k := 0; k <= 4000; k++ {
			a := math.Pi * float64(k) / 4000
			b := (2*math.Pi - a) / float64(n-1)
			if b > math.Pi {
				continue
			}
			turns := []float64{a}
			for range n - 1 {
				turns = append(turns, b)
			}
			least = math.Min(least, rate(turns))
		}
		p := polygon(n, Vec{}, 1, 0, 1)
		long := 2 * float64(n) * math.Sin(math.Pi/float64(n))
		by, ok := runChase(t, chaseCurve(p, 1e-2, 0, 60)).MeetsBy(0)
		if got := long / by; !ok || math.Abs(got-math.Min(4, least)) > 1e-5 {
			t.Errorf("n=%d: a perimeter that falls at %g or more, want %g", n, got, math.Min(4, least))
		}
	}
}

// meeting follows equal pursuers until one is left, each that catches another
// running on with it, and says when, and by when MeetsBy promised it.
func meeting(t *testing.T, p []Pursuer) (at, by float64) {
	t.Helper()
	by = math.NaN()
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
	return at, by
}
