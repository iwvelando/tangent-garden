package physical

import (
	"errors"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// circles is a family of concentric circles, or of circles through zero, under a map.
func loomFamily(kind, to string, count int, radius float64) engine.LoomRequest {
	return engine.LoomRequest{Map: to, Source: engine.LoomSource{Kind: kind, Count: count, Radius: radius, XCount: count, YCount: count, XMin: -radius, XMax: radius, YMin: -radius, YMax: radius}, Samples: 32, Tolerance: 5e-4}
}

// hung asks for one panel of a loom, 1 mm to 13 over a 1.6 mm floor.
func hung(t *testing.T, pane, reading string, loom engine.LoomRequest) PlanarSolidRequest {
	t.Helper()
	q := planarRequest(t, PlanarLoom)
	q.Source.Loom = &loom
	q.Diameter, q.Design.Relief = 120, 1
	q.Panel = &Panel{Pane: pane, First: PaneSource, Reading: reading, Scale: ScaleOwn}
	q.Climb = &Climb{High: 13}
	if reading == LoomByLine {
		n, err := engine.FollowLoom(loom)
		if err != nil {
			t.Fatal(err)
		}
		q.Climb.Levels = n.Len()
	}
	return q
}

func buildPanel(t *testing.T, q PlanarSolidRequest) (*PlanarSolid, *LoomReport) {
	t.Helper()
	s, err := BuildPlanarSolid(q, PlanarLimits(q))
	if err != nil {
		t.Fatal(err)
	}
	soundMesh(t, s.Solid)
	return s, s.ClimbReport.Loom
}

// diptych builds both panels, and checks that they share everything but their drawing.
func diptych(t *testing.T, reading string, loom engine.LoomRequest, change func(*PlanarSolidRequest)) (s [2]*PlanarSolid, r [2]*LoomReport) {
	t.Helper()
	for i, pane := range []string{PaneSource, PaneImage} {
		q := hung(t, pane, reading, loom)
		if change != nil {
			change(&q)
		}
		s[i], r[i] = buildPanel(t, q)
	}
	if r[0].Frames != r[1].Frames {
		t.Errorf("the panels frame %v and %v", r[0].Frames, r[1].Frames)
	}
	if a, b := s[0].Radius, s[1].Radius; a != b || s[0].Levels != s[1].Levels || s[0].Clip != s[1].Clip {
		t.Errorf("the panels are not of one size")
	}
	for i := range r[0].Members {
		if a, b := r[0].Members[i], r[1].Members[i]; a.Top != b.Top || a.Name != b.Name {
			t.Errorf("%s stands %.3f mm high, %s %.3f", a.Name, a.Top, b.Name, b.Top)
		}
	}
	return s, r
}

// panelStands checks the solid at even steps of each member's parameter against places the
// test maps itself: at least as high as the member, and exactly where nothing passes
// over it. It returns how many places showed.
func panelStands(t *testing.T, s *PlanarSolid, r *LoomReport, at func(id int, u float64) complex128, top func(id int, u float64) float64) (shown int) {
	t.Helper()
	const steps = 150
	place := func(id, k int) complex128 {
		return s.at(at(id, float64(k)/steps))
	}
	for id := range r.Members {
		if r.Members[id].None {
			continue
		}
		for k := range steps + 1 {
			x := place(id, k)
			if !(cmplx.Abs(x) < s.Clip-.5) {
				continue
			}
			want, over := top(id, float64(k)/steps), 0.0
			for o := range r.Members {
				if r.Members[o].None {
					continue
				}
				for j := range steps {
					a, b := place(o, j), place(o, j+1)
					if math.IsNaN(real(a+b)) || cmplx.Abs(a-b) > 20 || segmentDistance(x, a, b) > 1.3 {
						continue
					}
					over = math.Max(over, math.Max(top(o, float64(j)/steps), top(o, float64(j+1)/steps)))
				}
			}
			got := heightOver(s.Solid, x)
			if got < want-.16 || got > over+.16 {
				t.Fatalf("%s at %.3f stands %.3f mm high, not %.3f to %.3f", r.Members[id].Name, float64(k)/steps, got, want, over)
			}
			if over <= want+.2 {
				shown++
			}
		}
	}
	return shown
}

func byLine(r *LoomReport) func(int, float64) float64 {
	return func(id int, _ float64) float64 { return r.Members[id].Top }
}

// Under the identity the two panels are one solid.
func TestPanelsOfTheIdentityAreOne(t *testing.T) {
	q := loomFamily("grid", "mobius", 5, 2)
	q.ExclusionRadius = .05
	s, r := diptych(t, LoomByLine, q, nil)
	if !slices.Equal(s[0].Solid.V, s[1].Solid.V) || !slices.Equal(s[0].Solid.T, s[1].Solid.T) {
		t.Error("the identity's image is another solid")
	}
	if s[0].title == s[1].title || !strings.Contains(s[0].title, "1 of 2") || !strings.Contains(s[1].title, "2 of 2") {
		t.Errorf("named %q and %q", s[0].title, s[1].title)
	}
	for i, m := range r[0].Members {
		// Ten lines, 12 mm between the first and the last, on 0.2 mm layers.
		if want := s[0].Levels.Rest + 1 + 12*float64(i)/9; math.Abs(m.Top-want) > .1+1e-9 {
			t.Errorf("%s stands %.3f mm high, not %.3f", m.Name, m.Top, want)
		}
		// Every line starts on one it crosses, which is not drawn as it is.
		if len(m.Same) > 0 || m.Passes != 1 {
			t.Errorf("%s is drawn as %v, %d times", m.Name, m.Same, m.Passes)
		}
	}
}

// Circles about zero squared: each runs twice over a circle of the squared radius, at
// its own height on both panels.
func TestPanelsOfSquaredCircles(t *testing.T) {
	s, r := diptych(t, LoomByLine, loomFamily("concentric", "square", 5, 2), nil)
	circle := func(id int, u float64) complex128 { return cmplx.Rect(2*float64(id+1)/5, 2*math.Pi*u) }
	if n := panelStands(t, s[0], r[0], circle, byLine(r[0])); n < 700 {
		t.Errorf("%d places of the source show", n)
	}
	if n := panelStands(t, s[1], r[1], func(id int, u float64) complex128 { z := circle(id, u); return z * z }, byLine(r[1])); n < 500 {
		t.Errorf("%d places of the image show", n)
	}
	for i := range r[0].Members {
		if a, b := r[0].Members[i].Passes, r[1].Members[i].Passes; a != 1 || b != 2 {
			t.Errorf("circle %d runs over itself %d and %d times", i+1, a, b)
		}
	}
	// A section halfway between two circles' tops cuts the higher ones alone.
	for i := range s {
		z := (r[i].Members[2].Top + r[i].Members[3].Top) / 2
		for id := range r[i].Members {
			at := circle(id, .1)
			if i == 1 {
				at *= at
			}
			if up := heightOver(s[i].Solid, s[i].at(at)) > z; up != (id > 2) {
				t.Errorf("panel %d: circle %d passes the section: %t", i+1, id+1, up)
			}
		}
	}
}

// Circles through zero, α and α + π, have one image. The higher stands there, and the
// other keeps its level, empty.
func TestPanelsOfLinesThatShareAnImage(t *testing.T) {
	s, r := diptych(t, LoomByLine, loomFamily("rosette", "square", 6, 1), nil)
	circle := func(id int, u float64) complex128 {
		return cmplx.Rect(1, 2*math.Pi*float64(id)/6) * (1 + cmplx.Rect(1, 2*math.Pi*u))
	}
	if n := panelStands(t, s[0], r[0], circle, byLine(r[0])); n < 300 {
		t.Errorf("%d places of the source show", n)
	}
	if n := panelStands(t, s[1], r[1], func(id int, u float64) complex128 { z := circle(id, u); return z * z }, byLine(r[1])); n < 100 {
		t.Errorf("%d places of the image show", n)
	}
	for i, m := range r[1].Members {
		if want := []int{(i + 3) % 6}; !slices.Equal(m.Same, want) || len(r[0].Members[i].Same) > 0 {
			t.Errorf("circle %d shares its image with %v and its source with %v, not %v", i+1, m.Same, r[0].Members[i].Same, want)
		}
		if hidden := m.Shown == 0; hidden != (i < 3) {
			t.Errorf("circle %d shows %.2f of its image", i+1, m.Shown)
		}
	}
	// The frame stands on the first line's landing.
	if tops := len(s[1].ClimbReport.Landings); tops != 4 {
		t.Errorf("the image stands on %d landings", tops)
	}
	if !slices.Equal(s[1].ClimbReport.Empty, []int{2, 3}) {
		t.Errorf("empty levels %v", s[1].ClimbReport.Empty)
	}
	if c := planarCheck(t, s[1], "loom-shared"); c.Status != StatusWarn || !strings.Contains(c.Detail, "Circle 1 and Circle 4") {
		t.Errorf("%+v", c)
	}
}

// z + 1/z over a grid with a line through the pole: both panels break there, and no line
// crosses the hole or the way between the two far ends.
func TestPanelsThroughAPole(t *testing.T) {
	q := loomFamily("grid", "joukowski", 5, 2)
	q.MapParameter, q.ExclusionRadius = 1, .3
	s, r := diptych(t, LoomByLine, q, func(q *PlanarSolidRequest) { q.Panel.Image = &PlanarDisk{Radius: 2.6} })
	line := func(id int, u float64) complex128 {
		v := -2 + 4*u
		if id < 5 {
			return complex(-2+float64(id), v)
		}
		return complex(v, -2+float64(id-5))
	}
	gone := func(z complex128) bool { return cmplx.Abs(z) <= .3 }
	source := func(id int, u float64) complex128 {
		if z := line(id, u); !gone(z) {
			return z
		}
		return cmplx.NaN()
	}
	panelStands(t, s[0], r[0], source, byLine(r[0]))
	panelStands(t, s[1], r[1], func(id int, u float64) complex128 { z := source(id, u); return z + 1/z }, byLine(r[1]))
	if z := heightOver(s[0].Solid, s[0].at(0)); z > s[0].Levels.Rest+1e-9 {
		t.Errorf("the pole's hole stands %.2f mm high", z)
	}
	for i, m := range r[1].Members {
		through := i == 2 || i == 7
		if through != (len(m.Breaks) == 1 && m.Breaks[0].Reason == "excluded") {
			t.Errorf("%s breaks at %v", m.Name, m.Breaks)
		}
		// The image runs off the panel, which is no break.
		if through && !(m.Outside > .05) {
			t.Errorf("%s runs %.2f outside", m.Name, m.Outside)
		}
	}
	// The vertical axis maps to i(y − 1/y): it runs through zero at ±1, and nothing
	// joins its two halves off the axis.
	if c := planarCheck(t, s[0], "loom-breaks"); c.Status != StatusWarn || !strings.Contains(c.Detail, "excluded") {
		t.Errorf("%+v", c)
	}
}

// A branch of eᶻ past its window is clipped, not joined, and named apart from what the
// panel cuts.
func TestPanelsOfAClippedBranch(t *testing.T) {
	q := engine.LoomRequest{Map: "exp", Source: engine.LoomSource{Kind: "grid", XCount: 1, YCount: 2, XMin: -1, XMax: 1, YMin: -30, YMax: 30}, Samples: 64, Tolerance: 5e-4}
	s, r := diptych(t, LoomByLine, q, nil)
	m := r[1].Members[0]
	if len(m.Breaks) != 2 || m.Breaks[0].Reason != "clipped" || math.Abs(m.Breaks[0].To+8*math.Pi) > 1e-4 || math.Abs(m.Breaks[1].From-8*math.Pi) > 1e-4 {
		t.Errorf("the vertical line breaks at %v", m.Breaks)
	}
	// The source's frame holds what is drawn of it, not the line's whole length.
	if f := r[0].Frames[0]; math.Abs(f.Radius*(s[0].Clip-2.4)/s[0].Clip/(8*math.Pi)-1) > .02 {
		t.Errorf("the source's frame is %.2f across its middle", f.Radius)
	}
	// e^{iy} runs eight times round the unit circle.
	if m.Passes != 8 {
		t.Errorf("the vertical line's image runs %d times over itself", m.Passes)
	}
	// Its two horizontal lines lie wholly past the window: they draw nothing, and keep
	// their levels.
	for _, i := range []int{1, 2} {
		if !r[1].Members[i].None || !r[0].Members[i].None {
			t.Errorf("%s draws something", r[1].Members[i].Name)
		}
	}
	if !slices.Equal(s[1].ClimbReport.Empty, []int{2, 3}) {
		t.Errorf("empty levels %v", s[1].ClimbReport.Empty)
	}
}

// One line climbs with its own parameter: a point and its image stand at one height,
// and where the image runs over itself the later pass shows.
func TestPanelsByParameter(t *testing.T) {
	curve := engine.LoomRequest{Map: "square", Source: engine.LoomSource{Kind: "curve", Input: "curve", Curve: engine.Curve{Format: "parametric", X: "2*cos(t)", Y: "sin(t)", Min: 0, Max: 2 * math.Pi}}, Samples: 64, Tolerance: 5e-4}
	s, r := diptych(t, LoomByParameter, curve, nil)
	ellipse := func(_ int, u float64) complex128 {
		a, b := math.Sincos(2 * math.Pi * u)
		return complex(2*b, a)
	}
	climbs := func(s *PlanarSolid) func(int, float64) float64 {
		return func(_ int, u float64) float64 { return s.Levels.Rest + 1 + 12*u }
	}
	if n := panelStands(t, s[0], r[0], ellipse, climbs(s[0])); n < 100 {
		t.Errorf("%d places of the source show", n)
	}
	if n := panelStands(t, s[1], r[1], func(id int, u float64) complex128 { z := ellipse(id, u); return z * z }, climbs(s[1])); n < 50 {
		t.Errorf("%d places of the image show", n)
	}
	if m := r[1].Members[0]; m.Passes != 2 || math.Abs(m.Shown-.5) > .1 {
		t.Errorf("the image runs %d times over itself and shows %.2f", m.Passes, m.Shown)
	}
	// The one line of a family that is chosen stands alone.
	q := loomFamily("concentric", "square", 5, 2)
	q.Selected, q.Parameter = 3, 1
	one, by := diptych(t, LoomByParameter, q, nil)
	if len(by[0].Members) != 1 || by[0].Members[0].Name != "Circle 4" || by[0].Members[0].ID != 3 || by[0].Selected != 3 || by[0].Parameter != 1 {
		t.Errorf("follows %+v", by[0].Members)
	}
	if one[0].Source.Members != 1 {
		t.Errorf("%d lines stand", one[0].Source.Members)
	}
}

// A line the loom cannot settle fails the panel, and is told apart from a gap in it.
func TestPanelsOfAnUnsettledLine(t *testing.T) {
	wild := engine.LoomRequest{Map: "square", Source: engine.LoomSource{Kind: "curve", Input: "curve", Curve: engine.Curve{Format: "parametric", X: "t", Y: "sin(1/t)", Min: 1e-9, Max: 1}}, Samples: 64, Tolerance: 5e-4, Parameter: .5}
	s, r := buildPanel(t, hung(t, PaneSource, LoomByParameter, wild))
	if !slices.ContainsFunc(r.Members[0].Breaks, func(b LoomBreak) bool { return b.Reason == "unresolved" }) {
		t.Fatalf("breaks %v", r.Members[0].Breaks)
	}
	if c := planarCheck(t, s, "approximation"); c.Status != StatusUnresolved || s.Validated {
		t.Errorf("%+v", c)
	}
	if c := planarCheck(t, s, "loom-breaks"); !strings.Contains(c.Detail, "not settled") {
		t.Errorf("%+v", c)
	}
}

// Lines that run together share one even wall, and what removal fills is closed: the
// wedges where thirteen circles meet at zero stay open.
func TestPanelWallsAndWedges(t *testing.T) {
	shell := loomFamily("rosette", "exp-power", 24, .6)
	shell.Degree = 5
	for _, c := range []struct {
		pane   string
		loom   engine.LoomRequest
		filled float64
	}{{PaneSource, loomFamily("rosette", "square", 13, 1), 1}, {PaneImage, shell, 90}} {
		q := hung(t, c.pane, LoomByLine, c.loom)
		q.Design.Simplify = true
		s, _ := buildPanel(t, q)
		if s.Simplified.FilledArea > c.filled {
			t.Errorf("%s: %.1f mm² filled", c.pane, s.Simplified.FilledArea)
		}
		stripes, _, faces := roughWalls(s, 2, 20)
		t.Logf("%s: %d stripes on %d faces", c.pane, len(stripes), faces)
		if len(stripes) > 12 || faces < 4000 {
			t.Errorf("%s: %d stripes on %d faces", c.pane, len(stripes), faces)
		}
	}
}

// A pole's break narrower than a line would close under its two round ends, and leave a
// nick. It opens wide enough to print, clear of the line that crosses there, and the
// lines that run off through it leave the image's frame to the others.
func TestPanelOpensAtANarrowPole(t *testing.T) {
	q := loomFamily("grid", "fractional", 17, 2)
	q.Coefficients = &engine.LoomCoefficients{A: engine.Vec{X: 1}, B: engine.Vec{X: 1}, C: engine.Vec{X: -1}, D: engine.Vec{X: 1}}
	q.MapParameter, q.ExclusionRadius = -1, .04
	s, r := diptych(t, LoomByLine, q, func(q *PlanarSolidRequest) { q.Climb.High, q.Design.Simplify = 14.4, true })
	pole := s[0].at(-1)
	for k := range 24 {
		for _, off := range []float64{0, .4, .8} {
			x := pole + cmplx.Rect(off, 2*math.Pi*float64(k)/24)
			if z := heightOver(s[0].Solid, x); z > s[0].Levels.Rest+1e-9 {
				t.Fatalf("%.2f mm from the pole it stands %.2f mm high", off, z)
			}
		}
	}
	for i, m := range r[0].Members {
		if want := map[bool]int{true: 1}[i == 4 || i == 25]; m.Opened != want || r[1].Members[i].Opened != 0 {
			t.Errorf("%s is opened %d and %d times", m.Name, m.Opened, r[1].Members[i].Opened)
		}
		// Past the opening each line runs on as it did.
		if i == 25 {
			for _, d := range []float64{-3, 3} {
				if z := heightOver(s[0].Solid, pole+complex(d, 0)); math.Abs(z-m.Top) > .01 {
					t.Errorf("%g mm from the pole %s stands %.2f mm high, not %.2f", d, m.Name, z, m.Top)
				}
			}
		}
	}
	// Every wall of the grid runs along it, up to the lines it meets. One line's
	// sides lie on the grid's nodes, where a distance rounds by the machine.
	m, askew := s[0].Solid, map[[2]int]bool{}
	for i := 0; i < len(m.T); i += 3 {
		a, b, o := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		x, y, z := complex(a[0], a[1]), complex(b[0], b[1]), complex(o[0], o[1])
		mid := (x + y + z) / 3
		if math.Abs(cross(y-x, z-x)) > 1e-7 || cmplx.Abs(mid-pole) < 4 || max(math.Abs(real(mid)), math.Abs(imag(mid))) > 38 {
			continue
		}
		if d := y - x + (z - x); min(math.Abs(real(d)), math.Abs(imag(d))) > .01 {
			askew[[2]int{int(math.Round(real(mid))), int(math.Round(imag(mid)))}] = true
			if cmplx.Abs(d) > 4*s[0].Grid {
				t.Errorf("a wall at %.2f runs askew, by %.3f", mid, d)
			}
		}
	}
	if len(askew) > 0 {
		t.Errorf("walls run askew at %v", askew)
	}
	// What is followed knows the opening: a millimeter off the pole nothing stands.
	r0, k := r[0], 57
	if at := r0.Track[LoomValues*(25*(r0.Steps+1)+k):]; at[4] != s[0].Levels.Rest || at[3] > at[2] {
		t.Errorf("in the opening the solid stands %.2f mm high, under %.2f", at[4], at[3])
	}
	if c := planarCheck(t, s[0], "loom-breaks"); !strings.Contains(c.Detail, "widened") {
		t.Errorf("%+v", c)
	}
	// The nearest whole lines, x = −1 ± 1/4, have circles 8 across.
	if f := r[1].Frames[1]; f.Radius < 8 || f.Radius > 10 {
		t.Errorf("the image's frame is %.1f in radius", f.Radius)
	}
	for _, v := range s {
		if !v.Validated {
			t.Error("a panel is not validated")
		}
	}
}

// A cusp of a derived path breaks the loom at a point both planes close on: nothing is
// opened there.
func TestPanelKeepsACuspClosed(t *testing.T) {
	q := engine.LoomRequest{Map: "square", Source: engine.LoomSource{Kind: "curve", Input: "evolute", Curve: engine.Curve{Format: "parametric", X: "4*cos(t)+cos(4*t)", Y: "4*sin(t)-sin(4*t)", Min: math.Pi / 5, Max: 2.2 * math.Pi}}, Samples: 64, Tolerance: 5e-4, Parameter: 1}
	_, r := diptych(t, LoomByParameter, q, nil)
	for _, r := range r {
		if m := r.Members[0]; m.Opened != 0 || len(m.Breaks) < 3 {
			t.Errorf("%d openings of %v", m.Opened, m.Breaks)
		}
	}
}

// The two ends of a line that is not closed are no break, though its image brings them
// together: e^{iy} ends where it starts, and its climb runs on to its last place.
func TestPanelKeepsTheEndsOfALine(t *testing.T) {
	q := engine.LoomRequest{Map: "exp", Source: engine.LoomSource{Kind: "grid", XCount: 1, YCount: 1, XMin: -1, XMax: 1, YMin: -30, YMax: 30}, Samples: 64, Tolerance: 5e-4}
	s, r := diptych(t, LoomByParameter, q, nil)
	for i, r := range r {
		if m := r.Members[0]; m.Opened != 0 || len(m.Breaks) != 2 {
			t.Errorf("panel %d: %d openings of %v", i+1, m.Opened, m.Breaks)
		}
	}
	// A millimeter short of its end at y = 8π, of 60 to climb by.
	y := 8*math.Pi - 1/s[1].Scale
	if z, want := heightOver(s[1].Solid, s[1].at(cmplx.Rect(1, y))), s[1].Levels.Rest+1+12*(y+30)/60; math.Abs(z-want) > .16 {
		t.Errorf("a millimeter from its end the image stands %.2f mm high, not %.2f", z, want)
	}
}

// A loop through a pole no wider than its opening would be is left as it is, not lost.
func TestPanelKeepsALoopSmallerThanItsOpening(t *testing.T) {
	q := loomFamily("rosette", "fractional", 3, 1)
	q.Coefficients = &engine.LoomCoefficients{B: engine.Vec{X: 1}, C: engine.Vec{X: 1}}
	q.MapParameter, q.ExclusionRadius = 1, .02
	s, r := diptych(t, LoomByParameter, q, func(q *PlanarSolidRequest) { q.Panel.Source = &PlanarDisk{Radius: 40} })
	for i, r := range r {
		if m := r.Members[0]; m.None || m.Opened != 0 || len(m.Breaks) != 1 || !(m.Length > 0) {
			t.Errorf("panel %d: %+v", i+1, m)
		}
	}
	if z := heightOver(s[0].Solid, s[0].at(2)); z < s[0].Levels.Rest+1 {
		t.Errorf("the loop stands %.2f mm high", z)
	}
}

// Turned around, the first line stands high; nothing else changes. One scale for both
// panels gives them the wider plane's.
func TestPanelOrderAndScale(t *testing.T) {
	q := loomFamily("concentric", "square", 4, 2)
	_, up := diptych(t, LoomByLine, q, nil)
	_, down := diptych(t, LoomByLine, q, func(q *PlanarSolidRequest) { q.Panel.Order = OrderDown })
	for i := range up[1].Members {
		if a, b := up[1].Members[i].Top, down[1].Members[3-i].Top; a != b {
			t.Errorf("circle %d stands %.2f mm high, and %.2f turned around", i+1, a, b)
		}
	}
	if up[0].Frames != down[0].Frames {
		t.Error("turning the climb around moves the frames")
	}
	own, _ := diptych(t, LoomByLine, q, nil)
	both, _ := diptych(t, LoomByLine, q, func(q *PlanarSolidRequest) { q.Panel.Scale = ScaleShared })
	if !(own[0].Scale > 1.9*own[1].Scale) || both[0].Scale != both[1].Scale || both[1].Scale != own[1].Scale {
		t.Errorf("scales %.3f and %.3f of their own, %.3f and %.3f shared", own[0].Scale, own[1].Scale, both[0].Scale, both[1].Scale)
	}
	first := hung(t, PaneImage, LoomByLine, q)
	first.Panel.First = PaneImage
	s, _ := buildPanel(t, first)
	if !strings.Contains(s.title, "1 of 2") {
		t.Errorf("the image hangs first, and is named %q", s.title)
	}
}

// Every even step of the parameter has its place on both panels, at the height of the
// line there, and none where the loom has none.
func TestPanelTrack(t *testing.T) {
	q := loomFamily("grid", "joukowski", 3, 2)
	q.MapParameter, q.ExclusionRadius = 1, .3
	s, r := diptych(t, LoomByLine, q, nil)
	f, err := engine.FollowLoom(q)
	if err != nil {
		t.Fatal(err)
	}
	for i := range s {
		n := r[i].Steps
		if len(r[i].Track) != len(r[i].Members)*(n+1)*LoomValues || n < 100 {
			t.Fatalf("%d numbers for %d steps of %d lines", len(r[i].Track), n, len(r[i].Members))
		}
		gaps := 0
		for id := range r[i].Members {
			_, lo, hi := f.Member(id)
			for k := range n + 1 {
				row := r[i].Track[(id*(n+1)+k)*LoomValues:]
				at := f.At(id, lo+(hi-lo)*float64(k)/float64(n))
				p := at.Source
				if i == 1 {
					p = at.Image
				}
				if at.Image == nil {
					if gaps++; !math.IsNaN(row[0]) {
						t.Fatalf("line %d has a place in its gap", id)
					}
					continue
				}
				if x := s[i].at(complex(p.X, p.Y)); cmplx.Abs(x-complex(row[0], row[1])) > 1e-9*(1+cmplx.Abs(x)) || row[2] != r[i].Members[id].Top {
					t.Fatalf("line %d at step %d: %v", id, k, row[:LoomValues])
				}
			}
		}
		if gaps == 0 {
			t.Error("no step falls in the pole's disk")
		}
	}
}

func TestPanelRefusals(t *testing.T) {
	for name, c := range map[string]struct {
		field  string
		change func(*PlanarSolidRequest)
	}{
		"no loom":            {"source.loom", func(q *PlanarSolidRequest) { q.Source.Loom = nil }},
		"no panel":           {"panel", func(q *PlanarSolidRequest) { q.Panel = nil }},
		"no climb":           {"climb", func(q *PlanarSolidRequest) { q.Climb = nil }},
		"another plane":      {"panel.pane", func(q *PlanarSolidRequest) { q.Panel.Pane = "both" }},
		"another first":      {"panel.first", func(q *PlanarSolidRequest) { q.Panel.First = "" }},
		"another reading":    {"panel.reading", func(q *PlanarSolidRequest) { q.Panel.Reading = "image" }},
		"another scale":      {"panel.scale", func(q *PlanarSolidRequest) { q.Panel.Scale = "" }},
		"another order":      {"panel.order", func(q *PlanarSolidRequest) { q.Panel.Order = "sideways" }},
		"a frame of nothing": {"panel.image.radius", func(q *PlanarSolidRequest) { q.Panel.Image = &PlanarDisk{} }},
		"its own disk":       {"disk", func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{Radius: 1} }},
		"too few landings":   {"climb.levels", func(q *PlanarSolidRequest) { q.Climb.Levels = 2 }},
		"layers shared":      {"climb.high", func(q *PlanarSolidRequest) { q.Climb.High = 1.5 }},
		"another map":        {"source.loom.map", func(q *PlanarSolidRequest) { q.Source.Loom.Map = "cube" }},
		"a panel of a curve": {"panel", func(q *PlanarSolidRequest) {
			q.Source = PlanarSource{Kind: PlanarCurve, Studies: planarRequest(t, PlanarCurve, study("t", "t", 0, 1)).Source.Studies}
			q.Climb = nil
		}},
		"one line by lines":    {"panel.reading", func(q *PlanarSolidRequest) { q.Source.Loom.Source.Count, q.Climb.Levels = 1, 0 }},
		"nothing in the frame": {"panel.source", func(q *PlanarSolidRequest) { q.Panel.Source = &PlanarDisk{X: 50, Radius: 1} }},
	} {
		q := hung(t, PaneSource, LoomByLine, loomFamily("concentric", "square", 5, 2))
		c.change(&q)
		_, err := BuildPlanarSolid(q, PlanarLimits(q))
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v (%+v)", name, err, fe)
		}
	}
}
