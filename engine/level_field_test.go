package engine

import (
	"fmt"
	"math"
	"testing"
)

// cassiniAt is F = ((x−a)² + y²)((x+a)² + y²), written apart from the parser.
func cassiniAt(a float64) func(x, y float64) float64 {
	return func(x, y float64) float64 { return ((x-a)*(x-a) + y*y) * ((x+a)*(x+a) + y*y) }
}

const cassiniText = "((x-a)^2+y^2)*((x+a)^2+y^2)"

func levelField(t *testing.T, f string, a float64) *LevelField {
	t.Helper()
	lf, err := NewLevelField(Implicit{F: f, Window: Window{-2, 2, -1.5, 1.5}, Cells: 160}, a)
	if err != nil {
		t.Fatal(err)
	}
	return lf
}

func about(x, y, r float64) Window { return Window{x - r, x + r, y - r, y + r} }

func levelsOf(t *testing.T, f *LevelField, w Window, cells int, levels ...float64) *LevelTraces {
	t.Helper()
	got, err := f.Trace(LevelsRequest{Levels: levels, Window: w, Cells: cells, Tolerance: 5e-4})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Levels) != len(levels) {
		t.Fatalf("%d levels traced of %d", len(got.Levels), len(levels))
	}
	return got
}

// pools counts the pieces of {below(x, y)} in a window by flooding a lattice of
// its own, which no contour is stitched from. It joins nodes through their sides,
// so pieces that only touch stay apart.
func pools(w Window, n int, below func(x, y float64) bool) int {
	in := make([]bool, n*n)
	for j := range n {
		for i := range n {
			in[j*n+i] = below(w.XMin+(w.XMax-w.XMin)*(float64(i)+.5)/float64(n), w.YMin+(w.YMax-w.YMin)*(float64(j)+.5)/float64(n))
		}
	}
	count := 0
	for from := range in {
		if !in[from] {
			continue
		}
		count++
		in[from] = false
		for stack := []int{from}; len(stack) > 0; {
			k := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			i, j := k%n, k/n
			for _, l := range [4][2]int{{i + 1, j}, {i - 1, j}, {i, j + 1}, {i, j - 1}} {
				if l[0] >= 0 && l[0] < n && l[1] >= 0 && l[1] < n && in[l[1]*n+l[0]] {
					in[l[1]*n+l[0]] = false
					stack = append(stack, l[1]*n+l[0])
				}
			}
		}
	}
	return count
}

// Below, at and above a⁴, on windows that put the saddle on a grid point and
// inside a cell: as many loops as {F < c} has pieces, with F lower inside each.
func TestLevelFieldCassiniThroughItsSaddle(t *testing.T) {
	for _, a := range []float64{0.6, 1, 1.25} {
		f, F := levelField(t, cassiniText, a), cassiniAt(a)
		c := a * a * a * a
		for _, off := range []Vec{{}, {0.0137, -0.0071}} {
			for _, cells := range []int{60, 97, 160} {
				w := about(off.X*a, off.Y*a, 1.7*a)
				got := levelsOf(t, f, w, cells, 0.5*c, 0.98*c, c, 1.02*c, 1.6*c)
				for k, l := range got.Levels {
					name := fmt.Sprintf("a = %g, %d cells, offset %v, level %g", a, cells, off, l.Level/c)
					want := pools(w, 500, func(x, y float64) bool { return F(x, y) < l.Level })
					if k == 2 {
						want = 2 // {F < a⁴} has two pieces, whatever a lattice joins
					}
					if len(l.Contours) != want || l.Topology.Open != 0 || !l.Settled {
						t.Fatalf("%s: %d contours, %d open, settled %v; want %d loops", name, len(l.Contours), l.Topology.Open, l.Settled, want)
					}
					for i, loop := range l.Topology.Loops {
						if loop.Higher || loop.Parent != -1 {
							t.Errorf("%s: loop %+v should hold lower values, in no other", name, loop)
						}
						for _, p := range l.Contours[i].Points {
							if r := math.Abs(F(p.X, p.Y) - l.Level); r > 1e-9*c {
								t.Fatalf("%s: F is off the level by %g at %v", name, r, p)
							}
						}
					}
					if at := len(l.Contacts); at != map[bool]int{true: 1}[k == 2] {
						t.Errorf("%s: %d contacts", name, at)
					}
				}
				// Both lobes run to the origin itself.
				s := got.Saddles[got.Levels[2].Contacts[0]]
				if s.Point.Norm() > 1e-9*a || math.Abs(s.Value-c) > 1e-12*c || s.Arms != 4 {
					t.Errorf("a = %g: contact %+v, want the origin at a⁴ in four arms", a, s)
				}
				for _, loop := range got.Levels[2].Contours {
					near := math.Inf(1)
					side := 0.0
					for _, p := range loop.Points {
						near = math.Min(near, p.Sub(s.Point).Norm())
						side += p.X
						if p.X*side < -1e-9 {
							t.Fatalf("a = %g: a lobe crosses the saddle", a)
						}
					}
					if near != 0 {
						t.Errorf("a = %g: a lobe stops %g short of the contact", a, near)
					}
				}
			}
		}
	}
}

