package zoetrope

import (
	"errors"
	"math"
	"strings"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine/threebody"
)

// study is a configuration's own study, as the three-body notebook asks for
// it, in the opening drum.
func study(t testing.TB, name string) Request {
	t.Helper()
	for _, c := range threebody.Corpus() {
		if c.Name == name {
			return Request{History: threebody.Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}, Period: c.Period, Drum: Opening()}
		}
	}
	t.Fatalf("no configuration %s", name)
	return Request{}
}

func built(t testing.TB, q Request) *Report {
	t.Helper()
	r, err := Plan(q)
	if err != nil {
		t.Fatal(err)
	}
	if !r.Loop.Eligible || r.Build == nil {
		t.Fatalf("no drum: %s", r.Loop.Reason)
	}
	return r
}

// The opening design builds, and every part of it is usable: the eye sees
// whole pictures, marks stay apart, each body can be followed and the ring
// keeps its hole.
func TestTheOpeningDesign(t *testing.T) {
	b := built(t, study(t, "figure-eight")).Build
	o, h := b.Optics, b.Drum.Height
	if h < o.EyeLow+5 || h > o.EyeHigh-5 {
		t.Errorf("the eye at %g is not well within %g–%g", h, o.EyeLow, o.EyeHigh)
	}
	if b.Strip.Clearance < 2 || b.Strip.Leap > 0.9 || b.Distinct < 0.98 {
		t.Errorf("clearance %g, leap %g, distinct %g", b.Strip.Clearance, b.Strip.Leap, b.Distinct)
	}
	// The wall clears the pictures' corners by a tile's room, which makes the
	// drum 193.5 mm across; three times the light inside lifts the contrast
	// from 0.37 to 0.61.
	if across := 2 * (b.Drum.Shell + b.Drum.Wall); math.Abs(across-193.526) > 1e-3 {
		t.Errorf("the drum is %g mm across", across)
	}
	if math.Abs(b.Light.Contrast-0.61) > 0.005 {
		t.Errorf("the contrast is %g", b.Light.Contrast)
	}
	// The artwork is stretched for the drum's own geometry.
	if b.Strip.Style.Stretch != o.Stretch {
		t.Errorf("drawn at stretch %g, seen at %g", b.Strip.Style.Stretch, o.Stretch)
	}
}

// The strip is the study's own history: each body, by its number, stands in
// each picture where the history the notebook draws puts it then, under the
// one transform the strip declares. The history is compared at its samples'
// own states, which the strip never sees.
func TestTheStripIsTheStudysHistory(t *testing.T) {
	for _, start := range []float64{0, 0.3, 7.5} {
		q := study(t, "figure-eight")
		q.Drum.Start = start
		h, err := q.History.Integrate()
		if err != nil {
			t.Fatal(err)
		}
		r := built(t, q)
		s := r.Build.Strip
		if len(s.Places) != 16 || len(s.IDs) != 16 || len(s.Times) != 16 {
			t.Fatalf("%d pictures", len(s.Places))
		}
		for k, row := range s.Places {
			if want := start + r.Loop.Period*float64(k)/16; s.Times[k] != want {
				t.Fatalf("picture %d is at %g, want %g", k+1, s.Times[k], want)
			}
			y, ok := h.State(s.Times[k])
			if !ok {
				t.Fatalf("picture %d is past the history", k+1)
			}
			for i, p := range row {
				u, v := y[2*i]-s.Center.X, y[2*i+1]-s.Center.Y
				u, v = -v, u // standing
				x, z := u*s.Scale*s.Style.Stretch, v*s.Scale+s.TileHeight/2
				if math.Hypot(p.X-x, p.Y-z) > 1e-9 {
					t.Fatalf("start %g, picture %d, body %d at %v, the history has %g,%g", start, k+1, i+1, p, x, z)
				}
			}
		}
		if s.IDs[0] != "picture/1" || s.IDs[15] != "picture/16" {
			t.Errorf("ids %v", s.IDs)
		}
	}
}

// Only the stretch of history the return is looked for in is integrated, so
// a long study costs no more than a short one and gives the same strip.
func TestALongStudyGivesTheSameStrip(t *testing.T) {
	q := study(t, "figure-eight")
	short := built(t, q)
	q.History.Duration = 10000
	long := built(t, q)
	if long.Loop.Period != short.Loop.Period || long.Loop.End > 1.2*q.Period {
		t.Errorf("a long study returns after %g, a short one after %g; integrated to %g", long.Loop.Period, short.Loop.Period, long.Loop.End)
	}
	for k, row := range long.Build.Strip.Places {
		for i, p := range row {
			if p != short.Build.Strip.Places[k][i] {
				t.Fatalf("picture %d body %d: %v and %v", k+1, i+1, p, short.Build.Strip.Places[k][i])
			}
		}
	}
}

