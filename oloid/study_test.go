package oloid

import (
	"errors"
	"math"
	"testing"
)

// fieldOf is the field a refusal names, or "" for none.
func fieldOf(err error) string {
	var fe *FieldError
	if errors.As(err, &fe) {
		return fe.Field
	}
	return ""
}

func TestSourceRefusesByField(t *testing.T) {
	ok := Source{Version: Version, Radius: 1}
	for _, c := range []struct {
		s     Source
		field string
	}{
		{ok, ""},
		{Source{Version, MinRadius}, ""},
		{Source{Version, MaxRadius}, ""},
		{Source{0, 1}, "source.version"},
		{Source{Version + 1, 1}, "source.version"},
		{Source{Version, 0}, "source.radius"},
		{Source{Version, -1}, "source.radius"},
		{Source{Version, math.NaN()}, "source.radius"},
		{Source{Version, math.Inf(1)}, "source.radius"},
		{Source{Version, MaxRadius * 1.01}, "source.radius"},
		{Source{Version, MinRadius / 1.01}, "source.radius"},
	} {
		if got := fieldOf(c.s.Validate("source.")); got != c.field {
			t.Errorf("%+v: refused %q, want %q", c.s, got, c.field)
		}
	}
	// The limits' reason: r³ times the volume stays a finite normal double
	// at both ends.
	for _, r := range []float64{MinRadius, MaxRadius} {
		v := Measures(DefaultPanels).Volume * r * r * r
		if math.IsInf(v, 0) || v < 0x1p-1022 {
			t.Errorf("radius %g: volume %g is not a finite normal double", r, v)
		}
	}
	if v := Measures(DefaultPanels).Volume * math.Pow(MaxRadius*1e3, 3); !math.IsInf(v, 1) {
		t.Errorf("a thousand times the largest radius should overflow the volume, got %g", v)
	}
}

func TestRequestsRefuseByField(t *testing.T) {
	src := Source{Version, 2}
	for _, c := range []struct {
		q     RollRequest
		field string
	}{
		{RollRequest{src, 1, 1}, ""},
		{RollRequest{src, MaxCycles, MaxSamples}, ""},
		{RollRequest{Source{Version, 0}, 1, 1}, "source.radius"},
		{RollRequest{src, 0, 10}, "cycles"},
		{RollRequest{src, MaxCycles + 1, 10}, "cycles"},
		{RollRequest{src, 1, 0}, "samples"},
		{RollRequest{src, 1, MaxSamples + 1}, "samples"},
	} {
		if got := fieldOf(c.q.Validate()); got != c.field {
			t.Errorf("%+v: refused %q, want %q", c.q, got, c.field)
		}
	}
	for _, c := range []struct {
		phi   []float64
		field string
	}{
		{[]float64{0, 4 * MaxCycles}, ""},
		{nil, ""},
		{[]float64{1, -1e-9}, "phi.1"},
		{[]float64{math.NaN()}, "phi.0"},
		{[]float64{0, 1, 4*MaxCycles + 1e-9}, "phi.2"},
		{make([]float64, MaxListed+1), "phi"},
	} {
		if got := fieldOf((FramesRequest{src, c.phi}).Validate()); got != c.field {
			t.Errorf("φ %v: refused %q, want %q", len(c.phi), got, c.field)
		}
	}
}

func TestGridHoldsEverySeam(t *testing.T) {
	for _, c := range [][2]int{{1, 1}, {1, 3}, {2, 120}, {3, 7}} {
		g := Grid(c[0], c[1])
		if len(g) != 4*c[0]*c[1]+1 || g[0] != 0 || g[len(g)-1] != float64(4*c[0]) {
			t.Fatalf("grid %v: %d instants from %g to %g", c, len(g), g[0], g[len(g)-1])
		}
		for k := 0; k <= 4*c[0]; k++ {
			if g[k*c[1]] != float64(k) {
				t.Errorf("grid %v: seam %d is %g", c, k, g[k*c[1]])
			}
		}
		for i := 1; i < len(g); i++ {
			if !(g[i] > g[i-1]) {
				t.Fatalf("grid %v not increasing at %d", c, i)
			}
		}
	}
}

