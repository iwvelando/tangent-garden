package physical

import (
	"encoding/json"
	"fmt"
	"math"
	"math/cmplx"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
)

// packing asks for a garden whose generations climb, each four layers past the
// last, from a millimeter above a 1.6 mm floor.
func packing(t *testing.T, order string, g engine.GardenRequest) PlanarSolidRequest {
	t.Helper()
	if g.MaxCircles == 0 {
		g.MaxCircles = 5000
	}
	q := planarRequest(t, PlanarGarden)
	q.Source.Garden = raw(t, g)
	q.Design.Relief = 1
	q.Design.Simplify = true
	q.Births = &Births{Order: order, Layers: 4}
	return q
}

func asymmetric(depth int) engine.GardenRequest {
	return engine.GardenRequest{Seed: "-6,11,14,15", Depth: depth, MinRadius: 0.004}
}

// born is a printed circle with its rank worked out from its ancestry alone:
// one more than the latest of the three it was born between.
type born struct {
	id         string
	center     complex128 // in millimeters
	r          float64
	generation int
}

// packingTruth lists the circles a relief printed, from the packing itself.
func packingTruth(t *testing.T, s *PlanarSolid, g engine.GardenRequest) []born {
	t.Helper()
	if g.MaxCircles == 0 {
		g.MaxCircles = 5000
	}
	r, err := engine.ComputeGarden(g)
	if err != nil {
		t.Fatal(err)
	}
	printed := map[string]bool{}
	for _, p := range s.Paths {
		printed[p.ID] = true
	}
	ranks := make([]int, len(r.X))
	var out []born
	for i, p := range gardenPaths(r) {
		for _, k := range r.Parents[i] {
			if k >= 0 {
				ranks[i] = max(ranks[i], ranks[int(k)]+1)
			} else if i >= max(4, r.Seeds) {
				ranks[i] = max(ranks[i], 1) // a first gap's virtual side
			}
		}
		if printed[p.id] {
			out = append(out, born{p.id, p.center * complex(s.Scale, 0), p.radius * s.Scale, ranks[i]})
		}
	}
	if len(out) != len(printed) {
		t.Fatalf("%d of %d printed circles are the packing's", len(out), len(printed))
	}
	return out
}

func latest(of []born) int {
	g := 0
	for _, c := range of {
		g = max(g, c.generation)
	}
	return g
}

// stands compares a mesh with the circles, by their distances alone, at the
// nodes of a lattice of its own: on a band the highest circle's top, and in a
// gap the floor, or where removal filled it the top of a circle beside it no
// higher than any other there. Heights count from the bed. A band is read to 0.05
// mm of its edges, a filled gap to about a step of the grid, which is all that
// places it.
func stands(t *testing.T, s *PlanarSolid, m *Mesh, of []born, top func(generation int) float64) {
	t.Helper()
	const h = 0.4307
	n := int(2*s.Radius/h) | 1
	got := surface(m, h, n)
	probes, filled, overlaps, seen := 0, 0, 0, map[int]bool{}
	for j := range n {
		for i := range n {
			x := complex((float64(i)-float64(n-1)/2)*h, (float64(j)-float64(n-1)/2)*h)
			if cmplx.Abs(x) > s.Radius-0.2 {
				continue
			}
			want, clear, on := 0.0, math.Inf(1), 0
			beside, reach := math.Inf(1), false // reach: a circle is just near enough to count
			for _, c := range of {
				d := math.Abs(cmplx.Abs(x-c.center)-c.r) - 1
				clear = math.Min(clear, math.Abs(d))
				if d <= 0 {
					want, on = math.Max(want, top(c.generation)), on+1
				}
				if d <= s.Cells.Need {
					beside = math.Min(beside, top(c.generation))
				}
				reach = reach || math.Abs(d-s.Cells.Need) < s.Grid
			}
			if clear < 0.05 {
				continue
			}
			probes++
			z := got[j*n+i]
			switch {
			case on > 0:
				if on > 1 {
					overlaps++
				}
				for _, c := range of {
					if want == top(c.generation) {
						seen[c.generation] = true
					}
				}
				if math.Abs(z-want) > 1e-6 {
					t.Fatalf("%.6f mm high at %.2f under %d bands, want %.6f", z, x, on, want)
				}
			case math.Abs(z-s.Levels.Rest) > 1e-6:
				if filled++; clear > 0.15 && !reach && math.Abs(z-beside) > 1e-6 {
					t.Fatalf("a filled gap at %.2f stands %.6f mm high, its lowest circle %.6f", x, z, beside)
				}
			}
		}
	}
	if probes < 20000 || overlaps < 20 || filled < 20 || len(seen) != latest(of)+1 {
		t.Errorf("%d probes, %d on two bands, %d in filled gaps, met generations %v", probes, overlaps, filled, seen)
	}
}

