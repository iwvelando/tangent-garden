package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
)

const cassiniField = "((x-a)^2+y^2)*((x+a)^2+y^2)"

func cassini(a float64) func(z complex128) float64 {
	return func(z complex128) float64 {
		d := cmplx.Abs(z-complex(a, 0)) * cmplx.Abs(z+complex(a, 0))
		return d * d
	}
}

// fieldRequest is a relief of levels of f at a, sought in a window ±2 by ±1.5.
func fieldRequest(t testing.TB, f string, a float64, form string, levels ...float64) PlanarSolidRequest {
	t.Helper()
	return implicitRequest(t, engine.Implicit{F: f, Window: engine.Window{XMin: -2, XMax: 2, YMin: -1.5, YMax: 1.5}, Cells: 120}, a, form, levels...)
}

func implicitRequest(t testing.TB, v engine.Implicit, a float64, form string, levels ...float64) PlanarSolidRequest {
	t.Helper()
	study, err := json.Marshal(engine.Request{Curve: engine.Curve{Format: "implicit", A: a, Implicit: v}})
	if err != nil {
		t.Fatal(err)
	}
	return PlanarSolidRequest{Version: 1, Source: PlanarSource{Kind: PlanarField, Studies: []json.RawMessage{study}}, Diameter: 120, Grid: 0.3, Rim: RimFrame,
		Design:  Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2, Simplify: form == HistoryRidges},
		Field:   &FieldLevels{Form: form, Levels: levels, Order: OrderDown, Heights: HeightsValue, High: 9.2},
		Profile: DefaultProfiles()[0]}
}

func fielded(q PlanarSolidRequest, change func(o *FieldLevels)) PlanarSolidRequest {
	o := *q.Field
	o.Levels = slices.Clone(o.Levels)
	change(&o)
	q.Field = &o
	return q
}

func buildField(t *testing.T, q PlanarSolidRequest) (*PlanarSolid, *FieldReport) {
	t.Helper()
	s, err := BuildPlanarSolid(q, PlanarLimits(q))
	if err != nil {
		t.Fatal(err)
	}
	validMesh(t, s)
	if s.ClimbReport == nil || s.ClimbReport.Field == nil {
		t.Fatal("no field is reported")
	}
	return s, s.ClimbReport.Field
}

// solidTops reads a solid from its triangles alone: the height of its top over a
// point.
type solidTops struct {
	m     *Mesh
	cells map[[2]int][]int
}

func topsOf(m *Mesh) *solidTops {
	s := &solidTops{m, map[[2]int][]int{}}
	for t := 0; t < len(m.T); t += 3 {
		a, b, c := m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])
		if (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]) <= 0 {
			continue
		}
		for i := int(math.Floor(min(a[0], b[0], c[0]))); float64(i) <= max(a[0], b[0], c[0]); i++ {
			for j := int(math.Floor(min(a[1], b[1], c[1]))); float64(j) <= max(a[1], b[1], c[1]); j++ {
				s.cells[[2]int{i, j}] = append(s.cells[[2]int{i, j}], t)
			}
		}
	}
	return s
}

func (s *solidTops) at(x complex128) float64 {
	top := math.Inf(-1)
	p := vec3{real(x), imag(x)}
	side := func(a, b vec3) float64 { return (b[0]-a[0])*(p[1]-a[1]) - (b[1]-a[1])*(p[0]-a[0]) }
	for _, t := range s.cells[[2]int{int(math.Floor(p[0])), int(math.Floor(p[1]))}] {
		a, b, c := s.m.vertex(s.m.T[t]), s.m.vertex(s.m.T[t+1]), s.m.vertex(s.m.T[t+2])
		u, v, w := side(b, c), side(c, a), side(a, b)
		if u >= 0 && v >= 0 && w >= 0 {
			top = math.Max(top, (u*a[2]+v*b[2]+w*c[2])/(u+v+w))
		}
	}
	return top
}

// sectionLoops are the closed curves a level plane cuts a solid in, each with its
// signed area, positive about material.
func sectionLoops(t *testing.T, m *Mesh, z0 float64) (loops [][]complex128, areas []float64) {
	t.Helper()
	next := map[[2]int32][2]int32{}
	at := map[[2]int32]complex128{}
	for k := 0; k < len(m.T); k += 3 {
		var up, down [2]int32
		n := 0
		for q := range 3 {
			i, j := m.T[k+q], m.T[k+(q+1)%3]
			a, b := m.vertex(i), m.vertex(j)
			if (a[2] < z0) == (b[2] < z0) {
				continue
			}
			key := [2]int32{min(i, j), max(i, j)}
			s := (z0 - a[2]) / (b[2] - a[2])
			at[key] = complex(a[0]+s*(b[0]-a[0]), a[1]+s*(b[1]-a[1]))
			if a[2] < z0 {
				up = key
			} else {
				down = key
			}
			n++
		}
		if n == 2 {
			next[up] = down
		}
	}
	for len(next) > 0 {
		var from [2]int32
		for from = range next {
			break
		}
		var loop []complex128
		for e := from; ; {
			to, ok := next[e]
			if !ok {
				t.Fatal("a section's curve does not close")
			}
			delete(next, e)
			loop = append(loop, at[e])
			if e = to; e == from {
				break
			}
		}
		area := 0.0
		for i, p := range loop {
			area -= cross(p, loop[(i+1)%len(loop)]) / 2
		}
		loops, areas = append(loops, loop), append(areas, area)
	}
	return loops, areas
}