// Turning F over turns every loop's side over and moves nothing else.
func TestLevelFieldTurnedOver(t *testing.T) {
	w := about(0, 0, 1.7)
	up := levelsOf(t, levelField(t, cassiniText, 1), w, 97, 0.5, 1, 1.5)
	down := levelsOf(t, levelField(t, "-("+cassiniText+")", 1), w, 97, -0.5, -1, -1.5)
	for k, l := range up.Levels {
		m := down.Levels[k]
		if len(l.Contours) != len(m.Contours) || len(l.Contacts) != len(m.Contacts) {
			t.Errorf("level %g: %d loops and %d contacts, turned over %d and %d", l.Level, len(l.Contours), len(l.Contacts), len(m.Contours), len(m.Contacts))
		}
		for i := range l.Topology.Loops {
			if l.Topology.Loops[i].Higher || !m.Topology.Loops[i].Higher {
				t.Errorf("level %g: sides %v and %v", l.Level, l.Topology.Loops[i], m.Topology.Loops[i])
			}
		}
	}
}

func TestLevelFieldCircles(t *testing.T) {
	f := levelField(t, "x^2+y^2", 0)
	got := levelsOf(t, f, about(0.03, 0.01, 2), 50, 0.25, 1, 2.25)
	for k, r := range []float64{0.5, 1, 1.5} {
		l := got.Levels[k]
		if len(l.Contours) != 1 || !l.Contours[0].Closed || l.Topology.Loops[0].Higher || len(l.Contacts) != 0 {
			t.Fatalf("radius %g: %+v", r, l.Topology)
		}
		pts := l.Contours[0].Points
		for i, p := range pts {
			mid := p.Add(pts[(i+1)%len(pts)]).Mul(.5)
			if math.Abs(p.Norm()-r) > 1e-12 || r-mid.Norm() > l.Error+1e-12 {
				t.Fatalf("radius %g: point %g, chord %g inside, stated %g", r, p.Norm(), r-mid.Norm(), l.Error)
			}
		}
		if l.Error > 5e-4 {
			t.Errorf("radius %g: chords stray %g", r, l.Error)
		}
	}
	if len(got.Saddles) != 0 {
		t.Errorf("a bowl has no saddle: %+v", got.Saddles)
	}
}

// Four pools and the hill between them: a ring's hole, four saddles at one level.
func TestLevelFieldHoles(t *testing.T) {
	f := levelField(t, "x^4-4*x^2+y^4-4*y^2", 0)
	got := levelsOf(t, f, about(0.011, 0.007, 2.7), 131, -6, -4, -2, 2)
	for k, class := range []string{"-()-()-()-()", "", "-(+())", "-()"} {
		l := got.Levels[k]
		if k == 1 {
			if len(l.Contacts) != 4 || len(l.Contours) != 4 || l.Topology.Open != 0 {
				t.Errorf("the saddles' level: %d contacts, %d loops", len(l.Contacts), len(l.Contours))
			}
			for _, c := range l.Contacts {
				if p := got.Saddles[c].Point; math.Abs(math.Abs(p.X)+math.Abs(p.Y)-math.Sqrt2) > 1e-8 {
					t.Errorf("contact at %v", p)
				}
			}
		} else if l.Topology.Class != class {
			t.Errorf("level %g reads %s, want %s", l.Level, l.Topology.Class, class)
		}
	}
	if len(got.Saddles) != 4 {
		t.Errorf("%d saddles, want 4", len(got.Saddles))
	}
}