// Every circle of a packing with no symmetry stands by the generation it was
// born in, one step past the generation before, and reversed the first stand
// highest and the last that prints at the low rise. The heights are read from
// the 3MF, and from distances to the circles alone.
func TestBirthsStandByGeneration(t *testing.T) {
	for _, order := range []string{OrderUp, OrderDown} {
		q := packing(t, order, asymmetric(8))
		q.Diameter = 160
		s := buildPlanar(t, q)
		validated(t, s)
		soundMesh(t, s.Solid)
		m, _, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		of := packingTruth(t, s, asymmetric(8))
		last := latest(of)
		if last < 3 {
			t.Fatalf("only %d generations print", last)
		}
		top := func(g int) float64 {
			if order == OrderDown {
				g = last - g
			}
			return 2.6 + 0.8*float64(g)
		}
		stands(t, s, m, of, top)
		r := s.ClimbReport
		if len(r.Landings) != last+1 || len(r.Births.Generations) != 9 {
			t.Fatalf("%d landings over generations %+v", len(r.Landings), r.Births.Generations)
		}
		if math.Abs(s.Top-top(last*map[string]int{OrderUp: 1, OrderDown: 0}[order])) > 1e-9 {
			t.Errorf("a top of %g mm", s.Top)
		}
		for g, b := range r.Births.Generations {
			here := 0
			for _, c := range of {
				if c.generation == g {
					here++
				}
			}
			if b.Generation != g || b.Circles != here || here > 0 && math.Abs(b.Top-top(g)) > 1e-9 || here == 0 && (b.Top != 0 || b.Left == 0) {
				t.Errorf("generation %d: %+v, %d printed", g, b, here)
			}
		}
	}
}

// Rank is neither size nor the order circles are drawn in: circles of one
// radius born in different generations stand apart, and a later generation's
// circle can be the larger.
func TestBirthsAreNotSizes(t *testing.T) {
	q := packing(t, OrderUp, asymmetric(8))
	q.Diameter = 240
	s := buildPlanar(t, q)
	of := packingTruth(t, s, asymmetric(8))
	at := map[string]float64{}
	for i := 0; i < len(s.ClimbReport.Births.Circles); i += BirthNumbers {
		c := s.ClimbReport.Births.Circles[i:]
		for _, b := range of {
			if cmplx.Abs(b.center-complex(c[3], c[4])) < 1e-9 {
				at[b.id] = heightOver(s.Solid, b.center+complex(0, b.r))
				if int(c[1]) != b.generation || math.Abs(c[5]-b.r) > 1e-9 {
					t.Errorf("%s is listed as generation %g, radius %g", b.id, c[1], c[5])
				}
			}
		}
	}
	if len(at) != len(of) {
		t.Fatalf("%d of %d circles are listed", len(at), len(of))
	}
	larger := 0
	for _, a := range of {
		for _, b := range of {
			if a.r > b.r*1.05 && a.generation > b.generation {
				larger++
			}
		}
	}
	if larger == 0 {
		t.Error("no later circle is larger than an earlier one: the fixture shows nothing")
	}
	// The original's 1/14 and 1/15 pairs aside, equal radii of two generations.
	g := engine.GardenRequest{Seed: "-1,3,3,3,3,3,3,3", Depth: 10, MinRadius: 0.004}
	q = packing(t, OrderUp, g)
	q.Diameter = 240
	s = buildPlanar(t, q)
	same := 0
	for _, a := range packingTruth(t, s, g) {
		for _, b := range packingTruth(t, s, g) {
			if a.generation < b.generation && math.Abs(a.r-b.r) < 1e-9 {
				same++
				za, zb := heightOver(s.Solid, a.center+cmplx.Rect(a.r, 0.7)), heightOver(s.Solid, b.center+cmplx.Rect(b.r, 0.7))
				if zb-za < 0.8-1e-9 {
					t.Errorf("%s and %s, one size, stand at %g and %g mm", a.id, b.id, za, zb)
				}
			}
		}
	}
	if same == 0 {
		t.Error("no two generations share a size: the fixture shows nothing")
	}
}

