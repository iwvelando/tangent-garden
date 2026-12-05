package physical

import (
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"

	"tangentgarden/engine4"
)

// circlePoints samples a circle of radius R in the xy plane at n points,
// starting at angle phase.
func circlePoints(R float64, n int, phase float64) [][3]float64 {
	out := make([][3]float64, n)
	for k := range out {
		s, c := math.Sincos(phase + 2*math.Pi*float64(k)/float64(n))
		out[k] = [3]float64{R * c, R * s, 0}
	}
	return out
}

func polylines(p ...PathPolyline) PathSource {
	return PathSource{Kind: "polyline", Polylines: p}
}

// A polyline is its own centerline: a closed one is a polygonal torus, an
// open one a chain of capsules, and the declared error is the path error.
func TestPathPolylineIsItsOwnCenterline(t *testing.T) {
	const n = 400
	R := 1.
	sagitta := R * (1 - math.Cos(math.Pi/n))
	q := pathRequest(PolicyAuto, 60, 4, polylines(PathPolyline{ID: "ring", Label: "A ring", Closed: true, Points: circlePoints(R, n, 0), Error: sagitta}))
	s := build(t, q)
	if !s.Validated {
		t.Fatalf("not validated: %v", failing(s))
	}
	m := s.Members[0]
	if m.ID != "ring" || m.Label != "A ring" || !m.Closed || m.Samples != n {
		t.Fatalf("member %+v", m)
	}
	// Size 60 and diameter 4: the ring's diameter 2R maps to 56 mm.
	scale := 56 / (2 * R)
	if math.Abs(s.Scale-scale) > 1e-9*scale || math.Abs(m.Error-sagitta*scale) > 1e-12 {
		t.Fatalf("scale %v, error %v", s.Scale, m.Error)
	}
	// The polygon's perimeter, not the circle's.
	if want := 2 * n * math.Sin(math.Pi/n) * R * scale; math.Abs(m.Length-want) > 1e-9*want {
		t.Fatalf("length %v, want %v", m.Length, want)
	}
	// Discrete curvature: the turning angle over the mean segment length
	// is the circle's curvature to within the polygon's error.
	if want := R * scale; math.Abs(m.MinRadius-want) > 1e-3*want {
		t.Fatalf("least radius %v, want %v", m.MinRadius, want)
	}
	// A lone smooth ring is swept: Pappus's torus volume, inscribed rings
	// keeping at least 98% of it.
	r := 2.
	if want := 2 * math.Pi * math.Pi * (R * scale) * r * r; s.Mesh.Volume > want || s.Mesh.Volume < 0.98*want {
		t.Fatalf("volume %v, want about %v", s.Mesh.Volume, want)
	}

	// Open: a straight polyline of three points is one capsule's length.
	open := build(t, pathRequest(PolicyUnion, 60, 4, polylines(PathPolyline{ID: "rod", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}, {2, 0, 0}}})))
	if om := open.Members[0]; om.Closed || om.Samples != 3 || math.Abs(om.Length-56) > 1e-9 || om.MinRadius != 0 {
		t.Fatalf("open member %+v", om)
	}
	if w := open.Mesh.Max[0] - open.Mesh.Min[0]; math.Abs(w-60) > 0.1 {
		t.Fatalf("open extent %v, want 60 with its caps", w)
	}
}

// The same curve given as a spatial study or as a dense polyline makes the
// same piece: the adapter does not change what is printed.
func TestPathPolylineMatchesItsCurve(t *testing.T) {
	spatial := build(t, pathRequest(PolicyAuto, 100, 5, trefoilSource()))
	// The trefoil r(t) = ((R + a cos qt) cos pt, (R + a cos qt) sin pt, a sin qt).
	const n = 3000
	pts := make([][3]float64, n)
	for k := range pts {
		t := 2 * math.Pi * float64(k) / n
		w := 2 + 0.8*math.Cos(3*t)
		pts[k] = [3]float64{w * math.Cos(2*t), w * math.Sin(2*t), 0.8 * math.Sin(3*t)}
	}
	poly := build(t, pathRequest(PolicyAuto, 100, 5, polylines(PathPolyline{ID: "trefoil", Closed: true, Points: pts, Error: 1e-4})))
	if !poly.Validated || !spatial.Validated {
		t.Fatalf("validated %v %v: %v", poly.Validated, spatial.Validated, failing(poly))
	}
	if math.Abs(poly.Scale-spatial.Scale) > 1e-3*spatial.Scale {
		t.Fatalf("scale %v against %v", poly.Scale, spatial.Scale)
	}
	if d := poly.Mesh.Volume/spatial.Mesh.Volume - 1; math.Abs(d) > 0.01 {
		t.Fatalf("volume %v against %v", poly.Mesh.Volume, spatial.Mesh.Volume)
	}
}

