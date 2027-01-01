package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine3"
)

// A family of curves printed (docs/mathematics.md, Printed families). On nested
// tori of radii a and b the knots of one (p, q) keep |a − b| apart at every
// parameter, and are linked pq times.

func knots(values ...float64) PathSource {
	return PathSource{Kind: "family", Family: &FamilySource{Target: "tube", Values: values,
		Spatial: engine3.Request{Format: "torus", Radius: 2, P: 2, Q: 3}}}
}

func curves(x, y, z string, lo, hi float64, values ...float64) PathSource {
	return PathSource{Kind: "family", Family: &FamilySource{Target: "a", Values: values,
		Spatial: engine3.Request{Format: "parametric", Curve: engine3.Curve{X: x, Y: y, Z: z, Min: lo, Max: hi}}}}
}

func statuses(slots []FamilySlot) string {
	var out []string
	for _, s := range slots {
		out = append(out, s.Status)
	}
	return strings.Join(out, " ")
}

func TestFamilyKeepsItsOrderAndValues(t *testing.T) {
	// Reversed, and unevenly spaced.
	values := []float64{1.2, 1.0, 0.3, 0.75}
	s := build(t, pathRequest(PolicyAuto, 200, 3, knots(values...)))
	if !s.Validated || len(s.Members) != 4 || len(s.Components) != 4 {
		t.Fatalf("validated %v, %d members, %d components: %v", s.Validated, len(s.Members), len(s.Components), failing(s))
	}
	for i, m := range s.Members {
		if m.ID != familyID(i) || !m.Closed || s.Family.Slots[i].Value != values[i] {
			t.Fatalf("member %d is %+v", i, m)
		}
		// Each lies on its own torus.
		for _, p := range s.members[i].p {
			x, y, z := (p[0]-s.Offset[0])/s.Scale, (p[1]-s.Offset[1])/s.Scale, (p[2]-s.Offset[2])/s.Scale
			if d := math.Abs(math.Hypot(math.Hypot(x, y)-2, z) - values[i]); d > 1e-9 {
				t.Fatalf("knot %d leaves its torus by %v", i+1, d)
			}
		}
	}
	for i, g := range s.Family.Neighbors {
		want := math.Abs(values[i+1]-values[i]) * s.Scale
		if math.Abs(g.Distance-want) > 0.05 || math.Abs(g.Gap-(g.Distance-3)) > 0.05 {
			t.Errorf("knots %d and %d: %+v, want %v mm", i+1, i+2, g, want)
		}
		if g.Linking == nil || *g.Linking != 6 && *g.Linking != -6 {
			t.Errorf("knots %d and %d link %v times", i+1, i+2, g.Linking)
		} else if lk := linking(s.members[i].p, s.members[i+1].p); math.Abs(lk-float64(*g.Linking)) > 1e-6 {
			t.Errorf("linked %d times, by Gauss's sum %v", *g.Linking, lk)
		}
		across := g.Ends[1].sub(g.Ends[0])
		if math.Abs(across.norm()-g.Distance) > 0.02*g.Distance+1e-3 || math.Abs(vec3(g.View).dot(across)) > 1e-6*across.norm() {
			t.Errorf("the gap %+v is not seen side on", g)
		}
	}
}

// One knot of a family, alone, is the file its own study would print at the
// same scale.
func TestFamilyMemberAloneIsTheOrdinaryKnot(t *testing.T) {
	q := pathRequest(PolicyAuto, 200, 3, knots(0.4, 0.8, 1.2))
	q.Sources[0].Omit = []string{"family/1", "family/3"}
	s := build(t, q)
	lone := trefoilSource()
	// The family's extent is its largest knot's, so the same millimeters per
	// unit give the smaller one its own size.
	one := pathRequest(PolicyAuto, 100, 3, lone)
	at := build(t, one).Scale
	one.Size = 3 + (100-3)*s.Scale/at
	want := build(t, one)
	if math.Abs(s.Scale-want.Scale) > 1e-12 || len(s.Solid.V) != len(want.Solid.V) || !slices.Equal(s.Solid.T, want.Solid.T) {
		t.Fatalf("scale %v and %v, %d and %d coordinates", s.Scale, want.Scale, len(s.Solid.V), len(want.Solid.V))
	}
	for i := range s.Solid.V {
		if math.Abs(s.Solid.V[i]-want.Solid.V[i]) > 1e-9 {
			t.Fatalf("coordinate %d: %v, want %v", i, s.Solid.V[i], want.Solid.V[i])
		}
	}
	if !s.Validated || statuses(s.Family.Slots) != "omitted printed omitted" {
		t.Fatalf("validated %v, slots %s", s.Validated, statuses(s.Family.Slots))
	}
	// And it is the size it has among the others.
	q.Sources[0].Omit = nil
	if all := build(t, q); all.Scale != s.Scale {
		t.Fatalf("scale %v among the family, %v alone", all.Scale, s.Scale)
	}
}