// Another generation leaves every rank as it was: climbing up, no circle
// moves; reversed, all of them rise by its one step. So does a finer cutoff.
func TestBirthsAnotherGeneration(t *testing.T) {
	tops := func(order string, depth int) map[string]float64 {
		q := packing(t, order, asymmetric(depth))
		q.Diameter = 120
		r := buildPlanar(t, q).ClimbReport.Births
		out := map[string]float64{}
		for i := 0; i < len(r.Circles); i += BirthNumbers {
			c := r.Circles[i:]
			out[fmt.Sprintf("%.9f %.9f", c[3], c[4])] = r.Generations[int(c[1])].Top
		}
		return out
	}
	for _, c := range []struct {
		order string
		rise  float64
	}{{OrderUp, 0}, {OrderDown, 0.8}} {
		two, three := tops(c.order, 2), tops(c.order, 3)
		if len(three) <= len(two) {
			t.Fatalf("%d circles, then %d", len(two), len(three))
		}
		for id, z := range two {
			if math.Abs(three[id]-z-c.rise) > 1e-9 {
				t.Errorf("%s: a circle at %g mm moved to %g", c.order, z, three[id])
			}
		}
	}
}

// Every wall follows its own circle, at the contacts too: a corner of a
// generation's top lies on one of that generation's bands, or, at the tip of the
// wedge where it runs out beside a taller circle, on that one's edge within a
// step of the grid. Two walls closer than nestedApart are one.
func TestBirthsWallsFollowTheirCircles(t *testing.T) {
	for _, order := range []string{OrderUp, OrderDown} {
		q := packing(t, order, asymmetric(8))
		q.Diameter, q.Design.Simplify = 160, false
		s := buildPlanar(t, q)
		of := packingTruth(t, s, asymmetric(8))
		all := s.ClimbReport.Births.Generations
		here := map[float64]int{}
		for _, b := range all {
			if b.Circles > 0 {
				here[b.Top] = b.Generation
			}
		}
		corners, tips := 0, 0
		for i := 0; i < len(s.Solid.V); i += 3 {
			top := s.Solid.V[i+2]
			g, ok := here[top]
			if !ok {
				continue
			}
			corners++
			x := complex(s.Solid.V[i], s.Solid.V[i+1])
			own, taller := math.Inf(1), math.Inf(1)
			for _, c := range of {
				off := math.Abs(cmplx.Abs(x-c.center)-c.r) - 1
				if c.generation == g {
					own = math.Min(own, off)
				} else if all[c.generation].Top > top {
					taller = math.Min(taller, math.Abs(off))
				}
			}
			if own < nestedApart+1e-3 {
				continue
			}
			if tips++; own > 1.5*s.Grid || taller > 0.01 {
				t.Errorf("%s: a corner of generation %d at %.2f lies %.3f mm off its circles and %.3f off a taller one's edge", order, g, x, own, taller)
			}
		}
		if corners < 2000 || tips > corners/200 {
			t.Errorf("%s: %d of %d corners are tips", order, tips, corners)
		}
	}
}

