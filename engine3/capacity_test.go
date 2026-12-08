package engine3

import (
	"encoding/json"
	"errors"
	"math"
	"testing"
)

// Spatial capacity ceilings (#589, from the measurements in #586).

// A curve's samples reach 4,800: a knot, an integrated field path and
// harmonic chains take it, and one more is refused under the samples
// field with the range it states.
func TestCurveSampleCeiling(t *testing.T) {
	refused := func(what string, err error) {
		t.Helper()
		var f *FieldError
		if !errors.As(err, &f) || f.Field != "samples" || f.Message != "use 240–4800 samples and 12–240 rulings" {
			t.Fatalf("%s at 4,801 samples: %v", what, err)
		}
	}

	knot := study()
	knot.Samples, knot.Lines = maxCurveSamples, 240
	r, err := Compute(knot)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Base) != 4801 || len(corners(r.Mesh)) > 2*28800 {
		t.Fatalf("knot: %d samples, %d mesh corners", len(r.Base), len(corners(r.Mesh)))
	}
	if _, err := json.Marshal(r); err != nil {
		t.Fatal(err)
	}
	knot.Samples++
	_, err = Compute(knot)
	refused("knot", err)

	// Integrated paths are only as detailed as their samples.
	lorenz := fieldRequest(lorenzX, lorenzY, lorenzZ, []Vec3{{1, 1, 20}}, 0, 40)
	lorenz.Field.A, lorenz.Samples = 28, maxCurveSamples
	if p := flowed(t, lorenz).Field.Paths[0]; len(p) != 4801 {
		t.Fatalf("Lorenz: %d samples", len(p))
	}
	lorenz.Samples++
	_, err = Compute(lorenz)
	refused("field", err)

	chains := chainStudy(maxCurveSamples, 240, 0, 2*math.Pi)
	if _, err := HarmonicChains(chains); err != nil {
		t.Fatal(err)
	}
	chains.Samples++
	_, err = HarmonicChains(chains)
	refused("harmonic chains", err)
}

// The fan's 400,000 attempted steps carry 32 torus threads, each 6,249
// samples and twenty times the preset's 30 long, the most points a fan
// returns, to their whole length; at 200,000 every one ran out at about
// half. Each keeps Clairaut's constant ρ cos ψ, the angular momentum
// about the axis, along its whole length.
func TestLongTorusFanReachesItsLength(t *testing.T) {
	if testing.Short() {
		t.Skip("a long fan")
	}
	const R, length = 2.0, 600.0
	g := threads(t, launch(torusPatch(R, 0.8, 96, 48), 0, 0, 0, 360, 32, length, maxGeodesicPoints/32-1))
	if g.Steps > geodesicStepBudget || len(g.Threads) != 32 {
		t.Fatalf("%d threads, %d steps attempted, budget %d", len(g.Threads), g.Steps, geodesicStepBudget)
	}
	for k, th := range g.Threads {
		if th.Reason != "end" || th.Reached != length || len(th.Points) != maxGeodesicPoints/32 {
			t.Fatalf("thread %d: %s at %g of %g, %d points", k, th.Reason, th.Reached, length, len(th.Points))
		}
		c0 := math.NaN()
		for i, p := range th.Points {
			tg := th.Tangents[i]
			c := (p.X*tg.Y - p.Y*tg.X) / tg.norm()
			if i == 0 {
				c0 = c
			}
			if d := math.Abs(c - c0); !(d <= 1e-8*R) {
				t.Fatalf("thread %d: ρ cos ψ drifts by %.3g at sample %d", k, d, i)
			}
		}
	}
}
