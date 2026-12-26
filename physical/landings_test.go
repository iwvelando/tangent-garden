package physical

import (
	"fmt"
	"math"
	"math/cmplx"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// flight is one line climbing 40 mm along y = 0 on a 60 mm plaque, 1 mm per
// unit, from x = −20 to 20.
func flight(t *testing.T, levels int, more ...PlanarPolyline) PlanarSolidRequest {
	t.Helper()
	return climbCrossing(t, levels, append([]PlanarPolyline{climbLine("a", 0, 1, [2]float64{-20, 0}, [2]float64{20, 0})}, more...)...)
}

type landingWant struct {
	from, to     int
	top          float64
	first, layer int
}

func checkLandings(t *testing.T, r *ClimbReport, floor int, want ...landingWant) {
	t.Helper()
	if r.FloorLayer != floor || len(r.Landings) != len(want) {
		t.Fatalf("floor on layer %d with %d landings, want %d and %d: %+v", r.FloorLayer, len(r.Landings), floor, len(want), r.Landings)
	}
	for i, w := range want {
		g := r.Landings[i]
		if g.From != w.from || g.To != w.to || math.Abs(g.Top-w.top) > 1e-9 || g.First != w.first || g.Layer != w.layer {
			t.Errorf("landing %d is %+v, want %+v", i+1, g, w)
		}
	}
}

// The six-rise example over a 1.6 mm floor: each landing's height, the
// layers it prints on and the area of it that shows, the areas read again
// from the solid. A smooth climb has none.
func TestLandingsSixRises(t *testing.T) {
	s := buildPlanar(t, flight(t, 6))
	soundMesh(t, s.Solid)
	r := s.ClimbReport
	checkLandings(t, r, 8, landingWant{1, 1, 2.8, 9, 14}, landingWant{2, 2, 4.4, 15, 22}, landingWant{3, 3, 6, 23, 30},
		landingWant{4, 4, 7.6, 31, 38}, landingWant{5, 5, 9.2, 39, 46}, landingWant{6, 6, 10.8, 47, 54})
	for i, l := range r.Landings {
		if l.Asked != [2]float64{l.Top, l.Top} {
			t.Errorf("landing %d asked %v, stands at %g", i+1, l.Asked, l.Top)
		}
		if a := topArea(s.Solid, l.Top); math.Abs(a-l.Area) > 1e-6*a || a == 0 {
			t.Errorf("landing %d reports %g mm², the solid shows %g", i+1, l.Area, a)
		}
	}
	// An inner landing is a fifth of the line, 8 mm of its 2 mm width.
	if a := r.Landings[2].Area; math.Abs(a-16) > 0.05 {
		t.Errorf("an inner landing shows %g mm², want 16", a)
	}
	// The file says so in plain decimals.
	for _, z := range []string{"2.8", "4.4", "6", "7.6", "9.2", "10.8"} {
		if !slices.ContainsFunc(r.Landings, func(l ClimbLanding) bool { return fmt.Sprint(l.Top) == z }) {
			t.Errorf("no landing at %s mm: %+v", z, r.Landings)
		}
	}
	if r.Levels != 6 || len(r.Empty) != 0 {
		t.Errorf("%d levels, %v empty", r.Levels, r.Empty)
	}
	if p := buildPlanar(t, flight(t, 0)).ClimbReport; p.Landings != nil || p.Between != nil || p.Smooth != nil || p.Levels != 0 {
		t.Error("a smooth climb reports landings")
	}
}

// A point takes the nearest level asked for, a tie the higher: probed on
// both sides of a threshold along a climbing line, and on level lines
// standing just under one, on it and just over it.
func TestLandingsThresholds(t *testing.T) {
	s := buildPlanar(t, flight(t, 6))
	tops := []float64{2.8, 4.4, 6, 7.6, 9.2, 10.8}
	for k := range 5 {
		at := -20 + 40*(0.1+0.2*float64(k))
		for _, side := range []struct {
			x, want float64
		}{{at - 0.01, tops[k]}, {at + 0.01, tops[k+1]}} {
			if z := heightOver(s.Solid, complex(side.x, 0.003)); math.Abs(z-side.want) > 1e-9 {
				t.Errorf("threshold %d: %g mm at x = %g, want %g", k+1, z, side.x, side.want)
			}
		}
	}
	for _, c := range []struct{ s, want float64 }{
		{0, 2.8}, {0.0999, 2.8}, {0.1, 4.4}, {0.1001, 4.4},
		{0.2999, 4.4}, {0.3, 6}, {0.7, 9.2}, {0.8999, 9.2}, {0.9, 10.8}, {1, 10.8},
	} {
		s := buildPlanar(t, climbCrossing(t, 6, climbLine("level", c.s, c.s, [2]float64{-10, 0}, [2]float64{10, 0})))
		if z := heightOver(s.Solid, 0.013+0.007i); math.Abs(z-c.want) > 1e-9 {
			t.Errorf("a line at %g of the climb stands at %g mm, want %g", c.s, z, c.want)
		}
	}
}

// A first layer unlike the rest: every landing ends on a whole layer, the
// report keeps the height asked, and the landings' edges stay where the
// heights asked put them.
func TestLandingsEndOnWholeLayers(t *testing.T) {
	q := flight(t, 6)
	q.Profile.FirstLayer = 0.28
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	// 2.8 mm is 13.6 layers, and each rise of 1.6 mm eight more.
	checkLandings(t, s.ClimbReport, 8, landingWant{1, 1, 2.88, 9, 14}, landingWant{2, 2, 4.48, 15, 22}, landingWant{3, 3, 6.08, 23, 30},
		landingWant{4, 4, 7.68, 31, 38}, landingWant{5, 5, 9.28, 39, 46}, landingWant{6, 6, 10.88, 47, 54})
	for i, l := range s.ClimbReport.Landings {
		if want := 2.8 + 1.6*float64(i); math.Abs(l.Asked[0]-want) > 1e-9 || l.Asked[1] != l.Asked[0] {
			t.Errorf("landing %d asked %v, want %g", i+1, l.Asked, want)
		}
	}
	for i := 2; i < len(s.Solid.V); i += 3 {
		z := s.Solid.V[i]
		if n := (z-0.28)/0.2 + 1; z != 0 && z != 1.6 && math.Abs(n-math.Round(n)) > 1e-9 {
			t.Fatalf("a vertex at %g mm, layer %g", z, n)
		}
	}
	if s.Top != s.Mesh.Max[2] || math.Abs(s.Top-10.88) > 1e-9 {
		t.Errorf("top %g, solid %g", s.Top, s.Mesh.Max[2])
	}
	for _, x := range []float64{-16, -8, 0, 8, 16} {
		if a, b := heightOver(s.Solid, complex(x-0.01, 0.003)), heightOver(s.Solid, complex(x+0.01, 0.003)); b-a < 1.5 {
			t.Errorf("no step at x = %g: %g then %g mm", x, a, b)
		}
	}
	if c := planarCheck(t, s, "landing-heights"); c.Required || c.Status != StatusWarn || math.Abs(c.Value-0.08) > 1e-9 {
		t.Errorf("heights note %+v", c)
	}
	if c := planarCheck(t, buildPlanar(t, flight(t, 6)), "landing-heights"); c.Status != StatusPass {
		t.Errorf("heights as asked: %+v", c)
	}
}

// Levels closer than a layer share one landing, which names them; levels
// nothing stands at are named too, and the next landing's layers start just
// above the last one that something does.
func TestLandingsMergeAndEmpty(t *testing.T) {
	q := flight(t, 6)
	q.Climb.High = 1.8 // 0.12 mm a level, against 0.2 mm layers
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	checkLandings(t, s.ClimbReport, 8, landingWant{1, 1, 2.8, 9, 14}, landingWant{2, 3, 3, 15, 15}, landingWant{4, 5, 3.2, 16, 16}, landingWant{6, 6, 3.4, 17, 17})
	if l := s.ClimbReport.Landings[1]; math.Abs(l.Asked[0]-2.92) > 1e-9 || math.Abs(l.Asked[1]-3.04) > 1e-9 || math.Abs(l.Area-32) > 0.1 {
		t.Errorf("merged landing %+v", l)
	}
	if c := planarCheck(t, s, "landings"); c.Required || c.Status != StatusWarn || c.Value != 4 || c.Limit != 6 || !strings.Contains(c.Detail, "2–3 share layer 15") || !strings.Contains(c.Detail, "4–5 share layer 16") {
		t.Errorf("landings note %+v", c)
	}
	// Only the two ends are drawn.
	s = buildPlanar(t, climbCrossing(t, 6, climbLine("low", 0, 0, [2]float64{-20, 0}, [2]float64{20, 0}), climbLine("high", 1, 1, [2]float64{0, -9}, [2]float64{0, 9})))
	checkLandings(t, s.ClimbReport, 8, landingWant{1, 1, 2.8, 9, 14}, landingWant{6, 6, 10.8, 15, 54})
	if !slices.Equal(s.ClimbReport.Empty, []int{2, 3, 4, 5}) {
		t.Errorf("empty levels %v", s.ClimbReport.Empty)
	}
	if c := planarCheck(t, s, "landings"); c.Status != StatusWarn || !strings.Contains(c.Detail, "nothing stands at 2, 3, 4, 5") {
		t.Errorf("landings note %+v", c)
	}
	if c := planarCheck(t, buildPlanar(t, flight(t, 6)), "landings"); c.Status != StatusPass || c.Value != 6 {
		t.Errorf("landings note %+v", c)
	}
}

// A low rise that rounds to the floor's own layer is held one layer above
// it, so that the lowest landing never sinks into the floor.
func TestLandingsStandAboveTheFloor(t *testing.T) {
	q := flight(t, 3)
	q.Design.Relief, q.Climb.High = 0.05, 1.65 // 1.65 mm is 8.25 layers
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	r := s.ClimbReport
	if l := r.Landings[0]; r.FloorLayer != 8 || l.First != 9 || l.Layer != 9 || math.Abs(l.Top-1.8) > 1e-9 {
		t.Errorf("floor on layer %d, first landing %+v", r.FloorLayer, l)
	}
}

// What the printer must resolve: a landing's own rise, required, and its
// length along the steepest line, noted.
func TestLandingChecks(t *testing.T) {
	s := buildPlanar(t, flight(t, 6))
	if c := planarCheck(t, s, "landing-rise"); !c.Required || c.Status != StatusPass || math.Abs(c.Value-1.6) > 1e-9 || c.Limit != 0.2 || !strings.Contains(c.Detail, "layers 14, 22, 30, 38, 46, 54") {
		t.Errorf("rise check %+v", c)
	}
	if c := planarCheck(t, s, "landing-length"); c.Required || c.Status != StatusPass || math.Abs(c.Value-8) > 1e-9 {
		t.Errorf("length note %+v", c)
	}
	for _, c := range s.Checks {
		if c.ID == "climb-steps" {
			t.Errorf("landings have a smooth climb's note: %+v", c)
		}
	}
	// A finest step of two layers, one asked for.
	q := flight(t, 41)
	q.Profile.ZDetail = 0.4
	if c := planarCheck(t, buildPlanar(t, q), "landing-rise"); c.Status != StatusFail || math.Abs(c.Value-0.2) > 1e-9 {
		t.Errorf("one-layer landings: %+v", c)
	}
	// Exactly a layer each is no failure of rounding.
	if c := planarCheck(t, buildPlanar(t, flight(t, 41)), "landing-rise"); c.Status != StatusPass || strings.Count(c.Detail, ",") > 2 {
		t.Errorf("41 landings of a layer: %+v", c)
	}
	// All on one layer.
	q = flight(t, 6)
	q.Profile.LayerHeight = 2
	q.Climb.High = 1.5
	if c := planarCheck(t, buildPlanar(t, q), "landing-rise"); c.Status != StatusFail || c.Value != 0 {
		t.Errorf("one landing: %+v", c)
	}
	// 60 landings along 40 mm are shorter than two extrusions.
	q = flight(t, 60)
	q.Climb.High = 25
	if c := planarCheck(t, buildPlanar(t, q), "landing-length"); c.Status != StatusWarn || math.Abs(c.Value-40.0/59) > 1e-9 {
		t.Errorf("60 landings: %+v", c)
	}
}

// A line cut by the disk just past a threshold leaves a fin of the next
// landing against the frame, too thin to print: refused, and marked where
// it stands. The same line cut well past it passes.
func TestLandingsRefuseAFinTooThinToPrint(t *testing.T) {
	cut := func(length float64) *PlanarSolid {
		return buildPlanar(t, climbCrossing(t, 6, climbLine("a", 0, 1, [2]float64{0, 0}, [2]float64{0, length})))
	}
	fin := cut(27.7 / 0.7) // the fifth landing starts 0.3 mm inside the disk
	c := planarCheck(t, fin, "landing-pieces")
	if !c.Required || c.Status != StatusFail || c.Value != 1 || fin.Validated || !strings.Contains(c.Detail, "landing 5") {
		t.Errorf("a fin of 0.3 mm: %+v", c)
	}
	if !slices.ContainsFunc(fin.Problems, func(p Cell) bool { return math.Hypot(p.X, p.Y-27.85) < 0.3 }) {
		t.Errorf("the fin is not marked: %+v", fin.Problems)
	}
	for _, length := range []float64{26 / 0.7, 28.4 / 0.7} {
		s := cut(length)
		if c := planarCheck(t, s, "landing-pieces"); c.Status != StatusPass || c.Value != 0 {
			t.Errorf("cut at %g: %+v", length, c)
		}
	}
	// A line of exactly the finest wall is no fin.
	q := climbCrossing(t, 6, climbLine("a", 0, 1, [2]float64{-20, 0.13}, [2]float64{20, 5.13}))
	q.Design.Line, q.Profile.Strut, q.Profile.Wall = 0.84, 0.84, 0.84
	q.Disk = &PlanarDisk{Radius: 29.16}
	if c := planarCheck(t, buildPlanar(t, q), "landing-pieces"); c.Status != StatusPass {
		t.Errorf("a line of the finest wall: %+v", c)
	}
}

// The finest wall is looked for as finely as it needs, not as finely as the
// grid happens to be: a fin fails on every grid that meets the minimums, and
// a line of exactly the finest wall passes on each.
func TestLandingsRefuseAFinOnAnyGrid(t *testing.T) {
	for _, c := range []struct{ grid, finest, depth float64 }{
		{0.2, 0.84, 0.3}, {0.25, 0.84, 0.3}, {0.3, 0.84, 0.3}, {0.4, 0.84, 0.3}, {0.2, 0.5, 0.2}, {0.2, 0.42, 0.12},
	} {
		// The fifth landing starts depth inside the disk, off the grid's axes
		// so that no node need lie on its edge.
		end := (28 - c.depth) / 0.7
		q := climbCrossing(t, 6, climbLine("a", 0, 1, [2]float64{0, 0}, [2]float64{0.6 * end, 0.8 * end}))
		q.Grid, q.Profile.XYDetail = c.grid, c.finest
		s := buildPlanar(t, q)
		if r := planarCheck(t, s, "resolution"); r.Status != StatusPass {
			t.Fatalf("grid %g for %g mm: %+v", c.grid, c.finest, r)
		}
		if n := len(s.ClimbReport.Landings); n != 5 {
			t.Fatalf("grid %g for %g mm: %d landings, so no fin", c.grid, c.finest, n)
		}
		if p := planarCheck(t, s, "landing-pieces"); p.Status != StatusFail || p.Value < 1 || s.Validated {
			t.Errorf("grid %g, a fin %.2g mm deep against %g mm: %+v", c.grid, c.depth, c.finest, p)
		}
		for _, slope := range []float64{0, 5, 40} {
			q := climbCrossing(t, 6, climbLine("a", 0, 1, [2]float64{-20, 0.13}, [2]float64{20, 0.13 + slope}))
			q.Grid, q.Design.Line = c.grid, c.finest
			q.Profile.XYDetail, q.Profile.Strut, q.Profile.Wall = c.finest, c.finest, c.finest
			q.Disk = &PlanarDisk{Radius: 30 - c.finest}
			if p := planarCheck(t, buildPlanar(t, q), "landing-pieces"); p.Status != StatusPass {
				t.Errorf("grid %g, a line of %g mm rising %g: %+v", c.grid, c.finest, slope, p)
			}
		}
	}
}

// With only one height drawn there is no rise between landings to check: the
// evolute alone, or the curve and frame, prints as it does unterraced.
func TestLandingsOfOneHeightHaveNoRiseToCheck(t *testing.T) {
	for _, c := range []struct {
		at  float64
		rim string
	}{{1, RimOpen}, {0, RimFrame}} {
		q := climbCrossing(t, 6, climbLine("level", c.at, c.at, [2]float64{-20, 0}, [2]float64{20, 0}))
		q.Rim = c.rim
		s := buildPlanar(t, q)
		if len(s.ClimbReport.Landings) != 1 || len(s.ClimbReport.Empty) != 5 {
			t.Fatalf("%+v", s.ClimbReport)
		}
		for _, k := range s.Checks {
			if k.ID == "landing-rise" || k.Required && k.Status != StatusPass {
				t.Errorf("a plaque of one height at %g: %+v", c.at, k)
			}
		}
	}
}

// Levels of any heights, not only equal ones: a point still takes the
// nearest, whose thresholds lie halfway between neighbors.
func TestLandingsUnequalLevels(t *testing.T) {
	q := flight(t, 0)
	lv := newClimbLevels([]float64{0, 0.1, 0.5, 1}, 1.6, 1.2, 9.2, q.Profile)
	// 2.8, 3.6, 6.8 and 10.8 mm.
	if !slices.Equal(lv.layer, []int{14, 18, 34, 54}) {
		t.Fatalf("layers %v", lv.layer)
	}
	g, err := Sample(Plan{Clip: 28, Frame: 2, Outer: 30, Plaque: 30, Strokes: []Stroke{{A: -20, B: 20, Straight: true, Half: 1}}}, 0.2, 1.4, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	c := newClimbField([]climbStroke{{a: -20, b: 20, s0: 0, s1: 1}}, 1, 28, 30, 1, true, 30, 1.6, 1.2, 9.2, 0, lv)
	m, _, err := c.climbSolid(g, Base{Radius: 30, Framed: true}, 1.6, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	soundMesh(t, m)
	for _, p := range []struct{ s, want float64 }{
		{0.02, 2.8}, {0.0495, 2.8}, {0.0505, 3.6}, {0.2995, 3.6}, {0.3005, 6.8}, {0.7495, 6.8}, {0.7505, 10.8}, {1, 10.8},
	} {
		if z := heightOver(m, complex(-20+40*p.s, 0.003)); math.Abs(z-p.want) > 1e-9 {
			t.Errorf("%g of the way: %g mm, want %g", p.s, z, p.want)
		}
	}
}

// section is the area of a mesh cut level at height z, from its triangles
// alone: Green's theorem over the segments where they cross it.
func section(m *Mesh, z float64) float64 {
	area := 0.0
	for i := 0; i < len(m.T); i += 3 {
		v := [3][3]float64{m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])}
		var from, to [2]float64
		n := 0
		for k := range 3 {
			a, b := v[k], v[(k+1)%3]
			if (a[2] > z) == (b[2] > z) {
				continue
			}
			u := (z - a[2]) / (b[2] - a[2])
			p := [2]float64{a[0] + u*(b[0]-a[0]), a[1] + u*(b[1]-a[1])}
			// Solid lies left of the way from the edge that rises to the
			// one that falls, seen from above.
			if b[2] > z {
				to = p
			} else {
				from = p
			}
			n++
		}
		if n == 2 {
			area += (from[0]*to[1] - from[1]*to[0]) / 2
		}
	}
	return math.Abs(area)
}

// The six-rise crown, read again from its 3MF and cut at the middle of the
// first and last layer of every landing: each section's area is that of the
// closed-form crown standing at least so high, it holds within one landing
// and shrinks to the next, and nothing overhangs, so the material under
// every landing runs to the bed.
func TestLandingsSectionsOfTheReopenedCrown(t *testing.T) {
	s := buildPlanar(t, climbing(t, 0.2, false, 6))
	m, _, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	truth := newCrownTruth(s, 1.2, 9.2, 1.6)
	truth.level = func(s float64) float64 { return math.Round(s*5) / 5 }
	const h = 0.11
	above := map[int]float64{} // by tenths of a millimeter
	for y := -s.Radius; y < s.Radius; y += h {
		for x := -s.Radius; x < s.Radius; x += h {
			above[int(math.Round(truth.height(complex(x, y))*10))] += h * h
		}
	}
	last := math.Inf(1)
	for i, l := range s.ClimbReport.Landings {
		want := 0.0
		for top, a := range above {
			if float64(top)/10 > l.Top-0.05 {
				want += a
			}
		}
		lo, hi := section(m, (float64(l.First)-0.5)*0.2), section(m, (float64(l.Layer)-0.5)*0.2)
		if math.Abs(lo-hi) > 1e-6*lo {
			t.Errorf("landing %d: %g mm² on its first layer, %g on its last", i+1, lo, hi)
		}
		// What is over is the tips of wedges narrower than the grid: 0.98% on
		// the fifth landing at 0.4 mm, 0.37% here.
		if math.Abs(lo-want) > 0.005*want {
			t.Errorf("landing %d: %g mm² solid, the closed form %g", i+1, lo, want)
		}
		if lo >= last {
			t.Errorf("landing %d is no smaller than the one below: %g over %g", i+1, lo, last)
		}
		last = lo
	}
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		if nz := (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]); nz < -1e-9 && max(a[2], b[2], c[2]) > 0 {
			t.Fatalf("a face looks down at %g mm", max(a[2], b[2], c[2]))
		}
	}
	// The footprint above the floor is the smooth climb's.
	smooth := buildPlanar(t, climbing(t, 0.2, false, 0))
	if a, b := section(m, 1.7), section(smooth.Solid, 1.7); math.Abs(a-b) > 1e-4*b {
		t.Errorf("a footprint of %g mm², the smooth climb's %g", a, b)
	}
}

