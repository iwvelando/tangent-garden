package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"

	"tangentgarden/engine3"
	"tangentgarden/engine4"
)

func parametric(x, y, z string, lo, hi float64) PathSource {
	return PathSource{Kind: "spatial", Spatial: &engine3.Request{Format: "parametric", Curve: engine3.Curve{X: x, Y: y, Z: z, Min: lo, Max: hi}}}
}

func trefoilSource() PathSource {
	return PathSource{Kind: "spatial", Spatial: &engine3.Request{Format: "torus", Radius: 2, Tube: 0.8, P: 2, Q: 3}}
}

func fibers(n int, alpha float64, angles [6]float64) PathSource {
	return PathSource{Kind: "weave", Weave: &engine4.Request{Object: "weave", Mode: "stereo", Count: 1, Curves: n, Samples: 64, Clip: 4, Angles: angles,
		Weave: &engine4.WeaveParameters{Family: "fibers", Alpha: alpha, AlphaFrom: alpha, AlphaTo: alpha}}}
}

func pathRequest(policy string, size, diameter float64, sources ...PathSource) PathSolidRequest {
	return PathSolidRequest{Version: 1, Sources: sources, Policy: policy, Size: size, Diameter: diameter, Clearance: 1, Tolerance: 0.02, Profile: DefaultProfiles()[0]}
}

func build(t *testing.T, q PathSolidRequest) *PathSolid {
	t.Helper()
	s, err := BuildPathSolid(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func check(s *PathSolid, id string) CheckItem {
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	return CheckItem{ID: id, Status: "missing"}
}

func failing(s *PathSolid) []string {
	var out []string
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			out = append(out, c.ID+": "+c.Detail)
		}
	}
	return out
}

// toMM maps a world point as the build placed it.
func toMM(s *PathSolid, x, y, z float64) vec3 {
	return vec3{x*s.Scale + s.Offset[0], y*s.Scale + s.Offset[1], z*s.Scale + s.Offset[2]}
}

// nearest is the distance from p to a dense polyline, by brute force over a
// bucket grid of the polyline's points: independent of the builder.
type dense struct {
	pts  []vec3
	cell float64
	grid map[[3]int64][]int
}

func newDense(pts []vec3, cell float64) *dense {
	d := &dense{pts: pts, cell: cell, grid: map[[3]int64][]int{}}
	for i, p := range pts {
		k := d.key(p)
		d.grid[k] = append(d.grid[k], i)
	}
	return d
}
func (d *dense) key(p vec3) [3]int64 {
	return [3]int64{int64(math.Floor(p[0] / d.cell)), int64(math.Floor(p[1] / d.cell)), int64(math.Floor(p[2] / d.cell))}
}
func (d *dense) distance(p vec3) float64 {
	k := d.key(p)
	best := math.Inf(1)
	for i := -1; i <= 1; i++ {
		for j := -1; j <= 1; j++ {
			for l := -1; l <= 1; l++ {
				for _, n := range d.grid[[3]int64{k[0] + int64(i), k[1] + int64(j), k[2] + int64(l)}] {
					best = math.Min(best, p.sub(d.pts[n]).norm())
				}
			}
		}
	}
	return best
}

