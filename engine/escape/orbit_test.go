package escape

import (
	"math"
	"testing"

	"tangentgarden/engine"
)

// An orbit is the recurrence zₙ₊₁ = zₙ² + c from the sample's start, and
// it carries the very classification the sample's field holds.
func TestOrbitMatchesItsSample(t *testing.T) {
	cases := []OrbitRequest{
		{Plane: Dynamical, C: engine.Vec{X: -0.123, Y: 0.745}, Start: engine.Vec{X: 0.31, Y: 0.2}, Iterations: 512},
		{Plane: Dynamical, C: engine.Vec{X: -0.123, Y: 0.745}, Start: engine.Vec{X: 0.9, Y: 0.6}, Iterations: 512},
		{Plane: Dynamical, C: engine.Vec{}, Start: engine.Vec{X: 1}, Iterations: 2048},
		{Plane: Parameter, Start: engine.Vec{X: -1.755}, Iterations: 2048},
		{Plane: Parameter, Start: engine.Vec{X: -0.75, Y: 0.1}, Iterations: 2048},
		{Plane: Parameter, Start: engine.Vec{X: -0.2, Y: 0.1}, Iterations: 100},
	}
	for _, q := range cases {
		o, err := q.Orbit()
		if err != nil {
			t.Fatal(err)
		}
		c := q.C
		z := q.Start
		if q.Plane == Parameter {
			c, z = q.Start, engine.Vec{}
		}
		if o.Points[0] != z {
			t.Fatalf("%+v: orbit starts at %v", q, o.Points[0])
		}
		for k := 1; k < len(o.Points); k++ {
			p := o.Points[k-1]
			want := engine.Vec{X: p.X*p.X - p.Y*p.Y + c.X, Y: 2*p.X*p.Y + c.Y}
			tol := 4 * u * (p.X*p.X + p.Y*p.Y + math.Hypot(c.X, c.Y))
			if math.Abs(o.Points[k].X-want.X) > tol || math.Abs(o.Points[k].Y-want.Y) > tol {
				t.Fatalf("%+v: iterate %d is %v, recurrence gives %v", q, k, o.Points[k], want)
			}
		}
		e := NewEvaluator(q.Plane, q.C, q.Iterations)
		s := e.Sample(q.Start.X, q.Start.Y, q.Iterations)
		if !sameSample(s, o.Sample) {
			t.Errorf("%+v: orbit %+v, field %+v", q, o.Sample, s)
		}
		if int(s.Attempts) < len(o.Points)-1 {
			t.Errorf("%+v: %d iterates with %d attempts", q, len(o.Points)-1, s.Attempts)
		}
		if len(o.Bounds) != int(o.Sample.Iterate)+1 {
			t.Errorf("%+v: %d bounds for a decision at %d", q, len(o.Bounds), o.Sample.Iterate)
		}
		for k := 1; k < len(o.Bounds); k++ {
			if !(o.Bounds[k] > 0) || math.IsInf(o.Bounds[k], 0) {
				t.Fatalf("%+v: bound %d is %v", q, k, o.Bounds[k])
			}
		}
		if o.Sample.Class == Interior && q.Plane == Dynamical && o.Trap == nil {
			t.Errorf("%+v: interior without its trap", q)
		}
	}
}

func TestOrbitAdmission(t *testing.T) {
	ok := OrbitRequest{Plane: Dynamical, C: engine.Vec{X: -1}, Start: engine.Vec{X: 0.5}, Iterations: 64}
	if _, err := ok.Orbit(); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		edit  func(*OrbitRequest)
		field string
	}{
		{func(q *OrbitRequest) { q.Plane = "" }, "plane"},
		{func(q *OrbitRequest) { q.Start.X = math.NaN() }, "start.x"},
		{func(q *OrbitRequest) { q.Start.Y = 13 }, "start.y"},
		{func(q *OrbitRequest) { q.C.X = math.Inf(1) }, "c.x"},
		{func(q *OrbitRequest) { q.Iterations = 0 }, "iterations"},
	}
	for _, c := range cases {
		q := ok
		c.edit(&q)
		_, err := q.Orbit()
		assertField(t, err, c.field)
	}
	// A parameter-plane orbit's start is its c, held to the parameter range.
	p := OrbitRequest{Plane: Parameter, Start: engine.Vec{X: 4, Y: 1}, Iterations: 10}
	_, err := p.Orbit()
	assertField(t, err, "start")
}

// A start far beyond the escape radius escapes at once with finite
// smoothing and distance: nothing overflows.
func TestHugeStartDoesNotOverflow(t *testing.T) {
	s := dynamical(-0.5, 0, 64).Sample(1e300, -1e300, 64)
	if s.Class != Escaped || s.Iterate != 0 || math.IsInf(s.Smooth, 0) || math.IsNaN(s.Smooth) || math.IsInf(s.Distance, 0) {
		t.Fatalf("huge start: %+v", s)
	}
}
