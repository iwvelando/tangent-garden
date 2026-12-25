package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
)

// ring is one member of a family of circles, in the source's units: a curve
// whose distance from any point is known without sampling it.
type ring struct {
	value  float64
	center complex128
	r      float64
}

// rings asks for an engraving whose members are these circles, climbing in
// order, at 1 mm of low rise and 9 of high over a 1.6 mm floor.
func rings(t *testing.T, order string, of ...ring) PlanarSolidRequest {
	t.Helper()
	var studies []engine.Request
	var values []float64
	for _, c := range of {
		st := study(fmt.Sprintf("%.17g+%.17g*cos(t)", real(c.center), c.r), fmt.Sprintf("%.17g+%.17g*sin(t)", imag(c.center), c.r), 0, 2*math.Pi)
		studies, values = append(studies, st), append(values, c.value)
	}
	q := planarRequest(t, PlanarEngraving, studies...)
	q.Source.Values = values
	q.Roles = []string{RoleCurve}
	q.Design.Relief = 1
	q.Tolerance = 0.01
	q.Climb = &Climb{High: 9, Order: order}
	return q
}

// lopsided leans and grows with its value, so that no turn or reflection
// takes a member to another, and its values are unevenly spaced.
func lopsided(values ...float64) []ring {
	var out []ring
	for _, v := range values {
		out = append(out, ring{v, complex(0.5*v, 0.15*v*v), 1 + 0.1*v})
	}
	return out
}

// ringHeight is the relief's height at x, in millimeters, from distances to
// circles alone, and how far x is from the nearest place it changes.
func ringHeight(s *PlanarSolid, of []ring, top func(k int) float64, x complex128) (z, clear float64) {
	z, clear = 1.6, math.Abs(cmplx.Abs(x)-s.Clip)
	if cmplx.Abs(x) > s.Clip {
		return 2.6, clear
	}
	for k, c := range of {
		d := math.Abs(cmplx.Abs(x-(c.center-complex(s.Disk.X, s.Disk.Y))*complex(s.Scale, 0))-c.r*s.Scale) - 1
		clear = math.Min(clear, math.Abs(d))
		if d <= 0 {
			z = math.Max(z, top(k))
		}
	}
	return z, clear
}

// follows compares a built solid with the circles, away from their walls.
func follows(t *testing.T, s *PlanarSolid, m *Mesh, of []ring, top func(k int) float64) {
	t.Helper()
	const h, n = 0.4307, 226
	got := surface(m, h, n)
	probes, seen := 0, map[int]bool{}
	for j := range n {
		for i := range n {
			x := complex((float64(i)-float64(n-1)/2)*h, (float64(j)-float64(n-1)/2)*h)
			want, clear := ringHeight(s, of, top, x)
			// Where three bands meet in one cell their corner is placed to half
			// the grid's step.
			if cmplx.Abs(x) > s.Clip+1 || clear < 0.1 {
				continue
			}
			probes++
			for k := range of {
				if want == top(k) {
					seen[k] = true
				}
			}
			if z := got[j*n+i]; math.Abs(z-want) > 1e-6 {
				t.Fatalf("%.6f mm high at %.2f, want %.6f", z, x, want)
			}
		}
	}
	if probes < 20000 || len(seen) != len(of) {
		t.Errorf("%d probes met %d of %d members", probes, len(seen), len(of))
	}
}