func TestSectionLoopsSignTheirAreas(t *testing.T) {
	q := fieldRequest(t, "x^2+y^2", 0, HistoryFilled, 0.25, 1)
	s, _ := buildField(t, q)
	_, areas := sectionLoops(t, s.Solid, s.Levels.Rest+0.5)
	sum := 0.0
	for _, a := range areas {
		sum += a
	}
	if want := sectionArea(s.Solid, s.Levels.Rest+0.5); math.Abs(sum-want) > 1e-6*want {
		t.Fatalf("loops hold %g mm², the section %g", sum, want)
	}
}

var saddleLevels = []float64{0.1, 0.4, 0.7, 1, 1.3, 1.6, 1.9}

// Each point stands on the last level its own F has passed, whichever way the
// levels climb, read back from the solid at points no grid chose.
func TestTerracesStandByTheFieldItself(t *testing.T) {
	for _, order := range []string{OrderDown, OrderUp} {
		for _, form := range []string{HeightsValue, HeightsSteps} {
			q := fielded(fieldRequest(t, cassiniField, 1, HistoryFilled, saddleLevels...), func(o *FieldLevels) { o.Order, o.Heights = order, form })
			s, r := buildField(t, q)
			validated(t, s)
			F, tops := cassini(1), topsOf(s.Solid)
			c0 := complex(s.Disk.X, s.Disk.Y)
			probed := map[int]int{}
			for i := range 6000 {
				// An irrational lattice over the disk.
				u := math.Mod(float64(i)*0.6180339887498949, 1)
				x := cmplx.Rect((s.Clip-0.5)*math.Sqrt((float64(i)+.5)/6000), 2*math.Pi*u)
				z := c0 + x/complex(s.Scale, 0)
				near := false
				passed, top := 0, s.Levels.Rest
				for k, l := range r.Levels {
					// Not beside an edge, where the grid's chords cut corners.
					g := (F(z+1e-6) - F(z-1e-6)) / 2e-6
					h := (F(z+1e-6i) - F(z-1e-6i)) / 2e-6
					near = near || math.Abs(F(z)-l.Level) < 0.1/s.Scale*math.Hypot(g, h) || cmplx.Abs(x) < 0.6
					if order == OrderDown && F(z) < l.Level || order == OrderUp && F(z) > l.Level {
						passed++
						top = math.Max(top, r.Levels[k].Top)
					}
				}
				if near {
					continue
				}
				probed[passed]++
				if got := tops.at(x); math.Abs(got-top) > 1e-9 {
					t.Fatalf("%s, %s: F = %.4f past %d levels stands at %g, want %g", order, form, F(z), passed, got, top)
				}
			}
			for k := range len(saddleLevels) + 1 {
				if probed[k] == 0 {
					t.Errorf("%s: no point past exactly %d levels was read", order, k)
				}
			}
		}
	}
}