// A lower circle's own walls run on, flush, past every circle that rises from
// it. Beside the place where two circles touch, what shows of the lower tapers
// to nothing along the taller one's edge, thinner than any grid: just inside
// both edges of every circle, all the way round, the relief is as high as the
// highest band there.
func TestBirthsLeaveNoNotchAtTheContacts(t *testing.T) {
	for _, simplify := range []bool{true, false} {
		for _, order := range []string{OrderUp, OrderDown} {
			q := packing(t, order, asymmetric(8))
			q.Diameter, q.Design.Simplify = 120, simplify
			s := buildPlanar(t, q)
			of := packingTruth(t, s, asymmetric(8))
			all := s.ClimbReport.Births.Generations
			at := meshHeights(s.Solid)
			places, notched, first := 0, 0, complex128(0)
			for _, c := range of {
				for _, side := range []float64{-0.96, 0.96} {
					for k := range 720 {
						x := c.center + cmplx.Rect(c.r+side, 2*math.Pi*float64(k)/720)
						want, near := 0.0, false
						for _, o := range of {
							off := math.Abs(cmplx.Abs(x-o.center)-o.r) - 1
							if off <= 0 {
								want = math.Max(want, all[o.generation].Top)
							}
							near = near || math.Abs(off) < 0.03
						}
						if near {
							continue
						}
						if places++; at(x) < want-1e-6 {
							if notched++; notched == 1 {
								first = x
							}
						}
					}
				}
			}
			if notched > 0 || places < 10000 {
				t.Errorf("%s, removal %v: %d of %d places are notched, the first at %.2f", order, simplify, notched, places, first)
			}
		}
	}
}

// Rings strewn at random, touching, crossing and all but touching, on fine grids
// and coarse: the solid is closed and sound, and as high as the highest band
// wherever a grid's step can tell.
func TestBirthsRandomRings(t *testing.T) {
	rng := rand.New(rand.NewPCG(7, 77))
	compared := 0
	for k := range 60 {
		h := []float64{0.1, 0.2, 0.4}[k%3]
		plan := Plan{Outer: 28, Plaque: 30}
		var climbs []climbStroke
		n := 4 + rng.IntN(5)
		for i := range n {
			r := 2 + 9*rng.Float64()
			at := cmplx.Rect((26-r)*rng.Float64(), 2*math.Pi*rng.Float64())
			if i > 0 && k%2 == 0 {
				// Touching the one before, to a few hundredths of a millimeter.
				o := climbs[len(climbs)-1]
				at = o.a + cmplx.Rect(o.ring+r+0.06*(rng.Float64()-0.5), 2*math.Pi*rng.Float64())
				if cmplx.Abs(at)+r > 26 {
					at = o.a + cmplx.Rect(math.Abs(o.ring-r)+0.06*(rng.Float64()-0.5), 2*math.Pi*rng.Float64())
				}
				if cmplx.Abs(at)+r > 26 {
					continue
				}
			}
			s := float64(rng.IntN(5)) / 4
			climbs = append(climbs, climbStroke{a: at, b: at + complex(r, 0), s0: s, s1: s, ring: r})
			plan.Strokes = append(plan.Strokes, Circle(at, r, 1)...)
		}
		g, err := Sample(plan, h, 1.4+2*h, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		g.Clean()
		field := newClimbField(climbs, 1, 30, 30, 1, false, 28, 1.6, 1, 5, 0, newClimbLevels(equalLevels(5), 1.6, 1, 5, DefaultProfiles()[0]))
		m, _, err := field.climbSolid(g, Base{Radius: 30, Segments: 200}, 1.6, DefaultLimits)
		if err != nil {
			t.Errorf("%d: %v", k, err)
			continue
		}
		soundMesh(t, m)
		at := meshHeights(m)
		for range 4000 {
			x := cmplx.Rect(28*math.Sqrt(rng.Float64()), 2*math.Pi*rng.Float64())
			want, clear, cusp := 1.6, math.Inf(1), 0
			for _, c := range climbs {
				off := c.from(x) - 1
				if clear = math.Min(clear, math.Abs(off)); off <= 0 {
					want = math.Max(want, field.top(c.s0))
				}
				if math.Abs(off) < 1.5*h {
					cusp++
				}
			}
			// Between two edges a step apart the grid may round a corner off.
			if clear < 0.03 || cusp > 1 && clear < 1.5*h {
				continue
			}
			compared++
			if z := at(x); math.Abs(z-want) > 1e-6 {
				t.Fatalf("%d, a %g mm step: %.3f mm at %.3f, want %.3f", k, h, z, x, want)
			}
		}
	}
	if compared < 150_000 {
		t.Errorf("only %d places compared", compared)
	}
}

// meshHeights is heightOver for many points: the triangles by square
// millimeter.
func meshHeights(m *Mesh) func(complex128) float64 {
	cells := map[[2]int][]int{}
	cell := func(v float64) int { return int(math.Floor(v)) }
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		for x := cell(min(a[0], b[0], c[0])); x <= cell(max(a[0], b[0], c[0])); x++ {
			for y := cell(min(a[1], b[1], c[1])); y <= cell(max(a[1], b[1], c[1])); y++ {
				cells[[2]int{x, y}] = append(cells[[2]int{x, y}], i)
			}
		}
	}
	return func(x complex128) float64 {
		part := &Mesh{V: m.V}
		for _, i := range cells[[2]int{cell(real(x)), cell(imag(x))}] {
			part.T = append(part.T, m.T[i:i+3]...)
		}
		return heightOver(part, x)
	}
}