// A corner bends tighter than any tube: the automatic construction fills
// it with the union and notes it; a swept tube refuses to fold.
func TestPathPolylineCorner(t *testing.T) {
	corner := polylines(PathPolyline{ID: "corner", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}, {1, 1, 0}}})
	auto := build(t, pathRequest(PolicyAuto, 60, 4, corner))
	if b := check(auto, "bend"); b.Status != StatusWarn || b.Required {
		t.Fatalf("auto bend %+v", b)
	}
	if !auto.Validated || auto.Mesh.Components != 1 || auto.Members[0].Corners != 1 {
		t.Fatalf("auto: %v, %d bodies, %d corners", failing(auto), auto.Mesh.Components, auto.Members[0].Corners)
	}
	// A gentle turn is no corner: 1/cos(θ/2) − 1 stays within the path
	// error over the tube's radius (θ = 0.1, r = 2 mm, ε = 0.02 mm).
	gentle := polylines(PathPolyline{ID: "gentle", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}, {1 + math.Cos(0.1), math.Sin(0.1), 0}}})
	if g := build(t, pathRequest(PolicyAuto, 60, 4, gentle)); g.Members[0].Corners != 0 {
		t.Fatalf("gentle turn: %d corners", g.Members[0].Corners)
	}
	sweep := build(t, pathRequest(PolicySweep, 60, 4, corner))
	if b := check(sweep, "bend"); b.Status != StatusFail || !b.Required {
		t.Fatalf("sweep bend %+v", b)
	}
}

// A short chord beside a moderate turn: the ring at the turn, perpendicular
// to the mean tangent, reaches r·sin(θ/2) along the chord, past the ring at
// its other end when the chord is shorter (#618). The turn alone is gentle
// (θ = 0.2, r = 2 mm: 1/cos(θ/2) − 1 within ε = 0.02 mm), so only the chord
// makes it a corner: the automatic construction fills it, and a swept tube
// is refused by the bend check, which names the chord, rather than by its
// mesh. A chord longer than the reach still sweeps.
func TestPathPolylineShortChordBesideATurn(t *testing.T) {
	const theta = 0.2
	path := func(d float64) PathSource {
		c := [3]float64{1 + d, 0, 0}
		return polylines(PathPolyline{ID: "step", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}, c, {c[0] + math.Cos(theta), math.Sin(theta), 0}}})
	}
	// About 28 mm to the unit: 0.002 is 0.0565 mm against a reach of
	// 2 sin(0.1) ≈ 0.2 mm, and 0.01 is 0.28 mm.
	short, long := path(0.002), path(0.01)
	auto := build(t, pathRequest(PolicyAuto, 60, 4, short))
	if !auto.Validated || auto.Members[0].Corners != 1 {
		t.Fatalf("auto: %v, %d corners", failing(auto), auto.Members[0].Corners)
	}
	if b := check(auto, "bend"); b.Status != StatusWarn || b.Required {
		t.Fatalf("auto bend %+v", b)
	}
	sweep := build(t, pathRequest(PolicySweep, 60, 4, short))
	b := check(sweep, "bend")
	if b.Status != StatusFail || !b.Required || !strings.Contains(b.Detail, "chord of 0.0565 mm") || !strings.Contains(b.Detail, "reach 0.2 mm") {
		t.Fatalf("sweep bend %+v", b)
	}
	// The marker is at the turn beside the chord, 0.0565 mm from the
	// chord's other end.
	for _, s := range []*PathSolid{auto, sweep} {
		if len(s.Markers) == 0 || s.Markers[0].Kind != "bend" || vec3(s.Markers[0].At).sub(toMM(s, 1.002, 0, 0)).norm() > 0.01 {
			t.Fatalf("markers %+v, want at %v", s.Markers, toMM(s, 1.002, 0, 0))
		}
	}
	// A sharp corner elsewhere on the path is what the bend check names.
	both := polylines(PathPolyline{ID: "both", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}, {1.002, 0, 0}, {1.002 + math.Cos(0.2), math.Sin(0.2), 0}, {1.002 + math.Cos(0.2), 1 + math.Sin(0.2), 0}}})
	if b := check(build(t, pathRequest(PolicySweep, 60, 4, both)), "bend"); b.Detail != "a corner of the path turns too sharply for a swept tube" {
		t.Fatalf("sharp and short: bend %+v", b)
	}
	for _, policy := range []string{PolicyAuto, PolicySweep} {
		s := build(t, pathRequest(policy, 60, 4, long))
		if !s.Validated || s.Members[0].Corners != 0 || check(s, "bend").Status != StatusPass {
			t.Fatalf("%s, longer chord: %v, %d corners, bend %+v", policy, failing(s), s.Members[0].Corners, check(s, "bend"))
		}
	}
}