// The crown over a thickened back, as #770 will group it: every landing
// rises with the floor, and the layers count from the bed.
func TestLandingsOverAThickenedBack(t *testing.T) {
	q := climbing(t, 0.4, true, 6)
	q.Mount = issueSeat(panHead)
	q.Mount.Seat = nil
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	if math.Abs(s.Levels.Rest-6.6) > 1e-9 {
		t.Fatalf("a floor of %g mm", s.Levels.Rest)
	}
	checkLandings(t, s.ClimbReport, 33, landingWant{1, 1, 7.8, 34, 39}, landingWant{2, 2, 9.4, 40, 47}, landingWant{3, 3, 11, 48, 55},
		landingWant{4, 4, 12.6, 56, 63}, landingWant{5, 5, 14.2, 64, 71}, landingWant{6, 6, 15.8, 72, 79})
}

// blended is loose triangles of corners x, y, z, z′ as a mesh, each corner w
// of the way from its one height to the other.
func blended(b []float32, w float64) *Mesh {
	m := &Mesh{}
	for i := 0; i < len(b); i += 4 {
		m.T = append(m.T, int32(len(m.V)/3))
		m.V = append(m.V, float64(b[i]), float64(b[i+1]), (1-w)*float64(b[i+2])+w*float64(b[i+3]))
	}
	return m
}