// A degenerate saddle joins three lobes.
func TestLevelFieldMonkeySaddle(t *testing.T) {
	f := levelField(t, "(x^3-3*x*y^2-1)^2+(3*x^2*y-y^3)^2", 0)
	for _, off := range []float64{0, 0.0083} {
		got := levelsOf(t, f, about(off, off/2, 1.5), 120, 0.64, 1, 1.44)
		l := got.Levels[1]
		if len(l.Contacts) != 1 || len(l.Contours) != 3 || got.Saddles[l.Contacts[0]].Arms != 6 {
			t.Errorf("offset %g: %d contacts, %d loops", off, len(l.Contacts), len(l.Contours))
		}
		if got.Levels[0].Topology.Class != "-()-()-()" || got.Levels[2].Topology.Class != "-()" {
			t.Errorf("beside it: %s and %s", got.Levels[0].Topology.Class, got.Levels[2].Topology.Class)
		}
	}
}

// y/(x² + y² − 1) jumps from +∞ to −∞ across the unit circle without passing any
// level: the crossings there are named, never drawn.
func TestLevelFieldPole(t *testing.T) {
	f := levelField(t, "y/(x^2+y^2-1)", 0)
	got := levelsOf(t, f, about(0.003, 0.001, 1.9), 150, -1, 0.5)
	for _, l := range got.Levels {
		if len(l.Jumps) < 20 {
			t.Errorf("level %g: %d jumps found", l.Level, len(l.Jumps))
		}
		for _, p := range l.Jumps {
			if math.Abs(p.Norm()-1) > 1e-9 {
				t.Errorf("a jump at radius %g", p.Norm())
			}
		}
		// The circle through (±1, 0) about (0, 1/2c).
		for _, c := range l.Contours {
			for _, p := range c.Points {
				if d := math.Hypot(p.X, p.Y-1/(2*l.Level)) - math.Hypot(1, 1/(2*l.Level)); math.Abs(d) > 1e-9 {
					t.Fatalf("level %g: %v is %g off its circle", l.Level, p, d)
				}
			}
		}
	}
}

// Only what lies inside counts: a disk clear of the pole meets no jump.
func TestLevelFieldPoleOutside(t *testing.T) {
	got, err := levelField(t, "y/(x^2+y^2-1)", 0).Trace(LevelsRequest{Levels: []float64{-0.5}, Window: about(0, 0, 1.2), Cells: 90, Tolerance: 5e-4, Inside: func(p Vec) bool { return p.Norm() < 0.9 }})
	if err != nil {
		t.Fatal(err)
	}
	if l := got.Levels[0]; len(l.Jumps) != 0 || l.Topology.Open != 1 || !l.Settled {
		t.Errorf("%d jumps, %d lines, settled %v", len(l.Jumps), l.Topology.Open, l.Settled)
	}
}

// Where F has no value a level's line ends, inside the window, and is reported.
func TestLevelFieldUndefined(t *testing.T) {
	f := levelField(t, "sqrt(x)+y", 0)
	got := levelsOf(t, f, about(0, 0, 1), 81, 0.25)
	l := got.Levels[0]
	if len(l.Ends) != 1 || math.Abs(l.Ends[0].X) > 0.03 {
		t.Errorf("ends at %v, want one beside x = 0", l.Ends)
	}
	if !math.IsNaN(f.At(-0.5, 0)) || f.At(0.25, 1) != 1.5 {
		t.Errorf("F reads %g and %g", f.At(-0.5, 0), f.At(0.25, 1))
	}
	if got := levelsOf(t, levelField(t, "log(x^2+y^2-1/4)", 0), about(0, 0, 2), 81, 0).Levels[0]; len(got.Ends) != 0 || len(got.Contours) != 1 {
		t.Errorf("a hole in the domain that no level meets: %+v", got.Topology)
	}
}

// What a grid misses another finds: the trace goes on until two in a row agree.
func TestLevelFieldSettles(t *testing.T) {
	// A pool of radius 0.045 in the middle of a cell of 0.1.
	f := levelField(t, "(x^2+y^2+1+100*((x-1.35)^2+(y-0.65)^2)-abs(x^2+y^2-1-100*((x-1.35)^2+(y-0.65)^2)))/2", 0)
	got := levelsOf(t, f, about(0, 0, 2), 40, 0.5, 1.2025)
	// The first grid that finds it is not yet agreed with.
	if l := got.Levels[1]; len(l.Contours) != 2 || !l.Settled || l.Cells <= 2*(40+2*apron)+1 {
		t.Errorf("%d loops on %d cells, settled %v; want the large one and the small", len(l.Contours), l.Cells, l.Settled)
	}
}

