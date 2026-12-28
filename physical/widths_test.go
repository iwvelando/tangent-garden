package physical

import (
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
	escapetime "tangentgarden/engine/escape"
)

// planOf samples a plan of tiers, 0 the lowest and −1 the floor, whose edges
// lie where tier changes along the grid's own lines.
func planOf(radius, h float64, tier func(x complex128) int) (*Grid, []int16) {
	n := 2*int(math.Ceil(radius/h)) + 5
	g := &Grid{X0: -float64(n-1) / 2 * h, Y0: -float64(n-1) / 2 * h, H: h, NX: n, NY: n}
	tiers := make([]int16, n*n)
	g.F = make([]float64, n*n)
	for k := range g.F {
		if t := tier(g.At(k%n, k/n)); t >= 0 {
			g.F[k], tiers[k] = -h, int16(t)
		} else {
			g.F[k] = h
		}
	}
	var failed bool
	g.terrace = &terraceEdges{failed: &failed, cross: func(k, l int) (float64, bool) {
		a, b := g.At(k%n, k/n), g.At(l%n, l/n)
		lo, hi, from := 0.0, 1.0, tier(a)
		for range 40 {
			if mid := (lo + hi) / 2; tier(a+complex(mid, 0)*(b-a)) == from {
				lo = mid
			} else {
				hi = mid
			}
		}
		return lo, true
	}}
	return g, tiers
}

func oneTier(in func(x complex128) bool) func(complex128) int {
	return func(x complex128) int {
		if in(x) {
			return 0
		}
		return -1
	}
}

// A strip, a neck, a lone island and an arm are too narrow just when no disk of
// the need passes, at any angle to the grid, and a corner that tapers is not.
func TestNarrowPartsAreWhatNoDiskOfTheNeedPasses(t *testing.T) {
	const need, h = 2.0, 0.2
	disk := func(x, c complex128, r float64) bool { return cmplx.Abs(x-c) < r }
	strip := func(w, long float64) func(complex128) bool {
		return func(x complex128) bool { return math.Abs(imag(x)) < w/2 && math.Abs(real(x)) < long }
	}
	wedge := func(degrees, r float64) func(complex128) bool {
		half := degrees / 2 * math.Pi / 180
		return func(x complex128) bool {
			return disk(x, 0, r) || real(x) > r*math.Sin(half) && math.Abs(imag(x)) < (r/math.Sin(half)-real(x))*math.Tan(half)
		}
	}
	for _, c := range []struct {
		name string
		in   func(complex128) bool
		// The kinds expected, and the width and place of the least.
		kinds []string
		width float64
		at    complex128
	}{
		{"a strip of the need", strip(need, 8), nil, 0, 0},
		{"a wide strip", strip(3, 8), nil, 0, 0},
		{"a thin strip", strip(1.2, 8), []string{narrowPiece}, 1.2, cmplx.NaN()},
		{"a disk of the need", func(x complex128) bool { return disk(x, 0, need/2+0.01) }, nil, 0, 0},
		{"a small disk", func(x complex128) bool { return disk(x, 3, 0.6) }, []string{narrowPiece}, 1.2, 3},
		{"two lobes on a neck", func(x complex128) bool { return disk(x, -5, 3) || disk(x, 5, 3) || strip(1.2, 5)(x) }, []string{narrowNeck}, 1.2, cmplx.NaN()},
		{"two lobes on a wide neck", func(x complex128) bool { return disk(x, -5, 3) || disk(x, 5, 3) || strip(2.1, 5)(x) }, nil, 0, 0},
		// The disks that fit on either side overlap across so short a neck, so
		// what they cover leaves nothing out of it.
		{"a slab two blades pinch", func(x complex128) bool {
			return strip(8, 8)(x) && !(math.Abs(real(x)) < 0.15 && math.Abs(imag(x)) > 0.6)
		}, []string{narrowNeck}, 1.2, 0},
		// The disk still passes from one side to the other, the long way around.
		{"a ring pinched at one place", func(x complex128) bool {
			return math.Abs(cmplx.Abs(x)-7) < 2 && !(math.Abs(imag(x)) < 0.15 && real(x) > 0 && math.Abs(real(x)-7) > 0.6)
		}, []string{narrowNeck}, 1.2, 7},
		{"a ring", func(x complex128) bool { return math.Abs(cmplx.Abs(x)-7) < 2 }, nil, 0, 0},
		{"a lobe with a long arm", func(x complex128) bool { return disk(x, -5, 3) || strip(1.2, 8)(x) && real(x) > -5 }, []string{narrowArm}, 1.2, cmplx.NaN()},
		{"a lobe with a short stub", func(x complex128) bool { return disk(x, -5, 3) || strip(1.2, 1)(x+1.9) && real(x) > -5 }, nil, 0, 0},
		{"a corner of 60 degrees", wedge(60, 6), nil, 0, 0},
		{"a needle of 14 degrees", wedge(14, 1.5), []string{narrowArm}, 0, cmplx.NaN()},
	} {
		for _, turn := range []float64{0, 0.3, math.Pi / 4} {
			g, tiers := planOf(15, h, oneTier(func(x complex128) bool { return c.in(x * cmplx.Rect(1, turn)) }))
			r := g.sections(tiers).raised(0, need, 1e9, false)
			var kinds []string
			for _, p := range r.parts {
				kinds = append(kinds, p.kind)
			}
			if !slices.Equal(kinds, c.kinds) {
				t.Errorf("%s, turned %.1f: %v, want %v", c.name, turn, r.parts, c.kinds)
				continue
			}
			if len(kinds) == 0 {
				continue
			}
			if p := r.parts[0]; c.width > 0 && math.Abs(p.width-c.width) > 1.5*h {
				t.Errorf("%s, turned %.1f: %.2f mm wide, want %.2f", c.name, turn, p.width, c.width)
			} else if !cmplx.IsNaN(c.at) && cmplx.Abs(p.at*cmplx.Rect(1, turn)-c.at) > 2*h {
				t.Errorf("%s, turned %.1f: at %v, want %v", c.name, turn, p.at*cmplx.Rect(1, turn), c.at)
			}
		}
	}
}

