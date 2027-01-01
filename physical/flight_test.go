package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine3"
)

func fieldSource(x, y, z string, seed engine3.Vec3, lo, hi float64) PathSource {
	return PathSource{Kind: "flight", Flight: &engine3.FlightRequest{
		Field: engine3.FieldRequest{X: x, Y: y, Z: z, Seeds: []engine3.Vec3{seed}, Escape: 1e4, Min: lo, Max: hi}}}
}

func withPolicy(q PathSolidRequest, policy string) PathSolidRequest {
	q.Policy = policy
	return q
}

// The hero: one piece on two posts, its strands two millimeters apart, held
// at two places and by both posts, and no tilt under 30 degrees tips it.
func TestSixTurnsStand(t *testing.T) {
	q := flightCases()[0].q
	s := build(t, q)
	if bad := failing(s); len(bad) > 0 {
		t.Fatal(bad)
	}
	if len(s.Members) != 1 || len(s.contacts) != 2 || len(s.rods) != 2 || s.Stand.Tip < 30 {
		t.Fatalf("%d members, %d contacts, %d posts, tips at %.0f", len(s.Members), len(s.contacts), len(s.rods), s.Stand.Tip)
	}
	if g := check(s, "self").Value; g < 2 {
		t.Fatalf("strands %g mm apart", g)
	}
	// The disk holds every contact, both posts and the point below the center
	// of mass, and little more.
	mass := tubeCenter(s.members)
	reach := 0.
	held := []vec3{mass}
	for _, p := range s.contacts {
		held = append(held, p)
	}
	m := s.members[0]
	for i, p := range q.Posts {
		at, _ := m.place(p.T)
		top := m.along(at)
		held = append(held, top)
		// Above its joint the post stays inside the tube.
		for k := 0; k < len(s.rods[i].V); k += 3 {
			v := vec3{s.rods[i].V[k], s.rods[i].V[k+1], s.rods[i].V[k+2]}
			if v[2] > top[2] && v.sub(top).norm() > s.Radius {
				t.Fatalf("post %d leaves its tube at %v", i+1, v)
			}
		}
	}
	for _, p := range held {
		reach = math.Max(reach, math.Hypot(p[0]-s.BaseCenter[0], p[1]-s.BaseCenter[1]))
	}
	if want := reach + s.Radius + q.Base.Margin; math.Abs(want-s.BaseRadius) > 1e-9 {
		t.Fatalf("a disk of radius %g, not %g", s.BaseRadius, want)
	}
	// Without posts, the center of mass still has to be over the disk.
	bare := q
	bare.Posts = nil
	lone := build(t, bare)
	if off := math.Hypot(mass[0]-lone.BaseCenter[0], mass[1]-lone.BaseCenter[1]); off > lone.BaseRadius-s.Radius-q.Base.Margin+1e-9 {
		t.Fatalf("the center of mass lies %g mm off a disk of radius %g", off, lone.BaseRadius)
	}
	// The curve is untouched by its furniture: the same mesh as without.
	q.Posts, q.Base.Feet = nil, false
	plain := build(t, q)
	if !slices.Equal(plain.Solid.V[:3*s.members[0].segments()], s.Solid.V[:3*s.members[0].segments()]) || plain.Mesh.Volume != s.Mesh.Volume || plain.Offset != s.Offset {
		t.Fatal("posts changed the curve")
	}
}

// The solver's own error has its own line in millimeters, apart from the
// path error: small on the hero, and past the horizon a warning that names
// when, never a refusal of its own.
func TestSolverErrorIsReported(t *testing.T) {
	if ci := check(build(t, sixTurns(4.5)), "solver"); ci.Status != StatusPass || ci.Required || !(ci.Value > 0 && ci.Value < 1e-3) {
		t.Fatalf("the hero: %+v", ci)
	}
	s := build(t, flightRequest(240, 2, lorenzSource(engine3.Vec3{X: 1, Y: 1, Z: 20}, 25, [2]float64{})))
	ci := check(s, "solver")
	if ci.Status != StatusWarn || ci.Required || ci.Value < 10 || check(s, "path").Status != StatusPass {
		t.Fatalf("to t = 25: %+v", ci)
	}
	at, over := math.NaN(), false
	fs, err := s.Settings.Sources[0].Flight.Flights(nil)
	if err == nil {
		at, over = fs[0].Parts(0.02 / s.Scale)
		if want := fs[0].Solver * s.Scale; math.Abs(ci.Value-want) > 1e-9*want {
			t.Fatalf("reported %g mm, not %g", ci.Value, want)
		}
	}
	if !over || at < 11 || at > 15 || !strings.Contains(ci.Detail, "past t = "+strconv.FormatFloat(at, 'g', 4, 64)) {
		t.Fatalf("parts at %g: %s", at, ci.Detail)
	}
	if ci := check(build(t, pathRequest(PolicyAuto, 60, 4, parametric("cos(t)", "sin(t)", "0", 0, 2*math.Pi))), "solver"); ci.Status != "missing" {
		t.Fatalf("a formula has a solver: %+v", ci)
	}
}

