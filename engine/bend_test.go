package engine

import (
	"math"
	"testing"
)

func bends(t *testing.T, x, y string, lo, hi float64) func(float64) Bend {
	t.Helper()
	b, err := ComputeBending(Request{Curve: Curve{Format: "parametric", X: x, Y: y, Min: lo, Max: hi}, Samples: 720})
	if err != nil {
		t.Fatal(err)
	}
	return b.At
}

// The bend between samples is the curvature's closed form with its sign, and a
// place without one is told apart from a straight one.
func TestBends(t *testing.T) {
	near := func(name string, b Bend, want float64) {
		t.Helper()
		if b.Curvature == nil || math.Abs(*b.Curvature-want) > 1e-5*(1+math.Abs(want)) {
			if b.Curvature == nil {
				t.Errorf("%s: no curvature, want %g", name, want)
			} else {
				t.Errorf("%s: curvature %.9g, want %g", name, *b.Curvature, want)
			}
		}
		if b.Tangent == nil {
			t.Errorf("%s: no tangent", name)
		}
	}
	circle := bends(t, "2*cos(t)", "2*sin(t)", 0, 2*math.Pi)
	near("circle", circle(1.2345), 0.5)
	near("its start", circle(0), 0.5)
	near("its end", circle(2*math.Pi), 0.5)
	near("reversed", bends(t, "2*cos(-t)", "2*sin(-t)", 0, 2*math.Pi)(1.2345), -0.5)
	ellipse := bends(t, "3*cos(t)", "2*sin(t)", 0, 2*math.Pi)
	near("ellipse's end", ellipse(0), 3.0/4)
	near("ellipse's side", ellipse(math.Pi/2), 2.0/9)
	near("far from the origin", bends(t, "1e6+2*cos(t)", "2*sin(t)", 0, 2*math.Pi)(1.2345), 0.5)
	s := bends(t, "t", "sin(t)", -math.Pi, math.Pi)
	near("left turn", s(-math.Pi/2), 1)
	near("right turn", s(math.Pi/2), -1)
	near("inflection", s(0), 0)
	near("a line", bends(t, "t", "2*t+1", 0, 1)(0.3), 0)
	if !s(0).Flat || s(0.01).Flat || !bends(t, "t", "2*t+1", 0, 1)(0.3).Flat {
		t.Error("a straight place is not told from a bent one")
	}
	// A ripple a few of the diagnostics' own steps long.
	ripple := func(name string, b Bend, want float64) {
		t.Helper()
		if b.Curvature == nil || math.Abs(*b.Curvature-want) > bendSettled*math.Abs(want) {
			t.Errorf("a ripple's %s: %+v, want %g", name, b, want)
		}
	}
	quick := bends(t, "t", "1e-6*cos(2500*t)", 0, 1)
	ripple("crest", quick(2*math.Pi*100/2500), -6.25)
	ripple("trough", quick(math.Pi*201/2500), 6.25)

	none := func(name string, b Bend) {
		t.Helper()
		if b.Curvature != nil {
			t.Errorf("%s: curvature %g, want none", name, *b.Curvature)
		}
	}
	cusp := bends(t, "t^2", "t^3", -1, 1)
	none("cusp", cusp(0))
	near("beside the cusp", cusp(0.1), 6/(0.1*math.Pow(4+9*0.01, 1.5)))
	none("corner", bends(t, "t", "abs(t)", -1, 1)(0))
	// At a jump itself both spacings read the mean of its sides; beside it they
	// disagree.
	jump := bends(t, "t", "t*abs(t)", -1, 1)
	none("before a jump", jump(-1e-6))
	none("after a jump", jump(1e-6))
	if b := bends(t, "t", "abs(t)", -1, 1)(1e-5); b.Tangent == nil || math.Abs(b.Tangent.X-math.Sqrt2/2) > 1e-9 {
		t.Errorf("beside a corner the tangent is %v", b.Tangent)
	}
	near("past a jump", jump(0.01), 2/math.Pow(1+4e-4, 1.5))
	none("undefined", bends(t, "t", "sqrt(t)", -1, 1)(-0.5))
}
