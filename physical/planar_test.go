package physical

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"runtime"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// study is a 2D notebook study of a parametric curve under the evolute
// construction, as the notebook would send it.
func study(x, y string, lo, hi float64) engine.Request {
	return engine.Request{
		Kind:      "evolute",
		Curve:     engine.Curve{Format: "parametric", X: x, Y: y, Min: lo, Max: hi},
		Source:    engine.Source{Kind: "point", Position: engine.Vec{X: 0, Y: 2}},
		NIncident: 1, NTransmitted: 1.5, Samples: 801, Lines: 25,
	}
}

func raw(t *testing.T, v any) json.RawMessage {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func planarRequest(t *testing.T, kind string, studies ...engine.Request) PlanarSolidRequest {
	t.Helper()
	prof := DefaultProfiles()[0]
	prof.Wall, prof.Strut = 2, 2
	q := PlanarSolidRequest{
		Source:   PlanarSource{Kind: kind},
		Diameter: 100,
		Design:   Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2},
		Profile:  prof,
	}
	for _, s := range studies {
		q.Source.Studies = append(q.Source.Studies, raw(t, s))
	}
	return q
}

func buildPlanar(t *testing.T, q PlanarSolidRequest) *PlanarSolid {
	t.Helper()
	s, err := BuildPlanarSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func planarCheck(t *testing.T, s *PlanarSolid, id string) CheckItem {
	t.Helper()
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no check %q", id)
	return CheckItem{}
}

func validated(t *testing.T, s *PlanarSolid) {
	t.Helper()
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			t.Errorf("required check %s: %s (%g against %g) %s", c.ID, c.Status, c.Value, c.Limit, c.Detail)
		}
	}
	if !s.Validated {
		t.Error("not validated")
	}
}

// topArea is the area of the mesh's upward faces at height z, measured
// from its triangles.
func topArea(m *Mesh, z float64) float64 {
	area := 0.0
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := 3*int(m.T[i]), 3*int(m.T[i+1]), 3*int(m.T[i+2])
		if m.V[a+2] != z || m.V[b+2] != z || m.V[c+2] != z {
			continue
		}
		cr := (m.V[b]-m.V[a])*(m.V[c+1]-m.V[a+1]) - (m.V[b+1]-m.V[a+1])*(m.V[c]-m.V[a])
		if cr > 0 {
			area += cr / 2
		}
	}
	return area
}

// The circle oracle: a unit circle's centerline lies within the tolerance
// of the exact circle at its drawn scale, the uniform samples are the
// direct evaluator's bit for bit, and the raised band's area is the
// annulus's.
func TestPlanarCircleOracle(t *testing.T) {
	q := planarRequest(t, PlanarCurve, study("cos(t)", "sin(t)", 0, 2*math.Pi))
	q.Roles = []string{RoleCurve}
	s := buildPlanar(t, q)
	validated(t, s)
	if len(s.Paths) != 1 || s.Paths[0].ID != "m0/curve/0" || s.Paths[0].Role != RoleCurve {
		t.Fatalf("paths %+v", s.Paths)
	}
	if s.Source.Pieces != 1 {
		t.Fatalf("pieces %d", s.Source.Pieces)
	}
	if !s.Automatic || math.Abs(s.Disk.X) > 1e-12 || math.Abs(s.Disk.Y) > 1e-12 {
		t.Fatalf("automatic disk %+v", s.Disk)
	}
	// The circle's drawn radius in millimeters.
	rho := s.Scale
	T := s.Tolerance
	if T != DefaultTolerance {
		t.Fatalf("tolerance %g", T)
	}
	for _, line := range s.Centerlines {
		for k, p := range line {
			if d := math.Abs(cmplx.Abs(p) - rho); d > T {
				t.Fatalf("vertex %d strays %g mm from the circle (tolerance %g)", k, d, T)
			}
			// The chord to the next vertex stays within the tolerance too:
			// its sagitta is the worst.
			if k+1 < len(line) {
				mid := cmplx.Abs((p + line[k+1]) / 2)
				if d := math.Abs(mid - rho); d > T {
					t.Fatalf("chord %d strays %g mm from the circle", k, d)
				}
			}
		}
	}
	if s.Approximation.Bound > T || s.Approximation.Unresolved != 0 {
		t.Fatalf("approximation %+v", s.Approximation)
	}
	// Uniform samples are the direct evaluator's: every one of them is a
	// refined vertex before simplification, exactly.
	direct, err := engine.Compute(study("cos(t)", "sin(t)", 0, 2*math.Pi))
	if err != nil {
		t.Fatal(err)
	}
	refined := map[engine.Vec]bool{}
	for _, line := range s.sourceLines {
		for _, p := range line {
			refined[engine.Vec{X: real(p), Y: imag(p)}] = true
		}
	}
	for i, p := range direct.Base {
		if p != nil && !refined[*p] {
			t.Fatalf("sample %d %v is not among the evaluated points", i, *p)
		}
	}
	// The raised band, a ring of width w about the circle, and the frame,
	// from R − w to R: their area is exact, the contour's within its
	// measured deviation times the boundary's length.
	w := q.Design.Line
	R := q.Diameter / 2
	band := math.Pi*((rho+w/2)*(rho+w/2)-(rho-w/2)*(rho-w/2)) + math.Pi*(R*R-(R-w)*(R-w))
	got := topArea(s.Solid, s.Levels.Plan)
	boundary := 2 * math.Pi * (2*rho + 2*R)
	if diff := math.Abs(got - band); diff > (s.Stats.Deviation+0.01)*boundary {
		t.Fatalf("raised area %g, want %g (deviation %g)", got, band, s.Stats.Deviation)
	}
}