// Any motion whose labeled bodies all return fills a drum, unequal masses
// among them. The rigid triangle's bodies go round circles.
func TestOtherPeriodicMotionsFillADrum(t *testing.T) {
	for _, name := range []string{"lagrange-equal", "lagrange-routh"} {
		q := study(t, name)
		r := built(t, q)
		if math.Abs(r.Loop.Period-q.Period) > 1e-6 || len(r.Build.Strip.Places) != 16 {
			t.Errorf("%s returns after %g, published %g", name, r.Loop.Period, q.Period)
		}
	}
}

// The contrast reported is what the drum's own blur leaves.
func TestWideSlitsCloseTheRing(t *testing.T) {
	q := study(t, "figure-eight")
	q.Drum.Slit = 12
	b := built(t, q).Build
	hole := RingHole * q.Drum.Body * b.Optics.Stretch
	if want := hole / b.Optics.Blur; want > 0.7 || math.Abs(b.Distinct-want) > 0.015 {
		t.Errorf("a 12 mm slit leaves %g of the ring, want %g", b.Distinct, want)
	}
}

// A motion that does not loop gives its reason and no strip: none with a
// known period, one nudged off its orbit, one cut short, and one that meets
// a close encounter.
func TestNoLoopNoDrum(t *testing.T) {
	nudged := study(t, "figure-eight")
	nudged.History.Bodies = threebody.Twin{Body: 0, Kind: "velocity", Axis: "x", Size: 1e-6, Conserve: true}.Apply(nudged.History.Bodies)
	short := study(t, "figure-eight")
	short.History.Duration = 0.9 * short.Period
	collision := study(t, "head-on")
	collision.Period = 1
	for reason, q := range map[string]Request{
		"No period is known": study(t, "pythagorean"),
		"does not return":    nudged,
		"before one period":  short,
		"encounter":          collision,
	} {
		r, err := Plan(q)
		if err != nil {
			t.Fatal(err)
		}
		if r.Loop.Eligible || r.Build != nil || !strings.Contains(r.Loop.Reason, reason) {
			t.Errorf("want %q: eligible %v, %q", reason, r.Loop.Eligible, r.Loop.Reason)
		}
	}
}

// Starting a picture later gives the same strip, one picture on.
func TestStartingLater(t *testing.T) {
	q := study(t, "figure-eight")
	a := built(t, q)
	q.Drum.Start = a.Loop.Period / 16
	b := built(t, q)
	for k := range a.Build.Strip.Places {
		for i, p := range a.Build.Strip.Places[(k+1)%16] {
			r := b.Build.Strip.Places[k][i]
			if math.Hypot(p.X-r.X, p.Y-r.Y) > 1e-4 {
				t.Fatalf("picture %d body %d: %v, want %v", k+1, i+1, r, p)
			}
		}
	}
}

// The light that reaches the eye: the picture while the slit is there, the
// drum's black outside the rest of the time.
func TestLight(t *testing.T) {
	l := Light(0.1, 1)
	if w, k := 0.1*paperShade+0.9*blackShade, 0.1*inkShade+0.9*blackShade; math.Abs(l.Paper-w) > 1e-15 || math.Abs(l.Ink-k) > 1e-15 || math.Abs(l.Veil-0.9*blackShade) > 1e-15 || math.Abs(l.Contrast-(w-k)/(w+k)) > 1e-15 {
		t.Errorf("%+v", l)
	}
	if bright := Light(0.1, 10); bright.Contrast < 1.5*l.Contrast {
		t.Errorf("a lamp inside gives %g, against %g", bright.Contrast, l.Contrast)
	}
}

// The display's table holds the drum's own windows and meetings.
func TestSightTable(t *testing.T) {
	b := built(t, study(t, "figure-eight")).Build
	d, v := b.Drum, b.View
	if len(v.Table) != v.Columns*SightStride {
		t.Fatalf("%d numbers for %d columns", len(v.Table), v.Columns)
	}
	opened := 0
	for c := range v.Columns {
		row := v.Table[c*SightStride:][:SightStride]
		slope := -v.Edge + 2*v.Edge*(float64(c)+0.5)/float64(v.Columns)
		w, ok := d.Window(slope)
		if !ok {
			if row[1] > row[0] {
				t.Fatalf("column %d is shut but shows %v", c, row)
			}
			continue
		}
		opened++
		for q, turned := range []float64{w.From, w.middle(), w.To} {
			if m := d.Meet(slope, turned); math.Abs(m.along-row[2+q]) > 1e-4 || math.Abs(m.Depth-row[5]) > 2 {
				t.Fatalf("column %d meets %g at %g, table %v", c, m.along, m.Depth, row)
			}
		}
	}
	if opened < v.Columns*9/10 {
		t.Errorf("%d of %d columns open", opened, v.Columns)
	}
}

