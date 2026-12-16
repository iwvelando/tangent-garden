package physical

import (
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"

	"tangentgarden/engine4"
)

// A sparse projected framework through the path builder.
// Joints come from 4D incidence only; what the shadow adds is reported,
// refused, or joined on request and labeled as made for printing.

func frameworkRequest(shadow engine4.Request, members, crossings string) PathSolidRequest {
	return PathSolidRequest{Version: 1, Sources: []PathSource{{Kind: "framework", Framework: &FrameworkSource{Shadow: shadow, Members: members, Crossings: crossings}}},
		Policy: PolicyAuto, Size: 120, Diameter: 3, Clearance: 1, Tolerance: 0.05, Profile: DefaultProfiles()[0]}
}

// The tesseract and its dual in perspective, as "Cube within a cube, and its
// dual" opens.
func cubeWithinACube() engine4.Request {
	return engine4.Request{Object: "cell16", Mode: "perspective", Distance: 2.5, Angles: [6]float64{0, 0, 0, 0.25, 0, 0}, Cell16: &engine4.PairParameters{Selected: 3, View: "crystal"}}
}

func buildFramework(t *testing.T, q PathSolidRequest) *PathSolid {
	t.Helper()
	s, err := BuildPathSolid(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	if s.Framework == nil {
		t.Fatal("no framework report")
	}
	return s
}

// The tesseract's perspective shadow from beyond one cell is embedded: a
// Schlegel diagram. It prints as one piece, joined only at its 16 vertices,
// with nothing the shadow added.
func TestFrameworkTesseractSchlegel(t *testing.T) {
	s := buildFramework(t, frameworkRequest(cubeWithinACube(), "primal", "refuse"))
	if !s.Validated {
		t.Fatalf("not validated: %+v", s.Checks)
	}
	f := s.Framework
	if len(s.Members) != 32 || len(f.Joints) != 16*6 || len(f.Manufactured) != 0 || len(f.Crossings) != 0 || len(f.Coincidences) != 0 {
		t.Fatalf("%d members, %d joints, %d made, %d crossings, %d coincidences", len(s.Members), len(f.Joints), len(f.Manufactured), len(f.Crossings), len(f.Coincidences))
	}
	for _, j := range f.Joints {
		if !strings.HasPrefix(j.Point, "cell16/primal/vertex/") {
			t.Fatalf("joint at %s", j.Point)
		}
		for _, id := range j.IDs {
			if !strings.HasPrefix(id, "cell16/primal/edge/") {
				t.Fatal(id)
			}
		}
	}
	if len(s.Components) != 1 {
		t.Fatalf("%d pieces", len(s.Components))
	}
	for _, id := range []string{"joints", "junctions", "clearance"} {
		if c := pathCheck(t, s, id); c.Status != StatusPass {
			t.Fatalf("%s: %+v", id, c)
		}
	}
}

func pathCheck(t *testing.T, s *PathSolid, id string) CheckItem {
	t.Helper()
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no %s check", id)
	return CheckItem{}
}

// Both configurations together: wherever an unjoined pair of tubes comes
// within the clearance, the shadow made it, and the pair is never a source
// joint. Refused, the pairs fail the clearance; joined on request,
// those that truly overlap become manufactured joints, listed apart.
func TestFrameworkCrossingPolicy(t *testing.T) {
	nativeOnly(t)
	q := frameworkRequest(cubeWithinACube(), "both", "refuse")
	q.Diameter, q.Size = 4, 80
	refused := buildFramework(t, q)
	f := refused.Framework
	if len(f.Crossings) == 0 {
		t.Fatal("no crossings between the tesseract and the 16-cell at this tube")
	}
	source := map[[2]int]bool{}
	for _, j := range f.Joints {
		source[j.Members] = true
	}
	for _, c := range f.Crossings {
		if source[c.Members] {
			t.Fatalf("a crossing %v is a source joint", c.IDs)
		}
		if c.Kind != "crossing" && c.Kind != "near" || (c.Kind == "crossing") != (c.Distance < q.Diameter) {
			t.Fatalf("%+v", c)
		}
	}
	if pathCheck(t, refused, "clearance").Status != StatusFail || refused.Validated {
		t.Fatal("refused crossings passed")
	}

	q.Sources[0].Framework.Crossings = "join"
	joined := buildFramework(t, q)
	g := joined.Framework
	if len(g.Joints) != len(f.Joints) {
		t.Fatal("joining crossings changed the source joints")
	}
	made := map[[2]int]bool{}
	for _, m := range g.Manufactured {
		made[m.Members] = true
		if source[m.Members] {
			t.Fatalf("manufactured %v is a source joint", m.IDs)
		}
	}
	for _, c := range f.Crossings {
		if c.Kind == "crossing" && !made[c.Members] {
			// Only a neck too thin to hold is left unjoined.
			found := false
			for _, r := range g.Crossings {
				found = found || r.Members == c.Members
			}
			if !found {
				t.Fatalf("crossing %v neither joined nor reported", c.IDs)
			}
		}
		if c.Kind == "near" && made[c.Members] {
			t.Fatalf("a near miss %v was joined", c.IDs)
		}
	}
	if len(g.Manufactured) == 0 {
		t.Fatal("nothing joined")
	}
}

// Seen end on, an edge is a point: the source is refused by name. Folded
// onto each other, two edges from one vertex cannot be told apart, and the
// junctions fail.
func TestFrameworkProjectionSingular(t *testing.T) {
	q := frameworkRequest(engine4.Request{Object: "cell24", Mode: "orthographic", Cell24: &engine4.PairParameters{View: "crystal"}}, "dual", "refuse")
	_, err := BuildPathSolid(q, DefaultPathLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "sources.0.framework" || !strings.Contains(fe.Message, "end on") {
		t.Fatalf("%v", err)
	}
	q = frameworkRequest(engine4.Request{Object: "cell16", Mode: "orthographic", Cell16: &engine4.PairParameters{View: "crystal"}}, "dual", "refuse")
	s := buildFramework(t, q)
	if c := pathCheck(t, s, "junctions"); c.Status != StatusFail || s.Validated {
		t.Fatalf("folded edges: %+v", c)
	}
	if len(s.Framework.Coincidences) == 0 {
		t.Fatal("no coincidences reported")
	}
}

// A framework's joints are its source's: the page cannot add one, and a
// swept tube cannot join.
func TestFrameworkRefusals(t *testing.T) {
	q := frameworkRequest(cubeWithinACube(), "primal", "refuse")
	q.Joints = [][2]int{{0, 5}}
	if _, err := BuildPathSolid(q, DefaultPathLimits); !isField(err, "joints.0") {
		t.Fatalf("a declared joint: %v", err)
	}
	q = frameworkRequest(cubeWithinACube(), "primal", "refuse")
	q.Policy = PolicySweep
	if _, err := BuildPathSolid(q, DefaultPathLimits); !isField(err, "policy") {
		t.Fatalf("swept: %v", err)
	}
	q = frameworkRequest(cubeWithinACube(), "primal", "glue")
	if _, err := BuildPathSolid(q, DefaultPathLimits); !isField(err, "sources.0.framework.crossings") {
		t.Fatalf("crossings: %v", err)
	}
	q = frameworkRequest(cubeWithinACube(), "edges", "refuse")
	if _, err := BuildPathSolid(q, DefaultPathLimits); !isField(err, "sources.0.framework.members") {
		t.Fatalf("members: %v", err)
	}
	q = frameworkRequest(cubeWithinACube(), "primal", "refuse")
	q.Sources[0].Framework.Shadow.Distance = 1
	if _, err := BuildPathSolid(q, DefaultPathLimits); !isField(err, "sources.0.framework.shadow.distance") {
		t.Fatalf("distance: %v", err)
	}
	// The 24-cell's whole crystal is over the member ceiling.
	q = frameworkRequest(engine4.Request{Object: "cell24", Mode: "perspective", Distance: 2.2, Angles: [6]float64{0, 0, 0, 0.25, 0, 0}, Cell24: &engine4.PairParameters{View: "crystal"}}, "primal", "refuse")
	if _, err := BuildPathSolid(q, DefaultPathLimits); !errors.Is(err, ErrLimit) {
		t.Fatalf("96 edges: %v", err)
	}
}

func isField(err error, field string) bool {
	var fe *FieldError
	return errors.As(err, &fe) && fe.Field == field
}

// The selected cell's sparse framework prints as one piece: its diagonals
// cross at its center, where the spokes begin.
func TestFrameworkCellView(t *testing.T) {
	q := frameworkRequest(engine4.Request{Object: "cell24", Mode: "orthographic", Angles: [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}, Cell24: &engine4.PairParameters{Selected: 4, View: "cell"}}, "cell", "refuse")
	s := buildFramework(t, q)
	if len(s.Members) != 23 || len(s.Components) != 1 {
		t.Fatalf("%d members, %d pieces", len(s.Members), len(s.Components))
	}
	center := 0
	for _, j := range s.Framework.Joints {
		if j.Point == "cell24/dual/vertex/4" {
			center++
		}
	}
	if center != 11*10/2 {
		t.Fatalf("%d pairs at the center", center)
	}
}

// Resting on the hull: a facet of the shadow's hull on the bed, the edges
// in it lying flat; the 4D source and the turn are recorded.
func TestFrameworkRestsOnItsHull(t *testing.T) {
	nativeOnly(t)
	q := frameworkRequest(cubeWithinACube(), "primal", "refuse")
	q.Sources[0].Framework.Rest = "hull"
	s := buildFramework(t, q)
	low := math.Inf(1)
	for _, m := range s.members {
		for _, p := range m.p {
			low = math.Min(low, p[2])
		}
	}
	flat := 0
	for _, m := range s.members {
		if math.Abs(m.p[0][2]-low) < 1e-6 && math.Abs(m.p[len(m.p)-1][2]-low) < 1e-6 {
			flat++
		}
	}
	if flat < 4 || s.Framework.Rest != "hull" {
		t.Fatalf("%d edges flat on the bed", flat)
	}
	study := buildFramework(t, frameworkRequest(cubeWithinACube(), "primal", "refuse"))
	if math.Abs(s.Mesh.Volume/study.Mesh.Volume-1) > 0.02 {
		t.Fatalf("turning changed the volume: %v, %v", s.Mesh.Volume, study.Mesh.Volume)
	}
}

// The 4D rotation decides the framework; the request has no camera.
func TestFrameworkFollowsTheSource(t *testing.T) {
	nativeOnly(t)
	a := buildFramework(t, frameworkRequest(cubeWithinACube(), "primal", "refuse"))
	turned := cubeWithinACube()
	turned.Angles[4] = 0.2
	b := buildFramework(t, frameworkRequest(turned, "primal", "refuse"))
	if a.members[0].p[0] == b.members[0].p[0] && a.members[5].p[1] == b.members[5].p[1] {
		t.Fatal("a turned source printed the same")
	}
	if _, err := ParsePathSolidRequest([]byte(`{"version":1,"sources":[{"kind":"framework","framework":{"shadow":{"object":"cell16"},"members":"primal","crossings":"refuse","camera":{}}}],"policy":"auto","size":100,"diameter":3,"clearance":0.6,"tolerance":0.05,"profile":{}}`)); err == nil {
		t.Fatal("a camera was read")
	}
}

// Resting on its hull, the Schlegel diagram's tubes meet near the bed in a
// crease narrower than the grid: the sealed pocket the grid makes there is
// filled and reported, and the solid is one valid piece.
func TestFrameworkCreasePocketFilled(t *testing.T) {
	for _, c := range FourCorpus() {
		if c.Name != "cube-within-cube" {
			continue
		}
		s := buildFramework(t, *c.Path)
		if p := pathCheck(t, s, "pockets"); p.Value < 1 || p.Required {
			t.Fatalf("%+v", p)
		}
		if !s.Mesh.Valid() || len(s.Components) != 1 || !s.Validated {
			t.Fatalf("%+v", s.Mesh)
		}
		return
	}
	t.Fatal("no cube-within-cube case")
}

// A framework's file carries its provenance: the source joints by the
// point they meet at, and the joints made for printing apart from them.
func TestFrameworkPackageRecordsProvenance(t *testing.T) {
	for _, c := range FourCorpus() {
		if c.Name != "heart-of-a-cell" {
			continue
		}
		s := buildFramework(t, *c.Path)
		_, info, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		var rec FrameworkReport
		if err := json.Unmarshal([]byte(info.Source), &rec); err != nil {
			t.Fatalf("tg:source %q: %v", info.Source, err)
		}
		if len(rec.Joints) != 115 || len(rec.Manufactured) != 2 || rec.Policy != "join" || rec.Object != "cell24" {
			t.Fatalf("%d joints, %d made, %s", len(rec.Joints), len(rec.Manufactured), rec.Policy)
		}
		return
	}
	t.Fatal("no heart-of-a-cell case")
}

// Two tubes meeting at a point part by the clearance at (2r + c)/(2 sin θ/2)
// from it: within half of 60 mm arms at 30°, not at 5°.
func TestFrameworkJunctionAngle(t *testing.T) {
	arm := func(theta float64) []*member {
		o := vec3{0, 0, 0}
		return []*member{{label: "a", p: []vec3{o, {60, 0, 0}}}, {label: "b", p: []vec3{o, {60 * math.Cos(theta), 60 * math.Sin(theta), 0}}}}
	}
	for _, c := range []struct {
		deg  float64
		want Status
	}{{30, StatusPass}, {5, StatusFail}} {
		rep := &FrameworkReport{}
		ci := junctions(arm(c.deg*math.Pi/180), nil, []FrameworkJoint{{FrameworkPair: FrameworkPair{Members: [2]int{0, 1}}, Point: "o"}}, 1.5, 1, rep, &PathSolid{})
		want := 4 / (2 * math.Sin(c.deg*math.Pi/360)) / 60
		if ci.Status != c.want || math.Abs(ci.Value-want) > 1e-12 || math.Abs(rep.Junction.Angle-c.deg*math.Pi/180) > 1e-12 {
			t.Fatalf("%v°: %+v, want share %v", c.deg, ci, want)
		}
	}
}

// At a 2.4 mm tube the heart's two crossings overlap with a neck thinner
// than the printer's strut: joining them is refused, and they stay listed
// as crossings, not as joints made for printing.
func TestFrameworkThinNeckNotJoined(t *testing.T) {
	for _, c := range FourCorpus() {
		if c.Name != "heart-thin-neck" {
			continue
		}
		s := buildFramework(t, *c.Path)
		f := s.Framework
		if f.Policy != "join" || len(f.Manufactured) != 0 || len(f.Crossings) != 2 {
			t.Fatalf("%d made, %d crossings", len(f.Manufactured), len(f.Crossings))
		}
		for _, x := range f.Crossings {
			if x.Kind != "crossing" || x.Distance >= 2.4 {
				t.Fatalf("%+v", x)
			}
		}
		if pathCheck(t, s, "joints").Status != StatusPass || pathCheck(t, s, "clearance").Status != StatusFail {
			t.Fatal("the thin crossings were joined")
		}
		return
	}
	t.Fatal("no heart-thin-neck case")
}

// A framework stands on the path builder's disk base: resting on its hull,
// the edges lying on the bed sink into one exact disk, a second part of
// the file that the slicer joins to them.
func TestFrameworkOnADiskBase(t *testing.T) {
	nativeOnly(t)
	q := frameworkRequest(cubeWithinACube(), "primal", "refuse")
	q.Sources[0].Framework.Rest = "hull"
	q.Base = &PathBase{Thickness: 3, Sink: 0.75, Margin: 4}
	s := buildFramework(t, q)
	if !s.Validated {
		t.Fatalf("not validated: %+v", s.Checks)
	}
	if s.BaseRadius <= 0 || len(s.Components) != 2 || s.Components[0].Base || len(s.Components[0].Members) != 32 || !s.Components[1].Base {
		t.Fatalf("one piece and its base: radius %v, %+v", s.BaseRadius, s.Components)
	}
	on := 0
	for _, m := range s.Members {
		if m.Base {
			on++
		}
	}
	// The hull facet the tesseract rests on is a face of its outer cube: a
	// square's four edges lie on the bed.
	if on < 4 {
		t.Fatalf("%d edges on the base", on)
	}
	_, info, err := Read3MF(s.Package)
	if err != nil || info.Parts != 2 || !strings.Contains(info.Source, `"joints"`) {
		t.Fatalf("package: %v, %d parts", err, info.Parts)
	}
}