// The straight-stroke oracle: a segment's raised band is a stadium of its
// length and the line's width, with an open rim and no frame.
func TestPlanarStraightStroke(t *testing.T) {
	q := planarRequest(t, PlanarCurve, study("t", "0.3*t", -1, 1))
	q.Roles = []string{RoleCurve}
	q.Rim = RimOpen
	q.Disk = &PlanarDisk{X: 0, Y: 0, Radius: 2}
	s := buildPlanar(t, q)
	validated(t, s)
	L := 2 * math.Hypot(1, 0.3) * s.Scale
	w := q.Design.Line
	want := L*w + math.Pi*w*w/4
	got := topArea(s.Solid, s.Levels.Plan)
	if diff := math.Abs(got - want); diff > (s.Stats.Deviation+0.01)*(2*L+math.Pi*w) {
		t.Fatalf("stadium area %g, want %g", got, want)
	}
	// A straight segment simplifies to its two ends.
	if n := len(s.Centerlines[0]); n != 2 {
		t.Fatalf("a straight segment kept %d vertices", n)
	}
	if s.Scale != (q.Diameter/2-math.Max(q.Profile.Wall, w))/2 {
		t.Fatalf("scale %g", s.Scale)
	}
}

// A closed curve and its construction are separate roles; the
// construction's pieces keep their own IDs, and choosing a role leaves
// the other out.
func TestPlanarRoles(t *testing.T) {
	ellipse := study("2*cos(t)", "sin(t)", 0, 2*math.Pi)
	q := planarRequest(t, PlanarCurve, ellipse)
	s := buildPlanar(t, q)
	roles := map[string]int{}
	for _, p := range s.Paths {
		roles[p.Role]++
		if p.Member != 0 || !strings.HasPrefix(p.ID, "m0/"+p.Role+"/") {
			t.Fatalf("path %+v", p)
		}
	}
	if roles[RoleCurve] != 1 || roles[RoleConstruction] == 0 {
		t.Fatalf("roles %v", roles)
	}
	q.Roles = []string{RoleConstruction}
	s = buildPlanar(t, q)
	for _, p := range s.Paths {
		if p.Role != RoleConstruction {
			t.Fatalf("left-out role drawn: %+v", p)
		}
	}
}

// A gap at a singular sample is kept: the two pieces stay separate
// pieces, and their ends, a sample apart, fuse in the print, which fails
// the separation check rather than joining them silently. Removing
// features below the minimums joins them deliberately, as a note.
func TestPlanarSingularGap(t *testing.T) {
	q := planarRequest(t, PlanarCurve, study("t", "t*sin(t)/abs(t)", -9, 9))
	q.Roles = []string{RoleCurve}
	s := buildPlanar(t, q)
	if len(s.Paths) != 2 || s.Paths[0].ID != "m0/curve/0" || s.Paths[1].ID != "m0/curve/1" {
		t.Fatalf("paths %+v", s.Paths)
	}
	if s.Source.Pieces != 2 {
		t.Fatalf("pieces %d", s.Source.Pieces)
	}
	if c := planarCheck(t, s, "separate"); c.Status != StatusFail || s.Validated {
		t.Fatalf("separate %+v, validated %v", c, s.Validated)
	}
	q.Design.Simplify = true
	s = buildPlanar(t, q)
	if c := planarCheck(t, s, "separate"); c.Required || c.Status != StatusWarn {
		t.Fatalf("simplified separate %+v", c)
	}
}

// Crossing source lines are incidence, one piece; nested curves that
// never meet are separate pieces and must keep the gap.
func TestPlanarCrossingsAndNesting(t *testing.T) {
	shifted := func(a float64) engine.Request {
		r := study("cos(t)+a", "sin(t)", 0, 2*math.Pi)
		r.Curve.A = a
		return r
	}
	q := planarRequest(t, PlanarEngraving, shifted(-0.5), shifted(0.5))
	q.Roles = []string{RoleCurve}
	s := buildPlanar(t, q)
	validated(t, s)
	if s.Source.Pieces != 1 {
		t.Fatalf("crossing circles: %d pieces", s.Source.Pieces)
	}
	scaled := func(a float64) engine.Request {
		r := study("a*cos(t)", "a*sin(t)", 0, 2*math.Pi)
		r.Curve.A = a
		return r
	}
	q = planarRequest(t, PlanarEngraving, scaled(1), scaled(0.8))
	q.Roles = []string{RoleCurve}
	s = buildPlanar(t, q)
	validated(t, s)
	if s.Source.Pieces != 2 || len(s.Members) != 2 {
		t.Fatalf("nested circles: %d pieces, %d members", s.Source.Pieces, len(s.Members))
	}
	// Smaller, the two rings come within the gap: they fail rather than
	// fuse quietly, and neither member is dropped.
	q.Diameter = 24
	s = buildPlanar(t, q)
	if c := planarCheck(t, s, "separate"); c.Status != StatusFail {
		t.Fatalf("small nested circles: %+v", c)
	}
	for i, m := range s.Members {
		if m.Status != MemberKept || m.Paths != 1 {
			t.Fatalf("member %d %+v", i, m)
		}
	}
}

// Coincident members stay distinct members with their own IDs.
func TestPlanarCoincidentMembers(t *testing.T) {
	c := study("cos(t)", "sin(t)", 0, 2*math.Pi)
	q := planarRequest(t, PlanarEngraving, c, c)
	q.Roles = []string{RoleCurve}
	q.Source.Labels = []string{"a = 1", "a = 1"}
	s := buildPlanar(t, q)
	validated(t, s)
	if len(s.Paths) != 2 || s.Paths[0].ID != "m0/curve/0" || s.Paths[1].ID != "m1/curve/0" {
		t.Fatalf("paths %+v", s.Paths)
	}
	if s.Source.Pieces != 1 || s.Members[1].Label != "a = 1" {
		t.Fatalf("pieces %d, members %+v", s.Source.Pieces, s.Members)
	}
}

