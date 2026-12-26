package engine

import (
	"errors"
	"math"
	"strings"
	"testing"
)

// imageDisk is circle i's image in the view: its center and radius, the
// radius negative where the image's inside is its outside.
func imageDisk(r GardenResult, i int) (x, y, radius float64) {
	b := r.Image[4*i]
	return r.Image[4*i+1] / b, r.Image[4*i+2] / b, 1 / b
}

func gardenIdentityAt(r GardenResult, i int) [6]float64 {
	if len(r.Exact) == 0 {
		return [6]float64{r.Curvature[i], 0, r.WeightedX[i], 0, r.WeightedY[i], 0}
	}
	var out [6]float64
	copy(out[:], r.Exact[6*i:6*i+6])
	return out
}

// A pole inside a circle turns the packing inside out about it: that circle's
// image holds every other's, each lies where inverting it by hand puts it, and
// each keeps the generation it has in the packing itself, whatever its new
// size.
func TestEnclosedGardenKeepsGenerations(t *testing.T) {
	for _, c := range []struct {
		name string
		q    GardenRequest
		// The circle about the pole: its curvature, and its generation.
		b, gen float64
	}{
		{"a seed circle", GardenRequest{Seed: GardenSeed, Inversion: &GardenInversion{-0.5, 0, 0.5}}, 2, 0},
		// 1/15, from the gap between the left, the top and the enclosing.
		{"a circle of generation 1", GardenRequest{Seed: GardenSeed, Inversion: &GardenInversion{-0.5, 0.7, 1}}, 6, 1},
		{"outside the packing", GardenRequest{Seed: GardenSeed, Inversion: &GardenInversion{0.3, 1.4, 0.7}}, -1, 0},
		{"no symmetry", GardenRequest{Seed: "-6,11,14,15", Inversion: &GardenInversion{0.2, 0.1, 1}}, 0, 0},
	} {
		c.q.Depth, c.q.MinRadius, c.q.MaxCircles = 7, 0.01, GardenMaxCircles
		r, rim, err := ComputeEnclosedGarden(c.q)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if c.b != 0 && (r.Curvature[rim] != c.b || r.Generation[rim] != c.gen) {
			t.Errorf("%s: the rim has curvature %g and generation %g", c.name, r.Curvature[rim], r.Generation[rim])
		}
		plain := c.q
		plain.Inversion, plain.MinRadius, plain.Depth = nil, 1e-4, 7
		source, err := ComputeGarden(plain)
		if err != nil {
			t.Fatal(err)
		}
		born := map[[6]float64]float64{}
		for i := range source.X {
			born[gardenIdentityAt(source, i)] = source.Generation[i]
		}
		v := c.q.Inversion
		X, Y, R := imageDisk(r, rim)
		if R >= 0 {
			t.Fatalf("%s: the rim holds nothing: %g", c.name, R)
		}
		matched, small := 0, 0
		for i := range r.X {
			if i != rim {
				x, y, radius := imageDisk(r, i)
				if radius <= 0 || math.Hypot(x-X, y-Y)+radius > -R*(1+1e-9) {
					t.Fatalf("%s: circle %d, radius %g, leaves the rim", c.name, i, radius)
				}
				// Two points across the source circle, by the definition.
				for _, a := range []float64{0.3, 2.5} {
					px, py := r.X[i]+r.Radius[i]*math.Cos(a)-v.X, r.Y[i]+r.Radius[i]*math.Sin(a)-v.Y
					k := v.Radius * v.Radius / (px*px + py*py)
					if d := math.Hypot(v.X+k*px-x, v.Y+k*py-y); math.Abs(d-radius) > 1e-9*(1+radius) {
						t.Fatalf("%s: circle %d's image misses its points by %g", c.name, i, d-radius)
					}
				}
				if radius < 0.01*-R {
					small++
				}
			}
			if g, ok := born[gardenIdentityAt(r, i)]; ok {
				matched++
				if g != r.Generation[i] {
					t.Fatalf("%s: circle %d is of generation %g here and %g in the packing", c.name, i, r.Generation[i], g)
				}
			}
		}
		if matched < 40 {
			t.Errorf("%s: only %d circles compared", c.name, matched)
		}
		// None is missing: every circle of the packing whose image is large
		// enough is there.
		here := map[[6]float64]bool{}
		for i := range r.X {
			here[gardenIdentityAt(r, i)] = true
		}
		for i := range source.X {
			d := math.Hypot(source.X[i]-v.X, source.Y[i]-v.Y)
			if image := source.Radius[i] * v.Radius * v.Radius / math.Abs(d*d-source.Radius[i]*source.Radius[i]); image > 0.0101*-R && !here[gardenIdentityAt(source, i)] {
				t.Fatalf("%s: a circle of curvature %g and image radius %g is missing", c.name, source.Curvature[i], image)
			}
		}
		if small > 0 {
			t.Errorf("%s: %d circles under the minimum radius, a share of the rim's", c.name, small)
		}
	}
}

// The inversion's radius only sizes the picture: the circles are the same.
func TestEnclosedGardenRadiusOnlyScales(t *testing.T) {
	q := GardenRequest{Seed: GardenSeed, Depth: 8, MinRadius: 0.01, MaxCircles: GardenMaxCircles, Inversion: &GardenInversion{-0.5, 0.01, 0.05}}
	small, _, err := ComputeEnclosedGarden(q)
	if err != nil {
		t.Fatal(err)
	}
	q.Inversion = &GardenInversion{-0.5, 0.01, 2}
	large, _, err := ComputeEnclosedGarden(q)
	if err != nil {
		t.Fatal(err)
	}
	if len(small.X) != len(large.X) || len(small.X) < 40 {
		t.Fatalf("%d and %d circles", len(small.X), len(large.X))
	}
	for i := range small.X {
		_, _, a := imageDisk(small, i)
		_, _, b := imageDisk(large, i)
		if math.Abs(b/a-1600) > 1e-6 {
			t.Fatalf("circle %d is %g times the size", i, b/a)
		}
	}
}