func TestFamilyKeepsTheSlotsItCannotPrint(t *testing.T) {
	// √a has no value at the second and a tube past its torus is no torus.
	s := build(t, pathRequest(PolicyAuto, 200, 3, curves("2*cos(t)", "2*sin(t)", "sqrt(a)", 0, 2*math.Pi, 1, -1, 4)))
	if got := statuses(s.Family.Slots); got != "printed missing printed" || s.Members[1].ID != "family/3" || s.Members[1].Label != "Curve 3" {
		t.Fatalf("slots %s, members %+v", got, s.Members)
	}
	if r := s.Family.Slots[1].Reason; !strings.Contains(r, "no valid point") {
		t.Errorf("the reason reads %q", r)
	}
	if len(s.Family.Neighbors) != 1 || s.Family.Neighbors[0].IDs != [2]string{"family/1", "family/3"} {
		t.Errorf("neighbors %+v", s.Family.Neighbors)
	}
	// The ends of the range can go missing too, and a curve that is a point.
	s = build(t, pathRequest(PolicyAuto, 200, 3, knots(0.005, 0.5, 1.5, 2)))
	if got := statuses(s.Family.Slots); got != "missing printed printed missing" {
		t.Errorf("slots %s", got)
	}
	s = build(t, pathRequest(PolicyAuto, 200, 3, curves("a*cos(t)", "a*sin(t)", "0", 0, 2*math.Pi, 0, 1, 2)))
	if got := statuses(s.Family.Slots); got != "missing printed printed" || s.Family.Slots[0].Reason != "it shrinks to a point" {
		t.Errorf("slots %+v", s.Family.Slots)
	}
	// None at all is refused, with every slot's reason.
	_, err := BuildPathSolid(pathRequest(PolicyAuto, 200, 3, knots(3, 4)), DefaultPathLimits)
	var refused *PathRefusal
	var fe *FieldError
	if !errors.As(err, &refused) || !errors.As(err, &fe) || fe.Field != "sources.0.family.values" || statuses(refused.Sources[0].Family) != "missing missing" {
		t.Errorf("an empty family: %v", err)
	}
}

func TestFamilyCoincidentKnots(t *testing.T) {
	// Equal values are one knot; the slots stay.
	s := build(t, pathRequest(PolicyAuto, 200, 3, knots(0.5, 0.5, 1, 0.5)))
	if got := statuses(s.Family.Slots); !s.Validated || got != "printed repeat printed repeat" || s.Family.Slots[3].Of != "family/1" || len(s.Members) != 2 {
		t.Fatalf("slots %s: %v", got, failing(s))
	}
	// Left out, the next equal one takes its place.
	q := pathRequest(PolicyAuto, 200, 3, knots(0.5, 0.5, 1))
	q.Sources[0].Omit = []string{"family/1"}
	if s = build(t, q); s.Members[0].ID != "family/2" {
		t.Errorf("members %+v", s.Members)
	}
	// Different values can draw one curve too: that is an overlap, never one
	// knot by guess.
	s = build(t, pathRequest(PolicyAuto, 200, 3, curves("2*cos(t)", "2*sin(t)", "a^2", 0, 2*math.Pi, -1, 1, 3)))
	if c := check(s, "clearance"); s.Validated || c.Status != StatusFail || c.Detail != "curve 1 and curve 2 overlap" || s.Family.Neighbors[0].Linking != nil {
		t.Errorf("coincident curves: %+v, %+v", c, s.Family.Neighbors[0])
	}
}