// A member the disk leaves out entirely, or that its source cannot draw,
// fails the members check by name; it is never dropped.
func TestPlanarMembersNeverDropped(t *testing.T) {
	scaled := func(a float64) engine.Request {
		r := study("a*cos(t)", "a*sin(t)", 0, 2*math.Pi)
		r.Curve.A = a
		return r
	}
	q := planarRequest(t, PlanarEngraving, scaled(1), scaled(5))
	q.Roles = []string{RoleCurve}
	q.Disk = &PlanarDisk{Radius: 2}
	s := buildPlanar(t, q)
	c := planarCheck(t, s, "members")
	if c.Status != StatusFail || s.Validated || s.Members[1].Status != MemberOutside || !strings.Contains(c.Detail, "2") {
		t.Fatalf("members %+v %+v", c, s.Members)
	}
	broken := scaled(1)
	broken.Curve.X = "a*cos(t)/0"
	q = planarRequest(t, PlanarEngraving, scaled(1), broken)
	q.Roles = []string{RoleCurve}
	s = buildPlanar(t, q)
	if s.Members[1].Status != MemberUnavailable || s.Validated {
		t.Fatalf("unavailable member %+v", s.Members[1])
	}
}

// The garden's whole circles leave by drawn size: every circle left out
// is no larger than every circle kept, each is listed by its exact
// identity, and a larger plaque keeps more of them.
func TestPlanarGardenCutoff(t *testing.T) {
	garden := engine.GardenRequest{Seed: engine.GardenSeed, Depth: 6, MinRadius: 0.004, MaxCircles: 2000}
	at := func(d float64) *PlanarSolid {
		q := planarRequest(t, PlanarGarden)
		q.Source.Garden = raw(t, garden)
		q.Diameter = d
		return buildPlanar(t, q)
	}
	small, large := at(80), at(240)
	for _, s := range []*PlanarSolid{small, large} {
		validated(t, s)
		if s.Cutoff.Admitted == 0 || len(s.Cutoff.Left) == 0 || s.Cutoff.Admitted+len(s.Cutoff.Left) != s.Cutoff.Total {
			t.Fatalf("cutoff %+v", s.Cutoff)
		}
		kept := math.Inf(1)
		for _, p := range s.Paths {
			kept = math.Min(kept, p.Radius)
			if !strings.HasPrefix(p.ID, "circle/") {
				t.Fatalf("circle id %q", p.ID)
			}
		}
		for i := 0; i < len(s.Cutoff.Circles); i += 3 {
			if s.Cutoff.Circles[i+2] > kept {
				t.Fatalf("left out a circle of %g mm above the least kept %g mm", s.Cutoff.Circles[i+2], kept)
			}
		}
		// The cusps between tangent circles are narrower than any gap.
		if c := planarCheck(t, s, "narrow"); c.Status != StatusWarn {
			t.Fatalf("narrow %+v", c)
		}
		if s.Source.Pieces != 1 {
			t.Fatalf("a packing is one piece: %d", s.Source.Pieces)
		}
	}
	if large.Cutoff.Admitted <= small.Cutoff.Admitted {
		t.Fatalf("larger plaque kept %d circles, smaller %d", large.Cutoff.Admitted, small.Cutoff.Admitted)
	}
	if large.Paths[0].ID != "circle/-1,0,0" {
		t.Fatalf("enclosing circle %q", large.Paths[0].ID)
	}
	// The enclosing circle's band ends a border inside the plaque's edge.
	if r := large.Paths[0].Radius; r != 120-2-1 {
		t.Fatalf("enclosing circle drawn at %g mm", r)
	}
}

// Linework imported as polylines and circles is never a filled region:
// a closed square's band is its perimeter's, and its inside is a cell.
func TestPlanarPolylineSource(t *testing.T) {
	q := planarRequest(t, PlanarPolylineKind)
	q.Rim = RimOpen
	q.Source.Polylines = []PlanarPolyline{{ID: "square", Closed: true, Points: [][2]float64{{-1, -1}, {1, -1}, {1, 1}, {-1, 1}}, Error: 1e-6}}
	q.Source.Circles = []PlanarCircle{{ID: "ring", Center: [2]float64{0, 0}, Radius: 0.5}}
	q.Disk = &PlanarDisk{Radius: 1.6}
	s := buildPlanar(t, q)
	validated(t, s)
	ids := map[string]bool{}
	for _, p := range s.Paths {
		ids[p.ID] = true
	}
	if !ids["square"] || !ids["ring"] || len(ids) != 2 {
		t.Fatalf("paths %+v", s.Paths)
	}
	side := 2 * s.Scale
	w := q.Design.Line
	// The square widened by w/2 (rounded outside, sharp inside) less its
	// inside: 4·side·w + πw²/4 − w².
	square := 4*side*w + math.Pi*w*w/4 - w*w
	ring := math.Pi * ((0.5*s.Scale+w/2)*(0.5*s.Scale+w/2) - (0.5*s.Scale-w/2)*(0.5*s.Scale-w/2))
	got := topArea(s.Solid, s.Levels.Plan)
	want := square + ring
	if math.Abs(got-want) > (s.Stats.Deviation+0.01)*(8*side+2*math.Pi*s.Scale) {
		t.Fatalf("linework area %g, want %g", got, want)
	}
	if s.Source.Pieces != 2 {
		t.Fatalf("pieces %d", s.Source.Pieces)
	}
}