// A contour that leaves what is asked for is cut there, whatever joins it beyond.
func TestLevelFieldCutsWhatLeaves(t *testing.T) {
	f := levelField(t, "x^2+y^2", 0)
	got, err := f.Trace(LevelsRequest{Levels: []float64{0.25, 1, 4}, Window: Window{-0.8, 0.8, -1.5, 1.5}, Cells: 90, Tolerance: 5e-4})
	if err != nil {
		t.Fatal(err)
	}
	for k, want := range [][2]int{{1, 0}, {0, 2}, {0, 0}} {
		l := got.Levels[k]
		if n := len(l.Topology.Loops) - l.Topology.Open; n != want[0] || l.Topology.Open != want[1] || !l.Settled || len(l.Ends) != 0 {
			t.Errorf("radius %g: %d closed, %d open, settled %v, ends %v", math.Sqrt(l.Level), n, l.Topology.Open, l.Settled, l.Ends)
		}
	}
	// One that only grazes the edge comes and goes with the grid, and settles as soon
	// as any other.
	for k := range 24 {
		y, x := math.Sincos(0.1 + 0.26*float64(k))
		got, err = f.Trace(LevelsRequest{Levels: []float64{1}, Window: about(0, 0, 2), Cells: 90, Tolerance: 5e-4, Inside: func(p Vec) bool { return p.Sub(Vec{2 * x, 2 * y}).Norm() < 1.0002 }})
		if err != nil {
			t.Fatal(err)
		}
		if l := got.Levels[0]; !l.Settled || l.Cells > 2*(90+2*apron)+1 {
			t.Errorf("a graze at %d settles only on %d cells", k, l.Cells)
		}
	}
}

// Rings that crowd without end about a point never settle.
func TestLevelFieldNeverSettles(t *testing.T) {
	l := levelsOf(t, levelField(t, "sin(1/(x^2+y^2))", 0), about(0.0123, 0.0071, 0.4), 60, 0).Levels[0]
	if l.Settled || l.Cells != maxLevelCells {
		t.Errorf("settled %v on %d cells", l.Settled, l.Cells)
	}
}

// The bottom of a pool is no saddle, though a circle about it a few cells wide
// reaches past two saddles to lower ground.
func TestLevelFieldPoolsAreNoSaddles(t *testing.T) {
	got := levelsOf(t, levelField(t, "x^2+y^2-8*x^4", 0), about(0, 0, 1), 13, 0)
	if len(got.Saddles) != 2 {
		t.Errorf("%d saddles, want the two at (±1/4, 0)", len(got.Saddles))
	}
	for _, s := range got.Saddles {
		if math.Abs(math.Abs(s.Point.X)-0.25) > 1e-8 || math.Abs(s.Point.Y) > 1e-8 {
			t.Errorf("a saddle at %v", s.Point)
		}
	}
}