// The torus around a circle: Pappus gives 2π²Rr², and every vertex lies r
// from the circle, in both constructions.
func TestPathCircleIsATorus(t *testing.T) {
	for _, policy := range []string{PolicyUnion, PolicySweep} {
		s := build(t, pathRequest(policy, 64, 4, parametric("cos(t)", "sin(t)", "0", 0, 2*math.Pi)))
		if !s.Validated || !s.Members[0].Closed {
			t.Fatalf("%s: validated %v closed %v, failing %v", policy, s.Validated, s.Members[0].Closed, failing(s))
		}
		R, r := 30.0, 2.0
		if math.Abs(s.Scale-30) > 1e-12 {
			t.Fatalf("%s: scale %v, want 30 (60 mm of centerline over a diameter of 2)", policy, s.Scale)
		}
		want := 2 * math.Pi * math.Pi * R * r * r
		// The union's grid and the sweep's inscribed polygons both lose a
		// little volume; neither may gain any beyond rounding. An inscribed
		// 24-gon keeps (24/2π)·sin(2π/24) = 98.9% of the section, and the
		// union at h = r/4 measured the same: a mean inward offset of about
		// 0.01 mm. 2% bounds both.
		if got := s.Mesh.Volume; got > want*(1+1e-9) || got < want*0.98 {
			t.Fatalf("%s: volume %v, want %v", policy, got, want)
		}
		if math.Abs(s.Mesh.Max[0]-s.Mesh.Min[0]-64) > 0.1 || math.Abs(s.Mesh.Max[2]-s.Mesh.Min[2]-4) > 0.1 || math.Abs(s.Mesh.Min[2]) > 1e-9 {
			t.Fatalf("%s: bounds %v %v", policy, s.Mesh.Min, s.Mesh.Max)
		}
		worst := 0.0
		for i := 0; i < len(s.Solid.V); i += 3 {
			x, y, z := s.Solid.V[i]-s.Offset[0], s.Solid.V[i+1]-s.Offset[1], s.Solid.V[i+2]-s.Offset[2]
			worst = math.Max(worst, math.Abs(math.Hypot(math.Hypot(x, y)-R, z)-r))
		}
		// Sweep vertices lie exactly r from samples on the circle; union
		// vertices within the grid's interpolation error.
		limit := 1e-9
		if policy == PolicyUnion {
			limit = s.Grid * s.Grid / r
		}
		if worst > limit {
			t.Fatalf("%s: a vertex lies %v from the tube's radius (limit %v)", policy, worst, limit)
		}
		if s.Components[0].Volume <= 0 || len(s.Components) != 1 {
			t.Fatalf("%s: components %+v", policy, s.Components)
		}
	}
}

// An open segment ends in hemispheres: the capsule's volume, and its caps
// reach exactly r beyond each end, checked separately from the body.
func TestPathSegmentIsACapsule(t *testing.T) {
	for _, policy := range []string{PolicyUnion, PolicySweep} {
		s := build(t, pathRequest(policy, 60, 4, parametric("t", "0", "0", 0, 1)))
		if !s.Validated || s.Members[0].Closed {
			t.Fatalf("%s: validated %v, failing %v", policy, s.Validated, failing(s))
		}
		L, r := 56.0, 2.0
		want := math.Pi*r*r*L + 4*math.Pi*r*r*r/3
		if got := s.Mesh.Volume; got > want*(1+1e-9) || got < want*0.98 {
			t.Fatalf("%s: volume %v, want %v", policy, got, want)
		}
		a := toMM(s, 0, 0, 0)
		b := toMM(s, 1, 0, 0)
		capped, worst := 0, 0.0
		for i := 0; i < len(s.Solid.V); i += 3 {
			p := vec3{s.Solid.V[i], s.Solid.V[i+1], s.Solid.V[i+2]}
			var d float64
			switch {
			case p[0] < a[0]:
				d, capped = p.sub(a).norm(), capped+1
			case p[0] > b[0]:
				d, capped = p.sub(b).norm(), capped+1
			default:
				d = math.Hypot(p[1]-a[1], p[2]-a[2])
			}
			worst = math.Max(worst, math.Abs(d-r))
		}
		if capped == 0 || worst > 0.05 {
			t.Fatalf("%s: %d cap vertices, worst radius error %v", policy, capped, worst)
		}
		if math.Abs(s.Mesh.Min[0]-(a[0]-r)) > 0.05 || math.Abs(s.Mesh.Max[0]-(b[0]+r)) > 0.05 {
			t.Fatalf("%s: caps end at %v and %v, want %v and %v", policy, s.Mesh.Min[0], s.Mesh.Max[0], a[0]-r, b[0]+r)
		}
	}
}