// Either side of the clearance, and every change offered is enough.
func TestFamilyNearContact(t *testing.T) {
	// The outer knot alone sets the scale.
	scale := build(t, pathRequest(PolicyAuto, 200, 3, knots(1))).Scale
	gap := func(d float64) PathSolidRequest {
		return pathRequest(PolicyAuto, 200, 3, knots(1-d/scale, 1))
	}
	if s := build(t, gap(4.06)); !s.Validated || s.Family.Remedies == nil || len(s.Family.Remedies) != 0 {
		t.Errorf("1.06 mm apart: %v, %+v", failing(s), s.Family.Remedies)
	}
	s := build(t, gap(3.9))
	if c := check(s, "clearance"); s.Validated || c.Status != StatusFail || math.Abs(c.Value-0.9) > 0.05 || len(s.Markers) == 0 {
		t.Errorf("0.9 mm apart: %+v", c)
	}
	q := pathRequest(PolicyAuto, 180, 4, knots(0.15, 0.2267, 0.3033, 0.38, 0.4567, 0.5333, 0.61, 0.6867, 0.7633, 0.84, 0.9167, 0.9933, 1.07, 1.1467, 1.2233, 1.3))
	offers := func(q PathSolidRequest) map[string]FamilyRemedy {
		out := map[string]FamilyRemedy{}
		for _, m := range build(t, q).Family.Remedies {
			out[m.Kind] = m
			to := q
			src := q.Sources[0]
			src.Omit = m.Omit
			to.Sources, to.Size, to.Diameter = []PathSource{src}, m.Size, m.Diameter
			if fixed := build(t, to); !fixed.Validated {
				t.Errorf("%+v still fails %v", m, failing(fixed))
			}
		}
		return out
	}
	// Sixteen knots 2.1 mm apart: no tube the profile allows is thin enough.
	if got := offers(q); len(got) != 1 || got["omit"].Step != 3 || len(got["omit"].Omit) != 10 {
		t.Errorf("offered %+v", got)
	}
	// 4.5 mm apart, a thinner tube or a larger size is enough, and no more than
	// needed: a tenth wider, or a millimeter smaller, is not.
	scale = build(t, pathRequest(PolicyAuto, 180, 4, knots(1))).Scale
	q = pathRequest(PolicyAuto, 180, 4, knots(1-9/scale, 1-4.5/scale, 1))
	got := offers(q)
	if got["omit"].Step != 2 || !slices.Equal(got["omit"].Omit, []string{"family/2"}) || got["size"].Size <= 190 || got["size"].Size > 210 || got["diameter"].Diameter != 3.4 {
		t.Errorf("offered %+v", got)
	}
	for _, wider := range []func(*PathSolidRequest){
		func(q *PathSolidRequest) { q.Diameter = got["diameter"].Diameter + 0.1 },
		func(q *PathSolidRequest) { q.Size = got["size"].Size - 1 },
	} {
		less := q
		wider(&less)
		if c := check(build(t, less), "clearance"); c.Status != StatusFail {
			t.Errorf("a smaller change is enough: %+v", c)
		}
	}
	// What is already left out stays out.
	q = pathRequest(PolicyAuto, 180, 4, knots(1-9/scale, 1-8/scale, 1-4.5/scale, 1))
	q.Sources[0].Omit = []string{"family/2"}
	if m := offers(q)["omit"]; !slices.Equal(m.Omit, []string{"family/2", "family/3"}) {
		t.Errorf("offered %+v", m)
	}
	// A knot whose own strands touch is the one to leave out.
	got = offers(pathRequest(PolicyAuto, 180, 4, knots(0.02, 0.5, 1)))
	if m := got["omit"]; m.Step != 1 || !slices.Equal(m.Omit, []string{"family/1"}) {
		t.Errorf("offered %+v", got)
	}
	// With its repeats, which would print in its place.
	got = offers(pathRequest(PolicyAuto, 180, 4, knots(0.02, 0.02, 0.5, 1)))
	if m := got["omit"]; m.Step != 1 || !slices.Equal(m.Omit, []string{"family/1", "family/2"}) {
		t.Errorf("offered %+v", got)
	}
}