func refused(t *testing.T, q PlanarSolidRequest, field string, says ...string) {
	t.Helper()
	_, err := BuildPlanarSolid(q, DefaultLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != field {
		t.Errorf("%s: %v", field, err)
		return
	}
	for _, w := range says {
		if !strings.Contains(fe.Message, w) {
			t.Errorf("%s: %q does not say %q", field, fe.Message, w)
		}
	}
}

// Every member stands where its own value lies between the first's and the
// last's, however unevenly they are spaced and whichever way they run, and a
// climb turned around exchanges high and low over the same plan.
func TestOrderHeightsFollowValues(t *testing.T) {
	for _, values := range [][]float64{{-1, -0.4, -0.2, 0.7, 1.5}, {1.5, 0.7, -0.2, -0.4, -1}} {
		of := lopsided(values...)
		up := func(k int) float64 { return 1.6 + 1 + 8*(values[k]-values[0])/(values[4]-values[0]) }
		down := func(k int) float64 { return 1.6 + 9 - 8*(values[k]-values[0])/(values[4]-values[0]) }
		var built [2]*PlanarSolid
		for i, top := range []func(int) float64{up, down} {
			s := buildPlanar(t, rings(t, []string{"up", "down"}[i], of...))
			soundMesh(t, s.Solid)
			m, _, err := Read3MF(s.Package)
			if err != nil {
				t.Fatal(err)
			}
			follows(t, s, m, of, top)
			for k, r := range s.ClimbReport.Members {
				if r.Index != k || r.Value != values[k] || math.Abs(r.Top-top(k)) > 1e-9 {
					t.Errorf("member %d is reported as %+v, want %g mm", k, r, top(k))
				}
			}
			built[i] = s
		}
		a, b := built[0], built[1]
		for k := range of {
			if sum := a.ClimbReport.Members[k].Top + b.ClimbReport.Members[k].Top; math.Abs(sum-2*1.6-10) > 1e-9 {
				t.Errorf("member %d's two heights add to %g", k, sum)
			}
		}
		// One plan: the same strokes and cells, and the floor where it was.
		if a.Source != b.Source || a.Cells.NarrowArea != b.Cells.NarrowArea || a.Disk != b.Disk || a.Stats.Deviation != b.Stats.Deviation {
			t.Error("turning the climb around changed the plan")
		}
		const h, n = 0.4307, 226
		high, low := surface(a.Solid, h, n), surface(b.Solid, h, n)
		differ := 0
		for k := range high {
			x := complex((float64(k%n)-float64(n-1)/2)*h, (float64(k/n)-float64(n-1)/2)*h)
			if _, clear := ringHeight(a, of, up, x); clear > 0.1 && (high[k] > 1.6+1e-9) != (low[k] > 1.6+1e-9) {
				t.Fatalf("raised one way and not the other at %.2f, %.2f mm from an edge", x, clear)
			}
			if math.Abs(high[k]-low[k]) > 1 {
				differ++
			}
		}
		if differ < 1000 {
			t.Errorf("%d heights changed", differ)
		}
	}
}

// The plan is the flat relief's own: rising in order moves no line.
func TestOrderKeepsTheFlatPlan(t *testing.T) {
	q := rings(t, "up", lopsided(-1, 0, 1)...)
	s := buildPlanar(t, q)
	q.Climb = nil
	flat := buildPlanar(t, q)
	if s.Source != flat.Source || s.Cells.NarrowArea != flat.Cells.NarrowArea || s.Disk != flat.Disk || len(s.Paths) != len(flat.Paths) {
		t.Errorf("%+v is not the flat relief's %+v", s.Source, flat.Source)
	}
	const h, n = 0.4307, 226
	a, b := surface(s.Solid, h, n), surface(flat.Solid, h, n)
	off := 0
	for k := range a {
		if (a[k] > 1.6+1e-9) != (b[k] > 1.6+1e-9) {
			off++
		}
	}
	// The flat outline cuts corners by up to a cell.
	if off > 60 {
		t.Errorf("%d places raised in one alone", off)
	}
	if flat.ClimbReport != nil {
		t.Error("a flat relief reports a climb")
	}
}

// A member that draws nothing leaves its step empty: the others keep their
// heights, and the missing one is named.
func TestOrderMissingMemberLeavesItsStep(t *testing.T) {
	values := []float64{0, 0.5, 1, 1.5, 2}
	of := lopsided(values...)
	for _, gone := range []int{0, 2, 4} {
		q := rings(t, "up", of...)
		q.Source.Studies[gone] = raw(t, study("sqrt(-1-t^2)", "t", 0, 1))
		q.Disk = &PlanarDisk{X: 0.5, Y: 0.3, Radius: 2}
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		peak := 0.0
		for k, r := range s.ClimbReport.Members {
			if want := 2.6 + 2*float64(k); math.Abs(r.Top-want) > 1e-9 || r.Drawn == (k == gone) {
				t.Errorf("without member %d, member %d is %+v, want %g mm", gone, k, r, want)
			}
			if k != gone {
				peak = math.Max(peak, r.Top)
			}
		}
		if math.Abs(s.Mesh.Max[2]-peak) > 1e-9 || math.Abs(s.Top-peak) > 1e-9 {
			t.Errorf("%g mm high, reported as %g, want %g", s.Mesh.Max[2], s.Top, peak)
		}
		if k := planarCheck(t, s, "members"); k.Status != StatusFail || !strings.Contains(k.Detail, fmt.Sprintf("member %d", gone+1)) {
			t.Errorf("members %+v", k)
		}
	}
}

// One height to a value: repeated values stand together, a lone value among
// several refuses the climb, and a value outside the interval names itself.
func TestOrderRepeatedValues(t *testing.T) {
	of := lopsided(0, 1, 1, 2)
	of[2].center += 0.4i
	s := buildPlanar(t, rings(t, "up", of...))
	soundMesh(t, s.Solid)
	if m := s.ClimbReport.Members; m[1].Top != m[2].Top || m[1].Top != 6.6 {
		t.Errorf("equal values at %g and %g mm", m[1].Top, m[2].Top)
	}
	refused(t, rings(t, "up", ring{0.5, 0, 1}, ring{0.5, 0.3, 1}), "climb", "0.5")
	refused(t, rings(t, "down", ring{0.5, 0, 1}, ring{0.5, 0.3, 1}), "climb")
	refused(t, rings(t, "up", lopsided(0, 3, 2)...), "source.values.1", "3")
	refused(t, rings(t, "up", lopsided(0, 3, 0)...), "source.values.1", "3")
	if k := planarCheck(t, s, "climb-members"); math.Abs(k.Value-4) > 1e-9 {
		t.Errorf("%+v", k)
	}
}

// A closed interval's two ends are one line: the higher shows, whichever it
// is, and the other is said to be hidden.
func TestOrderClosedInterval(t *testing.T) {
	const n = 9
	var of []ring
	for k := range n {
		a := 2 * math.Pi * float64(k) / (n - 1)
		of = append(of, ring{a, cmplx.Rect(0.7, a), 1})
	}
	for _, order := range []string{"up", "down"} {
		s := buildPlanar(t, rings(t, order, of...))
		soundMesh(t, s.Solid)
		first, last := s.ClimbReport.Members[0], s.ClimbReport.Members[n-1]
		over, under := last, first
		if order == "down" {
			over, under = first, last
		}
		if over.Top != 10.6 || under.Top != 2.6 || over.Shown != 1 || under.Shown != 0 {
			t.Errorf("%s: over %+v, under %+v", order, over, under)
		}
		k := planarCheck(t, s, "climb-hidden")
		if k.Status != StatusWarn || k.Value != 1 || !strings.Contains(k.Detail, fmt.Sprintf("member %d", under.Index+1)) {
			t.Errorf("%s: %+v", order, k)
		}
		for x := range 64 {
			z := cmplx.Rect(1, 2*math.Pi*float64(x)/64)
			if h := heightOver(s.Solid, (0.7+z-complex(s.Disk.X, s.Disk.Y))*complex(s.Scale, 0)); math.Abs(h-10.6) > 1e-6 {
				t.Fatalf("%s: the shared line is %g mm high at %.2f", order, h, z)
			}
		}
	}
}

// Two members alike to the last bit are still two while a third differs: the
// higher covers the lower, and neither falls to the frame's height.
func TestOrderTwoAlikeAreNotShared(t *testing.T) {
	of := lopsided(0, 1, 2)
	of[1].center, of[1].r = of[0].center, of[0].r
	s := buildPlanar(t, rings(t, "up", of...))
	soundMesh(t, s.Solid)
	if r := s.ClimbReport; len(r.Shared) != 0 || r.Members[0].Shown != 0 || !r.Members[0].Drawn || r.Members[1].Shown == 0 {
		t.Errorf("shared %q, members %+v", r.Shared, r.Members)
	}
	x := (of[1].center - complex(of[1].r, 0) - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
	if z := heightOver(s.Solid, x); math.Abs(z-6.6) > 1e-9 {
		t.Errorf("the line two members share is %g mm high", z)
	}
}

// lace is an elliptical mirror under a lamp that circles inside it.
func lace(t *testing.T, order string, count, lines int, roles ...string) PlanarSolidRequest {
	t.Helper()
	var studies []engine.Request
	var values []float64
	for k := range count {
		a := 2 * math.Pi * float64(k) / float64(count)
		st := study("1.02*cos(t)", "sin(t)", 0, 2*math.Pi)
		st.Kind, st.Samples, st.Lines = "catacaustic", 1500, lines
		st.Source = engine.Source{Kind: "point", Position: engine.Vec{X: 0.3 * math.Cos(a), Y: 0.3 * math.Sin(a)}}
		studies, values = append(studies, st), append(values, a)
	}
	q := planarRequest(t, PlanarEngraving, studies...)
	q.Grid = 0.3
	q.Source.Values, q.Roles = values, roles
	q.Climb = &Climb{High: 9.2, Order: order}
	return q
}

// A line every member draws belongs to none: it stays low either way, and
// where nothing else is drawn there is no climb.
func TestOrderSharedLinesStayLow(t *testing.T) {
	for _, order := range []string{"up", "down"} {
		s := buildPlanar(t, lace(t, order, 6, 3, RoleCurve, RoleConstruction))
		soundMesh(t, s.Solid)
		if r := s.ClimbReport; len(r.Shared) != 1 || r.Shared[0] != RoleCurve {
			t.Fatalf("%s: shared %q", order, r.Shared)
		}
		low := 0
		for k := range 200 {
			a := 2 * math.Pi * float64(k) / 200
			if h := heightOver(s.Solid, complex(1.02*math.Cos(a)-s.Disk.X, math.Sin(a)-s.Disk.Y)*complex(s.Scale, 0)); math.Abs(h-2.8) < 1e-9 {
				low++
			}
		}
		if low < 195 {
			t.Errorf("%s: the mirror is low at %d of 200 places", order, low)
		}
		if r := s.ClimbReport.Roles; len(r) != 2 || r[0].Role != RoleCurve || r[1].Role != "frame" || r[0].To != 2.8 {
			t.Errorf("%s: roles %+v", order, r)
		}
		// A member is followed along its own lines alone, never the mirror's.
		for _, m := range s.ClimbReport.Members {
			for i := m.Trace[0]; i < m.Trace[1]; i++ {
				if z := float64(s.ClimbReport.Trace[3*i+2]); z < m.Top-1e-4 {
					t.Fatalf("%s: member %d is followed onto a line %g mm high", order, m.Index, z)
				}
			}
		}
		if k := planarCheck(t, s, "climb-shared"); k.Status != StatusWarn || k.Detail != "the curve, the same for every member, stays low" {
			t.Errorf("%+v", k)
		}
	}
	refused(t, lace(t, "up", 6, 3, RoleCurve), "climb", "every member draws the same")
}

// Which members' construction lines are drawn, and which part of the drawing,
// move no member's height.
func TestOrderHeightsAreStable(t *testing.T) {
	all := []string{RoleCurve, RoleConstruction, RoleConstructionLines}
	whole := buildPlanar(t, lace(t, "up", 5, 12, all...))
	soundMesh(t, whole.Solid)
	for _, c := range []struct {
		name string
		edit func(*PlanarSolidRequest)
	}{
		{"one member's lines", func(q *PlanarSolidRequest) { q.Source.Lines = []int{3} }},
		{"another's", func(q *PlanarSolidRequest) { q.Source.Lines = []int{0} }},
		{"a part of the drawing", func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{X: 0.4, Y: 0.2, Radius: 0.35} }},
	} {
		q := lace(t, "up", 5, 12, all...)
		c.edit(&q)
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		for k, r := range s.ClimbReport.Members {
			if r.Top != whole.ClimbReport.Members[k].Top {
				t.Errorf("%s: member %d moved from %g to %g mm", c.name, k, whole.ClimbReport.Members[k].Top, r.Top)
			}
		}
	}
	// The selected member's rays stand at its own height.
	q := lace(t, "up", 5, 12, all...)
	q.Source.Lines = []int{3}
	s := buildPlanar(t, q)
	want, found := s.ClimbReport.Members[3].Top, 0
	for _, p := range s.Paths {
		if p.Role == RoleConstructionLines && p.Member != 3 {
			t.Fatalf("%s is drawn", p.ID)
		}
	}
	for _, z := range surface(s.Solid, 0.4307, 226) {
		if z == want {
			found++
		}
	}
	if found < 500 {
		t.Errorf("%d places at member 4's %g mm", found, want)
	}
}

// Generating circles take their member's height as other lines do.
func TestOrderGeneratingCircles(t *testing.T) {
	var studies []engine.Request
	for _, a := range []float64{1, 1.3} {
		st := study(fmt.Sprintf("%g*cos(t)", a), "sin(t)", 0, 2*math.Pi)
		st.Kind, st.Distance, st.Lines, st.Circles = "offset", 0.4, 6, true
		studies = append(studies, st)
	}
	q := planarRequest(t, PlanarEngraving, studies...)
	q.Source.Values = []float64{1, 1.3}
	q.Roles = []string{RoleCurve, RoleConstruction, RoleConstructionLines}
	q.Climb = &Climb{High: 9.2, Order: "up"}
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	res, err := engine.Compute(studies[1])
	if err != nil || len(res.Circles) == 0 {
		t.Fatalf("%d circles: %v", len(res.Circles), err)
	}
	for _, c := range res.Circles {
		// Every way about it that stays inside the plaque.
		for k := range 48 {
			x := (complex(c.Center.X, c.Center.Y) + cmplx.Rect(0.4, float64(k)*math.Pi/24) - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
			if z := heightOver(s.Solid, x); cmplx.Abs(x) < s.Clip-0.1 && math.Abs(z-10.8) > 1e-9 {
				t.Fatalf("the second member's circle is %g mm high at %.2f", z, x)
			}
		}
	}
}

// Landings gather members onto whole layers, still one height to a member.
func TestOrderLandings(t *testing.T) {
	of := lopsided(-1, -0.5, 0, 0.5, 1)
	q := rings(t, "up", of...)
	q.Climb.Levels = 3
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	// 2.6, 6.6 and 10.6 asked; a quarter and three quarters go up on a tie.
	want := []float64{2.6, 6.6, 6.6, 10.6, 10.6}
	for k, r := range s.ClimbReport.Members {
		if math.Abs(r.Top-want[k]) > 1e-9 {
			t.Errorf("member %d on a landing %g mm high, want %g", k, r.Top, want[k])
		}
	}
	follows(t, s, s.Solid, of, func(k int) float64 { return s.ClimbReport.Members[k].Top })
	if n := len(s.ClimbReport.Landings); n != 3 || s.ClimbReport.Between != nil {
		t.Errorf("%d landings, %d numbers between", n, len(s.ClimbReport.Between))
	}
	q.Colors = &StepColors{Bands: []ColorBand{{1, 2}, {2, 3}, {3, 4}}, Floor: 1}
	if s = buildPlanar(t, q); len(s.Project) == 0 {
		t.Error("no package with filaments")
	}
}

// The report follows each member across the plaque at the surface's height,
// and measures what shows of it.
func TestOrderTraces(t *testing.T) {
	of := lopsided(-1, 0, 1)
	s := buildPlanar(t, rings(t, "up", of...))
	r := s.ClimbReport
	at := 0
	for k, m := range r.Members {
		if m.Trace[0] != at || m.Trace[1] <= at {
			t.Fatalf("member %d is traced over %v, after %d", k, m.Trace, at)
		}
		at = m.Trace[1]
		n, shown := 0, 0
		for i := m.Trace[0]; i < m.Trace[1]; i++ {
			x, y, z := float64(r.Trace[3*i]), float64(r.Trace[3*i+1]), float64(r.Trace[3*i+2])
			if math.IsNaN(x) {
				continue
			}
			n++
			c := of[k]
			if off := math.Abs(cmplx.Abs(complex(x, y)-(c.center-complex(s.Disk.X, s.Disk.Y))*complex(s.Scale, 0)) - c.r*s.Scale); off > 0.02 {
				t.Fatalf("member %d is traced %g mm off its circle", k, off)
			}
			if z < m.Top-1e-4 {
				t.Fatalf("the surface is %g mm high over member %d's %g", z, k, m.Top)
			}
			if z <= m.Top+1e-4 {
				shown++
			}
		}
		if n < 200 || math.Abs(float64(shown)/float64(n)-m.Shown) > 0.02 {
			t.Errorf("member %d: %d of %d points show, reported as %g", k, shown, n, m.Shown)
		}
	}
	if len(r.Trace) != 3*at {
		t.Errorf("%d numbers traced, %d used", len(r.Trace), 3*at)
	}
	if r.Members[2].Shown != 1 || r.Members[0].Shown > 0.95 {
		t.Errorf("shown %g, %g", r.Members[0].Shown, r.Members[2].Shown)
	}
}

// Where the disk holds only a member's construction lines, those are what is
// followed and measured, whatever the other members draw there: the member at
// the top is never said to lie under one.
func TestOrderFollowsLinesWithoutACurve(t *testing.T) {
	var studies []engine.Request
	for _, x := range []float64{0, 3} {
		st := study(fmt.Sprintf("%g+cos(t)", x), "sin(t)", 0, 2*math.Pi)
		st.Kind, st.Distance, st.Lines = "offset", -1.5, 40
		studies = append(studies, st)
	}
	q := planarRequest(t, PlanarEngraving, studies...)
	q.Source.Values, q.Roles = []float64{0, 1}, []string{RoleCurve, RoleConstructionLines}
	// Past the first circle, which its normals leave, and across the second.
	q.Disk = &PlanarDisk{X: 1.9, Radius: 0.6}
	for _, order := range []string{"up", "down"} {
		q.Climb = &Climb{High: 9.2, Order: order}
		s := buildPlanar(t, q)
		m := s.ClimbReport.Members
		if !m[0].Drawn || m[0].Shown == 0 || m[0].Trace[1]-m[0].Trace[0] < 100 {
			t.Errorf("%s: the member with normals alone is %+v", order, m[0])
		}
		if top := m[map[string]int{"up": 1, "down": 0}[order]]; top.Shown != 1 {
			t.Errorf("%s: the highest member is %+v", order, top)
		}
		// The second member is followed along its circle, not its normals.
		for i := m[1].Trace[0]; i < m[1].Trace[1]; i++ {
			x := complex(float64(s.ClimbReport.Trace[3*i]), float64(s.ClimbReport.Trace[3*i+1]))/complex(s.Scale, 0) + complex(s.Disk.X, s.Disk.Y)
			if off := math.Abs(cmplx.Abs(x-3) - 1); off > 1e-3 {
				t.Fatalf("%s: the second member is followed %g off its circle", order, off)
			}
		}
		for _, k := range s.Checks {
			if k.ID == "climb-hidden" {
				t.Errorf("%s: %+v", order, k)
			}
		}
	}
}

// Two circles beside each other: the lower one shows where their centers' lines
// lie more than half a width apart, and is not called hidden.
func TestOrderPartlyCovered(t *testing.T) {
	s := buildPlanar(t, rings(t, "up", ring{0, 0, 1}, ring{1, 0.028, 1}))
	want := 1 - 2/math.Pi*math.Asin(1/(0.028*s.Scale))
	if got := s.ClimbReport.Members[0].Shown; math.Abs(got-want) > 0.02 || want > 0.5 {
		t.Errorf("%.3f of the lower circle shows, want %.3f", got, want)
	}
	for _, k := range s.Checks {
		if k.ID == "climb-hidden" {
			t.Errorf("%+v", k)
		}
	}
}

// Members closer than a layer print alike, which the notes say.
func TestOrderNotesItsSteps(t *testing.T) {
	q := rings(t, "up", lopsided(0, 0.5, 1, 1.5, 2)...)
	s := buildPlanar(t, q)
	if k := planarCheck(t, s, "climb-members"); k.Status != StatusPass || math.Abs(k.Value-2) > 1e-9 {
		t.Errorf("%+v", k)
	}
	q.Climb.High = 1.4
	s = buildPlanar(t, q)
	if k := planarCheck(t, s, "climb-members"); k.Status != StatusWarn || math.Abs(k.Value-0.1) > 1e-9 {
		t.Errorf("%+v", k)
	}
	// What climbs along its lines has notes these do not.
	for _, k := range s.Checks {
		if k.ID == "climb-steps" || k.ID == "climb-low" {
			t.Errorf("%+v", k)
		}
	}
}

func TestOrderRefusals(t *testing.T) {
	of := lopsided(0, 1, 2)
	for _, c := range []struct {
		field string
		edit  func(*PlanarSolidRequest)
	}{
		{"climb.order", func(q *PlanarSolidRequest) { q.Climb.Order = "sideways" }},
		{"climb.order", func(q *PlanarSolidRequest) {
			q.Source.Kind, q.Source.Studies, q.Source.Values = PlanarCurve, q.Source.Studies[:1], nil
		}},
		{"source.values", func(q *PlanarSolidRequest) { q.Source.Values = nil }},
		{"source.values", func(q *PlanarSolidRequest) { q.Source.Values = q.Source.Values[:2] }},
		{"source.values.1", func(q *PlanarSolidRequest) { q.Source.Values[1] = math.NaN() }},
		{"climb.high", func(q *PlanarSolidRequest) { q.Climb.High = 1 }},
		{"design.floor", func(q *PlanarSolidRequest) { q.Design.Floor = 0 }},
		{"design.treatment", func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }},
	} {
		q := rings(t, "up", of...)
		c.edit(&q)
		refused(t, q, c.field)
	}
	q := planarRequest(t, PlanarCurve, study("cos(t)", "sin(t)", 0, 1))
	q.Source.Values = []float64{1}
	refused(t, q, "source.values")
	// Values at the ends of what a number holds keep their order.
	of[0].value, of[1].value, of[2].value = -1.7e308, 0, 1.7e308
	s := buildPlanar(t, rings(t, "up", of...))
	if m := s.ClimbReport.Members; m[0].Top != 2.6 || m[1].Top != 6.6 || m[2].Top != 10.6 {
		t.Errorf("%+v", m)
	}
}

// The file records the order, the rises and every member's value and label.
func TestOrderIsRecorded(t *testing.T) {
	q := rings(t, "down", lopsided(0, 1, 2)...)
	q.Source.Labels = []string{"a = 0", "a = 1", "a = 2"}
	s := buildPlanar(t, q)
	again, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if again.Climb.Order != "down" || fmt.Sprint(again.Source.Values) != "[0 1 2]" || again.Source.Labels[2] != "a = 2" {
		t.Errorf("recorded %+v of %v", again.Climb, again.Source.Values)
	}
	if b := buildPlanar(t, again); len(b.Solid.V) != len(s.Solid.V) {
		t.Error("the recorded settings build another solid")
	}
}

// petals are the pedals of an inside roulette, its tracing distance growing.
func petals(t *testing.T, order string) PlanarSolidRequest {
	t.Helper()
	const count = 24
	var studies []engine.Request
	var values []float64
	for k := range count {
		d := 0.2 + 1.6*float64(k)/(count-1)
		st := study("", "", 0, 2*math.Pi)
		st.Kind, st.Samples, st.Pole = "pedal", 9600, engine.Vec{}
		st.Curve = engine.Curve{Format: "parametric", X: fmt.Sprintf("2*cos(t)+%.17g*cos(2*t)", d), Y: fmt.Sprintf("2*sin(t)-%.17g*sin(2*t)", d), Min: 0, Max: 2 * math.Pi}
		studies, values = append(studies, st), append(values, d)
	}
	q := planarRequest(t, PlanarEngraving, studies...)
	q.Source.Values, q.Roles = values, []string{RoleConstruction}
	q.Climb = &Climb{High: 9.2, Order: order}
	return q
}

// The order climb's evidence (#775), not part of the suite:
//
//	CLIMB_REPORT=1 CLIMB_OUT=<dir> go test ./physical -run TestOrderReport -v
//
// It prints each engraving's cost and writes its package, with the path of the
// member at the top for scripts/climb-slices.mjs.
func TestOrderReport(t *testing.T) {
	if os.Getenv("CLIMB_REPORT") == "" {
		t.Skip("set CLIMB_REPORT=1")
	}
	for _, c := range []struct {
		name string
		q    PlanarSolidRequest
	}{
		{"lamp-up", lace(t, "up", 16, 3, RoleCurve, RoleConstruction)},
		{"lamp-down", lace(t, "down", 16, 3, RoleCurve, RoleConstruction)},
		{"petals-up", petals(t, "up")},
		{"petals-down", petals(t, "down")},
		{"lamp-most", lace(t, "up", 32, 24, RoleCurve, RoleConstruction, RoleConstructionLines)},
	} {
		q := c.q
		q.Design.Simplify, q.Diameter, q.Grid = true, 200, 0
		if strings.HasPrefix(c.name, "petals") {
			q.Diameter, q.Climb.High = 240, 13.2
		}
		start := time.Now()
		s := buildPlanar(t, q)
		fmt.Printf("%-12s validated %-5v %7d triangles %5.2f s %v\n", c.name, s.Validated, len(s.Solid.T)/3, time.Since(start).Seconds(), s.Stats.Millis)
		for _, k := range s.Checks {
			if k.Status != StatusPass {
				fmt.Printf("  %s %s: %s\n", k.ID, k.Status, k.Detail)
			}
		}
		if out := os.Getenv("CLIMB_OUT"); out != "" {
			// The member at the top, for scripts/climb-slices.mjs to look for in
			// the last layer.
			crest := [][2]float64{}
			for _, m := range s.ClimbReport.Members {
				for i := m.Trace[0]; m.Top == s.Top && i < m.Trace[1]; i++ {
					if x := float64(s.ClimbReport.Trace[3*i]); !math.IsNaN(x) {
						crest = append(crest, [2]float64{x, float64(s.ClimbReport.Trace[3*i+1])})
					}
				}
			}
			b, err := json.Marshal(map[string]any{"crest": crest, "marks": [][2]float64{}})
			if err == nil {
				err = os.WriteFile(filepath.Join(out, c.name+".crest.json"), b, 0o644)
			}
			if err == nil {
				err = os.WriteFile(filepath.Join(out, c.name+".3mf"), s.Package, 0o644)
			}
			if err != nil {
				t.Fatal(err)
			}
		}
	}
}