// The way from the smooth climb to its landings: loose triangles with both
// heights. At one end they are the smooth solid's surface, at the other
// the landings' own, and halfway every point is halfway, with every wall
// closed throughout.
func TestLandingsBetween(t *testing.T) {
	for _, k := range riserKinds {
		t.Run(fmt.Sprint(k.riser, k.chamfer), func(t *testing.T) {
			t.Parallel()
			landingsBetween(t, k.riser, k.chamfer)
		})
	}
}

func landingsBetween(t *testing.T, riser string, chamfer int) {
	q := flight(t, 6, climbLine("b", 1, 0, [2]float64{-9, -20}, [2]float64{5, 20}))
	six := buildPlanar(t, risen(q, riser, chamfer))
	q.Climb = &Climb{High: 9.2}
	smooth := buildPlanar(t, q)
	b := six.ClimbReport.Between
	if len(b) == 0 || len(b)%12 != 0 {
		t.Fatalf("%d numbers", len(b))
	}
	const h, n = 0.3137, 200
	most := 1e-4
	if riser != "" {
		most = riserFlat // as near as its faces are cut
	}
	lo, hi := surface(smooth.Solid, h, n), surface(six.Solid, h, n)
	for _, w := range []float64{0, 0.5, 1} {
		m := blended(b, w)
		got := surface(m, h, n)
		off := 0
		for k := range got {
			if math.Abs(got[k]-(1-w)*lo[k]-w*hi[k]) > most {
				off++
			}
		}
		// Points on a landing's own edge may fall to either side.
		if off > 6 {
			t.Errorf("at %g: %d of %d points off", w, off, n*n)
		}
		// Closed: the signed volume is the solids' own, which a missing or
		// reversed wall would change with where the mesh stands.
		want := (1-w)*volumeOf(smooth.Solid) + w*volumeOf(six.Solid)
		for _, shift := range []float64{0, 500} {
			for i := 0; i < len(m.V); i += 3 {
				m.V[i] += shift
				m.V[i+1] -= shift
			}
			near := 1e-3 * want
			if riser != "" && shift > 0 {
				near = 0.02 * shift // that many square millimeters of wall
			}
			if v := volumeOf(m); math.Abs(v-want) > near {
				t.Errorf("at %g, moved %g mm: %g mm³, want %g", w, shift, v, want)
			}
		}
	}
	// The smooth climb's own heights along each line, beside the landings'.
	r := six.ClimbReport
	if !slices.Equal(r.Smooth, smooth.ClimbReport.Profiles) || len(r.Profiles) != len(r.Smooth) {
		t.Error("the smooth heights are not the smooth climb's")
	}
	for i, z := range r.Profiles {
		if riser == "" && math.Abs(z-r.Smooth[i]) > 0.8+1e-9 {
			t.Fatalf("a landing %g mm from the climb", z-r.Smooth[i])
		}
	}
}

