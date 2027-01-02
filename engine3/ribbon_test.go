package engine3

import (
	"math"
	"strings"
	"testing"
)

// ringRibbon is the framed ribbon of the unit circle, D starting along the
// outward radius and turning toward +z (T × D = z at the start).
func ringRibbon(twist, width float64) Request {
	return Request{Format: "harmonic", Construction: "framed", Samples: 480, Lines: 12,
		Harmonic: HarmonicCurve{Terms: []HarmonicTerm{{Frequency: 1, Cosine: Vec3{1, 0, 0}, Sine: Vec3{0, 1, 0}}}, Max: 2 * math.Pi},
		Frame:    FrameRequest{Kind: "rotation-minimizing", Reference: Vec3{1, 0, 0}, Twist: twist, Width: width, Closure: "distribute"}}
}

// byFormula is the same circle as an expression curve, which the notebook
// never calls closed.
func byFormula(twist float64) Request {
	q := ringRibbon(twist, 0.3)
	q.Format, q.Curve = "parametric", Curve{X: "cos(t)", Y: "sin(t)", Z: "0", Max: 2 * math.Pi}
	return q
}

func trefoilRibbon(twist, width float64, closure string) Request {
	return Request{Format: "torus", Construction: "framed", P: 2, Q: 3, Radius: 2, Tube: 0.8, Samples: 720, Lines: 12,
		Frame: FrameRequest{Kind: "rotation-minimizing", Reference: Vec3{0, 0, 1}, Twist: twist, Width: width, Closure: closure}}
}

// On the circle the transported normal keeps its angle to the radius, so
// the ribbon is (cos t, sin t, 0) + u(cos θ e_r + σ sin θ e_z), θ = Nt, with
// σ the sign of V = T × U = φ̂ × r̂ = −z.
func TestRibbonMatchesTheCircleInClosedForm(t *testing.T) {
	for _, twist := range []float64{0, 0.5, -0.5, 1, 2.5} {
		r, err := RibbonEvaluator(ringRibbon(twist, 0.3))
		if err != nil {
			t.Fatal(err)
		}
		for i := 0; i <= 97; i++ {
			p := 2 * math.Pi * float64(i) / 97
			for _, u := range []float64{-0.3, -0.1, 0, 0.3} {
				x, xt, xu, _, xtu, xuu := r.At(p, u)
				s, c := math.Sincos(p)
				st, ct := math.Sincos(twist * p)
				want := Vec3{(1 + u*ct) * c, (1 + u*ct) * s, -u * st}
				if d := x.sub(want).norm(); d > 1e-9 {
					t.Fatalf("twist %g, t %g, u %g: %g from the closed form", twist, p, u, d)
				}
				wantT := Vec3{-(1+u*ct)*s - u*twist*st*c, (1+u*ct)*c - u*twist*st*s, -u * twist * ct}
				if d := xt.sub(wantT).norm(); d > 1e-8 {
					t.Fatalf("twist %g: X_t is %g off", twist, d)
				}
				if d := xu.sub(Vec3{ct * c, ct * s, -st}).norm(); d > 1e-9 {
					t.Fatalf("twist %g: X_u is %g off", twist, d)
				}
				if xuu != (Vec3{}) || !xtu.valid() {
					t.Fatalf("a ruling is straight: %v %v", xuu, xtu)
				}
			}
		}
	}
}

// The seam is the angle the offset direction is out by where the curve
// returns: nothing at a whole turn, π at a half, and the knot's own holonomy
// when it is not spread along it.
func TestRibbonSeamAngles(t *testing.T) {
	trefoil, err := RibbonEvaluator(trefoilRibbon(0, 0.3, "seam"))
	if err != nil {
		t.Fatal(err)
	}
	alpha := trefoil.Holonomy
	if math.Abs(alpha) < 0.1 || math.Abs(math.Abs(alpha)-math.Pi) < 0.1 {
		t.Fatalf("the trefoil's holonomy %g makes a poor fixture", alpha)
	}
	for _, c := range []struct {
		name string
		q    Request
		want float64
	}{
		{"circle", ringRibbon(0, 0.3), 0},
		{"half", ringRibbon(0.5, 0.3), math.Pi},
		{"full", ringRibbon(1, 0.3), 0},
		{"quarter", ringRibbon(0.25, 0.3), math.Pi / 2},
		{"circle by formula, half", byFormula(0.5), math.Pi},
		{"trefoil spread", trefoilRibbon(0, 0.3, "distribute"), 0},
		{"trefoil spread, half", trefoilRibbon(0.5, 0.3, "distribute"), math.Pi},
		{"trefoil as carried", trefoilRibbon(0, 0.3, "seam"), alpha},
		{"trefoil turned to close", trefoilRibbon(-alpha/(2*math.Pi), 0.3, "seam"), 0},
		{"trefoil turned to a half", trefoilRibbon(0.5-alpha/(2*math.Pi), 0.3, "seam"), math.Pi},
	} {
		r, err := RibbonEvaluator(c.q)
		if err != nil {
			t.Fatal(c.name, err)
		}
		if d := math.Abs(math.Remainder(r.Seam-c.want, 2*math.Pi)); !r.Closed || d > 1e-8 {
			t.Errorf("%s: closed %v, seam %g, want %g", c.name, r.Closed, r.Seam, c.want)
		}
	}
}

func TestRibbonOpensAndRefuses(t *testing.T) {
	open := ringRibbon(0.5, 0.3)
	open.Harmonic.Max = 5
	if r, err := RibbonEvaluator(open); err != nil || r.Closed || r.Seam != 0 {
		t.Fatalf("an arc is an open strip: %+v %v", r, err)
	}
	for _, c := range []struct {
		name, field, says string
		change            func(*Request)
	}{
		{"no width", "frame.width", "width", func(q *Request) { q.Frame.Width = 0 }},
		{"no ribbon", "construction", "ribbon", func(q *Request) { q.Construction = "canal" }},
		{"a pole", "curve", "breaks", func(q *Request) {
			q.Format, q.Curve = "parametric", Curve{X: "t", Y: "1/t", Z: "0", Min: -1, Max: 1}
		}},
		// A trajectory and a chase are known at their samples alone.
		{"a trajectory", "format", "samples", func(q *Request) {
			q.Format = "field"
			q.Field = FieldRequest{X: "-y", Y: "x", Z: "0.1", Max: 6, Escape: 100, Seeds: []Vec3{{1, 0, 0}}}
		}},
		{"an inflection's Frenet frame", "curve", "breaks", func(q *Request) {
			q.Format, q.Curve, q.Frame.Kind = "parametric", Curve{X: "t", Y: "t^3", Z: "0", Min: -1, Max: 1}, "frenet"
		}},
	} {
		q := ringRibbon(0, 0.3)
		c.change(&q)
		_, err := RibbonEvaluator(q)
		fe, ok := err.(*FieldError)
		if !ok || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
}