// The same flight followed further crosses its own turns: refused by the
// strands' check under both constructions, though the union's mesh is one
// closed solid with nothing wrong in itself.
func TestExtendedFlightFuses(t *testing.T) {
	q := sixTurns(7.25)
	for _, policy := range []string{PolicySweep, PolicyUnion} {
		s := build(t, withPolicy(q, policy))
		if s.Validated || check(s, "self").Status != StatusFail {
			t.Fatalf("%s: validated %v", policy, s.Validated)
		}
		if mesh := check(s, "mesh").Status; (policy == PolicyUnion) != (mesh == StatusPass) {
			t.Fatalf("%s: mesh %v", policy, mesh)
		}
		marked := false
		for _, m := range s.Markers {
			marked = marked || m.Kind == "self"
		}
		if !marked {
			t.Fatal("no marker where the strands meet")
		}
	}
}

// What can be done about it. Half a time unit past the hero, a thinner tube
// restores the clearance. By t = 7.25 nothing within the size and tube
// limits does: only an earlier stop, or another start.
func TestExtendedFlightRemedies(t *testing.T) {
	try := func(end, size, diameter float64) bool {
		q := sixTurns(end)
		q.Size, q.Diameter, q.Base.Sink = size, diameter, diameter/2
		return build(t, q).Validated
	}
	for _, c := range []struct {
		end, size, diameter float64
		want                bool
	}{
		{4.5, 180, 6, true},
		{5, 180, 6, false},
		{5, 180, 2.6, true},
		{5, 240, 6, false},
		{7.25, 180, 2, false},
		{7.25, 300, 2, false},
	} {
		if got := try(c.end, c.size, c.diameter); got != c.want {
			t.Fatalf("to t = %g at %g mm, %g mm tube: validated %v", c.end, c.size, c.diameter, got)
		}
	}
}

// A pass that leaves air, but less than the clearance: both constructions
// keep it open and both are refused.
func TestNearPassIsRefusedNotJoined(t *testing.T) {
	q := sixTurns(4.5)
	q.Diameter = 7.6
	for _, policy := range []string{PolicySweep, PolicyUnion} {
		s := build(t, withPolicy(q, policy))
		g := check(s, "self")
		if g.Status != StatusFail || g.Value <= 0 || check(s, "mesh").Status != StatusPass {
			t.Fatalf("%s: %+v", policy, g)
		}
	}
}

// A trajectory with a bend tighter than its tube, (t², t³, 0.3t): swept, it
// folds and is refused; the union fills the bend; automatic takes the union.
func TestTightTurnOfAField(t *testing.T) {
	src := fieldSource("2*t", "3*t*t", "0.3", engine3.Vec3{X: 1, Y: -1, Z: -0.3}, -1, 1)
	q := flightRequest(60, 4, src)
	if s := build(t, withPolicy(q, PolicySweep)); s.Validated || check(s, "bend").Status != StatusFail {
		t.Fatalf("the sweep followed a fold: %+v", check(s, "bend"))
	}
	for _, policy := range []string{PolicyUnion, PolicyAuto} {
		if s := build(t, withPolicy(q, policy)); !s.Validated || s.Grid == 0 {
			t.Fatalf("%s: %v", policy, failing(s))
		}
	}
}