// Through the saddle the solid itself goes from two islands to one: apart below
// a⁴, touching at it with no bridge, one above. Each lobe of the lemniscate
// holds a².
func TestTheContactIsNoBridge(t *testing.T) {
	for _, c := range []struct {
		a, x float64 // the shape, and how far the disk's center lies off the saddle
		grid float64
	}{{1, 0, 0.3}, {1.25, 0, 0.2}, {1, 0.0031, 0.3}, {1, 0.0043, 0.25}} {
		levels := slices.Clone(saddleLevels)
		for k := range levels {
			levels[k] *= c.a * c.a * c.a * c.a
		}
		q := fieldRequest(t, cassiniField, c.a, HistoryFilled, levels...)
		q.Grid = c.grid
		if c.x != 0 {
			q.Disk = &PlanarDisk{X: c.x, Y: c.x / 3, Radius: 1.7}
		}
		s, r := buildField(t, q)
		validated(t, s)
		for k, l := range r.Levels {
			// The islands past level k are those past every later one too: the
			// section just under its top.
			loops, areas := sectionLoops(t, s.Solid, l.Top-0.05)
			var islands []int
			for i, a := range areas {
				if a > 1 && slices.IndexFunc(loops[i], func(p complex128) bool { return cmplx.Abs(p) > s.Clip-0.1 }) < 0 {
					islands = append(islands, i)
				}
			}
			want := 2
			if k > 3 {
				want = 1
			}
			if len(islands) != want || l.Islands != want || l.Hollows != 0 {
				t.Errorf("a = %g: level %g stands in %d islands, reported %d; want %d", c.a, l.Level, len(islands), l.Islands, want)
				continue
			}
			if k == 3 {
				lobe := c.a * c.a * s.Scale * s.Scale
				for _, i := range islands {
					if math.Abs(areas[i]-lobe) > 0.004*lobe {
						t.Errorf("a lobe holds %.1f mm², want %.1f", areas[i], lobe)
					}
				}
				gap := math.Inf(1)
				for _, p := range loops[islands[0]] {
					for _, o := range loops[islands[1]] {
						gap = math.Min(gap, cmplx.Abs(p-o))
					}
				}
				if short := r.Contacts[0].Short; !(gap > 0 && gap <= 2*short) || short > 2.5*c.grid {
					t.Errorf("the lobes stop %.3f mm apart, where each should end within %.3f mm of the contact", gap, short)
				}
				if len(l.Contacts) != 1 || len(r.Contacts) != 1 || math.Hypot(r.Contacts[0].X, r.Contacts[0].Y) > 1e-9 || r.Contacts[0].Arms != 4 {
					t.Errorf("contacts %+v at level %+v, want the origin", r.Contacts, l)
				}
				if got := planarCheck(t, s, "contacts"); got.Status != StatusWarn || !strings.Contains(got.Detail, "touch") {
					t.Errorf("the contact is not said: %+v", got)
				}
			} else if len(l.Contacts) != 0 {
				t.Errorf("level %g touches nothing", l.Level)
			}
		}
	}
}

// Branches that cross at 23° leave a sector no grid resolves near the saddle: the
// lobes still stand apart.
func TestAnAcuteContactIsNoBridge(t *testing.T) {
	v := engine.Implicit{F: "25*y^2-x^2+x^4", Window: engine.Window{XMin: -1.2, XMax: 1.2, YMin: -0.6, YMax: 0.6}, Cells: 120}
	for _, order := range []string{OrderUp, OrderDown} {
		q := fielded(implicitRequest(t, v, 0, HistoryFilled, -0.2, 0, 0.2), func(o *FieldLevels) { o.Order = order })
		s, r := buildField(t, q)
		if len(r.Contacts) != 1 {
			t.Fatalf("contacts %+v", r.Contacts)
		}
		tops := topsOf(s.Solid)
		// Across the saddle, along the lower side's own way and the higher's.
		low, high := tops.at(complex(0.03*s.Scale, 0.01)), tops.at(complex(0.01, 0.03*s.Scale))
		if at := tops.at(0.001 + 0.001i); math.Abs(at-min(low, high)) > 1e-9 {
			t.Errorf("%s: the contact stands at %g between %g and %g: a bridge", order, at, low, high)
		}
		if order == OrderDown {
			if l := r.Levels[1]; l.Islands != 2 {
				t.Errorf("the figure eight stands as %+v", l)
			}
			loops, areas := sectionLoops(t, s.Solid, r.Levels[1].Top-0.05)
			n := 0
			for i, a := range areas {
				if a > 1 && !slices.ContainsFunc(loops[i], func(p complex128) bool { return cmplx.Abs(p) > s.Clip-0.1 }) {
					n++
				}
			}
			if n != 2 {
				t.Errorf("the solid's section has %d islands, want 2", n)
			}
		}
	}
}

// Wide lobes with a thin sector between them, of 23°, are the ones a grid joins
// well past the saddle.
func TestWideLobesStandApart(t *testing.T) {
	v := engine.Implicit{F: "y^2-25*x^2+30*(x^2+y^2)^2", Window: engine.Window{XMin: -1.1, XMax: 1.1, YMin: -1.1, YMax: 1.1}, Cells: 120}
	q := implicitRequest(t, v, 0, HistoryFilled, -2, 0, 4)
	// The saddle on a grid point, and by halves and thirds of a step off one.
	for _, off := range []complex128{0, 0.5, 0.5 + 0.5i, 0.33 + 0.5i} {
		z := off * complex(q.Grid/45, 0)
		q.Disk = &PlanarDisk{X: real(z), Y: imag(z), Radius: 58.0 / 45}
		s, r := buildField(t, q)
		loops, areas := sectionLoops(t, s.Solid, r.Levels[1].Top-0.05)
		n := 0
		for i, a := range areas {
			if a > 1 && !slices.ContainsFunc(loops[i], func(p complex128) bool { return cmplx.Abs(p) > s.Clip-0.1 }) {
				n++
			}
		}
		if n != 2 || r.Levels[1].Islands != 2 || len(r.Contacts) != 1 {
			t.Errorf("%v of a step off the grid: %d islands stand, reported %+v", off, n, r.Levels[1])
		}
	}
}