func TestLevelFieldMembranes(t *testing.T) {
	v := Implicit{Cells: 120, Window: Window{-1.1, 1.1, -1.1, 1.1}, Disk: &Disk{Radius: 1, Order: 2, Ring: 1}}
	f, err := NewLevelField(v, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !math.IsNaN(f.At(1.01, 0)) || math.IsNaN(f.At(0.99, 0)) {
		t.Error("a disk's field ends at its edge")
	}
	got := levelsOf(t, f, about(0, 0, 1.02), 120, -0.2, 0.2)
	for _, l := range got.Levels {
		if len(l.Contours) != 2 || l.Topology.Open != 0 {
			t.Errorf("level %g: %s, %d open", l.Level, l.Topology.Class, l.Topology.Open)
		}
	}
	f, err = NewLevelField(Implicit{Cells: 120, Rectangle: &Rectangle{Aspect: 1.5}}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !math.IsNaN(f.At(-0.01, 0.5)) || !math.IsNaN(f.At(1.51, 0.5)) || math.Abs(f.At(0.375, 1.0/6)-1) > 1e-12 {
		t.Errorf("a rectangle's field reads %g", f.At(0.375, 1.0/6))
	}
}

// A saddle beside the window's edge is found as one in its middle is.
func TestLevelFieldSaddlesAtTheEdge(t *testing.T) {
	for _, off := range []float64{0, 1e-4, 0.004, 0.011, 0.02} {
		got := levelsOf(t, levelField(t, cassiniText, 1), Window{off - 2, off, -1, 1}, 160, 1)
		if len(got.Saddles) != 1 || len(got.Levels[0].Contacts) != 1 {
			t.Errorf("%g inside the edge: saddles %v", off, got.Saddles)
		}
	}
}

// A lattice of saddles, some a cell from the window's edge, reads alike on every
// grid; so do twelve diameters through one point, where F vanishes to the 12th order.
func TestLevelFieldManyBranches(t *testing.T) {
	// On the coarsest, circles of the usual size would run into one another.
	for _, cells := range []int{24, 97} {
		got := levelsOf(t, levelField(t, "sin(3*x)*sin(3*y)", 0), about(0.15, 0, 3), cells, 0)
		if l := got.Levels[0]; !l.Settled || len(l.Contacts) < 25 || l.Cells > 5*cells {
			t.Errorf("the lattice from %d cells: settled %v on %d, %d contacts", cells, l.Settled, l.Cells, len(l.Contacts))
		}
	}
	f, err := NewLevelField(Implicit{Cells: 160, Window: Window{-1.1, 1.1, -1.1, 1.1}, Disk: &Disk{Radius: 1, Order: 12, Ring: 1}}, 0)
	if err != nil {
		t.Fatal(err)
	}
	got := levelsOf(t, f, about(0, 0, 1), 160, 0)
	l := got.Levels[0]
	if !l.Settled || len(l.Contacts) != 1 || got.Saddles[l.Contacts[0]].Arms != 24 || got.Saddles[l.Contacts[0]].Point.Norm() > 1e-4 {
		t.Errorf("twelve diameters: settled %v, contacts %v", l.Settled, got.Saddles)
	}
}

// Where F rounds to one value over most of the window, the search for saddles is not
// spent there: two pools far from the first corner still touch at theirs.
func TestLevelFieldSaddlesPastAFlat(t *testing.T) {
	c := 1 - 2*math.Exp(-3)
	for _, off := range []float64{0, 0.013} {
		got := levelsOf(t, levelField(t, "1-exp(-3*((x-1)^2+y^2))-exp(-3*((x+1)^2+y^2))", 0), about(off, off/3, 8), 160, c)
		l := got.Levels[0]
		if len(got.Saddles) != 1 || len(l.Contacts) != 1 || len(l.Contours) != 2 || !l.Settled {
			t.Fatalf("offset %g: saddles %v, %d contacts, %d loops, settled %v; want two that touch", off, got.Saddles, len(l.Contacts), len(l.Contours), l.Settled)
		}
		if p := got.Saddles[0].Point; p.Norm() > 1e-8 {
			t.Errorf("offset %g: a saddle at %v, want the origin", off, p)
		}
	}
}

// More loops than a drawing's reading takes: 96 pools of a lattice.
func TestLevelFieldManyLoops(t *testing.T) {
	l := levelsOf(t, levelField(t, "sin(pi*x)*sin(pi*y)", 0), about(0, 0, 7), 200, 0.4).Levels[0]
	if len(l.Contours) != 98 || !l.Settled || l.Topology.Unclassified {
		t.Errorf("%d loops, settled %v", len(l.Contours), l.Settled)
	}
}

// Beside a saddle a level turns within a cell. Its chords still keep the tolerance,
// or the trace says by how much they do not.
func TestLevelFieldKeepsItsToleranceBesideASaddle(t *testing.T) {
	f, F := levelField(t, cassiniText, 1), cassiniAt(1)
	for _, d := range []float64{1e-2, 1e-3, 1e-4, 1e-5, 1e-6} {
		got := levelsOf(t, f, about(0.003, 0.002, 1.7), 100, 1-d, 1+d)
		for _, l := range got.Levels {
			if d >= 1e-5 && l.Error > 5e-4 {
				t.Errorf("level 1 %+g: chords stray %g", l.Level-1, l.Error)
			}
			// F at a chord's middle, over its gradient there, by the closed form.
			for _, c := range l.Contours {
				for i, p := range c.Points {
					m := p.Add(c.Points[(i+1)%len(c.Points)]).Mul(.5)
					r2 := m.X*m.X + m.Y*m.Y
					g := math.Hypot(4*m.X*(r2-1), 4*m.Y*(r2+1))
					if off := math.Abs(F(m.X, m.Y)-l.Level) / g; math.Min(off, p.Sub(m).Norm()) > 1.01*l.Error+1e-12 {
						t.Fatalf("level 1 %+g: a chord strays %g at %v, stated %g", l.Level-1, off, m, l.Error)
					}
				}
			}
		}
	}
}

func TestLevelFieldRefusals(t *testing.T) {
	for _, v := range []Implicit{{F: "x+", Window: Window{-1, 1, -1, 1}, Cells: 50}, {F: "x*t", Window: Window{-1, 1, -1, 1}, Cells: 50}, {F: "x", Cells: 50}} {
		if _, err := NewLevelField(v, 0); err == nil {
			t.Errorf("%+v was admitted", v)
		}
	}
}