// Refusals name the field the workshop shows them under.
func TestPlanarRefusals(t *testing.T) {
	good := func() PlanarSolidRequest {
		return planarRequest(t, PlanarCurve, study("cos(t)", "sin(t)", 0, 2*math.Pi))
	}
	field := func(name string, q PlanarSolidRequest, want string) {
		t.Helper()
		_, err := BuildPlanarSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != want {
			t.Errorf("%s: %v, want a refusal of %q", name, err, want)
		}
	}
	q := good()
	q.Source.Kind = "scene"
	field("kind", q, "source.kind")
	q = good()
	q.Roles = []string{}
	q.Source.Studies = nil
	field("no study", q, "source.studies")
	q = good()
	q.Roles = []string{"guides"}
	field("rays", q, "roles")
	implicit := study("cos(t)", "sin(t)", 0, 2*math.Pi)
	implicit.Curve.Format = "implicit"
	q = planarRequest(t, PlanarCurve, implicit)
	field("implicit", q, "source.studies.0.curve.format")
	q = planarRequest(t, PlanarEngraving, study("cos(t)", "sin(t)", 0, 2*math.Pi))
	field("one member", q, "source.studies")
	q = good()
	q.Tolerance = 2
	field("tolerance", q, "tolerance")
	q = good()
	q.Disk = &PlanarDisk{Radius: 0}
	field("disk", q, "disk.radius")
	q = good()
	q.Rim = "crop"
	field("rim", q, "rim")
	q = planarRequest(t, PlanarGarden)
	q.Source.Garden = raw(t, engine.GardenRequest{Seed: engine.GardenSeed, Depth: 3, MinRadius: 0.01, MaxCircles: 200,
		Inversion: &engine.GardenInversion{}})
	field("inversion", q, "source.garden.inversion")
	q = planarRequest(t, PlanarPolylineKind)
	q.Source.Polylines = []PlanarPolyline{{ID: "a", Points: [][2]float64{{0, 0}, {math.Inf(1), 0}}}}
	field("nonfinite", q, "source.polylines.0.points.1")
	q = planarRequest(t, PlanarPolylineKind)
	q.Source.Polylines = []PlanarPolyline{{ID: "a", Points: [][2]float64{{0, 0}, {1, 0}}}, {ID: "a", Points: [][2]float64{{0, 1}, {1, 1}}}}
	field("duplicate", q, "source.polylines.1.id")
	// An engraving's members are admitted together, as the notebook
	// admits them: their work, summed, within an engraving's (engine.Work,
	// engine.MaxFamilyWork).
	// A 40-term harmonic sum in each coordinate weighs 33 short formulas.
	harmonic := func(fn string, shift float64) string {
		s := ""
		for k := 1; k <= 40; k++ {
			s += fmt.Sprintf("+%.3f*%s(%d*t+%.2f)", 1/float64(k), fn, k, shift*float64(k))
		}
		return s[1:]
	}
	heavy := study(harmonic("cos", 0.1), harmonic("sin", 0.2), 0, 2*math.Pi)
	heavy.Input, heavy.Pole, heavy.Samples = "pedal", engine.Vec{X: 0.5}, 32768
	if w := engine.Work(heavy); 2*w <= engine.MaxWork || w > engine.MaxWork {
		t.Fatalf("a member estimates %.0f", w)
	}
	var members []engine.Request
	for work := 0.0; work <= engine.MaxFamilyWork; work += engine.Work(heavy) {
		members = append(members, heavy)
	}
	q = planarRequest(t, PlanarEngraving, members...)
	field("summed work", q, "source.studies")
	if _, err := decodeStudies(q.Source.Studies[1:]); err != nil {
		t.Errorf("one member fewer, within an engraving's work: %v", err)
	}
	bad := good()
	bad.Source.Studies[0] = json.RawMessage(`{"kind":"evolute","curve":{"format":"parametric","x":"cos(t)","y":"sin(t)","min":0,"max":6},"samples":10,"lines":5}`)
	field("engine refusal", bad, "source.studies.0.samples")
}

// The package records the resolved settings, and building from them again
// gives the same bytes.
func TestPlanarSettingsReproduceThePackage(t *testing.T) {
	q := planarRequest(t, PlanarCurve, study("cos(3*t)*cos(t)", "cos(3*t)*sin(t)", 0, math.Pi))
	q.Source.Provenance = json.RawMessage(`{"kind":"test"}`)
	s := buildPlanar(t, q)
	m, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.T) != len(s.Solid.T) {
		t.Fatalf("read %d triangles, built %d", len(m.T)/3, len(s.Solid.T)/3)
	}
	again, err := ParsePlanarSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	s2 := buildPlanar(t, again)
	if !bytes.Equal(s.Package, s2.Package) {
		t.Fatal("the recorded settings build another package")
	}
	if s.Source.Pieces != 1 {
		t.Fatalf("a rose is one piece: %d", s.Source.Pieces)
	}
}

// A polyline relief records every point in its settings: at 4,000
// points they pass lib3mf's metadata limit (#744), so they go in a part
// of their own, and building from them still gives the same bytes.
func TestPlanarLongPolylineSettingsReproduceThePackage(t *testing.T) {
	q := planarRequest(t, PlanarPolylineKind)
	q.Rim = RimOpen
	q.Tolerance = 0.2
	const n = 4000
	ring := make([][2]float64, n)
	for k := range ring {
		s, c := math.Sincos(2 * math.Pi * float64(k) / n)
		ring[k] = [2]float64{c, s}
	}
	q.Source.Polylines = []PlanarPolyline{{ID: "ring", Closed: true, Points: ring, Error: 1e-6}}
	s := buildPlanar(t, q)
	validated(t, s)
	parts := packageParts(t, s.Package)
	if name, n := longestMetadata(parts["3D/3dmodel.model"]); n > MaxMetadataText {
		t.Fatalf("metadata %s of %d bytes", name, n)
	}
	settings := parts["Metadata/tangent-garden/settings.json"]
	if len(settings) <= MaxMetadataText {
		t.Fatalf("settings part of %d bytes", len(settings))
	}
	_, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	if info.Settings != settings {
		t.Fatal("Read3MF's settings are not the part's")
	}
	again, err := ParsePlanarSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(s.Package, buildPlanar(t, again).Package) {
		t.Fatal("the recorded settings build another package")
	}
}

