package physical

import (
	"math"
	"math/cmplx"
	"slices"
	"testing"
)

// terraceEdgesOf are the upper edges of a stepped solid's walls above a height: the places
// of their ends, once each, by the height of the terrace they bound.
func terraceEdgesOf(m *Mesh, above float64) map[float64]map[complex128]bool {
	out := map[float64]map[complex128]bool{}
	at := func(v [3]float64) complex128 { return complex(v[0], v[1]) }
	for i := 0; i < len(m.T); i += 3 {
		v := [3][3]float64{m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])}
		// Upright: its corners lie on a line in the plan.
		if v[0][2] == v[1][2] && v[1][2] == v[2][2] {
			continue
		}
		for e := range 3 {
			a, b, c := v[e], v[(e+1)%3], v[(e+2)%3]
			if a[2] != b[2] || a[2] <= above || c[2] > a[2] {
				continue // the foot of the wall above
			}
			if out[a[2]] == nil {
				out[a[2]] = map[complex128]bool{}
			}
			out[a[2]][at(a)], out[a[2]][at(b)] = true, true
		}
	}
	return out
}

// The dome's light is round, so each terrace's edge is a circle about the plaque's middle,
// however closely the walls crowd. The settings are steep enough that a grid step crosses
// several terraces at once, where one crossing for them all would notch every wall by as
// much as they lie apart.
func TestTerraceWallsAreRound(t *testing.T) {
	for _, blur := range []float64{.8, .9, 1.5} {
		for _, draft := range []bool{false, true} {
			q := lightRequest(domeGlass(), Light{High: 6, Blur: blur, Transfer: LightLog, Contrast: 20, Full: 200, Levels: 8, Terraces: 5, Draft: draft})
			s := builtLight(t, q)
			circles, worst := 0, 0.0
			for _, places := range terraceEdgesOf(s.Solid, s.Levels.Rest) {
				var radii []float64
				for a := range places {
					radii = append(radii, cmplx.Abs(a))
				}
				slices.Sort(radii)
				// A terrace may have several circles, further apart than a notch is deep.
				for from, k := 0, 1; k <= len(radii); k++ {
					if k < len(radii) && radii[k]-radii[k-1] <= .1 {
						continue
					}
					mean, square := 0.0, 0.0
					for _, r := range radii[from:k] {
						mean += r / float64(k-from)
					}
					for _, r := range radii[from:k] {
						square += (r - mean) * (r - mean) / float64(k-from)
					}
					circles++
					worst, from = math.Max(worst, math.Sqrt(square)), k
				}
			}
			if circles < 6 {
				t.Fatalf("only %d circles", circles)
			}
			t.Logf("blur %v, draft %v: %.3g of a step", blur, draft, worst/s.Grid)
			if worst > .1*s.Grid {
				t.Errorf("blur %v, draft %v: a circle's radius wavers by %.3g mm RMS on a %.3g mm grid", blur, draft, worst, s.Grid)
			}
		}
	}
}

// Two roots' basins meet along the straight line between them, so a terrace of their ridge
// ends at two lines, as far from it as the ridge's own formula says.
func TestTerraceWallsOfAStraightRidge(t *testing.T) {
	q := basinsRequest(rootsAt(cmplx.Rect(1, .37), -cmplx.Rect(1, .37)), Basins{Reading: ReadBorders, High: 6, Width: .9, Terraces: 6})
	s := builtBasins(t, q)
	ends := .45 / math.Sqrt(1-math.Sqrt(.5))
	tier := map[float64]int{}
	for _, l := range s.ClimbReport.Landings {
		tier[l.Top] = l.From
	}
	all, off := 0, 0.0
	for top, places := range terraceEdgesOf(s.Solid, s.Levels.Rest) {
		want := ends * math.Sqrt(1-math.Sqrt((float64(tier[top])-.5)/6))
		for a := range places {
			if cmplx.Abs(a) > 54 {
				continue // the border's own wall
			}
			d := math.Abs(real(a * cmplx.Rect(1, -.37)))
			off += (d - want) * (d - want)
			all++
		}
	}
	if len(tier) != 6 || all < 200 {
		t.Fatalf("%d terraces, %d places", len(tier), all)
	}
	off = math.Sqrt(off / float64(all))
	t.Logf("%d places, %.3g of a step", all, off/s.Grid)
	if off > .1*s.Grid {
		t.Errorf("walls stand %.3g mm RMS from their lines on a %.3g mm grid", off, s.Grid)
	}
}