// The roll of a source of radius r is the unit roll scaled: turns
// unchanged, lengths times r, the envelope's fraction unchanged; and an
// instant asked for alone is the same frame as in a list.
func TestSampleScalesWithTheRadius(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	phis := []float64{0, 0.25, 0.999, 1, 1.5, 2, 3.75, 4, 5.5}
	unit := roll.Sample(1, phis)
	const r = 2.5
	s := roll.Sample(r, phis)
	same := func(name string, a, b []float64, k func(i int) float64) {
		t.Helper()
		if len(a) != len(b) {
			t.Fatalf("%s: %d and %d values", name, len(a), len(b))
		}
		for i := range a {
			want := b[i] * k(i)
			if a[i] != want && !(math.IsInf(a[i], 0) && a[i] == b[i]) {
				t.Errorf("%s[%d] = %g, want %g", name, i, a[i], want)
			}
		}
	}
	same("poses", s.Poses, unit.Poses, func(i int) float64 {
		if i%12 >= 9 {
			return r
		}
		return 1
	})
	same("ends", s.Ends, unit.Ends, func(int) float64 { return r })
	same("support", s.Support, unit.Support, func(int) float64 { return r })
	same("slip", s.Slip, unit.Slip, func(int) float64 { return r })
	same("envelope", s.Envelope, unit.Envelope, func(int) float64 { return 1 })
	for i, phi := range phis {
		one := roll.Sample(r, []float64{phi})
		for k := range 12 {
			if one.Poses[k] != s.Poses[12*i+k] {
				t.Fatalf("φ = %g alone: pose[%d] %g, in a list %g", phi, k, one.Poses[k], s.Poses[12*i+k])
			}
		}
	}
	// The floor stays the floor: every contact end at height zero, to
	// rounding at the radius's scale.
	for i := 2; i < len(s.Ends); i += 3 {
		if math.Abs(s.Ends[i]) > 1e-14*r {
			t.Errorf("contact end %d at height %g", i/3, s.Ends[i])
		}
	}
}

// The reference surface's rulings: P1 on C1, P2 on C2, each √3 r long,
// each normal the supporting plane's, touching the body; the first and
// last are the same ruling, and each seam's comes from the sheet before.
func TestRulingsSampleTheReferenceSurface(t *testing.T) {
	const r = 3.0
	const n = 6
	v := Rulings(r, n)
	if len(v) != 9*(4*n+1) {
		t.Fatalf("%d numbers", len(v))
	}
	for i := 0; i < len(v); i += 9 {
		p1, p2, nr := Vec{v[i], v[i+1], v[i+2]}, Vec{v[i+3], v[i+4], v[i+5]}, Vec{v[i+6], v[i+7], v[i+8]}
		c1, c2 := scale(Center1, r), scale(Center2, r)
		if math.Abs(norm(sub(p1, c1))-r) > 1e-13 || math.Abs(p1[2]) > 1e-13 {
			t.Errorf("ruling %d: P1 %v is off C1", i/9, p1)
		}
		if math.Abs(norm(sub(p2, c2))-r) > 1e-13 || math.Abs(p2[1]) > 1e-13 {
			t.Errorf("ruling %d: P2 %v is off C2", i/9, p2)
		}
		if math.Abs(norm(sub(p2, p1))-math.Sqrt(3)*r) > 1e-12 {
			t.Errorf("ruling %d: length %g", i/9, norm(sub(p2, p1)))
		}
		if math.Abs(norm(nr)-1) > 1e-14 {
			t.Errorf("ruling %d: normal of length %g", i/9, norm(nr))
		}
		h := r * Support(nr)
		if math.Abs(dot(nr, p1)-h) > 1e-12 || math.Abs(dot(nr, p2)-h) > 1e-12 {
			t.Errorf("ruling %d: the plane at %g misses the ends (%g, %g)", i/9, h, dot(nr, p1), dot(nr, p2))
		}
	}
	last := len(v) - 9
	for k := range 9 {
		if math.Abs(v[k]-v[last+k]) > 1e-14*r {
			t.Errorf("the cycle's last ruling differs from its first at %d: %g, %g", k, v[k], v[last+k])
		}
	}
	// E1+ and M2 at φ = 0 and 4; M1 and E2+ at φ = 1.
	want := map[int][2]Vec{
		0:     {{0, math.Sqrt(3) / 2 * r, 0}, {1.5 * r, 0, 0}},
		n:     {{-1.5 * r, 0, 0}, {0, 0, math.Sqrt(3) / 2 * r}},
		4 * n: {{0, math.Sqrt(3) / 2 * r, 0}, {1.5 * r, 0, 0}},
	}
	for j, w := range want {
		p1, p2 := Vec{v[9*j], v[9*j+1], v[9*j+2]}, Vec{v[9*j+3], v[9*j+4], v[9*j+5]}
		if norm(sub(p1, w[0])) > 1e-12 || norm(sub(p2, w[1])) > 1e-12 {
			t.Errorf("ruling %d: %v %v, want %v %v", j, p1, p2, w[0], w[1])
		}
	}
}

func TestCirclesAreClosedOfTheRadius(t *testing.T) {
	const r, chords = 0.5, 64
	v := Circles(r, chords)
	if len(v) != 6*(chords+1) {
		t.Fatalf("%d numbers", len(v))
	}
	for c, center := range []Vec{scale(Center1, r), scale(Center2, r)} {
		o := 3 * (chords + 1) * c
		for k := 0; k <= chords; k++ {
			p := Vec{v[o+3*k], v[o+3*k+1], v[o+3*k+2]}
			if math.Abs(norm(sub(p, center))-r) > 1e-15 || p[2-c] != 0 {
				t.Errorf("circle %d point %d: %v", c+1, k, p)
			}
		}
		if v[o] != v[o+3*chords] || v[o+1] != v[o+3*chords+1] || v[o+2] != v[o+3*chords+2] {
			t.Errorf("circle %d is not closed", c+1)
		}
	}
}