func TestDesignNamesItsFields(t *testing.T) {
	for field, change := range map[string]func(*Design){
		"drum.start":      func(d *Design) { d.Start = -1 },
		"drum.light":      func(d *Design) { d.Light = 0 },
		"drum.slit":       func(d *Design) { d.Slit = 60 },
		"drum.slitHeight": func(d *Design) { d.SlitHeight = 0 },
		"drum.count":      func(d *Design) { d.Count = 2 },
		"drum.body":       func(d *Design) { d.Body = 50 },
		"drum.gap":        func(d *Design) { d.Gap = -1 },
		"drum.height":     func(d *Design) { d.Height = 0 },
		"drum.wall":       func(d *Design) { d.Wall = math.Inf(1) },
	} {
		q := study(t, "figure-eight")
		change(&q.Drum)
		_, err := Plan(q)
		var fe *engine.FieldError
		if !errors.As(err, &fe) || fe.Field != field {
			t.Errorf("%s: %v", field, err)
		}
	}
	// A history's refusal keeps its own path.
	q := study(t, "figure-eight")
	q.History.Bodies = append([]threebody.Body{}, q.History.Bodies...)
	q.History.Bodies[0].Mass = 0.5
	_, err := Plan(q)
	var fe *engine.FieldError
	if !errors.As(err, &fe) || fe.Field != "history.bodies.2.mass" {
		t.Errorf("a wrong total mass: %v", err)
	}
	// A count between two whole numbers is refused rather than rounded, and
	// a start past the period would only repeat an earlier one's strip.
	for field, change := range map[string]func(*Design){
		"drum.count": func(d *Design) { d.Count = 15.5 },
		"drum.start": func(d *Design) { d.Start = 11 },
	} {
		q := study(t, "figure-eight")
		change(&q.Drum)
		_, err := Plan(q)
		var fe *engine.FieldError
		if !errors.As(err, &fe) || fe.Field != field {
			t.Errorf("%s: %v", field, err)
		}
	}
}

// A study's link holds each length, and the light, up to a million, so a
// drum past that is refused here rather than by a link made from it.
func TestDesignHoldsWhatALinkCan(t *testing.T) {
	for field, set := range map[string]func(*Design, float64){
		"drum.radius":     func(d *Design, v float64) { d.Radius = v },
		"drum.tileHeight": func(d *Design, v float64) { d.TileHeight = v },
		"drum.gap":        func(d *Design, v float64) { d.Gap = v },
		"drum.slit":       func(d *Design, v float64) { d.Slit = v },
		"drum.slitHeight": func(d *Design, v float64) { d.SlitHeight = v },
		"drum.wall":       func(d *Design, v float64) { d.Wall = v },
		"drum.distance":   func(d *Design, v float64) { d.Distance = v },
		"drum.height":     func(d *Design, v float64) { d.Height = v },
		"drum.body":       func(d *Design, v float64) { d.Body = v },
		"drum.line":       func(d *Design, v float64) { d.Line = v },
		"drum.margin":     func(d *Design, v float64) { d.Margin = v },
		"drum.light":      func(d *Design, v float64) { d.Light = v },
	} {
		q := study(t, "figure-eight")
		set(&q.Drum, 1_000_001)
		_, err := Plan(q)
		var fe *engine.FieldError
		if !errors.As(err, &fe) || fe.Field != field || !strings.Contains(fe.Message, "at most 1,000,000") {
			t.Errorf("%s past a million: %v", field, err)
		}
	}
	// At the bound itself a drum a kilometer from its eye, or lit a million
	// times over, is worked out.
	for name, change := range map[string]func(*Design){
		"distance": func(d *Design) { d.Distance = 1e6 },
		"light":    func(d *Design) { d.Light = 1e6 },
		"line":     func(d *Design) { d.Line = 1e6 },
	} {
		q := study(t, "figure-eight")
		change(&q.Drum)
		if r, err := Plan(q); err != nil || r.Build == nil {
			t.Errorf("%s at a million: %v", name, err)
		}
	}
}