// Circles too small to print take no rank with them, on a plaque where whole
// generations leave.
func TestBirthsKeepRanksPastTheCutoff(t *testing.T) {
	small, large := packing(t, OrderUp, asymmetric(8)), packing(t, OrderUp, asymmetric(8))
	small.Diameter, large.Diameter = 60, 240
	a, b := buildPlanar(t, small).ClimbReport.Births, buildPlanar(t, large).ClimbReport.Births
	gone := 0
	for g := range a.Generations {
		if a.Generations[g].Circles == 0 && b.Generations[g].Circles > 0 {
			gone++
		} else if a.Generations[g].Top != b.Generations[g].Top {
			t.Errorf("generation %d stands at %g mm on the small plaque, %g on the large", g, a.Generations[g].Top, b.Generations[g].Top)
		}
	}
	if gone == 0 {
		t.Error("the small plaque keeps every generation: the fixture shows nothing")
	}
}

// An inversive view about a circle of generation 1 prints with that circle as
// its rim. Every circle keeps its identity and its generation, so the old
// enclosing circle stands with the seeds, inside the new rim.
func TestBirthsUnderInversion(t *testing.T) {
	g := engine.GardenRequest{Seed: engine.GardenSeed, Depth: 8, MinRadius: 0.004, Inversion: &engine.GardenInversion{X: -0.48, Y: 0.69, Radius: 0.7},
		Glide: &engine.GardenPoint{X: 0, Y: 1}}
	q := packing(t, OrderUp, g)
	q.Diameter = 160
	s := buildPlanar(t, q)
	validated(t, s)
	r := s.ClimbReport.Births
	source, err := engine.ComputeGarden(engine.GardenRequest{Seed: engine.GardenSeed, Depth: 8, MinRadius: 0.0005, MaxCircles: 5000})
	if err != nil {
		t.Fatal(err)
	}
	rank := map[string]int{}
	for i, p := range gardenPaths(source) {
		rank[p.id] = int(source.Generation[i])
	}
	// Each printed circle, from its own path and the list together.
	var of []born
	k := 0
	for _, p := range s.Paths {
		c := r.Circles[BirthNumbers*k:]
		k++
		if want, ok := rank[p.ID]; !ok || int(c[1]) != want {
			t.Errorf("%s is of generation %g, in the packing %d", p.ID, c[1], want)
		}
		of = append(of, born{p.ID, complex(c[3], c[4]), c[5], int(c[1])})
	}
	// The file asks for the packing under the inversion, not a moment of a glide.
	again, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if text := string(again.Source.Garden); strings.Contains(text, "glide") || strings.Contains(text, "window") || !strings.Contains(text, `"inversion"`) {
		t.Errorf("recorded %s", text)
	}
	rim := of[r.Rim]
	if rim.id != "circle/6,-3,4" || rim.generation != 1 || math.Abs(rim.r-(80-2-1)) > 1e-9 || cmplx.Abs(rim.center) > 1e-9 {
		t.Errorf("the rim is %+v", rim)
	}
	if i := slices.IndexFunc(of, func(c born) bool { return c.id == "circle/-1,0,0" }); i < 0 || of[i].generation != 0 || of[i].r > rim.r/1.2 {
		t.Error("the old enclosing circle has lost its place")
	}
	// Tangent circles still touch, at their new sizes.
	touching := 0
	for i := 0; i < len(r.Circles); i += BirthNumbers {
		for _, parent := range r.Circles[i+6 : i+9] {
			for j := 0; j < len(r.Circles); j += BirthNumbers {
				if a, b := r.Circles[i:], r.Circles[j:]; b[0] == parent && i/BirthNumbers != r.Rim && j/BirthNumbers != r.Rim {
					touching++
					if d := math.Hypot(a[3]-b[3], a[4]-b[4]); math.Abs(d-a[5]-b[5]) > 1e-6 {
						t.Fatalf("circles %g and %g part by %g mm", a[0], b[0], d-a[5]-b[5])
					}
				}
			}
		}
	}
	if touching < 20 {
		t.Errorf("%d contacts compared", touching)
	}
	stands(t, s, s.Solid, of, func(g int) float64 { return 2.6 + 0.8*float64(g) })
}