// Breaks far smaller than the levels' own cells, a disk 0.24 mm across where F is one
// higher or has no value, are met on the plaque's grid.
func TestSmallBreaksAreNeverFilled(t *testing.T) {
	const scale = 55 // about what the plaque takes
	for _, c := range []struct {
		name, extra string
		r           float64
	}{
		{"a jump", "+0.5*(1-abs(D)/D)", 0.72}, // between two levels, past the second
		{"no value", "+0*sqrt(D)", 1},         // on one
	} {
		for k := range 5 {
			y, x := math.Sincos(0.7 + 0.013*float64(k))
			x, y = c.r*x, c.r*y
			d := fmt.Sprintf("((x-%.6f)^2+(y-%.6f)^2-%.9f)", x, y, math.Pow(0.12/scale, 2))
			q := fieldRequest(t, "x^2+y^2"+strings.ReplaceAll(c.extra, "D", d), 0, HistoryFilled, 0.25, 1, 1.21)
			q.Grid = 0.1
			var no *FieldRefusal
			if _, err := BuildPlanarSolid(q, HistoryLimits); !errors.As(err, &no) {
				t.Errorf("%s at place %d was filled: %v", c.name, k, err)
			}
		}
	}
}

// Rings without end about a point are never certain, and never validated.
func TestUnsettledLevelsAreNotValidated(t *testing.T) {
	v := engine.Implicit{F: "sin(1/(x^2+y^2))", Window: engine.Window{XMin: -0.4, XMax: 0.41, YMin: -0.4, YMax: 0.4}, Cells: 60}
	s, r := buildField(t, implicitRequest(t, v, 0, HistoryRidges, 0))
	if c := planarCheck(t, s, "levels-settled"); s.Validated || r.Levels[0].Settled || c.Status != StatusUnresolved || !c.Required {
		t.Errorf("validated %v, %+v", s.Validated, c)
	}
}

// Along the axis Cassini's oval at F = c ends at √(1 + √c), where the steps crowd
// most.
func TestTheNarrowestTreadIsMeasured(t *testing.T) {
	for _, c := range []struct {
		levels []float64
		pair   [2]float64
		status Status
	}{{[]float64{0.5, 1, 1.1, 2}, [2]float64{1, 1.1}, StatusWarn}, {[]float64{0.2, 1, 1.5}, [2]float64{1, 1.5}, StatusPass}} {
		s, _ := buildField(t, fieldRequest(t, cassiniField, 1, HistoryFilled, c.levels...))
		validated(t, s)
		end := func(c float64) float64 { return math.Sqrt(1 + math.Sqrt(c)) }
		want := (end(c.pair[1]) - end(c.pair[0])) * s.Scale
		if got := planarCheck(t, s, "tread"); got.Status != c.status || math.Abs(got.Value-want) > 0.02*want || !strings.Contains(got.Detail, fmt.Sprintf("between %g and %g", c.pair[0], c.pair[1])) {
			t.Errorf("%v: %+v, want %.3f mm", c.levels, got, want)
		}
	}
}

// Raised lines meet at the saddle itself, each at its level's height.
func TestLinesMeetAtTheSaddle(t *testing.T) {
	q := fieldRequest(t, cassiniField, 1, HistoryRidges, 0.3, 1, 1.9)
	s, r := buildField(t, q)
	validated(t, s)
	F := cassini(1)
	through := 0
	for _, line := range s.Centerlines {
		level := math.NaN()
		for i, x := range line {
			z := complex(s.Disk.X, s.Disk.Y) + x/complex(s.Scale, 0)
			if cmplx.Abs(x) < 1e-9 {
				through++
				continue
			}
			if v := F(z); i == 0 {
				level = v
			} else if math.Abs(v-level) > 1e-6 {
				t.Fatalf("a line leaves its level: %g and %g", level, v)
			}
		}
	}
	if through < 2 {
		t.Errorf("%d lines pass through the saddle, want both lobes", through)
	}
	tops := topsOf(s.Solid)
	if got := tops.at(0); math.Abs(got-r.Levels[1].Top) > 1e-9 {
		t.Errorf("the contact stands at %g, want %g", got, r.Levels[1].Top)
	}
	for k, x := range []float64{math.Sqrt(1 + math.Sqrt(0.3)), math.Sqrt2, math.Sqrt(1 + math.Sqrt(1.9))} {
		if got := tops.at(complex((x-s.Disk.X)*s.Scale, 0)); math.Abs(got-r.Levels[k].Top) > 1e-9 {
			t.Errorf("level %g stands at %g, want %g", r.Levels[k].Level, got, r.Levels[k].Top)
		}
	}
}