// Closed curves that share six points: joined there, and nowhere fused that the
// source keeps apart.
func TestFamilyJoinsWhereItsCurvesMeet(t *testing.T) {
	src := curves("(2+cos(3*t))*cos(2*t)", "(2+cos(3*t))*sin(2*t)", "a*sin(3*t)", 0, 2*math.Pi, 0.6, 1.6)
	s := build(t, pathRequest(PolicyAuto, 200, 4, src))
	if c := check(s, "clearance"); s.Validated || c.Status != StatusFail {
		t.Fatalf("apart, curves that meet pass: %+v", c)
	}
	src.Family.Meet = MeetJoin
	s = build(t, pathRequest(PolicyAuto, 200, 4, src))
	if !s.Validated || len(s.Components) != 1 || len(s.Family.Joined) != 1 || s.Family.Joined[0].Distance > 0.05 {
		t.Fatalf("joined: %v, %d pieces, %+v", failing(s), len(s.Components), s.Family.Joined)
	}
	// Two that pass 0.5 mm apart join nothing.
	near := knots(1-4.5/build(t, pathRequest(PolicyAuto, 200, 4, knots(1))).Scale, 1)
	near.Family.Meet = MeetJoin
	s = build(t, pathRequest(PolicyAuto, 200, 4, near))
	if s.Validated || len(s.Family.Joined) != 0 || check(s, "clearance").Status != StatusFail {
		t.Errorf("a near miss: %+v", check(s, "clearance"))
	}
	// Nor does a joint somewhere excuse a near miss elsewhere: the tubes cross
	// at t = 0 and come back to 0.5 mm at t = 20.
	back := curves("t", "a*(1-exp(-t^2)-(1-4.5*40/196/3)*exp(-(t-20)^2/4))", "0", -10, 30, 0, 3)
	back.Family.Meet = MeetJoin
	s = build(t, pathRequest(PolicyAuto, 200, 4, back))
	if c := check(s, "clearance"); s.Validated || len(s.Family.Joined) != 1 || c.Status != StatusFail || math.Abs(c.Value-0.5) > 0.1 {
		t.Errorf("a near miss beside a joint: %+v, joined %+v", c, s.Family.Joined)
	}
	// Tubes fused side by side leave grooves that the knot between them fills.
	sheet := knots(0.8, 0.87, 0.94, 1.01)
	sheet.Family.Meet = MeetJoin
	s = build(t, pathRequest(PolicyAuto, 200, 4, sheet))
	if !s.Validated || len(s.Components) != 1 {
		t.Errorf("a fused sheet: %v", failing(s))
	}
	// So do those of sixteen whose outer pairs overlap too little to join: in a
	// few places the others fall 0.02 mm short of the space between them.
	wide := knots()
	for i := range 16 {
		wide.Family.Values = append(wide.Family.Values, 1.5+0.1*float64(i))
	}
	wide.Family.Target, wide.Family.Spatial.Tube, wide.Family.Meet = "radius", 0.5, MeetJoin
	s = build(t, pathRequest(PolicyAuto, 100, 3, wide))
	if !s.Validated || len(s.Components) != 1 {
		t.Errorf("a wide fused sheet: %v", failing(s))
	}
	// A third tube excuses only what it fills: two that run 0.5 mm apart for the
	// whole 200 mm still fail where a third crosses them, even at their closest.
	rails := curves("t*(1-a*(a-1)/4)", "a*(2-a)*(2.296-0.01*exp(-t^2))+a*(a-1)/4*t", "0", -50, 50, 0, 1, 2)
	rails.Family.Meet = MeetJoin
	s = build(t, pathRequest(PolicyAuto, 200, 4, rails))
	if c := check(s, "clearance"); s.Validated || len(s.Family.Joined) != 2 || c.Status != StatusFail || math.Abs(c.Value-0.5) > 0.05 || !strings.HasPrefix(c.Detail, "curve 1 and curve 2 come within") {
		t.Errorf("a slit that a third tube crosses: %+v, joined %+v", c, s.Family.Joined)
	}
}

// A gap is never looked through from under the bed: between rings that widen
// upward, the outer side is the lower one.
func TestFamilyGapsAreSeenFromAbove(t *testing.T) {
	s := build(t, pathRequest(PolicyAuto, 180, 3, curves("(1+a/2)*cos(t)", "(1+a/2)*sin(t)", "a", 0, 2*math.Pi, 0, 1, 2)))
	for _, g := range s.Family.Neighbors {
		if g.View[2] < 0 {
			t.Errorf("%+v is seen from below", g)
		}
	}
}