// A closed knot has no seam: every vertex, including those around the
// parameter's start, lies r from the knot itself, in both constructions,
// and the sweep's last ring is its first.
func TestPathTrefoilHasNoSeam(t *testing.T) {
	for _, policy := range []string{PolicyUnion, PolicySweep} {
		s := build(t, pathRequest(policy, 100, 5, trefoilSource()))
		if !s.Validated || !s.Members[0].Closed || len(s.Components) != 1 {
			t.Fatalf("%s: validated %v, failing %v", policy, s.Validated, failing(s))
		}
		var pts []vec3
		for i := range 40000 {
			tt := 2 * math.Pi * float64(i) / 40000
			h := 2 + 0.8*math.Cos(3*tt)
			pts = append(pts, toMM(s, h*math.Cos(2*tt), h*math.Sin(2*tt), 0.8*math.Sin(3*tt)))
		}
		d := newDense(pts, 3)
		r := 2.5
		worst, seam := 0.0, 0.0
		start := pts[0]
		for i := 0; i < len(s.Solid.V); i += 3 {
			p := vec3{s.Solid.V[i], s.Solid.V[i+1], s.Solid.V[i+2]}
			e := math.Abs(d.distance(p) - r)
			worst = math.Max(worst, e)
			if p.sub(start).norm() < 2*r {
				seam = math.Max(seam, e)
			}
		}
		// The centerline is within the 0.02 mm tolerance of the knot; the
		// dense reference within 0.0002 mm of it.
		limit := 0.02 + 1e-3
		if policy == PolicyUnion {
			limit += s.Grid * s.Grid / r
		}
		if worst > limit || seam == 0 {
			t.Fatalf("%s: worst %v near the seam %v (limit %v)", policy, worst, seam, limit)
		}
		// Weyl's tube formula: a tube whose radius is inside the reach has
		// volume πr²L.
		want := math.Pi * r * r * s.Members[0].Length
		if math.Abs(s.Mesh.Volume-want) > 0.01*want {
			t.Fatalf("%s: volume %v, Weyl %v", policy, s.Mesh.Volume, want)
		}
	}
}

// The swept frame carries no camera and no seam: the holonomy spread
// along a closed member returns the last frame to the first, and a changed
// reference normal turns every ring by one angle, leaving the tube's
// volume as it was.
func TestPathSweepFrame(t *testing.T) {
	s := build(t, pathRequest(PolicySweep, 100, 5, trefoilSource()))
	m := s.members[0]
	f := sweepFrames(m, vec3{0, 0, 1})
	g := sweepFrames(m, vec3{1, 0, 0})
	n := len(m.p)
	for i := range n {
		if math.Abs(f[i].dot(m.tan[i])) > 1e-12 || math.Abs(f[i].norm()-1) > 1e-12 {
			t.Fatalf("frame %d not a unit normal", i)
		}
	}
	// The frame after the last sample is the first one again.
	closing := carry(f[n-1], m.p[n-1], m.tan[n-1], m.p[0], m.tan[0])
	closing = turn(closing, m.tan[0], -m.holonomy*(m.length-m.s[n-1])/m.length)
	if closing.sub(f[0]).norm() > 1e-9 {
		t.Fatalf("the frame does not close: %v", closing.sub(f[0]).norm())
	}
	angle := func(i int) float64 {
		return math.Atan2(f[i].cross(g[i]).dot(m.tan[i]), f[i].dot(g[i]))
	}
	for i := range n {
		if d := math.Remainder(angle(i)-angle(0), 2*math.Pi); math.Abs(d) > 1e-9 {
			t.Fatalf("ring %d turned by %v, not the start's %v", i, angle(i), angle(0))
		}
	}
}

// Two Hopf fibers link once and print as two separate rings: the
// centerlines' linking number is ±1, the mesh has two components, each
// holding one fiber, and the measured gap between them is at least the
// clearance.
func TestPathLinkedFibersStaySeparate(t *testing.T) {
	for _, policy := range []string{PolicyUnion, PolicySweep} {
		s := build(t, pathRequest(policy, 80, 3, fibers(2, math.Pi/4, [6]float64{0, 0, 0.5, 0, 0, 0})))
		if !s.Validated || len(s.Members) != 2 || len(s.Components) != 2 {
			t.Fatalf("%s: validated %v, %d members, %d components, failing %v", policy, s.Validated, len(s.Members), len(s.Components), failing(s))
		}
		if lk := linking(s.members[0].p, s.members[1].p); math.Abs(math.Abs(lk)-1) > 1e-6 {
			t.Fatalf("%s: linking number %v", policy, lk)
		}
		if s.Members[0].Component == s.Members[1].Component || s.Members[0].Evidence != Exact {
			t.Fatalf("%s: members %+v", policy, s.Members)
		}
		gap := check(s, "gap")
		if gap.Status != StatusPass || gap.Evidence != Measured || gap.Value < 1 {
			t.Fatalf("%s: measured gap %+v", policy, gap)
		}
	}
}