// Heights are the levels' own values, or even steps, each on a whole layer.
func TestLevelsStandByValueOrInSteps(t *testing.T) {
	q := fieldRequest(t, "x^2+y^2", 0, HistoryRidges, 0.25, 0.5, 2)
	q.Design.Simplify = true
	h := q.Profile.LayerHeight
	for _, c := range []struct {
		order, heights string
		at             [3]float64
	}{
		{OrderUp, HeightsValue, [3]float64{0, 1.0 / 7, 1}}, {OrderDown, HeightsValue, [3]float64{1, 6.0 / 7, 0}},
		{OrderUp, HeightsSteps, [3]float64{0, 0.5, 1}}, {OrderDown, HeightsSteps, [3]float64{1, 0.5, 0}},
	} {
		s, r := buildField(t, fielded(q, func(o *FieldLevels) { o.Order, o.Heights = c.order, c.heights }))
		for k, l := range r.Levels {
			asked := s.Levels.Rest + 1.2 + 8*c.at[k]
			if math.Abs(l.Top-asked) > h/2+1e-9 || math.Abs(l.Top/h-math.Round(l.Top/h)) > 1e-6 {
				t.Errorf("%s, %s: level %g ends at %g, asked %g", c.order, c.heights, l.Level, l.Top, asked)
			}
		}
	}
	// Reversing moves heights alone.
	up, a := buildField(t, fielded(q, func(o *FieldLevels) { o.Order = OrderUp }))
	down, b := buildField(t, q)
	if up.Scale != down.Scale || up.Disk != down.Disk {
		t.Error("turning the climb around moves the drawing")
	}
	for k := range a.Levels {
		if a.Levels[k].Islands != b.Levels[k].Hollows || a.Levels[k].Hollows != b.Levels[k].Islands {
			t.Errorf("level %d: %+v and %+v", k, a.Levels[k], b.Levels[k])
		}
	}
}

func TestCircleTerracesKeepTheirRadii(t *testing.T) {
	q := fieldRequest(t, "x^2+y^2", 0, HistoryFilled, 0.25, 1, 1.96)
	s, r := buildField(t, q)
	validated(t, s)
	if !s.Automatic || math.Abs(s.Disk.X)+math.Abs(s.Disk.Y) > 1e-9 {
		t.Errorf("the plaque is not on the circles' own center: %+v", s.Disk)
	}
	for _, l := range r.Levels {
		_, areas := sectionLoops(t, s.Solid, l.Top-0.05)
		want := math.Pi * l.Level * s.Scale * s.Scale
		if i := slices.IndexFunc(areas, func(a float64) bool { return math.Abs(a-want) < 2e-3*want }); i < 0 {
			t.Errorf("level %g: sections %v, want %g", l.Level, areas, want)
		}
	}
}

// A pole is a cliff at no level: terraces are refused, naming where, and lines
// stand.
func TestAPoleIsNeverFilled(t *testing.T) {
	q := fieldRequest(t, "y/(x^2+y^2-a^2)", 1, HistoryFilled, -1, 0.5, 2)
	_, err := BuildPlanarSolid(q, HistoryLimits)
	var no *FieldRefusal
	if !errors.As(err, &no) || no.Field != "field.form" || no.Jumps == 0 || !strings.Contains(no.Message, "without reaching it") {
		t.Fatalf("a pole was filled, or refused as %v", err)
	}
	s, r := buildField(t, fielded(q, func(o *FieldLevels) { o.Form = HistoryRidges }))
	if r.Fillable || r.Reason == "" || len(r.Jumps) == 0 {
		t.Errorf("lines do not say why they cannot be filled: %+v", r)
	}
	for i := 0; i < len(r.Jumps); i += 2 {
		z := complex(s.Disk.X, s.Disk.Y) + complex(r.Jumps[i], r.Jumps[i+1])/complex(s.Scale, 0)
		if math.Abs(cmplx.Abs(z)-1) > 1e-6 {
			t.Fatalf("a jump is marked at radius %g", cmplx.Abs(z))
		}
	}
	if c := planarCheck(t, s, "field-breaks"); c.Status != StatusWarn {
		t.Errorf("the pole is not reported: %+v", c)
	}
	// No jump is seen by the levels' own grid where it lies within one cell of it
	// but the plaque's finer one passes over it.
	thin := fieldRequest(t, "x^2+y^2+(0.0002/((x-0.5123)^2+0.00000001))*0+0.5*(abs(x-0.5123)/(x-0.5123))", 0, HistoryFilled, 0.7, 1)
	if _, err := BuildPlanarSolid(thin, HistoryLimits); !errors.As(err, &no) {
		t.Errorf("a jump was filled: %v", err)
	}
}