// Leaving members out: the source reports every member it has and which
// were left out; joints count the members kept.
func TestPathOmit(t *testing.T) {
	src := fibers(3, math.Pi/4, [6]float64{0, 0, 0.5, 0, 0, 0})
	all := build(t, pathRequest(PolicyAuto, 80, 3, src))
	if len(all.Members) != 3 || len(all.Sources) != 1 || len(all.Sources[0].Members) != 3 || len(all.Sources[0].Omitted) != 0 {
		t.Fatalf("all: %d members, %+v", len(all.Members), all.Sources)
	}
	ids := all.Sources[0].Members
	src.Omit = []string{ids[1], "weave/latitude/9/fiber/0"}
	some := build(t, pathRequest(PolicyAuto, 80, 3, src))
	if len(some.Members) != 2 || some.Members[0].ID != ids[0] || some.Members[1].ID != ids[2] {
		t.Fatalf("kept %+v", some.Members)
	}
	if r := some.Sources[0]; len(r.Members) != 3 || len(r.Omitted) != 1 || r.Omitted[0] != ids[1] || r.Labels[1] != "Latitude 1, fiber 2" {
		t.Fatalf("report %+v", r)
	}
	if some.Mesh.Components != 2 {
		t.Fatalf("%d bodies", some.Mesh.Components)
	}
	src.Omit = ids
	var fe *FieldError
	var refused *PathRefusal
	if _, err := BuildPathSolid(pathRequest(PolicyAuto, 80, 3, src), DefaultPathLimits); !errors.As(err, &fe) || fe.Field != "sources.0.omit" ||
		!errors.As(err, &refused) || len(refused.Sources) != 1 || len(refused.Sources[0].Omitted) != 3 {
		t.Fatalf("every member left out: %v", err)
	}
}

// A refusal after the sources are read still says what each one offered,
// so a reader can leave members out: past the member ceiling, the
// refusal lists every ring, and leaving out enough of them builds.
func TestPathRefusalOffersTheSources(t *testing.T) {
	src := fibers(6, math.Pi/4, [6]float64{0, 0, 0.5, 0, 0, 0})
	lim := DefaultPathLimits
	lim.Members = 4
	_, err := BuildPathSolid(pathRequest(PolicyAuto, 80, 3, src), lim)
	var refused *PathRefusal
	if !errors.Is(err, ErrLimit) || !errors.As(err, &refused) {
		t.Fatalf("past the member ceiling: %v", err)
	}
	if len(refused.Sources) != 1 || len(refused.Sources[0].Members) != 6 || len(refused.Sources[0].Labels) != 6 {
		t.Fatalf("offered %+v", refused.Sources)
	}
	if err.Error() != "the members would pass its ceiling" {
		t.Fatalf("message %q", err)
	}
	src.Omit = refused.Sources[0].Members[:2]
	if s, err := BuildPathSolid(pathRequest(PolicyAuto, 80, 3, src), lim); err != nil || len(s.Members) != 4 {
		t.Fatalf("four kept: %v", err)
	}
	// A field refused after the sources are read keeps its field.
	q := pathRequest(PolicyAuto, 80, 3, src)
	q.Joints = [][2]int{{0, 9}}
	var fe *FieldError
	if _, err := BuildPathSolid(q, lim); !errors.As(err, &fe) || fe.Field != "joints.0" || !errors.As(err, &refused) {
		t.Fatalf("a joint refused: %v", err)
	}
	// A source refused before it is read offers nothing.
	q = pathRequest(PolicyAuto, 80, 3, fibers(0, math.Pi/4, [6]float64{}))
	if _, err := BuildPathSolid(q, lim); errors.As(err, &refused) {
		t.Fatalf("an unread source offered %+v", refused.Sources)
	}
}