// ParsePlanarSolidRequest reads one request of known fields within its
// budget.
func TestParsePlanarSolidRequest(t *testing.T) {
	good := planarRequest(t, PlanarCurve, study("cos(t)", "sin(t)", 0, 2*math.Pi))
	text := raw(t, good)
	if _, err := ParsePlanarSolidRequest(text); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{
		"unknown":  bytes.Replace(text, []byte(`"diameter"`), []byte(`"diametre":1,"diameter"`), 1),
		"trailing": append(append([]byte{}, text...), ' ', '{', '}'),
		"future":   bytes.Replace(text, []byte(`"version":0`), []byte(`"version":2`), 1),
	} {
		if _, err := ParsePlanarSolidRequest(data); err == nil {
			t.Errorf("%s: read", name)
		}
	}
}

// Lines that touch without crossing meet: an end on another line, two
// ends together, two tangent circles. Circles that meet only outside
// the disk do not.
func TestPlanarTouchingLines(t *testing.T) {
	pieces := func(lines []PlanarPolyline, circles []PlanarCircle, disk float64) int {
		t.Helper()
		q := planarRequest(t, PlanarPolylineKind)
		q.Rim = RimOpen
		q.Source.Polylines, q.Source.Circles = lines, circles
		q.Disk = &PlanarDisk{Radius: disk}
		return buildPlanar(t, q).Source.Pieces
	}
	line := func(id string, a, b [2]float64) PlanarPolyline {
		return PlanarPolyline{ID: id, Points: [][2]float64{a, b}}
	}
	if n := pieces([]PlanarPolyline{line("a", [2]float64{-1, 0}, [2]float64{1, 0}), line("b", [2]float64{0, 0}, [2]float64{0, 1})}, nil, 1.6); n != 1 {
		t.Errorf("an end on a line: %d pieces", n)
	}
	if n := pieces([]PlanarPolyline{line("a", [2]float64{-1, 0}, [2]float64{0, 0}), line("b", [2]float64{0, 0}, [2]float64{0, 1})}, nil, 1.6); n != 1 {
		t.Errorf("two ends together: %d pieces", n)
	}
	if n := pieces(nil, []PlanarCircle{{ID: "a", Center: [2]float64{-0.5, 0}, Radius: 0.5}, {ID: "b", Center: [2]float64{0.5, 0}, Radius: 0.5}}, 1.6); n != 1 {
		t.Errorf("tangent circles: %d pieces", n)
	}
	// They cross at (0, 2 ± √0.28), both beyond a disk of radius 1.4.
	if n := pieces(nil, []PlanarCircle{{ID: "a", Center: [2]float64{-0.6, 2}, Radius: 0.8}, {ID: "b", Center: [2]float64{0.6, 2}, Radius: 0.8}}, 1.4); n != 2 {
		t.Errorf("circles crossing outside the disk: %d pieces", n)
	}
}

// A member the engine refuses keeps its slot, unavailable, with the
// engine's reason; the plaque is not validated.
func TestPlanarRefusedMember(t *testing.T) {
	broken := study("cos(t)", "sin(t)", 0, 2*math.Pi)
	broken.Samples = 10
	q := planarRequest(t, PlanarEngraving, study("cos(t)", "sin(t)", 0, 2*math.Pi), broken)
	q.Roles = []string{RoleCurve}
	s := buildPlanar(t, q)
	m := s.Members[1]
	if m.Status != MemberUnavailable || !strings.Contains(m.Detail, "samples") || s.Validated {
		t.Fatalf("refused member %+v, validated %v", m, s.Validated)
	}
	if c := planarCheck(t, s, "members"); c.Status != StatusFail || !strings.Contains(c.Detail, "member 2") {
		t.Fatalf("members %+v", c)
	}
}

// A polyline source's declared error counts against the tolerance.
func TestPlanarDeclaredError(t *testing.T) {
	q := planarRequest(t, PlanarPolylineKind)
	q.Rim = RimOpen
	q.Disk = &PlanarDisk{Radius: 1.6}
	q.Source.Polylines = []PlanarPolyline{{ID: "a", Points: [][2]float64{{-1, 0}, {1, 0}}, Error: 0.05}}
	s := buildPlanar(t, q)
	c := planarCheck(t, s, "approximation")
	if c.Status != StatusFail || math.Abs(c.Value-0.05*s.Scale) > 1e-12 {
		t.Fatalf("approximation %+v at scale %g", c, s.Scale)
	}
	q.Source.Polylines[0].Error = 0.001 / s.Scale
	if c := planarCheck(t, buildPlanar(t, q), "approximation"); c.Status != StatusPass {
		t.Fatalf("approximation within the tolerance %+v", c)
	}
}