func TestFamilyTies(t *testing.T) {
	src := knots(0.3, 0.6, 0.9, 1.2)
	src.Family.Ties = &FamilyTies{Count: 3, Diameter: 3}
	q := pathRequest(PolicyAuto, 200, 4, src)
	q.Base = &PathBase{Thickness: 3, Sink: 2, Margin: 4, Feet: true}
	s := build(t, q)
	if !s.Validated || check(s, "ties").Status != StatusPass || check(s, "pieces").Value != 1 {
		t.Fatalf("%v; %+v", failing(s), check(s, "pieces"))
	}
	// Unplaced, they find the three lowest places: the bottoms of the knots, one
	// above another.
	if len(s.Family.Ties) != 3 {
		t.Fatalf("ties %+v", s.Family.Ties)
	}
	for k, tie := range s.Family.Ties {
		if want := math.Pi/2 + float64(k)*2*math.Pi/3; math.Abs(tie.T-want) > 0.02 || tie.Rods != 3 {
			t.Errorf("tie %d: %+v, want t = %v", k+1, tie, want)
		}
	}
	// Every rod is a closed solid, as many triangles as it is counted for.
	if want := src.Family.Ties.triangles(4, q.Tolerance); len(s.rods) != 9 || 9*len(s.rods[0].T)/3 != want {
		t.Fatalf("%d rods of %d triangles, counted as %d in all", len(s.rods), len(s.rods[0].T)/3, want)
	}
	for _, m := range s.rods {
		if rep := Check(m, Limits{PairTests: 1e7, Triangles: 1e6}); !rep.Valid() || rep.Volume <= 0 {
			t.Fatalf("a rod is not closed: %+v", rep)
		}
	}
	// Without the disk the knots still hold together.
	q.Base = nil
	if p := check(build(t, q), "pieces"); p.Value != 1 {
		t.Errorf("tied, no base: %+v", p)
	}
	// Untied on a disk, only the largest knot is held.
	q = pathRequest(PolicyAuto, 200, 4, knots(0.3, 0.6, 0.9, 1.2))
	q.Base = &PathBase{Thickness: 3, Sink: 2, Margin: 4}
	if p := check(build(t, q), "pieces"); p.Value != 4 {
		t.Errorf("untied on a disk: %+v", p)
	}
	// A tie from the first circle to the second runs through the third.
	across := curves("2*cos(t)", "2*sin(t)", "a", 0, 2*math.Pi, 0, 4, 2)
	at := 1.
	across.Family.Ties = &FamilyTies{Count: 1, Diameter: 3, Start: &at}
	s = build(t, pathRequest(PolicyAuto, 200, 4, across))
	if c := check(s, "ties"); s.Validated || c.Status != StatusFail || !strings.Contains(c.Detail, "curve 3") {
		t.Errorf("a tie through another curve: %+v", c)
	}
	// Or through a later turn of a curve it does hold.
	coil := curves("2*cos(t)", "2*sin(t)", "a+t/4", 0, 4*math.Pi, 0, 3.2)
	coil.Family.Ties = &FamilyTies{Count: 1, Diameter: 3, Start: &at}
	if c := check(build(t, pathRequest(PolicyAuto, 200, 4, coil)), "ties"); c.Status != StatusFail || !strings.Contains(c.Detail, "curve 1") {
		t.Errorf("a tie through its own curve: %+v", c)
	}
	// A place past the last sample of a closed knot is on its last chord.
	late := 2*math.Pi - 0.004
	closing := knots(0.5, 1)
	closing.Family.Ties = &FamilyTies{Count: 1, Diameter: 3, Start: &late}
	s = build(t, pathRequest(PolicyAuto, 200, 4, closing))
	sin, cos := math.Sincos(2 * late)
	across3 := 2 + 0.5*math.Cos(3*late)
	want, ball := toMM(s, across3*cos, across3*sin, 0.5*math.Sin(3*late)), 0.
	for i := 0; i < len(s.rods[0].V); i += 3 {
		if d := (vec3{s.rods[0].V[i], s.rods[0].V[i+1], s.rods[0].V[i+2]}).sub(want).norm(); i == 0 || d < ball {
			ball = d
		}
	}
	if math.Abs(ball-0.9*1.5) > 0.03 {
		t.Errorf("the tie's end lies %v mm round its place, not 1.35", ball)
	}
	// Where two joined tubes already overlap there is nothing to tie.
	zero := 0.
	meeting := curves("(2+cos(3*t))*cos(2*t)", "(2+cos(3*t))*sin(2*t)", "a*sin(3*t)", 0, 2*math.Pi, 0.6, 1.6)
	meeting.Family.Meet, meeting.Family.Ties = MeetJoin, &FamilyTies{Count: 3, Diameter: 3, Start: &zero}
	if s = build(t, pathRequest(PolicyAuto, 200, 4, meeting)); !s.Validated || len(s.rods) != 0 || s.Family.Ties[0].Rods != 0 {
		t.Errorf("ties where the curves meet: %d rods, %v", len(s.rods), failing(s))
	}
	// Two ties at one place crowd each other.
	crowd := knots(0.3, 1.2)
	crowd.Family.Ties = &FamilyTies{Count: 24, Diameter: 4}
	if c := check(build(t, pathRequest(PolicyAuto, 40, 4, crowd)), "ties"); c.Status != StatusFail {
		t.Errorf("crowded ties: %+v", c)
	}
}