// The solid cut in the middle of each landing's first and last layers is the
// union of the bands of the circles born by then, by the circles' records.
func TestBirthsSections(t *testing.T) {
	q := packing(t, OrderUp, asymmetric(8))
	q.Diameter = 160
	s := buildPlanar(t, q)
	of := packingTruth(t, s, asymmetric(8))
	m, _, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	const h = 0.09
	above := make([]float64, latest(of)+1)
	for y := -s.Radius; y < s.Radius; y += h {
		for x := -s.Radius; x < s.Radius; x += h {
			g := -1
			for _, c := range of {
				if math.Abs(cmplx.Abs(complex(x, y)-c.center)-c.r) <= 1 {
					g = max(g, c.generation)
				}
			}
			for k := 0; k <= g; k++ {
				above[k] += h * h
			}
		}
	}
	for i, l := range s.ClimbReport.Landings {
		if i == 0 {
			continue // the filled gaps stand there too, on the lowest beside them
		}
		lo, hi := section(m, (float64(l.First)-0.5)*0.2), section(m, (float64(l.Layer)-0.5)*0.2)
		filled := 0.02 * above[i]
		if math.Abs(lo-hi) > 1e-6*lo || lo < 0.995*above[i] || lo > above[i]+filled {
			t.Errorf("landing %d: %g and %g mm², the circles %g", i+1, lo, hi, above[i])
		}
	}
}

// Birth moves heights and nothing else: the plan is the flat garden's, circle
// for circle, whichever way it climbs.
func TestBirthsKeepTheFlatPlan(t *testing.T) {
	up := packing(t, OrderUp, asymmetric(6))
	down, flat := up, up
	down.Births = &Births{Order: OrderDown, Layers: 4}
	flat.Births = nil
	a, b, c := buildPlanar(t, up), buildPlanar(t, down), buildPlanar(t, flat)
	want := section(c.Solid, 2)
	for _, s := range []*PlanarSolid{a, b} {
		if got := section(s.Solid, 2); math.Abs(got-want) > 1e-3*want {
			t.Errorf("a footprint of %g mm², the flat garden's %g", got, want)
		}
		if fmt.Sprint(s.Paths) != fmt.Sprint(c.Paths) || fmt.Sprint(s.Cutoff) != fmt.Sprint(c.Cutoff) {
			t.Error("the circles differ")
		}
	}
	if c.ClimbReport != nil {
		t.Error("the flat garden climbs")
	}
}

// Filaments follow generations: each landing's part, or a band's, stacks into
// the solid, on whole layers.
func TestBirthsColors(t *testing.T) {
	q := packing(t, OrderUp, asymmetric(6))
	q.Diameter = 160
	q.Colors = &StepColors{Bands: []ColorBand{{1, 1}, {3, 2}}, Floor: 3}
	s := buildPlanar(t, q)
	validated(t, s)
	if len(s.Project) == 0 || len(s.Colors.Bands) != 2 || s.Colors.Bands[1].First != s.ClimbReport.Landings[2].First {
		t.Fatalf("colors %+v", s.Colors)
	}
	again, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if again.Births == nil || *again.Births != *q.Births || again.Climb != nil || again.Colors != nil {
		t.Errorf("recorded %+v, %+v, %+v", again.Births, again.Climb, again.Colors)
	}
	if b := buildPlanar(t, again); string(b.Package) != string(s.Package) {
		t.Error("the recorded settings build another file")
	}
}