// A path whose refinement ended before its curve was resolved is never
// presented as within its tolerance, however it ended: pieces left at the
// finest step, the point budget, or the study's work running out
// (engine, Admission by work), which can stop before a single piece is
// probed and so count none unresolved.
func TestPlanarUnfinishedRefinementIsUnresolved(t *testing.T) {
	for _, c := range []struct {
		name string
		path *engine.RefinedPath
		want bool
	}{
		{"resolved", &engine.RefinedPath{Tolerance: 0.1}, false},
		{"not refined", nil, true},
		{"finest step", &engine.RefinedPath{Tolerance: 0.1, Unresolved: 1}, true},
		{"point budget", &engine.RefinedPath{Tolerance: 0.1, Exhausted: true}, true},
		{"work limit", &engine.RefinedPath{Tolerance: 0.1, Stopped: true}, true},
	} {
		if _, unresolved := refinedBound(c.path); unresolved != c.want {
			t.Errorf("%s: unresolved %v, want %v", c.name, unresolved, c.want)
		}
	}
	// The report's check is then unresolved, and for the work limit it
	// advises fewer samples, which leave refinement more of the work.
	s := &PlanarSolid{}
	for _, c := range []struct {
		approximation PlanarApproximation
		status        Status
		hint          string
	}{
		{PlanarApproximation{}, StatusPass, ""},
		{PlanarApproximation{Unresolved: 1}, StatusUnresolved, "Raise the samples"},
		{PlanarApproximation{Unresolved: 1, stopped: 1}, StatusUnresolved, "Lower the samples"},
	} {
		s.Approximation = c.approximation
		s.Checks = s.checks(PlanarSolidRequest{Tolerance: 0.05}, engine.GardenResult{})
		if got := planarCheck(t, s, "approximation"); got.Status != c.status || !strings.HasPrefix(got.Hint, c.hint) {
			t.Errorf("%+v: %s, %q", c.approximation, got.Status, got.Hint)
		}
	}
}

// The automatic disk frames the drawing as the notebook does, leaving out
// an asymptote's tail, which is cut at the disk's edge.
func TestPlanarAutomaticDiskFences(t *testing.T) {
	q := planarRequest(t, PlanarCurve, study("t", "1/t", 0.05, 3))
	q.Roles = []string{RoleCurve}
	s := buildPlanar(t, q)
	// The curve alone reaches y = 20; the fences keep the disk to the
	// drawing the notebook frames, the curve and its evolute.
	if !s.Automatic || s.Disk.Radius > 10 {
		t.Fatalf("automatic disk %+v", s.Disk)
	}
	if c := planarCheck(t, s, "clipped"); c.Status != StatusWarn || s.Source.Clipped != 1 {
		t.Fatalf("clipped %+v, %d", c, s.Source.Clipped)
	}
}

// A caustic's virtual points, behind their rays, are never printed: every
// centerline vertex lies on the real part.
func TestPlanarVirtualPointsLeftOut(t *testing.T) {
	nephroid := study("cos(t)", "sin(t)", 0, 2*math.Pi)
	nephroid.Kind = "catacaustic"
	nephroid.Source = engine.Source{Kind: "parallel", Angle: 0}
	q := planarRequest(t, PlanarCurve, nephroid)
	q.Roles = []string{RoleConstruction}
	s := buildPlanar(t, q)
	if s.Source.Virtual == 0 {
		t.Fatal("no virtual points left out")
	}
	if c := planarCheck(t, s, "virtual"); c.Status != StatusWarn {
		t.Fatalf("virtual %+v", c)
	}
	nephroid.Adaptive = true
	r, err := engine.Compute(nephroid)
	if err != nil {
		t.Fatal(err)
	}
	var real []complex128
	for k, p := range r.Adaptive.Derived.Points {
		if p != nil && !r.Adaptive.Derived.Virtual[k] {
			real = append(real, complex(p.X, p.Y))
		}
	}
	c0 := complex(s.Disk.X, s.Disk.Y)
	for _, line := range s.Centerlines {
		for _, v := range line {
			z := v/complex(s.Scale, 0) + c0
			near := math.Inf(1)
			for _, p := range real {
				near = math.Min(near, cmplx.Abs(z-p))
			}
			if near*s.Scale > 2*s.Tolerance {
				t.Fatalf("vertex %v lies %g mm from the real caustic", v, near*s.Scale)
			}
		}
	}
}

// A tolerance finer than the study's own refinement is met by refining to
// the disk: on a 300 mm plaque at 0.005 mm, every vertex and chord of the
// circle stays within it.
func TestPlanarFineTolerance(t *testing.T) {
	q := planarRequest(t, PlanarCurve, study("cos(t)", "sin(t)", 0, 2*math.Pi))
	q.Roles = []string{RoleCurve}
	q.Diameter, q.Tolerance = 300, 0.005
	q.Profile.Envelope = [3]float64{400, 400, 250}
	s := buildPlanar(t, q)
	if c := planarCheck(t, s, "approximation"); c.Status != StatusPass {
		t.Fatalf("approximation %+v", c)
	}
	for _, line := range s.Centerlines {
		for k := range line {
			if d := math.Abs(cmplx.Abs(line[k]) - s.Scale); d > q.Tolerance {
				t.Fatalf("vertex %d strays %g mm", k, d)
			}
			if k+1 < len(line) {
				if d := math.Abs(cmplx.Abs((line[k]+line[k+1])/2) - s.Scale); d > q.Tolerance {
					t.Fatalf("chord %d strays %g mm", k, d)
				}
			}
		}
	}
}