// cutInto is a field cut into four terraces 3 mm high in all, on a 0.5 mm grid.
func cutInto(t *testing.T, share func(x complex128) float64) *Mesh {
	t.Helper()
	q := lightRequest(domeGlass(), Light{High: 3, Terraces: 4})
	q.Grid = .5
	levels, err := evenLevels(4, 3, "light.terraces", q)
	if err != nil {
		t.Fatal(err)
	}
	s := &PlanarSolid{Radius: 20, Levels: Levels{Rest: 1.6}}
	m, err := s.terraces(share, levels, 17, q, DensityLimits, &FieldError{"light.full", "nothing"})
	if err != nil {
		t.Fatal(err)
	}
	if r := Check(m, DensityLimits); r.Components != 1 {
		t.Fatalf("%+v", r)
	}
	return m
}

// Where four slopes meet in the middle of a cell, its high corners join across it if the
// middle is on their terrace, and its low ones if not, though the cell holds several. Where
// no node stands on the two terraces between, they are left out and the middle takes the
// nearer of those either side.
func TestTerraceWallsAtASaddle(t *testing.T) {
	for k := range 40 {
		all := k < 24
		at := complex(.25+.5*float64(k%7-3), .25+.5*float64(k%5-2))
		middle, want := .625-.004, 1.6+.75*2
		if k%2 == 0 {
			middle, want = .625+.004, 1.6+.75*3
		}
		if !all {
			want = map[bool]float64{true: 1.6 + .75*4, false: 1.6 + .75}[k%2 == 0]
		}
		z := tallAt(cutInto(t, func(x complex128) float64 {
			d := x - at
			if all && cmplx.Abs(d) > 3 {
				return math.Max(0, math.Min(1, .5+real(x)/30)) // somewhere for each terrace to stand
			}
			return math.Max(0, math.Min(1, middle+5*real(d)*imag(d)))
		}))
		if h, _ := z(at); math.Abs(h-want) > .11 {
			t.Errorf("at %v the middle, %v of full height, stands %v mm, not %v", at, middle, h, want)
		}
	}
}

// At the border every terrace ends in one wall, on its circle, however far the grid's
// nodes stand from it.
func TestTerraceWallsAtTheBorder(t *testing.T) {
	m := cutInto(t, func(x complex128) float64 {
		if real(x) < 0 {
			return .5
		}
		return 1
	})
	n := 0
	for _, places := range terraceEdgesOf(m, 1.6) {
		for a := range places {
			if r := cmplx.Abs(a); r > 14 && math.Abs(real(a)) > .6 {
				if n++; math.Abs(r-17) > .006 { // but where a corner is a hundredth of a step away
					t.Fatalf("the border's wall at %v is %v mm out", a, r)
				}
			}
		}
	}
	if n < 100 {
		t.Fatalf("only %d places", n)
	}
}

// Between nodes a terrace reads its field by a cubic: exactly what a slope or a bowl is,
// the nodes' own values at the nodes, and never past the corners of its cell, so that no
// speck appears where no node has one.
func TestTerraceWallsReadSmoothly(t *testing.T) {
	g := &densityGrid{n: 21, step: .5, off: offMiddle(.5), rho: make([]float64, 21*21)}
	bowl := func(x complex128) float64 { return 3 + .4*real(x) - .2*imag(x) + .3*real(x)*real(x) }
	for k := range g.rho {
		g.rho[k] = bowl(g.at(k%21, k/21))
	}
	for k := range 60 {
		x := complex(.07*float64(k)-2, 1.5-.05*float64(k))
		if real(x) < .5 {
			continue // about its lowest the bowl dips between nodes
		}
		if d := math.Abs(g.smooth(x) - bowl(x)); d > 1e-12 {
			t.Fatalf("at %v off by %v", x, d)
		}
	}
	for k := range g.rho {
		g.rho[k] = 0
		if k%21 > 10 {
			g.rho[k] = 1
		}
	}
	for k := range 400 {
		x := complex(.02*float64(k)-4, .013*float64(k)-2.5)
		if v := g.smooth(x); v < 0 || v > 1 {
			t.Fatalf("a step from 0 to 1 reads %v at %v", v, x)
		}
	}
	for k := range g.rho {
		if x := g.at(k%21, k/21); g.smooth(x) != g.rho[k] {
			t.Fatalf("node %v reads %v, holds %v", x, g.smooth(x), g.rho[k])
		}
	}
}