// The shipped stepped construction (stepped.go), given the climb's own
// landings node by node, makes the same solid but for where it puts the
// edges between them: heights agree away from an edge, and volumes to what
// a grid step of edge holds.
func TestLandingsAgainstTheSteppedConstruction(t *testing.T) {
	q := flight(t, 6, climbLine("b", 1, 0, [2]float64{-9, -20}, [2]float64{5, 20}))
	ours := buildPlanar(t, q)
	plan := Plan{Clip: 28, Frame: 2, Outer: 30, Plaque: 30}
	var climbs []climbStroke
	for _, l := range q.Source.Polylines {
		a, b := complex(l.Points[0][0], l.Points[0][1]), complex(l.Points[1][0], l.Points[1][1])
		climbs = append(climbs, climbStroke{a: a, b: b, s0: l.Climb[0], s1: l.Climb[1]})
		plan.Strokes = append(plan.Strokes, Stroke{A: a, B: b, Straight: true, Half: 1})
	}
	g, err := Sample(plan, 0.2, 1.4, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	lv := newClimbLevels(equalLevels(6), 1.6, 1.2, 9.2, q.Profile)
	c := newClimbField(climbs, 1, 28, 30, 1, true, 30, 1.6, 1.2, 9.2, 0, lv)
	tier := make([]int16, len(g.F))
	for k := range g.F {
		if g.F[k] < 0 {
			_, z := c.winner(g.At(k%g.NX, k/g.NX))
			tier[k] = int16(slices.Index(lv.tops, z))
		}
	}
	theirs, err := steppedSolid(g, tier, Base{Radius: 30, Framed: true}, 1.6, lv.tops, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	soundMesh(t, theirs)
	const h, n = 0.3137, 200
	a, b := surface(ours.Solid, h, n), surface(theirs, h, n)
	x0 := -float64(n-1) / 2 * h
	for j := range n {
		for i := range n {
			x := complex(float64(i)*h+x0, float64(j)*h+x0)
			if cmplx.Abs(x) > 27.5 || math.Abs(a[j*n+i]-b[j*n+i]) < 1e-9 {
				continue
			}
			// Within two steps some other landing, or the floor, stands.
			near := false
			for k := range 24 {
				near = near || math.Abs(heightOver(ours.Solid, x+cmplx.Rect(0.4, math.Pi*float64(k)/12))-b[j*n+i]) < 1e-9
			}
			if !near {
				t.Fatalf("at %v: %g mm here, %g there", x, a[j*n+i], b[j*n+i])
			}
		}
	}
	if v, w := volumeOf(ours.Solid), volumeOf(theirs); math.Abs(v-w) > 0.01*v {
		t.Errorf("%g mm³ here, %g there", v, w)
	}
}

// Neither the order nor the direction of the lines, nor what the report
// calls them, moves a landing.
func TestLandingsIgnoreOrder(t *testing.T) {
	a := climbLine("a", 0, 1, [2]float64{-20, 0}, [2]float64{20, 0})
	b := climbLine("b", 1, 0, [2]float64{-9, -20}, [2]float64{5, 20})
	ar := climbLine("a", 1, 0, [2]float64{20, 0}, [2]float64{-20, 0})
	br := climbLine("b", 0, 1, [2]float64{5, 20}, [2]float64{-9, -20})
	var want []ClimbLanding
	for _, lines := range [][]PlanarPolyline{{a, b}, {b, a}, {ar, b}, {br, ar}} {
		got := buildPlanar(t, climbCrossing(t, 6, lines...)).ClimbReport.Landings
		if want == nil {
			want = got
		}
		// Areas differ by the micrometers the round ends' corners do.
		if !slices.EqualFunc(got, want, func(a, b ClimbLanding) bool {
			d := math.Abs(a.Area - b.Area)
			a.Area = b.Area
			return a == b && d < 0.01
		}) {
			t.Errorf("%s,%s: %+v, want %+v", lines[0].ID, lines[1].ID, got, want)
		}
	}
}

// risen is a terraced request whose steps take a profile, its size in layers.
func risen(q PlanarSolidRequest, riser string, chamfer int) PlanarSolidRequest {
	c := *q.Climb
	c.Riser, c.Chamfer = riser, chamfer
	q.Climb = &c
	return q
}

// riserProfile is an isolated step's height at x, the lower flat z0 to the
// left of a wall at 0 and the upper z1 to its right, worked by hand from the
// four sections.
func riserProfile(riser string, d, z0, z1, x float64) float64 {
	switch {
	case riser == RiserSlope && x < 0 && x > z0-z1:
		return z1 + x
	case (riser == RiserFoot || riser == RiserBoth) && x < 0 && x > -d:
		return z0 + d + x
	case riser == RiserBoth && x > 0 && x < d:
		return z1 - d + x
	case x < 0:
		return z0
	}
	return z1
}

var riserKinds = []struct {
	riser   string
	chamfer int
}{{"", 0}, {RiserFoot, 1}, {RiserFoot, 2}, {RiserFoot, 7}, {RiserBoth, 1}, {RiserBoth, 2}, {RiserBoth, 3}, {RiserSlope, 0}}

// Each profile on five straight steps of 1.6 mm across a 2 mm line, against
// the sections worked by hand: the surface beside and across every step, the
// cross-section at each layer's middle, the flats left, and the volume added,
// d²/2 a millimeter of edge for a foot, none for a foot and an equal cut, and
// Δ²/2 for a full slope. The heights at both flats, the outline and the
// landings' layers stay.
func TestRiserSections(t *testing.T) {
	square := buildPlanar(t, flight(t, 6))
	tops := []float64{2.8, 4.4, 6, 7.6, 9.2, 10.8}
	for _, k := range riserKinds {
		name := fmt.Sprint(k.riser, " ", k.chamfer)
		s := buildPlanar(t, risen(flight(t, 6), k.riser, k.chamfer))
		soundMesh(t, s.Solid)
		validated(t, s)
		d := 0.2 * float64(k.chamfer)
		for step := range 5 {
			at, z0, z1 := -16+8*float64(step), tops[step], tops[step+1]
			for _, y := range []float64{-0.93, 0.003, 0.71} {
				for x := -1.95; x < 1; x += 0.0517 {
					want := riserProfile(k.riser, d, z0, z1, x)
					if z := heightOver(s.Solid, complex(at+x, y)); math.Abs(z-want) > 5e-4 {
						t.Fatalf("%s: step %d at %.4g, %g: %g mm, want %g", name, step+1, x, y, z, want)
					}
				}
			}
			// Where each layer's middle meets the step.
			for z := z0 + 0.1; z < z1; z += 0.2 {
				lo, hi := at-2.0, at+2.0
				for range 40 {
					if mid := (lo + hi) / 2; heightOver(s.Solid, complex(mid, 0.003)) < z {
						lo = mid
					} else {
						hi = mid
					}
				}
				want := 0.0
				switch {
				case k.riser == RiserSlope:
					want = z - z1
				case (k.riser == RiserFoot || k.riser == RiserBoth) && z < z0+d:
					want = z - z0 - d
				case k.riser == RiserBoth && z > z1-d:
					want = z - z1 + d
				}
				if math.Abs(lo-at-want) > 5e-4 {
					t.Errorf("%s: step %d at %g mm lies %g mm from the edge, want %g", name, step+1, z, lo-at, want)
				}
			}
		}
		// A foot and an equal cut trade the same volume; each is d²/2 of a
		// millimeter of edge, five edges as wide as the line was drawn: 2 mm but
		// for where its sides, on the grid's own nodes, round to.
		edge := 5 * square.ClimbReport.Landings[2].Area / 8
		want := map[string]float64{"": 0, RiserFoot: edge * d * d / 2, RiserBoth: 0, RiserSlope: edge * 1.6 * 1.6 / 2}[k.riser]
		if got := s.Mesh.Volume - square.Mesh.Volume; math.Abs(got-want) > 5e-3 {
			t.Errorf("%s: %+.4f mm³ against square, want %+.4f", name, got, want)
		}
		// An inner landing is 8 mm by 2 mm, less what its two steps take.
		taken := map[string]float64{"": 0, RiserFoot: d, RiserBoth: 2 * d, RiserSlope: 1.6}[k.riser]
		for i, l := range s.ClimbReport.Landings {
			w := square.ClimbReport.Landings[i]
			if l.Top != w.Top || l.First != w.First || l.Layer != w.Layer {
				t.Errorf("%s: landing %d is %+v, square %+v", name, i+1, l, w)
			}
			if a := topArea(s.Solid, l.Top); math.Abs(a-l.Area) > 1e-6 {
				t.Errorf("%s: landing %d reports %g mm² of flat, the solid shows %g", name, i+1, l.Area, a)
			}
			if i > 0 && i < 5 && math.Abs(l.Area-(w.Area-2*taken)) > 1e-2 {
				t.Errorf("%s: landing %d keeps %g mm², want %g", name, i+1, l.Area, w.Area-2*taken)
			}
		}
	}
}

// strays are how far a solid's outline runs from the edge of the one line or
// curve beside it, 1 mm from its middle, at each of its corners within half a
// millimeter of a step. Near is the distance to the steps, edge to the middles
// of the lines, the nearest and the next.
func strays(s *PlanarSolid, near func(complex128) float64, edge func(complex128) (float64, float64)) (corners int, worst float64, at complex128) {
	seen := map[complex128]bool{}
	for i := 0; i < len(s.Solid.V); i += 3 {
		x := complex(s.Solid.V[i], s.Solid.V[i+1])
		if s.Solid.V[i+2] != s.Levels.Rest || seen[x] {
			continue
		}
		seen[x] = true
		d, other := edge(x)
		if d > 1.5 || other < 2.6 || near(x) > 0.5 {
			continue
		}
		corners++
		if e := math.Abs(d - 1); e > worst {
			worst, at = e, x
		}
	}
	return
}

// A line keeps its width past every step (#948): where a side of the grid
// passes the higher landing, a sliver of the lower and then the floor, the
// outline is the line's own edge, not where the higher landing ends, which left
// a notch up to 0.17 mm deep down the whole wall. So on the crown's normals and
// on a curve that turns.
func TestLandingsLeaveNoNotchInTheOutline(t *testing.T) {
	for _, k := range riserKinds {
		if k.chamfer == 1 || k.chamfer == 7 {
			continue
		}
		t.Run(fmt.Sprint(k.riser, k.chamfer), func(t *testing.T) {
			t.Parallel()
			s := buildPlanar(t, risen(climbing(t, 0.2, true, 6), k.riser, k.chamfer))
			validated(t, s)
			var normals [][2]complex128
			for _, l := range s.ClimbReport.Lines {
				normals = append(normals, [2]complex128{complex(l.From[0], l.From[1]), complex(l.To[0], l.To[1])})
			}
			// The evolute and ellipse too, from their own formulas.
			mm := func(x, y float64) complex128 { return complex(x-s.Disk.X, y-s.Disk.Y) * complex(s.Scale, 0) }
			var curves []complex128
			for i := range 4000 {
				c, n := math.Cos(float64(i)*math.Pi/2000), math.Sin(float64(i)*math.Pi/2000)
				curves = append(curves, mm(2*c, 3*n), mm(-2.5*c*c*c, 5.0/3*n*n*n))
			}
			nearest := func(x complex128) (at int, d, other float64) {
				d, other = 9, 9
				for i, l := range normals {
					if e := segmentDistance(x, l[0], l[1]); e < d {
						at, d, other = i, e, d
					} else {
						other = math.Min(other, e)
					}
				}
				if other > 2.6 && d < 1.5 {
					for _, c := range curves {
						other = math.Min(other, cmplx.Abs(x-c))
					}
				}
				return
			}
			n, worst, at := strays(s, func(x complex128) float64 {
				i, _, _ := nearest(x)
				d := normals[i][1] - normals[i][0]
				u := 5*dot(x-normals[i][0], d)/dot(d, d) - 0.5
				if u < -0.4 || u > 4.4 {
					return 9
				}
				return math.Abs(u-math.Round(u)) * cmplx.Abs(d) / 5
			}, func(x complex128) (float64, float64) { _, d, o := nearest(x); return d, o })
			if n < 100 || worst > 2e-3 {
				t.Errorf("of %d corners at steps the worst lies %.4f mm off its line's edge, at %.5g", n, worst, at)
			}
			if k.riser != "" {
				return
			}
			// Each step runs square across its line, out to both its sides: the
			// landings' own tops 0.03 mm before it and after it, 0.02 mm in.
			steps := 0
			for _, l := range normals {
				d := l[1] - l[0]
				long := cmplx.Abs(d)
				along, across := d/complex(long, 0), complex(-imag(d), real(d))/complex(long, 0)
				for i := range 5 {
					for _, side := range []float64{-0.98, 0.98} {
						x := l[0] + along*complex((float64(i)+0.5)/5*long, 0) + across*complex(side, 0)
						if _, d, other := nearest(x); d > 1 || other < 2.6 {
							continue
						}
						steps++
						for _, off := range []float64{-0.03, 0.03} {
							want := 2.8 + 1.6*float64(i)
							if off > 0 {
								want += 1.6
							}
							if z := heightOver(s.Solid, x+along*complex(off, 0)); math.Abs(z-want) > 1e-9 {
								t.Fatalf("%g mm past step %d, on the side at %.5g: %g mm, want %g", off, i+1, x, z, want)
							}
						}
					}
				}
			}
			if steps < 100 {
				t.Errorf("%d sides of steps", steps)
			}
		})
	}
	oval := bent{"2*cos(t)", "0.5*sin(t)", func(t float64) complex128 { return complex(2*math.Cos(t), 0.5*math.Sin(t)) },
		func(t float64) float64 {
			return 1 / math.Pow(4*math.Sin(t)*math.Sin(t)+0.25*math.Cos(t)*math.Cos(t), 1.5)
		}, 0, 2 * math.Pi}
	for name, b := range map[string]bent{"a wave": wave, "an oval": oval} {
		for _, levels := range []int{3, 12} {
			t.Run(fmt.Sprint(name, levels), func(t *testing.T) {
				t.Parallel()
				q := turning(t, TurnsMagnitude, 0, b)
				q.Climb.Levels = levels
				s := buildPlanar(t, q)
				r := s.ClimbReport.Turns.Trace
				at := func(i int) (complex128, float64) { return complex(r[i], r[i+1]), r[i+2] }
				closest := func(x complex128, step bool) float64 {
					least := 9.0
					for i := TurnValues; i < len(r); i += TurnValues {
						a, z0 := at(i - TurnValues)
						b, z1 := at(i)
						if !math.IsNaN(real(a)) && !math.IsNaN(real(b)) && a != b && (!step || z0 != z1) {
							least = math.Min(least, segmentDistance(x, a, b))
						}
					}
					return least
				}
				n, worst, x := strays(s, func(x complex128) float64 { return math.Max(0, closest(x, true)-1) },
					func(x complex128) (float64, float64) { return closest(x, false), 9 })
				if n < 20 || worst > 0.025 {
					t.Errorf("of %d corners at steps the worst lies %.4f mm off the curve's edge, at %.5g", n, worst, x)
				}
			})
		}
	}
}

// A step just before a taller line's wall keeps its whole width or none of it
// (#948). The ledge between them can be shallower than the grid's own step,
// whose nodes then caught half of it: a rib half the line's width up the wall.
// Here on every normal of the crown, at several counts of landings, against
// heights from the study's own formulas.
func TestLandingsKeepALedgeWholeOrNotAtAll(t *testing.T) {
	const bead = 0.42 // the profile's printed line
	for _, levels := range []int{4, 6, 9, 10, 12} {
		t.Run(fmt.Sprint(levels), func(t *testing.T) {
			t.Parallel()
			s := buildPlanar(t, climbing(t, 0.2, true, levels))
			validated(t, s)
			tops := s.ClimbReport.Landings
			mm := func(x, y float64) complex128 { return complex(x-s.Disk.X, y-s.Disk.Y) * complex(s.Scale, 0) }
			// The evolute, by the square millimeters its line reaches.
			evolute := map[[2]int][][2]complex128{}
			cell := func(x complex128) [2]int { return [2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))} }
			last := mm(-2.5, 0)
			for i := 1; i <= 8000; i++ {
				c, n := math.Cos(float64(i)*math.Pi/4000), math.Sin(float64(i)*math.Pi/4000)
				x := mm(-2.5*c*c*c, 5.0/3*n*n*n)
				at := cell(x)
				for j := range 25 {
					k := [2]int{at[0] + j%5 - 2, at[1] + j/5 - 2}
					evolute[k] = append(evolute[k], [2]complex128{last, x})
				}
				last = x
			}
			type line struct {
				a, e complex128
				long float64
			}
			var lines []line
			for _, l := range s.ClimbReport.Lines {
				a, b := complex(l.From[0], l.From[1]), complex(l.To[0], l.To[1])
				long := cmplx.Abs(b - a)
				lines = append(lines, line{a, (b - a) / complex(long, 0), long})
			}
			// top is the highest landing at x of every line but one, from 1.
			top := func(x complex128, but int) int {
				best := 0
				for i, l := range lines {
					u, v := dot(x-l.a, l.e), dot(x-l.a, l.e*1i)
					if i != but && math.Abs(v) <= 1 && u >= 0 && u <= l.long {
						best = max(best, 1+int(math.Round(u/l.long*float64(levels-1))))
					}
				}
				if slices.ContainsFunc(evolute[cell(x)], func(s [2]complex128) bool { return segmentDistance(x, s[0], s[1]) <= 1 }) {
					return levels
				}
				return best
			}
			ledges, gone := 0, 0
			for i, l := range lines {
				for k := 1; k < levels; k++ {
					u := (float64(k) - 0.5) / float64(levels-1) * l.long
					// Past the step to landing k + 1, and before it, to landing k.
					for _, way := range []float64{1, -1} {
						own := k + 1
						if way < 0 {
							own = k
						}
						var kept, lost int
						deepest, clear := 0.0, true
						for v := -0.9; v < 0.95; v += 0.1 {
							x := l.a + l.e*complex(u, v)
							// Nothing else may stand here, or beside the step.
							if top(x+l.e*complex(0.05*way, 0), i) > 0 || top(x-l.e*complex(0.05*way, 0), i) > 0 {
								clear = false
								break
							}
							deep := 0.0
							for deep < 1 && top(x+l.e*complex(deep*way, 0), i) <= own {
								deep += 0.02
							}
							deepest = math.Max(deepest, deep)
							if deep < 0.15 {
								continue
							}
							if z := heightOver(s.Solid, x+l.e*complex(0.05*way, 0)); math.Abs(z-tops[own-1].Top) < 1e-9 {
								kept++
							} else {
								lost++
							}
						}
						if !clear || deepest > 0.9 || kept+lost == 0 {
							continue
						}
						ledges++
						if kept == 0 {
							gone++
						}
						// The line keeps its sides to the wall, but for the point of
						// the corner they make with it.
						for _, v := range []float64{-0.92, 0.92} {
							for w := -0.3; w < 1; w += 0.02 {
								x := l.a + l.e*complex(u+w*way, v)
								if top(x, i) > 0 {
									break
								}
								if z := heightOver(s.Solid, x); z < tops[k-1].Top-1e-9 {
									t.Errorf("line %d, %.2f mm past its step at %.4g: its side is cut down to %g mm", i, w, x, z)
									break
								}
							}
						}
						if kept > 0 && lost > 0 {
							t.Errorf("line %d, landing %d, %.2f mm deep before a wall at %.4g: %d places of %d keep it",
								i, own, deepest, l.a+l.e*complex(u, 0), kept, kept+lost)
						}
						if kept > 0 && deepest < bead-0.05 {
							t.Errorf("line %d, landing %d, only %.2f mm deep before a wall at %.4g, stands", i, own, deepest, l.a+l.e*complex(u, 0))
						}
						if lost > 0 && deepest > 2*bead {
							t.Errorf("line %d, landing %d, %.2f mm deep before a wall at %.4g, is gone", i, own, deepest, l.a+l.e*complex(u, 0))
						}
					}
				}
			}
			t.Logf("%d ledges, %d cleared", ledges, gone)
		})
	}
}