// Linking number of two closed polygons, exact for polygons: the sum over
// segment pairs of their signed solid angle (Klenin and Langowski).
func linking(a, b []vec3) float64 {
	unit := func(v vec3) vec3 { n := v.norm(); return vec3{v[0] / n, v[1] / n, v[2] / n} }
	total := 0.0
	for i := range a {
		p1, p2 := a[i], a[(i+1)%len(a)]
		for j := range b {
			p3, p4 := b[j], b[(j+1)%len(b)]
			r13, r14, r23, r24 := p3.sub(p1), p4.sub(p1), p3.sub(p2), p4.sub(p2)
			n1, n2, n3, n4 := unit(r13.cross(r14)), unit(r14.cross(r24)), unit(r24.cross(r23)), unit(r23.cross(r13))
			clamp := func(x float64) float64 { return math.Asin(math.Max(-1, math.Min(1, x))) }
			omega := clamp(n1.dot(n2)) + clamp(n2.dot(n3)) + clamp(n3.dot(n4)) + clamp(n4.dot(n1))
			if p4.sub(p3).cross(p2.sub(p1)).dot(r13) < 0 {
				omega = -omega
			}
			total += omega
		}
	}
	return total / (4 * math.Pi)
}

// crossing is two straight members across each other, d mm apart at the
// crossing: scale 30, so a world offset of d/30.
func crossing(d float64, joined bool) PathSolidRequest {
	q := pathRequest(PolicyUnion, 64, 4, parametric("t", "0", "0", -1, 1), parametric("0", "t", "("+strings.TrimRight(strings.TrimRight(fmtFloat(d/30), "0"), ".")+")", -1, 1))
	if joined {
		q.Joints = [][2]int{{0, 1}}
	}
	return q
}

func fmtFloat(v float64) string { b, _ := json.Marshal(v); return string(b) }

// Boundary pairs either side of the clearance, and joints that meet with
// a neck or do not meet at all. Separate parts stay separate; joined ones
// become one piece; nothing is fused to make one file.
func TestPathClearanceAndJoints(t *testing.T) {
	nativeOnly(t)
	// Either side of the 1 mm clearance: 1.1 mm passes, 0.9 mm fails, and
	// the scan measures the gap it fails.
	clear := build(t, crossing(5.1, false))
	if !clear.Validated || len(clear.Components) != 2 || check(clear, "clearance").Status != StatusPass || check(clear, "clearance").Value < 1 {
		t.Fatalf("clear crossing: %+v %v", check(clear, "clearance"), failing(clear))
	}
	if v := check(build(t, crossing(4.9, false)), "clearance"); v.Status != StatusFail || math.Abs(v.Value-0.9) > 1e-6 {
		t.Fatalf("0.9 mm apart: %+v", v)
	}
	narrow := build(t, crossing(4.5, false)) // 0.5 mm of gap
	c := check(narrow, "clearance")
	if narrow.Validated || c.Status != StatusFail || !c.Required || len(narrow.Markers) == 0 || c.Hint == "" {
		t.Fatalf("narrow miss: validated %v, %+v, markers %v", narrow.Validated, c, narrow.Markers)
	}
	if m := narrow.Markers[0]; m.Kind != "clearance" || math.Abs(m.At[0]-toMM(narrow, 0, 0, 0)[0]) > 0.5 {
		t.Fatalf("marker %+v not at the crossing", m)
	}
	meet := build(t, crossing(2, true)) // axes 2 mm apart, radius 2
	if !meet.Validated || len(meet.Components) != 1 || check(meet, "joints").Status != StatusPass {
		t.Fatalf("joint: components %d, failing %v", len(meet.Components), failing(meet))
	}
	apart := build(t, crossing(6, true))
	if j := check(apart, "joints"); apart.Validated || j.Status != StatusFail || !strings.Contains(j.Detail, "do not meet") {
		t.Fatalf("a joint that does not meet: %+v", j)
	}
	// Just touching: the neck is far below the strut.
	touch := build(t, crossing(3.99, true))
	if j := check(touch, "joints"); touch.Validated || j.Status != StatusFail {
		t.Fatalf("a joint with no neck: %+v", j)
	}
	// The sweep cannot join, and says so before any work.
	q := crossing(2, true)
	q.Policy = PolicySweep
	var fe *FieldError
	if _, err := BuildPathSolid(q, DefaultPathLimits); !errors.As(err, &fe) || fe.Field != "policy" {
		t.Fatalf("sweep with a joint: %v", err)
	}
}