func TestPathPolylineRefusals(t *testing.T) {
	ok := PathPolyline{ID: "a", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}, {1, 1, 0}}}
	for _, c := range []struct {
		edit  func(*PathSource)
		field string
	}{
		{func(s *PathSource) { s.Polylines = nil }, "sources.0.polylines"},
		{func(s *PathSource) { s.Polylines[0].ID = "" }, "sources.0.polylines.0.id"},
		{func(s *PathSource) { s.Polylines = append(s.Polylines, s.Polylines[0]) }, "sources.0.polylines.1.id"},
		{func(s *PathSource) { s.Polylines[0].Points = s.Polylines[0].Points[:1] }, "sources.0.polylines.0.points"},
		{func(s *PathSource) {
			s.Polylines[0].Closed = true
			s.Polylines[0].Points = s.Polylines[0].Points[:2]
		}, "sources.0.polylines.0.points"},
		{func(s *PathSource) { s.Polylines[0].Points[2] = [3]float64{math.NaN(), 0, 0} }, "sources.0.polylines.0.points.2"},
		{func(s *PathSource) { s.Polylines[0].Points[1] = [3]float64{2e6, 0, 0} }, "sources.0.polylines.0.points.1"},
		{func(s *PathSource) { s.Polylines[0].Points[1] = s.Polylines[0].Points[0] }, "sources.0.polylines.0.points.1"},
		{func(s *PathSource) { s.Polylines[0].Error = -1 }, "sources.0.polylines.0.error"},
		{func(s *PathSource) { s.Polylines[0].Label = string(make([]byte, 200)) }, "sources.0.polylines.0.label"},
	} {
		p := ok
		p.Points = append([][3]float64(nil), ok.Points...)
		src := polylines(p)
		c.edit(&src)
		_, err := BuildPathSolid(pathRequest(PolicyAuto, 60, 4, src), DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Fatalf("want %s, got %v", c.field, err)
		}
	}
	// A closed polyline that repeats its first point keeps one copy.
	p := ok
	p.Closed = true
	p.Points = [][3]float64{{0, 0, 0}, {1, 0, 0}, {1, 1, 0}, {0, 0, 0}}
	if s := build(t, pathRequest(PolicyAuto, 60, 4, polylines(p))); s.Members[0].Samples != 3 {
		t.Fatalf("%d samples", s.Members[0].Samples)
	}
	// The points count against the sample ceiling before any work.
	lim := DefaultPathLimits
	lim.Samples = 2
	if _, err := BuildPathSolid(pathRequest(PolicyAuto, 60, 4, polylines(ok)), lim); !errors.Is(err, ErrLimit) {
		t.Fatalf("want a ceiling, got %v", err)
	}
}

// Thirty linked rings, the 4D notebook's default weave: every check
// resolves under the default ceilings, each ring its own piece. One ray
// pass per curve counts every piece's crossings, so the identity check
// costs a ray per curve over every triangle, not one per piece.
func TestPathManyRingsResolve(t *testing.T) {
	src := PathSource{Kind: "weave", Weave: &engine4.Request{Object: "weave", Mode: "stereo", Count: 4, Curves: 10, Samples: 96, Clip: 3.2,
		Weave: &engine4.WeaveParameters{Family: "fibers", Alpha: 0.72, Spread: 0.66, AlphaFrom: 0.33, AlphaTo: math.Pi/2 - 0.33}}}
	s := build(t, pathRequest(PolicyAuto, 160, 2.5, src))
	if !s.Validated || len(s.Members) != 30 || len(s.Excluded) != 10 || s.Mesh.Components != 30 {
		t.Fatalf("%v: %d rings, %d clipped, %d bodies", failing(s), len(s.Members), len(s.Excluded), s.Mesh.Components)
	}
	if id := check(s, "identity"); id.Status != StatusPass || s.Stats.RayTests != len(s.Members)*s.Stats.Triangles {
		t.Fatalf("identity %+v after %d ray tests", id, s.Stats.RayTests)
	}
}

