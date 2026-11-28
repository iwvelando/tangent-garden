package engine3

import (
	"math"
	"testing"
)

// The exported base-curve evaluator is the engine's own: the torus knot's
// analytic position and derivatives, a harmonic curve's closure, and a
// parametric curve's stencils (#546).
func TestPathEvaluatorIsTheEnginesCurve(t *testing.T) {
	knotRequest := Request{Format: "torus", Radius: 2, Tube: 0.8, P: 2, Q: 3}
	at, lo, hi, closed, err := PathEvaluator(knotRequest)
	if err != nil {
		t.Fatal(err)
	}
	if lo != 0 || hi != 2*math.Pi || !closed {
		t.Fatalf("torus knot domain [%v, %v] closed %v", lo, hi, closed)
	}
	for _, s := range []float64{0, 0.3, 1.7, 4} {
		r, v, a, ok := at(s)
		wr, wv, wa := knot(knotRequest, s)
		if !ok || r != wr || v != wv || a != wa {
			t.Fatalf("t=%v: evaluator %v %v %v, knot %v %v %v", s, r, v, a, wr, wv, wa)
		}
	}

	circle := Request{Format: "parametric", Curve: Curve{X: "3*cos(t)", Y: "3*sin(t)", Z: "0", Min: 0, Max: 2 * math.Pi}}
	at, lo, hi, closed, err = PathEvaluator(circle)
	if err != nil {
		t.Fatal(err)
	}
	if closed || lo != 0 || hi != 2*math.Pi {
		t.Fatalf("parametric domain [%v, %v] closed %v: closure is the caller's to decide", lo, hi, closed)
	}
	r, v, a, ok := at(1)
	if !ok || math.Abs(r.X-3*math.Cos(1)) > 1e-15 || math.Abs(v.Y-3*math.Cos(1)) > 1e-6 || math.Abs(a.X+3*math.Cos(1)) > 1e-4 {
		t.Fatalf("parametric circle at 1: %v %v %v", r, v, a)
	}

	harmonic := Request{Format: "harmonic", Harmonic: HarmonicCurve{Min: 0, Max: 2 * math.Pi, Terms: []HarmonicTerm{
		{Frequency: 1, Cosine: Vec3{X: 2}, Sine: Vec3{Y: 2}},
		{Frequency: 2, Cosine: Vec3{X: 1}, Sine: Vec3{Y: -1, Z: 0.5}},
	}}}
	if _, _, _, closed, err = PathEvaluator(harmonic); err != nil || !closed {
		t.Fatalf("harmonic over a whole period: closed %v, %v", closed, err)
	}
}

func TestPathEvaluatorRefusals(t *testing.T) {
	for _, c := range []struct {
		q     Request
		field string
	}{
		{Request{Format: "field"}, "format"},
		{Request{Format: "pursuit"}, "format"},
		{Request{Format: "torus", Radius: 2, Tube: 3, P: 2, Q: 3}, "tube"},
		{Request{Format: "parametric", Curve: Curve{X: "t", Y: "0", Z: "", Min: 0, Max: 1}}, "curve.z"},
	} {
		_, _, _, _, err := PathEvaluator(c.q)
		fe, ok := err.(*FieldError)
		if !ok || fe.Field != c.field {
			t.Fatalf("%+v: want a %s field error, got %v", c.q.Format, c.field, err)
		}
	}
}