// Two rings side by side are an intended disconnected piece: validated as
// two components, reported as separate.
func TestPathDisconnectedRings(t *testing.T) {
	s := build(t, pathRequest(PolicyUnion, 100, 4, parametric("cos(t)-1.2", "sin(t)", "0", 0, 2*math.Pi), parametric("cos(t)+1.2", "sin(t)", "0", 0, 2*math.Pi)))
	if !s.Validated || len(s.Components) != 2 {
		t.Fatalf("validated %v, components %d, failing %v", s.Validated, len(s.Components), failing(s))
	}
	if p := check(s, "pieces"); p.Status != StatusWarn || !strings.Contains(p.Detail, "2 separate pieces") {
		t.Fatalf("pieces %+v", p)
	}
}

// A knot too thick for itself: its strands come within the clearance.
func TestPathSelfContact(t *testing.T) {
	s := build(t, pathRequest(PolicyUnion, 60, 14, trefoilSource()))
	c := check(s, "self")
	if s.Validated || c.Status != StatusFail || len(s.Markers) == 0 {
		t.Fatalf("self-contact: %+v", c)
	}
}

// A near cusp is tighter than the tube: the union fills the bend and says
// so; the sweep folds, which it refuses.
func TestPathTightBend(t *testing.T) {
	cusp := parametric("t*t", "t*t*t", "0.3*t", -1, 1)
	u := build(t, pathRequest(PolicyUnion, 60, 4, cusp))
	if b := check(u, "bend"); b.Required || b.Status != StatusWarn || !u.Validated {
		t.Fatalf("union bend %+v, failing %v", b, failing(u))
	}
	s := build(t, pathRequest(PolicySweep, 60, 4, cusp))
	if b := check(s, "bend"); !b.Required || b.Status != StatusFail || s.Validated {
		t.Fatalf("sweep bend %+v", b)
	}
	if u.Members[0].MinRadius >= 2 || u.Members[0].MinRadius <= 0 {
		t.Fatalf("min radius %v", u.Members[0].MinRadius)
	}
}

// A knot on a base: the disk is an exact circle (each chord within the
// path error), a part of its own with the tubes sunk into it, which the
// slicer unions. Every construction can stand on it, and the package keeps
// the two parts.
func TestPathBase(t *testing.T) {
	nativeOnly(t)
	for _, policy := range []string{PolicyUnion, PolicySweep, PolicyAuto} {
		q := pathRequest(policy, 100, 5, trefoilSource())
		q.Base = &PathBase{Thickness: 3, Sink: 1.25, Margin: 4}
		s := build(t, q)
		if !s.Validated || !s.Members[0].Base || check(s, "base").Status != StatusPass {
			t.Fatalf("%s: validated %v, failing %v", policy, s.Validated, failing(s))
		}
		plate := -1
		for k, c := range s.Components {
			if c.Base {
				plate = k
			}
		}
		if plate < 0 || len(s.Components) != 2 || len(s.Components[plate].Members) != 0 {
			t.Fatalf("%s: components %+v", policy, s.Components)
		}
		// Every base vertex off the axis lies on the circle, and the chords
		// keep within the path error of it.
		R, sides := s.BaseRadius, 0
		lo := 1e300
		for k := 0; k < len(s.Parts); k++ {
			if int(s.Parts[k]) != plate {
				continue
			}
			for j := range 3 {
				v := 3 * s.Solid.T[3*k+j]
				x, y, z := s.Solid.V[v], s.Solid.V[v+1], s.Solid.V[v+2]
				lo = math.Min(lo, z)
				if r := math.Hypot(x, y); r > 1e-9 && math.Abs(r-R) > 1e-9*R {
					t.Fatalf("%s: a base vertex %v from the circle", policy, r-R)
				}
			}
			sides++
		}
		n := sides / 4 // fans top and bottom, two wall triangles per side
		if lo != 0 || n < 360 || R*(1-math.Cos(math.Pi/float64(n))) > q.Tolerance/4 {
			t.Fatalf("%s: base bottom %v, %d sides", policy, lo, n)
		}
		m, info, err := Read3MF(s.Package)
		if err != nil || info.Parts != 2 || len(m.T) != len(s.Solid.T) {
			t.Fatalf("%s: readback %v, %d parts", policy, err, info.Parts)
		}
	}
}