// A run that leaves its escape sphere prints up to that moment, its end
// capped where it stopped; an interval past it is refused by its field.
func TestStoppedRunPrintsToItsStop(t *testing.T) {
	q := sixTurns(4.5)
	q.Sources[0].Flight.Field.Escape = 47
	_, err := BuildPathSolid(q, DefaultPathLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "sources.0.flight.end" || !strings.Contains(fe.Message, "escape radius") {
		t.Fatalf("past the stop: %v", err)
	}
	probe := *q.Sources[0].Flight
	probe.End = 0.1
	fs, err := probe.Flights(nil)
	if err != nil {
		t.Fatal(err)
	}
	q.Sources[0].Flight.End = fs[0].Stop.Time
	s := build(t, q)
	if !s.Validated {
		t.Fatal(failing(s))
	}
	m := s.members[0]
	want := v3(*fs[0].Stop.Point).mul(s.Scale).add(vec3(s.Offset))
	if d := m.p[len(m.p)-1].sub(want).norm(); d > 1e-9 {
		t.Fatalf("ends %g mm from the stop", d)
	}
}

// A long history that turns in step with the sampler's first probes is not
// mistaken for a straight line.
func TestLongHelixIsNotSampledAsALine(t *testing.T) {
	const turns = 256
	flight := engine3.FlightRequest{Field: engine3.FieldRequest{X: "-y", Y: "x", Z: "a", Seeds: []engine3.Vec3{{X: 1}}, Escape: 1e3, Max: 2 * math.Pi * turns, A: 0.01}}
	used := 0
	paths, _, err := worldPaths(PathSolidRequest{Sources: []PathSource{{Kind: "flight", Flight: &flight}}}, &used, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	m, err := paths[0].sample(0.001, 1, vec3{}, &used, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	if want := 2 * math.Pi * turns * math.Sqrt(1+0.01*0.01); math.Abs(m.length/want-1) > 2e-3 {
		t.Fatalf("a helix of %d turns came out %.0f long, not %.0f", turns, m.length, want)
	}
}

// A post must clear every strand but the one it holds, near where it holds
// it. A declared joint would not say so: it exempts the whole pair.
func TestPostThroughAnotherStrand(t *testing.T) {
	s := build(t, sixTurns(4.5))
	r, m := s.Radius, s.members[0]
	found := 0
	for at := 0.05; at < 4.5; at += 0.04 {
		_, ci, _, err := standPosts([]PathPost{{Member: "flight/1", T: at, Diameter: 2 * r}}, s.members, r, 1, 2)
		along, _ := m.place(at)
		u := along / m.length
		if err != nil {
			t.Fatal(err)
		}
		// Independently: the rod's axis against the source's own places.
		top := m.along(u * m.length)
		near := math.Inf(1)
		for v := 0.; v <= m.length; v += 0.5 {
			if math.Abs(v-u*m.length) < math.Pi*(r+0.5)+2 {
				continue
			}
			p := m.along(v)
			dz := math.Max(0, p[2]-top[2])
			near = math.Min(near, math.Hypot(math.Hypot(p[0]-top[0], p[1]-top[1]), dz)-2*r)
		}
		if near < 0.9 {
			found++
			if ci.Status != StatusFail {
				t.Fatalf("a post at %.2f passes %.2f mm from another strand: %+v", u, near, ci)
			}
		}
	}
	if found < 5 {
		t.Fatalf("only %d posts met another strand", found)
	}
}

// Freezing the flight's own centerline as a polyline makes the same solid
// within the path error, in a request a hundred times as long.
func TestFrozenFlightMatchesItsReplay(t *testing.T) {
	q := sixTurns(4.5)
	live := build(t, q)
	m := live.members[0]
	line := PathPolyline{ID: "flight/1", Error: m.err / live.Scale}
	for _, p := range m.p {
		w := p.sub(vec3(live.Offset)).mul(1 / live.Scale)
		line.Points = append(line.Points, w)
	}
	short, _ := json.Marshal(q.Sources)
	q.Sources = []PathSource{{Kind: "polyline", Polylines: []PathPolyline{line}}}
	long, _ := json.Marshal(q.Sources)
	frozen := build(t, q)
	if !frozen.Validated || frozen.Policy != live.Policy || frozen.Sides != live.Sides || len(frozen.Solid.V) != len(live.Solid.V) {
		t.Fatalf("frozen: %v, %d vertices, not %d", failing(frozen), len(frozen.Solid.V), len(live.Solid.V))
	}
	if a, b := check(live, "self").Value, check(frozen, "self").Value; math.Abs(a-b) > 1e-6 {
		t.Fatalf("gaps %g and %g", a, b)
	}
	if len(long) < 50*len(short) {
		t.Fatalf("%d bytes frozen, %d replayed", len(long), len(short))
	}
	t.Logf("%d points, %d bytes; replayed, %d bytes", len(line.Points), len(long), len(short))
}

// A long coil that keeps its clearance prints: 62 turns of a 2.4 mm tube are
// 760,000 triangles, past the ceiling the workshop once had.
func TestLongCoilPrints(t *testing.T) {
	const turns = 62
	q := flightRequest(240, 2.4, PathSource{Kind: "flight", Flight: &engine3.FlightRequest{
		Field: engine3.FieldRequest{X: "-y", Y: "x", Z: "a", Seeds: []engine3.Vec3{{X: 1}}, Escape: 1e3, Max: 2 * math.Pi * turns, A: 1 / math.Pi / turns}}})
	s := build(t, q)
	if bad := failing(s); len(bad) > 0 || s.Stats.Triangles < 500_000 {
		t.Fatal(s.Stats.Triangles, bad)
	}
	// Followed three times as closely, it is refused before the work.
	q.Tolerance = 0.006
	if _, err := BuildPathSolid(q, DefaultPathLimits); !errors.Is(err, ErrLimit) || !strings.Contains(err.Error(), "triangles") {
		t.Fatal(err)
	}
}

// An automatic grid step does not follow the triangle ceiling: raising it
// leaves every saved piece as it was.
func TestAutomaticGridIgnoresTheCeiling(t *testing.T) {
	var q PathSolidRequest
	for _, c := range PathCorpus() {
		if c.Name == "hopf-fibration" {
			q = c.Request
		}
	}
	q.Policy = PolicyUnion
	// The step alone is asked for: one pair test leaves the mesh unchecked.
	lim := DefaultPathLimits
	lim.Triangles, lim.PairTests = 4*lim.Triangles, 1
	s, err := BuildPathSolid(q, lim)
	// As coarse as a step may be, half the tube's radius: one that followed
	// this ceiling would be finer.
	if err != nil || s.Grid != q.Diameter/4 {
		t.Fatalf("%v: a step of %g mm, not %g", err, s.Grid, q.Diameter/4)
	}
}

// FLIGHT_LIMITS=<case> go test ./physical -run TestFlightLimits -v
//
// One long history at a time, under the shipped ceilings ("8", "64") or ten
// times them ("8x", "64x"): Lorenz by its stop time, and a one-strand coil
// ("coil", "coilx") that keeps its clearance and still passes the triangles.
func TestFlightLimits(t *testing.T) {
	name := os.Getenv("FLIGHT_LIMITS")
	if name == "" {
		t.Skip("set FLIGHT_LIMITS to one case")
	}
	lim := DefaultPathLimits
	base, lifted := strings.CutSuffix(name, "x")
	if lifted {
		lim.Samples, lim.Candidates, lim.Nodes, lim.Evaluations, lim.Triangles, lim.PairTests, lim.Package = 10*lim.Samples, 10*lim.Candidates, 10*lim.Nodes, 10*lim.Evaluations, 10*lim.Triangles, 10*lim.PairTests, 10*lim.Package
	}
	var q PathSolidRequest
	if base == "coil" {
		turns := 62.
		q = flightRequest(240, 2.4, PathSource{Kind: "flight", Flight: &engine3.FlightRequest{
			Field: engine3.FieldRequest{X: "-y", Y: "x", Z: "a", Seeds: []engine3.Vec3{{X: 1}}, Escape: 1e3, Max: 2 * math.Pi * turns, A: 1 / math.Pi / turns}}})
	} else {
		end, err := strconv.ParseFloat(base, 64)
		if err != nil {
			t.Fatal(err)
		}
		q = flightRequest(240, 2, lorenzSource(sixSeed, end, [2]float64{}))
	}
	started := time.Now()
	s, err := BuildPathSolid(q, lim)
	took := time.Since(started).Round(time.Millisecond)
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	if err != nil {
		fmt.Printf("%-6s refused after %v, %d MiB: %v\n", name, took, mem.Sys>>20, err)
		return
	}
	fmt.Printf("%-6s %v, %d MiB, %d triangles, %d pair tests, %.0f mm, fails %v, mesh %s\n", name, took, mem.Sys>>20, s.Stats.Triangles, s.Stats.PairTests, s.Members[0].Length, failing(s), check(s, "mesh").Detail)
}