// A profile shapes the steps at the contacts, at the same landings.
func TestBirthsRisers(t *testing.T) {
	square := buildPlanar(t, packing(t, OrderUp, asymmetric(6)))
	for _, riser := range []string{RiserFoot, RiserBoth, RiserSlope} {
		q := packing(t, OrderUp, asymmetric(6))
		q.Births.Riser = riser
		if riser != RiserSlope {
			q.Births.Chamfer = 1
		}
		s := buildPlanar(t, q)
		validated(t, s)
		soundMesh(t, s.Solid)
		if s.ClimbReport.Riser == nil || s.ClimbReport.Riser.Length <= 0 {
			t.Fatalf("%s: %+v", riser, s.ClimbReport.Riser)
		}
		for i, l := range s.ClimbReport.Landings {
			if l.Top != square.ClimbReport.Landings[i].Top {
				t.Errorf("%s moves landing %d", riser, i+1)
			}
		}
	}
	q := packing(t, OrderUp, asymmetric(6))
	q.Births.Riser, q.Births.Chamfer = RiserFoot, 4
	refused(t, q, "births.chamfer", "4 layers", "fits at most 3")
	q.Births.Layers, q.Births.Chamfer = 1, 1
	refused(t, q, "births.riser", "more layers per generation")
}

func TestBirthsRefusals(t *testing.T) {
	g := asymmetric(4)
	with := func(change func(*PlanarSolidRequest)) PlanarSolidRequest {
		q := packing(t, OrderUp, g)
		change(&q)
		return q
	}
	refused(t, with(func(q *PlanarSolidRequest) { q.Births.Order = "out" }), "births.order")
	refused(t, with(func(q *PlanarSolidRequest) { q.Births.Layers = 0 }), "births.layers", "1 or more")
	refused(t, with(func(q *PlanarSolidRequest) { q.Births.Layers = 2500 }), "births.layers", "2,000 mm")
	refused(t, with(func(q *PlanarSolidRequest) { q.Births.Chamfer = 1 }), "births.chamfer")
	refused(t, with(func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }), "design.treatment")
	refused(t, with(func(q *PlanarSolidRequest) { q.Design.Floor = 0 }), "design.floor")
	refused(t, with(func(q *PlanarSolidRequest) { q.Design.FaceDown = true }), "design.faceDown")
	refused(t, with(func(q *PlanarSolidRequest) { q.Climb = &Climb{High: 9} }), "births")
	refused(t, with(func(q *PlanarSolidRequest) { q.Source.Garden = raw(t, asymmetricSeeds()) }), "births", "seed circles")
	refused(t, with(func(q *PlanarSolidRequest) { q.Diameter = 14 }), "births", "seed circles")
	// Filaments need as many generations as they cycle over.
	refused(t, with(func(q *PlanarSolidRequest) { q.Colors = &StepColors{Filaments: 6} }), "colors.filaments", "5")
	curve := planarRequest(t, PlanarCurve, study("cos(t)", "sin(t)", 0, 2*math.Pi))
	curve.Births = &Births{Order: OrderUp, Layers: 4}
	refused(t, curve, "births")
	refused(t, with(func(q *PlanarSolidRequest) {
		q.Source.Garden = raw(t, engine.GardenRequest{Seed: engine.GardenSeed, Depth: 4, MinRadius: 0.01, MaxCircles: 500, Inversion: &engine.GardenInversion{X: 0, Y: 1, Radius: 1}})
	}), "source.garden.inversion", "a line")
}

func asymmetricSeeds() engine.GardenRequest {
	g := asymmetric(0)
	g.MaxCircles = 10
	return g
}