// Two strokes as wide as the need meet in a notch, whose narrow end the grid cuts
// into stray holes. A hole that small makes no neck; a larger one near an edge does.
func TestANotchCutOffBySamplingIsNoNeck(t *testing.T) {
	const need, h = 2.0, 0.2
	for _, degrees := range []float64{15, 20, 30, 45, 60, 100} {
		for turn := range 40 {
			o := complex(0.017*float64(turn), 0.031*float64(turn))
			along := func(x, d complex128) float64 {
				u := math.Min(1, math.Max(0, real((x-o)*cmplx.Conj(d))/100))
				return cmplx.Abs(x - o - d*complex(u, 0))
			}
			a := cmplx.Rect(10, 0.157*float64(turn))
			b := a * cmplx.Rect(1, degrees*math.Pi/180)
			g, tiers := planOf(14, h, oneTier(func(x complex128) bool { return min(along(x, a), along(x, b)) < need/2 }))
			if r := g.sections(tiers).raised(0, need, 1e9, false); len(r.parts) > 0 {
				t.Errorf("a notch of %g degrees, turned %d: %v", degrees, turn, r.parts)
			}
		}
	}
	g, tiers := planOf(14, h, oneTier(func(x complex128) bool { return cmplx.Abs(x) < 8 && cmplx.Abs(x-6.4) > 0.6 }))
	if r := g.sections(tiers).raised(0, need, 1e9, false); len(r.parts) != 1 || r.parts[0].kind != narrowNeck || math.Abs(r.parts[0].width-1) > 1.5*h {
		t.Errorf("a hole a millimeter from the edge: %v", r.parts)
	}
}

// Each landing's section is measured with all that stands over it, and the
// channels in it by the same rule.
func TestNarrowPartsAreSoughtOnEveryLevelAndInTheChannels(t *testing.T) {
	tier := func(x complex128) int {
		switch {
		case math.Abs(imag(x)) < 0.5 && math.Abs(real(x)) < 6:
			return 1 // a rib one millimeter wide on a broad disk
		case cmplx.Abs(x) < 9 && !(math.Abs(real(x)) < 0.4 && imag(x) > 2): // slotted
			return 0
		}
		return -1
	}
	g, tiers := planOf(15, 0.2, tier)
	if r := g.sections(tiers).raised(0, 2, 1e9, false); len(r.parts) != 0 {
		t.Errorf("the disk under the rib: %v", r.parts)
	}
	if r := g.sections(tiers).raised(1, 2, 1e9, false); len(r.parts) != 1 || math.Abs(r.parts[0].width-1) > 0.3 {
		t.Errorf("the rib: %v", r.parts)
	}
	if r := g.sections(tiers).channels(0, 1.2, 14, false); len(r.parts) != 1 || math.Abs(r.parts[0].width-0.8) > 0.3 {
		t.Errorf("the slot: %v", r.parts)
	}
	if r := g.sections(tiers).channels(0, 0.7, 14, false); len(r.parts) != 0 {
		t.Errorf("a slot wide enough: %v", r.parts)
	}
}

// dendrite is #956's: the set at c = i, whose levels run out along its hairs.
func dendrite(levels ...float64) FractalSolidRequest {
	src := juliaSource(levels...)
	src.Contour.C = engine.Vec{Y: 1}
	src.Contour.Iterations = 500
	src.Contour.View = escapetime.View{Span: 3.2, Width: 1280, Height: 1280}
	return terraced(stepped(src, 2, false))
}

func checkByID(s *PlanarSolid, id string) (CheckItem, bool) {
	i := slices.IndexFunc(s.Checks, func(c CheckItem) bool { return c.ID == id })
	if i < 0 {
		return CheckItem{}, false
	}
	return s.Checks[i], true
}

// A terraced relief has no line, so it claims no line's width: it measures its
// terraces' own (#956).
func TestTerracesAreMeasuredForThemselves(t *testing.T) {
	for _, c := range []struct {
		name string
		q    FractalSolidRequest
		ok   bool
	}{
		{"a dendrite's bands thin along its hairs", dendrite(5, 8, 11), false},
		{"circles", func() FractalSolidRequest {
			src := juliaSource(4, 5, 6)
			src.Contour.C = engine.Vec{}
			return terraced(stepped(src, 2, false))
		}(), true},
	} {
		s := buildFractal(t, c.q)
		if line, ok := checkByID(s.PlanarSolid, "line"); ok {
			t.Errorf("%s: claims a line's width, %s", c.name, line.Detail)
		}
		w, ok := checkByID(s.PlanarSolid, "terrace-widths")
		if !ok || !w.Required || (w.Status == StatusPass) != c.ok || s.Validated != c.ok {
			t.Errorf("%s: %+v, validated %v", c.name, w, s.Validated)
		}
		if !c.ok && (!(w.Value > 0) || !(w.Value < w.Limit) || len(s.Problems) == 0 || !strings.Contains(w.Detail, "mm")) {
			t.Errorf("%s: %+v, with %d places marked", c.name, w, len(s.Problems))
		}
	}
	// Raised lines keep theirs, which holds by construction.
	flat := dendrite(5, 8, 11)
	flat.Steps = nil
	if s := buildFractal(t, flat); func() bool { _, ok := checkByID(s.PlanarSolid, "line"); return !ok }() {
		t.Error("raised lines lost their width's check")
	}
}