// Points without a value take the band around them, where there is one alone.
func TestHolesInTheDomain(t *testing.T) {
	// 1/(x² + y²) has none at the origin alone, on a grid point: the top island.
	s, _ := buildField(t, fieldRequest(t, "1/(x^2+y^2)", 0, HistoryFilled, 0.5, 1, 4))
	if got := topsOf(s.Solid).at(0.01 + 0.02i); got > s.Levels.Rest+1e-9 {
		t.Errorf("where F is highest stands %g, and lower values stand high", got)
	}
	s, r := buildField(t, fielded(fieldRequest(t, "1/(x^2+y^2)", 0, HistoryFilled, 0.5, 1, 4), func(o *FieldLevels) { o.Order = OrderUp }))
	if got := topsOf(s.Solid).at(0.01 + 0.02i); math.Abs(got-r.Levels[2].Top) > 1e-9 {
		t.Errorf("the pole stands at %g, want %g", got, r.Levels[2].Top)
	}
	// log(x² + y² − ¼) falls without end toward a hole of radius ½.
	s, r = buildField(t, fieldRequest(t, "log(x^2+y^2-1/4)", 0, HistoryFilled, -2, 0))
	if got := topsOf(s.Solid).at(0); math.Abs(got-r.Levels[0].Top) > 1e-9 {
		t.Errorf("the hole stands at %g, want the band around it at %g", got, r.Levels[0].Top)
	}
	// √x + y stops at x = 0, which its levels meet.
	q := fieldRequest(t, "sqrt(x)+y", 0, HistoryFilled, 0.2, 0.6)
	var no *FieldRefusal
	if _, err := BuildPlanarSolid(q, HistoryLimits); !errors.As(err, &no) || !strings.Contains(no.Message, "no value") {
		t.Errorf("levels that end inside were filled: %v", err)
	}
	s, r = buildField(t, fielded(q, func(o *FieldLevels) { o.Form = HistoryRidges }))
	if r.Levels[0].Ends != 1 || planarCheck(t, s, "field-breaks").Status != StatusWarn {
		t.Errorf("a line's end is not reported: %+v", r.Levels[0])
	}
}

// A ring's hollow, and lines cut by the disk.
func TestHollowsAndOpenLevels(t *testing.T) {
	v := engine.Implicit{F: "x^4-4*x^2+y^4-4*y^2", Window: engine.Window{XMin: -2.7, XMax: 2.7, YMin: -2.7, YMax: 2.7}, Cells: 120}
	s, r := buildField(t, implicitRequest(t, v, 0, HistoryFilled, -6, -4, -2, 2))
	validated(t, s)
	for k, want := range [][3]int{{4, 0, 0}, {4, 0, 4}, {1, 1, 0}, {1, 0, 0}} {
		if l := r.Levels[k]; [3]int{l.Islands, l.Hollows, len(l.Contacts)} != want {
			t.Errorf("level %g: %+v, want %v", l.Level, l, want)
		}
	}
	// Straight lines, which leave the window: the disk is the largest inside it.
	s, r = buildField(t, fieldRequest(t, "x", 0, HistoryFilled, -0.75, 0, 0.75))
	validated(t, s)
	if s.Disk.X != 0 || s.Disk.Y != 0 || s.Disk.Radius != 1.5 || r.Levels[1].Open != 1 || r.Levels[1].Islands != 0 {
		t.Errorf("open levels: disk %+v, %+v", s.Disk, r.Levels[1])
	}
	if got := topsOf(s.Solid); got.at(-50) <= got.at(-10) || got.at(-10) <= got.at(10) || math.Abs(got.at(50)-s.Levels.Rest) > 1e-9 {
		t.Error("a slope's steps do not fall with x")
	}
}

// Past the last level a rising field's outer terrace runs to the plaque's edge, as
// wide as a terrace must be there, framed or open.
func TestTheOuterTerraceIsWideEnough(t *testing.T) {
	for _, rim := range []string{RimFrame, RimOpen} {
		q := fielded(fieldRequest(t, cassiniField, 1, HistoryFilled, saddleLevels...), func(o *FieldLevels) { o.Order = OrderUp })
		q.Rim = rim
		s, _ := buildField(t, q)
		validated(t, s)
	}
}