// The circle about the pole may be smaller than the minimum radius, which is a
// share of its image's.
func TestEnclosedGardenInASmallCircle(t *testing.T) {
	// 1/23, between the right, the top and the 1/6 circle.
	r, rim, err := ComputeEnclosedGarden(GardenRequest{Seed: GardenSeed, Depth: 6, MinRadius: 0.05, MaxCircles: 60, Inversion: &GardenInversion{X: 8. / 23, Y: 12. / 23, Radius: 1}})
	if err != nil {
		t.Fatal(err)
	}
	if r.Radius[rim] >= 0.05 || r.Generation[rim] < 2 {
		t.Fatalf("a rim of radius %g in generation %g: the fixture shows nothing", r.Radius[rim], r.Generation[rim])
	}
	if len(r.X) < 15 {
		t.Errorf("%d circles", len(r.X))
	}
}

// Where no circle holds the pole there is no rim: on a circle, whose image is
// a line, and in a gap no circle of these generations fills.
func TestEnclosedGardenRefusals(t *testing.T) {
	at := func(x, y float64, depth int) error {
		_, _, err := ComputeEnclosedGarden(GardenRequest{Seed: GardenSeed, Depth: depth, MinRadius: 0.01, MaxCircles: 500, Inversion: &GardenInversion{x, y, 1}})
		return err
	}
	for _, c := range []struct {
		name, says string
		err        error
	}{
		{"on a contact", "a line", at(0, 1, 6)},
		{"on one circle", "a line", at(0, 1./3, 6)},
		{"a rounding off it", "a line", at(0, 1./3+1e-13, 6)},
		{"in an unfilled gap", "a gap", at(-0.5, 0.7, 0)},
	} {
		var fe *FieldError
		if !errors.As(c.err, &fe) || fe.Field != "inversion" || !strings.Contains(fe.Message, c.says) {
			t.Errorf("%s: %v", c.name, c.err)
		}
	}
	if err := at(-0.5, 0.7, 1); err != nil {
		t.Errorf("the gap once filled: %v", err)
	}
	if _, _, err := ComputeEnclosedGarden(GardenRequest{Seed: GardenSeed, Depth: 3, MinRadius: 0.01, MaxCircles: 500}); err == nil {
		t.Error("no inversion")
	}
	if _, _, err := ComputeEnclosedGarden(GardenRequest{Seed: GardenSeed, Depth: 3, MinRadius: 0.01, MaxCircles: 500, Inversion: &GardenInversion{0, 0, 9}}); err == nil {
		t.Error("an inversion radius out of range")
	}
}

// A view says whether a circle holds the rest exactly where a print of it is
// admitted, whatever the window draws, and wherever a glide would take the pole.
func TestGardenViewSaysWhetherItIsEnclosed(t *testing.T) {
	undrawn := 0
	for _, c := range []struct {
		name string
		x, y float64
		// The middle of the window, and half its side.
		wx, wy, half float64
		glide        *GardenPoint
		depth        int
		want         bool
	}{
		{"in a seed circle", -0.5, 0, 0, 0, 2, nil, 6, true},
		{"in a later circle", 0.5144, 0.5970, 0, 0, 9, nil, 6, true},
		{"in a later circle, deep inside its image", 0.5144, 0.5970, 0.716, 0.573, 0.02, nil, 6, true},
		{"on a contact", 0, 1, 0, 0, 2, nil, 6, false},
		{"on a contact, gliding off it", 0, 1, 0, 0, 2, &GardenPoint{0, 1.4}, 6, false},
		{"gliding onto a contact", 0, 1.4, 0, 0, 2, &GardenPoint{0, 1}, 6, true},
		{"in an unfilled gap", -0.5, 0.7, 0, 0, 2, nil, 0, false},
	} {
		q := GardenRequest{Seed: GardenSeed, Depth: c.depth, MinRadius: 0.002, MaxCircles: GardenMaxCircles,
			Inversion: &GardenInversion{c.x, c.y, 1}, Glide: c.glide,
			Window: &GardenWindow{XMin: c.wx - c.half, XMax: c.wx + c.half, YMin: c.wy - c.half, YMax: c.wy + c.half}}
		r, err := ComputeGarden(q)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if _, _, err := ComputeEnclosedGarden(q); r.Enclosed != c.want || (err == nil) != c.want {
			t.Errorf("%s: enclosed %v, a print's refusal %v", c.name, r.Enclosed, err)
		}
		drawn := false
		for i := 0; i < len(r.Image); i += 4 {
			drawn = drawn || r.Image[i] < -1e-6
		}
		if c.want && !drawn {
			undrawn++
		}
	}
	if undrawn == 0 {
		t.Error("every window draws the circle that holds the rest: the fixture shows nothing")
	}
	if r, err := ComputeGarden(GardenRequest{Seed: GardenSeed, Depth: 3, MinRadius: 0.01, MaxCircles: 500}); err != nil || r.Enclosed {
		t.Errorf("without a view: %v, %v", r.Enclosed, err)
	}
}