// Every seed prints both ways, and every required check passes.
func TestBirthsOfEverySeed(t *testing.T) {
	for _, g := range everySeed() {
		for _, order := range []string{OrderUp, OrderDown} {
			q := packing(t, order, g)
			q.Diameter = 120
			s := buildPlanar(t, q)
			validated(t, s)
			if n := len(s.ClimbReport.Landings); n < 2 {
				t.Errorf("%s: %d landings", g.Seed, n)
			}
		}
	}
}

func everySeed() []engine.GardenRequest {
	var out []engine.GardenRequest
	for _, seed := range []string{engine.GardenSeed, "-1,3,3,3,3,3,3,3", "3-2r3,1,1,1", "-2,3,6,7", "-3,5,8,8", "-6,11,14,15", engine.GardenSplitSeed} {
		g := engine.GardenRequest{Seed: seed, Depth: 12, MinRadius: 0.002, MaxCircles: 5000}
		if seed == engine.GardenSplitSeed {
			g.Split = []int64{1, 4}
		}
		out = append(out, g)
	}
	return append(out, engine.GardenRequest{Seed: engine.GardenSeed, Depth: 12, MinRadius: 0.002, MaxCircles: 5000, Inversion: &engine.GardenInversion{X: -0.5, Y: 0, Radius: 0.5}})
}

// The cost and files of the notebook's gardens, for a slicer and a look:
//
//	CLIMB_REPORT=1 CLIMB_OUT=<dir> go test ./physical -run TestBirthsReport -v
//
// It prints each packing's cost both ways at two sizes, and writes some of them
// with the circles at the top for scripts/climb-slices.mjs, one with its
// generations' filaments as well.
func TestBirthsReport(t *testing.T) {
	if os.Getenv("CLIMB_REPORT") == "" {
		t.Skip("set CLIMB_REPORT=1")
	}
	out := os.Getenv("CLIMB_OUT")
	written := map[string]bool{"garden0-up-120": true, "garden0-down-120": true, "garden5-up-240": true, "garden5-down-240": true, "garden7-down-120": true}
	for i, g := range everySeed() {
		for _, order := range []string{OrderUp, OrderDown} {
			for _, d := range []float64{120, 240} {
				name := fmt.Sprintf("garden%d-%s-%g", i, order, d)
				if out != "" && !written[name] {
					continue
				}
				q := packing(t, order, g)
				q.Diameter, q.Design.Relief = d, 1.2
				if name == "garden0-up-120" {
					q.Colors = &StepColors{Floor: 1, Bands: []ColorBand{{1, 2}, {3, 3}, {5, 4}}}
				}
				start := time.Now()
				s := buildPlanar(t, q)
				r := s.ClimbReport.Births
				counts := []int{}
				for _, b := range r.Generations {
					counts = append(counts, b.Circles)
				}
				fmt.Printf("%-18s validated %-5v %3d circles %v %7d triangles, top %.2f mm, %.2f s %v\n", name, s.Validated, s.Cutoff.Admitted, counts, len(s.Solid.T)/3, s.Top, time.Since(start).Seconds(), s.Stats.Millis)
				if out == "" {
					continue
				}
				crest := [][2]float64{}
				for k := 0; k < len(r.Circles); k += BirthNumbers {
					c := r.Circles[k:]
					for a := 0; a < 720 && r.Generations[int(c[1])].Top == s.Top; a++ {
						x := complex(c[3], c[4]) + cmplx.Rect(c[5], 2*math.Pi*float64(a)/720)
						crest = append(crest, [2]float64{real(x), imag(x)})
					}
				}
				b, err := json.Marshal(map[string]any{"crest": crest, "marks": [][2]float64{}})
				if err != nil {
					t.Fatal(err)
				}
				files := map[string][]byte{name + ".3mf": s.Package, name + ".crest.json": b}
				if s.Project != nil {
					files[name+"-bands.3mf"], files[name+"-bands.crest.json"] = s.Project, b
				}
				for f, data := range files {
					if err := os.WriteFile(filepath.Join(out, f), data, 0o644); err != nil {
						t.Fatal(err)
					}
				}
			}
		}
	}
}