// Contacts a fraction of a millimeter inside the plaque's edge, or past it, are no
// fault of the terraces that taper toward them.
func TestContactsAtTheRim(t *testing.T) {
	for _, off := range []float64{-0.3, -0.05, 0.05, 0.3} {
		q := fieldRequest(t, "x^2-y^2", 0, HistoryFilled, -0.8, 0, 0.8)
		q.Disk = &PlanarDisk{X: 1 + off/58, Radius: 1}
		s, r := buildField(t, q)
		validated(t, s)
		if want := map[bool]int{true: 1}[off < 0]; len(r.Contacts) != want {
			t.Errorf("%g mm past the edge: %d contacts", off, len(r.Contacts))
		}
	}
}

func TestMembranesKeepTheirEdge(t *testing.T) {
	disk := engine.Implicit{Cells: 120, Window: engine.Window{XMin: -1.1, XMax: 1.1, YMin: -1.1, YMax: 1.1}, Disk: &engine.Disk{Radius: 1, Order: 2, Ring: 1}}
	for _, form := range []string{HistoryFilled, HistoryRidges} {
		s, r := buildField(t, implicitRequest(t, disk, 0, form, -0.5, 0, 0.5))
		validated(t, s)
		if s.Disk != (PlanarDisk{Radius: 1}) || len(r.Contacts) != 1 || r.Levels[1].Open == 0 {
			t.Errorf("%s: a drum's plaque holds %+v, %+v", form, s.Disk, r.Levels[1])
		}
	}
	rect := engine.Implicit{Cells: 120, Rectangle: &engine.Rectangle{Aspect: 1.5}}
	s, r := buildField(t, implicitRequest(t, rect, 0, HistoryFilled, -0.6, -0.2, 0.2, 0.6))
	validated(t, s)
	// Zero is a level of its own there: its terrace runs in from the plaque's edge.
	z, _ := buildField(t, implicitRequest(t, rect, 0, HistoryFilled, -0.5, 0, 0.5))
	validated(t, z)
	if got := topsOf(z.Solid); math.Abs(got.at(complex(0, z.Clip-1))-got.at(complex(0.25*z.Scale, 0.2*z.Scale))) > 1e-9 {
		t.Error("the plaque beyond a membrane is not on zero's terrace")
	}
	// Its edge is held at zero, and so is the plaque beyond it.
	if got := topsOf(s.Solid).at(complex(0, s.Clip-1)); math.Abs(got-r.Levels[2].Top) > 1e-9 {
		t.Errorf("beyond the rectangle the plaque stands at %g, want zero's own terrace at %g", got, r.Levels[2].Top)
	}
	// The perimeter belongs to level 0.
	s, _ = buildField(t, implicitRequest(t, rect, 0, HistoryRidges, 0))
	if got := topsOf(s.Solid); got.at(complex(-0.75*s.Scale, 0.2*s.Scale)) <= s.Levels.Rest || got.at(complex(0.1*s.Scale, 0.1*s.Scale)) > s.Levels.Rest+1e-9 {
		t.Error("the rectangle's own edge is not raised at zero")
	}
}

func TestOneLevelIsOneHeight(t *testing.T) {
	for _, form := range []string{HistoryFilled, HistoryRidges} {
		s, r := buildField(t, fieldRequest(t, "x^2+y^2", 0, form, 1))
		validated(t, s)
		if len(r.Levels) != 1 || math.Abs(r.Levels[0].Top-(s.Levels.Rest+1.2)) > 1e-9 || s.Top != r.Levels[0].Top {
			t.Errorf("%s: %+v, top %g", form, r.Levels, s.Top)
		}
		// The high rise has no part in it, and no control there to mend it by.
		q := fieldRequest(t, "x^2+y^2", 0, form, 1)
		q.Field.High = 0
		if idle, _ := buildField(t, q); idle.Top != s.Top {
			t.Errorf("%s: an idle high rise moves the level to %g", form, idle.Top)
		}
	}
}

// Levels that never reach the plaque are named, not dropped.
func TestLevelsNotReached(t *testing.T) {
	s, r := buildField(t, fieldRequest(t, "x^2+y^2", 0, HistoryFilled, -1, 0.25, 1))
	if r.Levels[0].Reached || !r.Levels[1].Reached || planarCheck(t, s, "unreached").Status != StatusWarn {
		t.Errorf("%+v", r.Levels)
	}
	if _, err := BuildPlanarSolid(fieldRequest(t, "x^2+y^2", 0, HistoryRidges, -2, -1), HistoryLimits); err == nil || !strings.Contains(err.Error(), "never reaches") {
		t.Errorf("no level at all: %v", err)
	}
}

func TestFieldsTakeFilamentsAndRebuild(t *testing.T) {
	q := fieldRequest(t, cassiniField, 1, HistoryFilled, saddleLevels...)
	plain, _ := buildField(t, q)
	q.Colors = &StepColors{Floor: 1, Bands: []ColorBand{{From: 1, Filament: 2}, {From: 5, Filament: 3}}}
	s, _ := buildField(t, q)
	if string(plain.Package) != string(s.Package) {
		t.Error("filaments change the portable file")
	}
	if len(s.Project) == 0 || s.Colors == nil || len(s.Colors.At) == 0 {
		t.Fatalf("no filaments: %+v", s.Colors)
	}
	again, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := buildField(t, again); string(got.Package) != string(s.Package) {
		t.Error("the package's settings do not rebuild it")
	}
}