// Automatic construction sweeps a lone tube and builds the union only for
// curves that are joined or bend tighter than the tube.
func TestPathAutomatic(t *testing.T) {
	knot := build(t, pathRequest(PolicyAuto, 100, 5, trefoilSource()))
	swept := build(t, pathRequest(PolicySweep, 100, 5, trefoilSource()))
	if !knot.Validated || knot.Stats.Triangles != swept.Stats.Triangles || knot.Sides == 0 || knot.Grid != 0 {
		t.Fatalf("a lone knot: %d triangles, sides %d, grid %v", knot.Stats.Triangles, knot.Sides, knot.Grid)
	}
	meet := crossing(2, true)
	meet.Policy = PolicyAuto
	if s := build(t, meet); !s.Validated || s.Grid == 0 || len(s.Components) != 1 {
		t.Fatalf("a joint: grid %v, failing %v", s.Grid, failing(s))
	}
	cusp := build(t, pathRequest(PolicyAuto, 60, 4, parametric("t*t", "t*t*t", "0.3*t", -1, 1)))
	if !cusp.Validated || cusp.Grid == 0 || check(cusp, "bend").Status != StatusWarn {
		t.Fatalf("a tight bend: grid %v, %+v", cusp.Grid, check(cusp, "bend"))
	}
	// Rings that stay apart are swept, each its own piece.
	rings := build(t, pathRequest(PolicyAuto, 80, 3, fibers(2, math.Pi/4, [6]float64{0, 0, 0.5, 0, 0, 0})))
	if !rings.Validated || rings.Grid != 0 || len(rings.Components) != 2 {
		t.Fatalf("linked rings: grid %v, failing %v", rings.Grid, failing(rings))
	}
}

// The preview offers mathematical art; plain shapes are fixtures only.
func TestPathCorpusSplitsArtFromFixtures(t *testing.T) {
	art := map[string]bool{}
	for _, c := range PathCorpus() {
		if !c.Fixture {
			art[c.Name] = true
		}
	}
	for _, name := range []string{"trefoil", "cinquefoil", "hopf-pair", "hopf-bouquet", "hopf-fibration"} {
		if !art[name] {
			t.Fatalf("%s is not offered", name)
		}
	}
	for _, name := range []string{"segment", "circle", "meeting", "narrow-miss", "unlinked-rings", "trefoil-base", "near-cusp", "thick-trefoil"} {
		if art[name] {
			t.Fatalf("%s is a fixture, not art", name)
		}
	}
}

func TestPathRefusals(t *testing.T) {
	nativeOnly(t)
	ok := pathRequest(PolicyUnion, 60, 4, parametric("t", "0", "0", 0, 1))
	for _, c := range []struct {
		edit  func(*PathSolidRequest)
		field string
	}{
		{func(q *PathSolidRequest) { q.Sources = nil }, "sources"},
		{func(q *PathSolidRequest) { q.Sources[0].Kind = "mesh" }, "sources.0.kind"},
		{func(q *PathSolidRequest) { q.Sources[0].Spatial.Curve.Y = "t+" }, "sources.0.spatial.curve.y"},
		{func(q *PathSolidRequest) { *q = pathRequest(PolicyUnion, 60, 4, fibers(0, 0.5, [6]float64{})) }, "sources.0.weave.curves"},
		{func(q *PathSolidRequest) { q.Policy = "glue" }, "policy"},
		{func(q *PathSolidRequest) { q.Size = 5 }, "size"},
		{func(q *PathSolidRequest) { q.Diameter = 0 }, "diameter"},
		{func(q *PathSolidRequest) { q.Diameter = 40 }, "diameter"},
		{func(q *PathSolidRequest) { q.Clearance = 0 }, "clearance"},
		{func(q *PathSolidRequest) { q.Tolerance = 2 }, "tolerance"},
		{func(q *PathSolidRequest) { q.Grid = 5 }, "grid"},
		{func(q *PathSolidRequest) { q.Joints = [][2]int{{0, 3}} }, "joints.0"},
		{func(q *PathSolidRequest) { q.Base = &PathBase{Thickness: 0, Sink: 1} }, "base.thickness"},
		{func(q *PathSolidRequest) { q.Profile.Nozzle = -1 }, "profile.nozzle"},
	} {
		q := ok
		q.Sources = append([]PathSource(nil), ok.Sources...)
		sp := *ok.Sources[0].Spatial
		q.Sources[0].Spatial = &sp
		c.edit(&q)
		_, err := BuildPathSolid(q, DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Fatalf("want %s, got %v", c.field, err)
		}
	}
	// The collapsed core at α = π/2 passes through the pole: with every
	// fiber outside the window, nothing is left to print.
	var fe *FieldError
	if _, err := BuildPathSolid(pathRequest(PolicyUnion, 60, 4, fibers(4, math.Pi/2, [6]float64{})), DefaultPathLimits); !errors.As(err, &fe) || fe.Field != "sources" {
		t.Fatalf("nothing to print: %v", err)
	}
	// Clipped fibers are reported and left out; the complete ones print.
	s := build(t, pathRequest(PolicyUnion, 120, 3, fibers(8, math.Pi/4, [6]float64{0, 0, 0, 1.2, 0, 0})))
	if len(s.Excluded) == 0 || len(s.Members)+len(s.Excluded) != 8 {
		t.Fatalf("%d members, excluded %v", len(s.Members), s.Excluded)
	}
}