// A chord much longer than the scan's reach is scanned in pieces, so the
// cells the scan touches grow with its length, not with the cube of it:
// a three-point polyline across a 300 mm sculpture in a 0.4 mm tube once
// filled hundreds of millions of cells that no ceiling counted. The
// pieces count against the centerline-pair ceiling before the scan.
func TestPathLongChordsScanInPieces(t *testing.T) {
	src := polylines(PathPolyline{ID: "triangle", Closed: true, Points: [][3]float64{{0, 0, 0}, {1, 1, 1}, {1, 0, 0.5}}})
	paths, err := polylinePaths(0, src, new(int), DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	const scale, r, c = 170., 0.2, 0.1
	m, err := paths[0].sample(0, scale, vec3{}, new(int), DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	reach := 2*r + c
	scan, err := scanPairs([]*member{m}, reach, math.Pi*(r+c/2), DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	// Each piece is at most 2·reach long, so it lies in at most 3 cells
	// along each axis and looks in at most 5.
	pieces := 0
	for i := range m.segments() {
		a, b := m.segment(i)
		pieces += int(math.Ceil(b.sub(a).norm() / (2 * reach)))
	}
	if scan.cells > pieces*(27+125) {
		t.Fatalf("%d cells for %d pieces", scan.cells, pieces)
	}
	// The pieces find what the chords would: the triangle's strands meet
	// only at its corners, which are near along it.
	if scan.self[0].found && scan.self[0].d < reach {
		t.Fatalf("self contact %v", scan.self[0])
	}
	lim := DefaultPathLimits
	lim.Candidates = pieces - 1
	if _, err := scanPairs([]*member{m}, reach, math.Pi*(r+c/2), lim); !errors.Is(err, ErrLimit) {
		t.Fatalf("pieces past the ceiling: %v", err)
	}
}

// The union field joins a long capsule only to the blocks its pieces
// reach, never to every block of its bounding box: the field nodes are
// counted before any are evaluated, and a long diagonal chord needs few.
// Each capsule is still evaluated whole, so a short chord's field and
// mesh are as before.
func TestPathUnionLongChords(t *testing.T) {
	src := polylines(PathPolyline{ID: "triangle", Closed: true, Points: [][3]float64{{0, 0, 0}, {1, 1, 1}, {1, 0, 0.5}}})
	q := pathRequest(PolicyUnion, 300, 0.4, src)
	q.Clearance, q.Tolerance, q.Grid = 0.1, 0.002, 0.2
	s, err := BuildPathSolid(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	// The tube's surface is about 2πrL; a block of 8 steps holds 9³ nodes.
	// Every block the surface passes through is kept, and a few around it.
	length := s.Members[0].Length
	if s.Stats.Blocks > int(16*length/(8*0.2)) || s.Mesh.Components != 1 || !s.Mesh.Closed {
		t.Fatalf("%d blocks for %.0f mm; %+v", s.Stats.Blocks, length, s.Mesh)
	}
}

// Where pairs of curves tie for the nearest, as a symmetric bouquet's do,
// the clearance names the first tied pair, the same each time it is
// prepared.
func TestPathClearanceNamesTheFirstTiedPair(t *testing.T) {
	q := pathRequest(PolicySweep, 120, 3, fibers(6, math.Pi/4, [6]float64{0.3, 0, 0.5, 0, 0, 0}))
	for range 8 {
		for _, c := range build(t, q).Checks {
			if c.ID == "clearance" && c.Detail != "curves 1 and 6 come within 4.53 mm" {
				t.Fatalf("named %q", c.Detail)
			}
		}
	}
}

// A source's provenance is its consumer's record of what it sampled: an
// object carried unread into the report's settings and the package, and
// refused by its path when it is not an object or is too large.
func TestPathProvenanceTravelsUnread(t *testing.T) {
	src := polylines(PathPolyline{ID: "a", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}, {1, 1, 0}}})
	src.Provenance = json.RawMessage(`{"kind":"three-body-print","interval":[0,1.5]}`)
	s := build(t, pathRequest(PolicyAuto, 60, 4, src))
	_, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	var back PathSolidRequest
	if err := json.Unmarshal([]byte(info.Settings), &back); err != nil {
		t.Fatal(err)
	}
	if string(back.Sources[0].Provenance) != string(src.Provenance) || string(s.Settings.Sources[0].Provenance) != string(src.Provenance) {
		t.Fatalf("provenance read back as %s", back.Sources[0].Provenance)
	}
	// Absent, nothing is written.
	plain := build(t, pathRequest(PolicyAuto, 60, 4, polylines(PathPolyline{ID: "a", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}}})))
	if _, info, _ := Read3MF(plain.Package); strings.Contains(info.Settings, "provenance") {
		t.Fatal("an absent provenance was written")
	}
	for _, bad := range []string{`[1, 2]`, `"text"`, `3`, `null`, `{"big":"` + strings.Repeat("x", MaxProvenanceBytes) + `"}`} {
		src.Provenance = json.RawMessage(bad)
		_, err := BuildPathSolid(pathRequest(PolicyAuto, 60, 4, src), DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "sources.0.provenance" {
			t.Errorf("provenance %.20s: %v", bad, err)
		}
	}
	// Strict reading still reads a request with provenance.
	text, _ := json.Marshal(pathRequest(PolicyAuto, 60, 4, polylines(PathPolyline{ID: "a", Points: [][3]float64{{0, 0, 0}, {1, 0, 0}}})))
	withRecord := strings.Replace(string(text), `"kind":"polyline"`, `"kind":"polyline","provenance":{"a":1}`, 1)
	if q, err := ParsePathSolidRequest([]byte(withRecord)); err != nil || string(q.Sources[0].Provenance) != `{"a":1}` {
		t.Fatalf("parsed %v, %v", q.Sources, err)
	}
}