func TestFamilyPackageNamesItsParts(t *testing.T) {
	src := knots(1.2, 0.8, 0.4)
	src.Omit = []string{"family/2"}
	src.Family.Ties = &FamilyTies{Count: 2, Diameter: 3}
	q := pathRequest(PolicyAuto, 200, 4, src)
	q.Base = &PathBase{Thickness: 3, Sink: 2, Margin: 4}
	s := build(t, q)
	model := packageParts(t, s.Package)["3D/3dmodel.model"]
	at := 0
	for _, name := range []string{"Knot 1, tube radius 1.2", "Knot 3, tube radius 0.4", "Base", "Tie 1, knot 1 to knot 3", "Tie 2, knot 1 to knot 3", "Tangent Garden family"} {
		i := strings.Index(model[at:], `name="`+name+`"`)
		if i < 0 {
			t.Fatalf("no part named %q after the last", name)
		}
		at += i
	}
	record := model[strings.Index(model, "tg:source"):]
	for _, want := range []string{"omitted", "family/2", "linking"} {
		if !strings.Contains(record[:strings.Index(record, "</metadata>")], want) {
			t.Errorf("the source record lacks %q", want)
		}
	}
	// A knot by its own study keeps the file it had.
	lone := build(t, pathRequest(PolicyAuto, 100, 5, trefoilSource()))
	if strings.Contains(packageParts(t, lone.Package)["3D/3dmodel.model"], "Knot") || lone.Family != nil {
		t.Error("a lone study's file names a family")
	}
	if again := build(t, q); !bytes.Equal(again.Package, s.Package) {
		t.Error("equal requests give different files")
	}
}

func TestFamilyRefusals(t *testing.T) {
	for _, c := range []struct {
		field string
		edit  func(*PathSolidRequest)
	}{
		{"sources.0.family.target", func(q *PathSolidRequest) { q.Sources[0].Family.Target = "a" }},
		{"sources.0.family.values", func(q *PathSolidRequest) { q.Sources[0].Family.Values = nil }},
		{"sources.0.family.meet", func(q *PathSolidRequest) { q.Sources[0].Family.Meet = "melt" }},
		{"sources.0.family.ties.count", func(q *PathSolidRequest) { q.Sources[0].Family.Ties = &FamilyTies{Count: 361, Diameter: 3} }},
		{"sources.0.family.ties.diameter", func(q *PathSolidRequest) { q.Sources[0].Family.Ties = &FamilyTies{Count: 1, Diameter: 5} }},
		{"sources.0.family.ties.start", func(q *PathSolidRequest) {
			far := 7.
			q.Sources[0].Family.Ties = &FamilyTies{Count: 1, Diameter: 3, Start: &far}
		}},
		{"sources.0.omit", func(q *PathSolidRequest) { q.Sources[0].Omit = []string{"family/1", "family/2"} }},
		{"policy", func(q *PathSolidRequest) { q.Policy, q.Sources[0].Family.Meet = PolicySweep, MeetJoin }},
	} {
		q := pathRequest(PolicyAuto, 200, 4, knots(0.5, 1))
		c.edit(&q)
		_, err := BuildPathSolid(q, DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.field, err)
		}
	}
	q := pathRequest(PolicyAuto, 200, 4, knots(make([]float64, 65)...))
	if _, err := BuildPathSolid(q, DefaultPathLimits); !errors.Is(err, ErrLimit) {
		t.Errorf("65 members: %v", err)
	}
	// The rods count against the triangles, before any is built.
	q = pathRequest(PolicyAuto, 200, 4, knots(0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4))
	q.Sources[0].Family.Ties = &FamilyTies{Count: 360, Diameter: 3}
	lim := DefaultPathLimits
	lim.Triangles = 500_000
	if _, err := BuildPathSolid(q, lim); !errors.Is(err, ErrLimit) {
		t.Errorf("2,160 rods: %v", err)
	}
	// It reads back as sent.
	q = pathRequest(PolicyAuto, 200, 4, knots(0.5, 1))
	q.Sources[0].Family.Ties = &FamilyTies{Count: 2, Diameter: 3}
	b, _ := json.Marshal(q)
	if got, err := ParsePathSolidRequest(b); err != nil || len(got.Sources[0].Family.Values) != 2 || got.Sources[0].Family.Ties.Start != nil {
		t.Errorf("read back: %+v, %v", got, err)
	}
}
