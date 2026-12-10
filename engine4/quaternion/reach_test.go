package quaternion

import (
	"math"
	"testing"
)

// c = 0's shell at level N is the 3-sphere of radius ρ = 1024^(2^−N), so
// its reach along every normal is ρ: the engine's lies between ρ and ρ
// plus its margin, whatever the angles. The margin is two cells of a
// 64-cell grid over the coarse shell's box, at most ρ + two coarse cells
// (2·2/32, the escape radius being 2), on each side.
func TestReachOfTheSphere(t *testing.T) {
	for _, tc := range []struct {
		level  float64
		angles [6]float64
	}{{4, [6]float64{}}, {4, [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}}, {6, [6]float64{0, 0, 0, 1.1, 0, 0}}} {
		e, err := Reach(Quat{}, tc.angles, tc.level, MaxBudget)
		if err != nil {
			t.Fatal(err)
		}
		rho := math.Pow(1024, math.Exp2(-tc.level))
		// The coarse box is found by solved vertices, each within 10⁻⁶ of an edge.
		margin := 2*2*(rho+2*2*2.0/32)/64 + 1e-6
		if e.Reach < rho || e.Reach > rho+margin {
			t.Fatalf("level %v, angles %v: reach %v, want [%v, %v]", tc.level, tc.angles, e.Reach, rho, rho+margin)
		}
	}
}

// The reach is where the slices run out. The reference is the slices of
// the set itself, at the study's grid, not the symmetry the reach is
// computed with: both offsets ±E are empty, and stepping inward from each
// finds the shell within a little more than the margin.
func TestReachIsWhereSlicesRunOut(t *testing.T) {
	if testing.Short() {
		t.Skip("slices a dozen grids")
	}
	for _, tc := range []struct {
		name   string
		c      Quat
		angles [6]float64
	}{
		// The normal is k: the reach is the set's radius about span{1, i}.
		{"rabbit", Quat{-0.122561, 0.744862}, [6]float64{}},
		// Tilted into q₀ and q₁: the support mixes all three coordinates.
		{"tilted", Quat{-0.8, 0.156}, [6]float64{0, 0, 0, 0.6, 0, 0}},
		// Im c off every axis, and a normal off the parameter's axis.
		{"four components", Quat{-0.291, -0.399, 0.339, 0.437}, [6]float64{0, 0, 0, 0, 0.4, 0}},
		// A real parameter turns the complex set about the real axis.
		{"real", Quat{-1}, [6]float64{0, 0, 0, 0.9, 0, 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e, err := Reach(tc.c, tc.angles, 12, MaxBudget)
			if err != nil {
				t.Fatal(err)
			}
			slice := func(h float64) int {
				q := Request{C: tc.c, Angles: tc.angles, Slice: h, Window: 1.6, Cells: 48, Cap: 15, Level: 12, Budget: MaxBudget}
				return len(compute(t, q).Shell.Triangles)
			}
			for _, sign := range []float64{-1, 1} {
				if n := slice(sign * e.Reach); n != 0 {
					t.Fatalf("the slice at %v has %d triangles, want none", sign*e.Reach, n/3)
				}
				// The first nonempty slice stepping inward.
				h := e.Reach
				for h > 0 && slice(sign*h) == 0 {
					h -= 0.02
				}
				if e.Reach-h > 0.16 {
					t.Fatalf("side %v: the slices are empty from %v, past the reach %v by more than the margin", sign, h, e.Reach)
				}
			}
		})
	}
}

// A passage frame at progress p is the slice at h = E(2p − 1): the
// request's own slice offset is ignored, the reply records both, and the
// middle frame is the slice at 0, bit for bit.
func TestPassageFrames(t *testing.T) {
	c := Quat{-0.122561, 0.744862}
	q := Request{C: c, Angles: [6]float64{0, 0, 0, 0.3, 0, 0}, Slice: 0.7, Window: 1.6, Cells: 32, Cap: 64, Level: 12, Budget: MaxBudget, Sections: 3, Solve: 8}
	e, err := Reach(c, q.Angles, q.Level, q.Budget)
	if err != nil {
		t.Fatal(err)
	}
	at := func(p float64) *Slice {
		r := q
		r.Passage = &p
		return compute(t, r)
	}
	for _, p := range []float64{0, 1} {
		s := at(p)
		if s.Extent == nil || *s.Extent != e || s.Request.Slice != e.Reach*(2*p-1) {
			t.Fatalf("p %v: extent %+v at %v, want %+v at %v", p, s.Extent, s.Request.Slice, e, e.Reach*(2*p-1))
		}
		if len(s.Shell.Triangles) != 0 {
			t.Fatalf("p %v: the passage's end has %d triangles", p, len(s.Shell.Triangles)/3)
		}
	}
	middle, still := at(0.5), q
	still.Slice = 0
	plain := compute(t, still)
	if len(middle.Shell.Positions) == 0 || len(middle.Shell.Positions) != len(plain.Shell.Positions) {
		t.Fatalf("the middle frame has %d coordinates, the slice at 0 %d", len(middle.Shell.Positions), len(plain.Shell.Positions))
	}
	for i, x := range middle.Shell.Positions {
		if x != plain.Shell.Positions[i] {
			t.Fatalf("coordinate %d: %v, want %v", i, x, plain.Shell.Positions[i])
		}
	}
	for _, p := range []float64{-0.1, 1.5, math.NaN()} {
		r := q
		r.Passage = &p
		if _, err := Compute(r); err == nil {
			t.Fatalf("progress %v was accepted", p)
		}
	}
}

// The reach is a function of c, the normal and the level alone: asking
// again, or after another study, gives the same value, and a budget too
// small for its slices is refused rather than guessed.
func TestReachIsDeterministicAndBounded(t *testing.T) {
	a := [6]float64{0, 0, 0, 0.6, 0, 0}
	first, err := Reach(Quat{-0.8, 0.156}, a, 12, MaxBudget)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Reach(Quat{-1}, a, 12, MaxBudget); err != nil {
		t.Fatal(err)
	}
	again, _ := Reach(Quat{-0.8, 0.156}, a, 12, MaxBudget)
	if again != first {
		t.Fatalf("reach %v, then %v", first, again)
	}
	if _, err := Reach(Quat{-0.8, 0.156}, a, 12, 1000); err == nil {
		t.Fatal("a reach within 1,000 attempts was accepted")
	}
}

// A low level's shell reaches past the escape radius: the search window
// doubles until it holds the shell, up to the largest slice offset, and a
// shell beyond that is reported clipped there. For c = 0 at level 2 the
// sphere's radius is 1024^¼ ≈ 5.66, at level 1 it is 32.
func TestReachOfALargeShell(t *testing.T) {
	e, err := Reach(Quat{}, [6]float64{}, 2, MaxBudget)
	if err != nil {
		t.Fatal(err)
	}
	rho := math.Pow(1024, 0.25)
	if e.Clipped || e.Reach < rho || e.Reach > rho+0.6 {
		t.Fatalf("level 2: %+v, want %v plus the margin", e, rho)
	}
	e, err = Reach(Quat{}, [6]float64{}, 1, MaxBudget)
	if err != nil {
		t.Fatal(err)
	}
	if !e.Clipped || e.Reach != maxSlice {
		t.Fatalf("level 1: %+v, want clipped at %v", e, maxSlice)
	}
}