// Ceilings stop the work they bound before it is done.
func TestPathLimits(t *testing.T) {
	q := pathRequest(PolicyUnion, 100, 5, trefoilSource())
	for name, lim := range map[string]PathLimits{
		"samples":    {Members: 64, Samples: 50, Candidates: 1 << 30, Nodes: 1 << 30, Evaluations: 1 << 30, Triangles: 1 << 30, PairTests: 1 << 30, Package: 1 << 30},
		"candidates": {Members: 64, Samples: 1 << 30, Candidates: 100, Nodes: 1 << 30, Evaluations: 1 << 30, Triangles: 1 << 30, PairTests: 1 << 30, Package: 1 << 30},
		"nodes":      {Members: 64, Samples: 1 << 30, Candidates: 1 << 30, Nodes: 10_000, Evaluations: 1 << 30, Triangles: 1 << 30, PairTests: 1 << 30, Package: 1 << 30},
		"triangles":  {Members: 64, Samples: 1 << 30, Candidates: 1 << 30, Nodes: 1 << 30, Evaluations: 1 << 30, Triangles: 1000, PairTests: 1 << 30, Package: 1 << 30},
		"members":    {Members: 0, Samples: 1 << 30, Candidates: 1 << 30, Nodes: 1 << 30, Evaluations: 1 << 30, Triangles: 1 << 30, PairTests: 1 << 30, Package: 1 << 30},
	} {
		if _, err := BuildPathSolid(q, lim); !errors.Is(err, ErrLimit) {
			t.Fatalf("%s: want a ceiling, got %v", name, err)
		}
	}
	// A pair-test ceiling leaves validation unresolved, never valid.
	lim := DefaultPathLimits
	lim.PairTests = 1000
	s, err := BuildPathSolid(q, lim)
	if err != nil || s.Validated {
		t.Fatalf("unresolved: %v %v", err, s.Validated)
	}
}

// The package reopens with the same mesh and pieces, and its settings
// rebuild the same bytes.
func TestPathPackageReadsBack(t *testing.T) {
	nativeOnly(t)
	s := build(t, pathRequest(PolicyUnion, 80, 3, fibers(2, math.Pi/4, [6]float64{0, 0, 0.5, 0, 0, 0})))
	m, info, err := Read3MF(s.Package)
	if err != nil || info.Unit != "millimeter" {
		t.Fatal(err, info.Unit)
	}
	if len(m.V) != len(s.Solid.V) || len(m.T) != len(s.Solid.T) {
		t.Fatalf("read %d/%d, wrote %d/%d", len(m.V), len(m.T), len(s.Solid.V), len(s.Solid.T))
	}
	if r := Check(m, Limits{PairTests: DefaultPathLimits.PairTests, Triangles: DefaultPathLimits.Triangles}); !r.Valid() || r.Components != 2 {
		t.Fatalf("readback %+v", r)
	}
	q, err := ParsePathSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	again := build(t, q)
	if !bytes.Equal(again.Package, s.Package) {
		t.Fatal("the settings do not reproduce the package")
	}
}

// Every corpus case builds with its recorded outcome, and its report is
// JSON the bridge can send: no infinite or NaN value anywhere.
func TestPathCorpus(t *testing.T) {
	for _, c := range PathCorpus() {
		s, err := BuildPathSolid(c.Request, DefaultPathLimits)
		if err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if _, err := json.Marshal(s); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if s.Validated != c.Validated {
			t.Fatalf("%s: validated %v, recorded %v; failing %v", c.Name, s.Validated, c.Validated, failing(s))
		}
	}
}