// Representative reliefs for the pinned fingerprints: a rose's curve and
// construction, an engraving of crossing circles, recessed, and a garden.
func planarFingerprintRequests(t *testing.T) []PlanarSolidRequest {
	rose := planarRequest(t, PlanarCurve, study("cos(3*t)*cos(t)", "cos(3*t)*sin(t)", 0, math.Pi))
	shifted := func(a float64) engine.Request {
		r := study("cos(t)+a", "sin(t)", 0, 2*math.Pi)
		r.Curve.A = a
		return r
	}
	engraving := planarRequest(t, PlanarEngraving, shifted(-0.5), shifted(0), shifted(0.5))
	engraving.Roles = []string{RoleCurve}
	engraving.Design.Treatment = Recessed
	garden := planarRequest(t, PlanarGarden)
	garden.Source.Garden = raw(t, engine.GardenRequest{Seed: engine.GardenSeed, Depth: 4, MinRadius: 0.01, MaxCircles: 500})
	return []PlanarSolidRequest{rose, engraving, garden}
}

// The packages' bits on each architecture. WebAssembly, as the browser
// runs it, matches amd64; arm64 fuses multiply-adds. A change that moves
// any of them changes saved files.
var planarGolden = map[string][]string{
	"amd64": {"9c071e27fdcb22e1", "d093164de3aac9ba", "d3b1247c7a00c80f"},
	"wasm":  {"9c071e27fdcb22e1", "d093164de3aac9ba", "d3b1247c7a00c80f"},
	"arm64": {"509858c377623c9a", "0feedefe038dfbb2", "6dcc623c58f9940a"},
}

func TestPlanarPackageFingerprints(t *testing.T) {
	var got []string
	for _, q := range planarFingerprintRequests(t) {
		got = append(got, fmt.Sprintf("%x", sha256.Sum256(buildPlanar(t, q).Package))[:16])
	}
	want, ok := planarGolden[runtime.GOARCH]
	if !ok {
		t.Skipf("no fingerprints recorded for %s: %q", runtime.GOARCH, got)
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("%s fingerprints %q, recorded %q", runtime.GOARCH, got, want)
	}
}

// With features below the minimums removed, the garden keeps every circle
// whose own inside holds the gap, fills the gaps between them that close,
// and validates; it keeps more circles than the cutoff alone.
func TestPlanarGardenSimplified(t *testing.T) {
	q := planarRequest(t, PlanarGarden)
	q.Source.Garden = raw(t, engine.GardenRequest{Seed: engine.GardenSeed, Depth: 6, MinRadius: 0.004, MaxCircles: 2000})
	plain := buildPlanar(t, q)
	q.Design.Simplify = true
	s := buildPlanar(t, q)
	validated(t, s)
	if s.Cutoff.Admitted <= plain.Cutoff.Admitted {
		t.Fatalf("simplified kept %d circles, plain %d", s.Cutoff.Admitted, plain.Cutoff.Admitted)
	}
	least := (s.Cells.Need + q.Design.Line) / 2
	for _, p := range s.Paths {
		if p.Radius < least {
			t.Fatalf("kept %s at %g mm, below %g mm", p.ID, p.Radius, least)
		}
	}
	largest := 0.0
	for i := 2; i < len(s.Cutoff.Circles); i += 3 {
		largest = math.Max(largest, s.Cutoff.Circles[i])
	}
	if largest >= least || s.Cutoff.Radius != largest {
		t.Fatalf("left out up to %g mm (reported %g), least kept %g mm", largest, s.Cutoff.Radius, least)
	}
	if c := planarCheck(t, s, "simplified"); c.Status != StatusWarn || c.Value <= 0 {
		t.Fatalf("simplified %+v", c)
	}
}

// Construction lines are admitted only when chosen: each of the study's
// rays, as many as its lines setting, as an exact segment. An evolute's
// normal runs from the curve to its center of curvature, so it meets the
// curve; a pedal adds the line from the pole to each foot. An engraving
// draws them for the members named.
func TestPlanarConstructionLines(t *testing.T) {
	ellipse := study("2*cos(t)", "sin(t)", 0, 2*math.Pi)
	ellipse.Lines = 12
	q := planarRequest(t, PlanarCurve, ellipse)
	without := buildPlanar(t, q)
	q.Roles = []string{RoleCurve, RoleConstruction, RoleConstructionLines}
	s := buildPlanar(t, q)
	direct, err := engine.Compute(ellipse)
	if err != nil {
		t.Fatal(err)
	}
	lines := 0
	for _, p := range s.Paths {
		if p.Role == RoleConstructionLines {
			lines++
			if !strings.HasPrefix(p.ID, "m0/lines/") || p.Error != 0 {
				t.Fatalf("line %+v", p)
			}
		}
	}
	if lines != len(direct.Rays) || lines != 12 {
		t.Fatalf("%d construction lines for %d rays", lines, len(direct.Rays))
	}
	for _, p := range without.Paths {
		if p.Role == RoleConstructionLines {
			t.Fatal("construction lines drawn without being chosen")
		}
	}
	// Each normal ends on the curve and on the evolute: one piece.
	if s.Source.Pieces != 1 {
		t.Fatalf("pieces %d", s.Source.Pieces)
	}
	// A segment's centerline is its two ends, at the engine's points.
	c0 := complex(s.Disk.X, s.Disk.Y)
	r := direct.Rays[0]
	a := (complex(r.Origin.X, r.Origin.Y) - c0) * complex(s.Scale, 0)
	b := (complex(r.Target.X, r.Target.Y) - c0) * complex(s.Scale, 0)
	found := false
	for _, line := range s.Centerlines {
		if len(line) == 2 && cmplx.Abs(line[0]-a) < 1e-9 && cmplx.Abs(line[1]-b) < 1e-9 {
			found = true
		}
	}
	if !found {
		t.Fatal("the first normal is not drawn from the curve to its center of curvature")
	}

	pedal := study("cos(t)", "sin(t)", 0, 2*math.Pi)
	pedal.Kind, pedal.Pole, pedal.Lines = "pedal", engine.Vec{X: 0.3, Y: 0}, 8
	q = planarRequest(t, PlanarCurve, pedal)
	q.Roles = []string{RoleConstructionLines}
	s = buildPlanar(t, q)
	pole := 0
	for _, p := range s.Paths {
		if strings.HasPrefix(p.ID, "m0/pole/") {
			pole++
		}
	}
	if pole != 8 {
		t.Fatalf("%d pole lines for 8 feet", pole)
	}

	scaled := func(a float64) engine.Request {
		r := study("a*cos(t)", "a*sin(t)", 0, 2*math.Pi)
		r.Curve.A, r.Lines = a, 6
		return r
	}
	q = planarRequest(t, PlanarEngraving, scaled(1), scaled(1.2), scaled(1.4))
	q.Roles = []string{RoleCurve, RoleConstructionLines}
	q.Source.Lines = []int{1}
	s = buildPlanar(t, q)
	for _, p := range s.Paths {
		if p.Role == RoleConstructionLines && p.Member != 1 {
			t.Fatalf("member %d's construction lines drawn", p.Member)
		}
	}
	q.Source.Lines = []int{3}
	if _, err := BuildPlanarSolid(q, DefaultLimits); err == nil || !strings.Contains(err.Error(), "member") {
		t.Fatalf("a missing member's lines: %v", err)
	}
}