// A hidden seat is cut into the grown floor under either form, and lines take
// shaped steps.
func TestFieldsTakeASeatAndRisers(t *testing.T) {
	for _, form := range []string{HistoryFilled, HistoryRidges} {
		q := fieldRequest(t, cassiniField, 1, form, saddleLevels...)
		k := issueSeat(panHead)
		k.Seat = nil
		q.Mount = k
		if form == HistoryRidges {
			q.Field.Riser, q.Field.Chamfer = RiserFoot, 2
		}
		s, r := buildField(t, q)
		validated(t, s)
		if s.Keyhole == nil || s.Levels.Rest <= 1.6 {
			t.Errorf("%s: no seat", form)
		}
		if form == HistoryRidges && s.ClimbReport.Riser == nil {
			t.Error("the steps between lines have no foot")
		}
		// Every level still ends on a whole layer, above the grown floor.
		for _, l := range r.Levels {
			if l.Top <= s.Levels.Rest || math.Abs(l.Top/0.2-math.Round(l.Top/0.2)) > 1e-6 {
				t.Errorf("%s: level %g ends at %g over a floor of %g", form, l.Level, l.Top, s.Levels.Rest)
			}
		}
	}
}

func TestFieldsRefuseByField(t *testing.T) {
	q := fieldRequest(t, cassiniField, 1, HistoryFilled, 0.5, 1)
	for _, c := range []struct {
		field  string
		change func(q *PlanarSolidRequest)
	}{
		{"field.form", func(q *PlanarSolidRequest) { q.Field.Form = "hills" }},
		{"field.levels", func(q *PlanarSolidRequest) { q.Field.Levels = nil }},
		{"field.levels", func(q *PlanarSolidRequest) { q.Field.Levels = []float64{1, 1} }},
		{"field.levels", func(q *PlanarSolidRequest) { q.Field.Levels = []float64{2, 1} }},
		{"field.levels", func(q *PlanarSolidRequest) { q.Field.Levels = []float64{1, math.Inf(1)} }},
		{"field.levels", func(q *PlanarSolidRequest) { q.Field.Levels = make([]float64, 66) }},
		{"field.order", func(q *PlanarSolidRequest) { q.Field.Order = "" }},
		{"field.heights", func(q *PlanarSolidRequest) { q.Field.Heights = "time" }},
		{"field.high", func(q *PlanarSolidRequest) { q.Field.High = 1 }},
		{"field.high", func(q *PlanarSolidRequest) { q.Field.High = math.NaN() }},
		{"field.high", func(q *PlanarSolidRequest) { q.Field.Levels = []float64{0.5, 0.50001, 1} }},
		{"field.riser", func(q *PlanarSolidRequest) { q.Field.Riser = RiserFoot; q.Field.Chamfer = 1 }},
		{"design.treatment", func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }},
		{"design.floor", func(q *PlanarSolidRequest) { q.Design.Floor = 0 }},
		{"design.faceDown", func(q *PlanarSolidRequest) { q.Design.FaceDown = true }},
		{"field", func(q *PlanarSolidRequest) { q.Field = nil }},
		{"field", func(q *PlanarSolidRequest) { q.Climb = &Climb{High: 9} }},
		{"source.studies", func(q *PlanarSolidRequest) { q.Source.Studies = nil }},
		{"source.studies.0.curve.implicit.f", func(q *PlanarSolidRequest) {
			q.Source.Studies = []json.RawMessage{json.RawMessage(strings.Replace(string(q.Source.Studies[0]), cassiniField, "x+", 1))}
		}},
		{"source.studies.0.curve.format", func(q *PlanarSolidRequest) {
			q.Source.Studies = []json.RawMessage{json.RawMessage(strings.Replace(string(q.Source.Studies[0]), `"implicit"`, `"polar"`, 1))}
		}},
	} {
		r := fielded(q, func(*FieldLevels) {})
		c.change(&r)
		_, err := BuildPlanarSolid(r, HistoryLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("want a refusal of %s, got %v", c.field, err)
		}
	}
	curve := q
	curve.Source.Kind = PlanarCurve
	if _, err := BuildPlanarSolid(curve, HistoryLimits); err == nil || !strings.Contains(fmt.Sprint(err), "levels") && !strings.Contains(fmt.Sprint(err), "Level sets") {
		t.Errorf("a curve's relief took levels: %v", err)
	}
}