// A step's end goes along the outline only where its borders then cross no
// other: lines that meet at a slight angle leave slivers narrower than the way
// it would go, and a border across one leaves a face that cannot be filled.
func TestLandingsStepEndsCrossNothing(t *testing.T) {
	for _, c := range []struct {
		seed   uint64
		levels int
		grid   float64
	}{{118, 23, 0.3}, {306, 23, 0.3}, {389, 12, 0.4}, {486, 6, 0.4}, {1248, 12, 0.2}, {1333, 6, 0.3}, {1480, 4, 0.2}, {1501, 4, 0.4}, {2053, 23, 0.4}} {
		q := climbTangle(t, c.seed)
		q.Climb.Levels, q.Grid, q.Design.Simplify = c.levels, c.grid, false
		s, err := BuildPlanarSolid(q, DefaultLimits)
		if err != nil {
			t.Errorf("seed %d: %v", c.seed, err)
			continue
		}
		if r := s.Mesh; !r.Valid() {
			t.Errorf("seed %d: %+v", c.seed, r)
		}
	}
}

// Where steps end is a matter for terraces: a smooth climb is traced as it was
// before them (#948), triangle for triangle.
func TestLandingsLeaveSmoothClimbsAlone(t *testing.T) {
	s := buildPlanar(t, climbing(t, 0.2, true, 0))
	// Rounding places a few borders apart on the two architectures.
	want, ok := map[string][2]int{"arm64": {27148, 54292}, "amd64": {27160, 54316}}[runtime.GOARCH]
	if !ok {
		t.Skip("no count for " + runtime.GOARCH)
	}
	if got := [2]int{len(s.Solid.V) / 3, len(s.Solid.T) / 3}; got != want {
		t.Errorf("%d corners and triangles, want %d", got, want)
	}
}