// Simplifying never erases a closed piece (#563): a loop smaller than half
// the tolerance keeps at least a triangle of its own points, rather than
// collapsing onto its first point and leaving nothing to draw.
func TestPlanarSimplifyKeepsClosedPieces(t *testing.T) {
	q := planarRequest(t, PlanarPolylineKind)
	q.Rim = RimOpen
	q.Tolerance = 0.2
	q.Disk = &PlanarDisk{Radius: 10}
	// About 4.6 mm per unit: each triangle is under 0.05 mm across.
	for k := range 3 {
		x := float64(4*k - 4)
		q.Source.Polylines = append(q.Source.Polylines, PlanarPolyline{ID: fmt.Sprintf("t%d", k), Closed: true,
			Points: [][2]float64{{x, 0}, {x + 0.01, 0}, {x + 0.005, 0.008}}})
	}
	s, err := BuildPlanarSolid(q, DefaultLimits)
	if err != nil {
		t.Fatalf("tiny closed pieces refused: %v", err)
	}
	if len(s.Paths) != 3 {
		t.Fatalf("paths %+v", s.Paths)
	}
	for _, p := range s.Paths {
		// The closed loop's three corners, its first repeated.
		if p.Vertices != 4 || p.Error != 0 {
			t.Errorf("%s: %d vertices, error %g", p.ID, p.Vertices, p.Error)
		}
	}
	// A loop of many points within the tolerance keeps three of them, the
	// farthest from its start and then from that chord: still a loop.
	var ring [][2]float64
	for k := range 64 {
		a := 2 * math.Pi * float64(k) / 64
		ring = append(ring, [2]float64{0.005 * math.Cos(a), 0.004 * math.Sin(a)})
	}
	q.Source.Polylines = []PlanarPolyline{{ID: "ring", Closed: true, Points: ring}}
	s = buildPlanar(t, q)
	if len(s.Paths) != 1 || s.Paths[0].Vertices != 4 || s.Paths[0].Error > q.Tolerance/2 {
		t.Fatalf("ring %+v", s.Paths)
	}
}

// Removing features below the minimums removes material thinner than the
// minimum wall, so lines narrower than it would all go: the relief would
// erase its own source (#563). It is refused under the line width, for
// every planar source, and grooves narrower than the minimum gap likewise.
func TestPlanarSimplifyRefusesLinesItWouldErase(t *testing.T) {
	q := planarRequest(t, PlanarPolylineKind)
	q.Source.Polylines = []PlanarPolyline{{ID: "square", Closed: true, Points: [][2]float64{{-1, -1}, {1, -1}, {1, 1}, {-1, 1}}}}
	q.Design.Simplify = true
	q.Design.Line = 1.5
	var fe *FieldError
	if _, err := BuildPlanarSolid(q, DefaultLimits); !errors.As(err, &fe) || fe.Field != "design.line" ||
		!strings.Contains(fe.Message, "minimum wall") {
		t.Fatalf("raised lines under the wall: %v", err)
	}
	q.Design.Treatment = Recessed
	q.Design.Line = 0.9
	if _, err := BuildPlanarSolid(q, DefaultLimits); !errors.As(err, &fe) || fe.Field != "design.line" ||
		!strings.Contains(fe.Message, "minimum gap") {
		t.Fatalf("grooves under the gap: %v", err)
	}
	// Grooves need only the gap: wider than it, though under the wall, they
	// are kept.
	q.Design.Line = 1.5
	if _, err := BuildPlanarSolid(q, DefaultLimits); err != nil {
		t.Fatalf("grooves over the gap: %v", err)
	}
	q.Design.Line = 0.9
	// Without removing features, the same lines are built and fail their
	// size check instead; at the minimum they are kept.
	q.Design.Simplify = false
	if _, err := BuildPlanarSolid(q, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	q.Design.Simplify, q.Design.Treatment, q.Design.Line = true, Raised, 2
	if _, err := BuildPlanarSolid(q, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	// A garden shares the rule: it removes features by default.
	g := planarRequest(t, PlanarGarden)
	g.Source.Garden = raw(t, engine.GardenRequest{Seed: engine.GardenSeed, Depth: 2, MinRadius: 0.01, MaxCircles: 100})
	g.Design.Simplify = true
	g.Design.Line = 1
	if _, err := BuildPlanarSolid(g, DefaultLimits); !errors.As(err, &fe) || fe.Field != "design.line" {
		t.Fatalf("garden: %v", err)
	}
}
