package physical

import (
	"errors"
	"math"
	"strings"
	"testing"

	"tangentgarden/engine3"
)

// The study's units: a circle or trefoil of a few units across, with a
// half-width w, printed at a size in millimeters.
func circleRibbon(twist, w float64) *engine3.Request {
	return &engine3.Request{Format: "harmonic", Construction: "framed", Samples: 480, Lines: 12,
		Harmonic: engine3.HarmonicCurve{Terms: []engine3.HarmonicTerm{{Frequency: 1, Cosine: engine3.Vec3{X: 1}, Sine: engine3.Vec3{Y: 1}}}, Max: 2 * math.Pi},
		Frame:    engine3.FrameRequest{Kind: "rotation-minimizing", Reference: engine3.Vec3{X: 1}, Twist: twist, Width: w, Closure: "distribute"}}
}

func trefoilRibbon(twist, w float64, closure string) *engine3.Request {
	return &engine3.Request{Format: "torus", Construction: "framed", P: 2, Q: 3, Radius: 2, Tube: 0.8, Samples: 720, Lines: 12,
		Frame: engine3.FrameRequest{Kind: "rotation-minimizing", Reference: engine3.Vec3{Z: 1}, Twist: twist, Width: w, Closure: closure}}
}

func ribbonRequest(src *engine3.Request, size, thickness float64, edge string) SurfaceSolidRequest {
	return SurfaceSolidRequest{Version: SurfaceSettingsVersion, Source: SurfaceSource{Kind: "ribbon", Ribbon: src}, Treatment: TreatmentShell,
		Side: SideSymmetric, Thickness: thickness, Size: size, Tolerance: 0.05, Ribbon: &RibbonSettings{Edge: edge}, Profile: DefaultProfiles()[0]}
}

func buildRibbon(t *testing.T, q SurfaceSolidRequest) *SurfaceSolid {
	t.Helper()
	s, err := BuildSurfaceSolid(q, DefaultSurfaceLimits)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// boundaryCircuits counts the boundary loops of an nu × nv strip of quads
// whose last column is its first, straight or turned over, knowing nothing
// of the solid.
func boundaryCircuits(nu, nv int, turned bool) (loops, euler int) {
	id := func(i, j int) int {
		if i == nu {
			if i = 0; turned {
				j = nv - j
			}
		}
		return i*(nv+1) + j
	}
	count := map[[2]int]int{}
	for i := range nu {
		for j := range nv {
			c := []int{id(i, j), id(i+1, j), id(i+1, j+1), id(i, j+1)}
			for k := range c {
				a, b := c[k], c[(k+1)%4]
				count[[2]int{min(a, b), max(a, b)}]++
			}
		}
	}
	next := map[int][]int{}
	for e, n := range count {
		if n == 1 {
			next[e[0]], next[e[1]] = append(next[e[0]], e[1]), append(next[e[1]], e[0])
		}
	}
	seen := map[int]bool{}
	for v := range next {
		if seen[v] {
			continue
		}
		loops++
		stack := []int{v}
		for len(stack) > 0 {
			u := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if !seen[u] {
				seen[u] = true
				stack = append(stack, next[u]...)
			}
		}
	}
	return loops, nu*(nv+1) - len(count) + nu*nv
}

func TestRibbonSeamsJoinAtWholeAndHalfTurns(t *testing.T) {
	alpha := buildRibbon(t, ribbonRequest(trefoilRibbon(0, 0.3, "distribute"), 120, 3, EdgeSquare)).Ribbon.Holonomy
	for _, c := range []struct {
		name   string
		src    *engine3.Request
		size   float64
		turned bool
	}{
		{"flat circle", circleRibbon(0, 0.25), 90, false},
		{"half twist", circleRibbon(0.5, 0.25), 90, true},
		{"half twist the other way", circleRibbon(-0.5, 0.25), 90, true},
		{"full twist", circleRibbon(1, 0.25), 90, false},
		{"three half twists", circleRibbon(1.5, 0.25), 90, true},
		{"trefoil", trefoilRibbon(0, 0.3, "distribute"), 120, false},
		{"trefoil, half twist", trefoilRibbon(0.5, 0.3, "distribute"), 120, true},
		{"trefoil turned by hand to close", trefoilRibbon(-alpha/(2*math.Pi), 0.3, "seam"), 120, false},
	} {
		for _, edge := range []string{EdgeSquare, EdgeRound} {
			s := buildRibbon(t, ribbonRequest(c.src, c.size, 3, edge))
			r := s.Ribbon
			if !s.Validated {
				t.Errorf("%s, %s edge: not validated: %+v", c.name, edge, s.Checks)
				continue
			}
			loops, euler := boundaryCircuits(r.Stations, r.Across, c.turned)
			if !r.Closed || r.Turned != c.turned || r.Circuits != loops || loops != map[bool]int{true: 1, false: 2}[c.turned] || euler != 0 {
				t.Errorf("%s, %s edge: turned %v, %d circuits on the solid, %d on the mid-surface (χ = %d)", c.name, edge, r.Turned, r.Circuits, loops, euler)
			}
			if r.Mismatch > 1e-6 {
				t.Errorf("%s: the ends miss by %g mm", c.name, r.Mismatch)
			}
			// A solid ring of any section bounds a torus: V − E + F = 0.
			if v, f := len(s.Solid.V)/3, len(s.Solid.T)/3; v-f/2 != 0 || s.Mesh.Components != 1 {
				t.Errorf("%s, %s edge: the surface has χ = %d in %d pieces", c.name, edge, v-f/2, s.Mesh.Components)
			}
			if rel := s.Volume.Mesh/s.Volume.Expected - 1; math.Abs(rel) > 0.004 {
				t.Errorf("%s, %s edge: volume %g against %g", c.name, edge, s.Volume.Mesh, s.Volume.Expected)
			}
			if s.Wall.Min < 3-2*s.Source.ChordError-1e-9 || s.Wall.Min > 3+1e-6 {
				t.Errorf("%s, %s edge: the thinnest wall is %g", c.name, edge, s.Wall.Min)
			}
		}
	}
}

// Every vertex of the half-twisted circle, against its closed form: the
// broad faces 1.5 mm from the sheet along its normal, and the square edge on
// the normal segments at |u| = w.
func TestHalfTwistedCircleIsTheStatedBand(t *testing.T) {
	const w, h = 0.25, 3.0
	s := buildRibbon(t, ribbonRequest(circleRibbon(0.5, w), 90, h, EdgeSquare))
	k := s.Scale
	worst := 0.0
	for i := 0; i < len(s.Solid.V); i += 3 {
		p := vec3{s.Solid.V[i], s.Solid.V[i+1], s.Solid.V[i+2]}.sub(vec3(s.Offset)).mul(1 / k)
		phi := math.Atan2(p[1], p[0])
		rho := math.Hypot(p[0], p[1])
		// The place (t, u) whose normal passes through p, by Newton from
		// the section's own coordinates. The sheet covers each azimuth
		// once.
		tt := phi
		if tt < 0 {
			tt += 2 * math.Pi
		}
		best := math.Inf(1)
		for _, start := range []float64{tt, tt - 0.02, tt + 0.02} {
			a := start
			u := (rho-1)*math.Cos(a/2) - p[2]*math.Sin(a/2)
			at := func(a, u float64) (x, xa, xu vec3) {
				s2, c2 := math.Sincos(a / 2)
				sn, cs := math.Sincos(a)
				q := 1 + u*c2
				return vec3{q * cs, q * sn, -u * s2}, vec3{-q*sn - u*s2*cs/2, q*cs - u*s2*sn/2, -u * c2 / 2}, vec3{c2 * cs, c2 * sn, -s2}
			}
			for range 50 {
				x, xa, xu := at(a, u)
				d := p.sub(x)
				// Gauss–Newton: the residual's tangential part to zero.
				e, f, g := xa.dot(xa), xa.dot(xu), xu.dot(xu)
				ra, ru := d.dot(xa), d.dot(xu)
				det := e*g - f*f
				a += (g*ra - f*ru) / det
				u += (e*ru - f*ra) / det
			}
			x, _, _ := at(a, u)
			dist := p.sub(x).norm() * k
			if math.Abs(u) <= w+1e-7 {
				best = math.Min(best, math.Abs(dist-h/2))
			}
		}
		worst = math.Max(worst, best)
	}
	if worst > 1e-5 {
		t.Fatalf("a vertex lies %g mm from the band's faces", worst)
	}
}

// What the ends may be joined by. Each gluing is tried on the same strip:
// only turning both directions over joins a half twist.
func TestWrongGluingsAreCaught(t *testing.T) {
	q := ribbonRequest(circleRibbon(0.5, 0.25), 90, 3, EdgeSquare)
	s := buildRibbon(t, q)
	rings := s.rings
	m, a := s.Ribbon.Across, 1
	for _, c := range []struct {
		name  string
		glue  func(k, K int) int
		valid bool
	}{
		{"both turned over", func(k, K int) int { return (k + K/2) % K }, true},
		{"joined as they come", func(k, K int) int { return k }, false},
		{"only the width reversed", func(k, K int) int { return ((m-k)%K + K) % K }, false},
		{"only the thickness reversed", func(k, K int) int { return (2*m + a - k + K) % K }, false},
	} {
		mesh, _, _ := ribbonMesh(rings, m, a, nil, c.glue)
		r := Check(mesh, Limits{PairTests: 1 << 24, Triangles: 1 << 20})
		t.Logf("%s: closed %v, oriented %v, nonmanifold %d, crossings %d, touching %d, volume %.0f", c.name, r.Closed, r.Oriented, r.Nonmanifold, r.SelfIntersections, r.Touching, r.Volume)
		if r.Valid() != c.valid {
			t.Errorf("%s: valid %v", c.name, r.Valid())
		}
	}
}

// A seam that fails to meet is named at its place, with the twists that
// would close it, whatever the other checks say of a joint forced there.
func TestBadSeamIsNamedNotJoined(t *testing.T) {
	q := ribbonRequest(trefoilRibbon(0, 0.3, "seam"), 120, 3, EdgeSquare)
	s := buildRibbon(t, q)
	c := checkOf(t, s.Checks, "seam")
	if s.Validated || c.Status != StatusFail || s.Ribbon.Closed || s.Ribbon.Circuits != 1 || len(s.Markers) == 0 || s.Markers[0].Kind != "seam" {
		t.Fatalf("%+v %+v", c, s.Markers)
	}
	// The marker stands at the curve's own start, in the solid's place.
	at := vec3{2.8, 0, 0}.mul(s.Scale).add(vec3(s.Offset))
	if d := vec3(s.Markers[0].At).sub(at).norm(); d > 1e-6 {
		t.Errorf("the marker is %g mm from the seam", d)
	}
	for k, twist := range s.Ribbon.Closes {
		r := buildRibbon(t, ribbonRequest(trefoilRibbon(twist, 0.3, "seam"), 120, 3, EdgeSquare))
		if !r.Validated {
			t.Errorf("the twist offered, %g, does not close: %+v", twist, checkOf(t, r.Checks, "seam"))
		}
		if k > 0 && r.Ribbon.Turned == (buildRibbon(t, ribbonRequest(trefoilRibbon(s.Ribbon.Closes[0], 0.3, "seam"), 120, 3, EdgeSquare)).Ribbon.Turned) {
			t.Error("the two twists offered should close one way each")
		}
	}
	q.Ribbon.Glue = GlueForced
	forced := buildRibbon(t, q)
	if m := checkOf(t, forced.Checks, "mesh"); m.Status != StatusPass {
		t.Logf("the forced joint fails the mesh check too: %s", m.Detail)
	}
	if forced.Validated || checkOf(t, forced.Checks, "seam").Status != StatusFail {
		t.Error("a forced joint must still fail its seam")
	}
}

func TestOpenStripSealsItsEnds(t *testing.T) {
	arc := circleRibbon(0.5, 0.25)
	arc.Harmonic.Max = 5
	gap := ribbonRequest(trefoilRibbon(0, 0.3, "seam"), 120, 3, EdgeSquare)
	gap.Ribbon.Gap = 4
	for name, q := range map[string]SurfaceSolidRequest{"an arc": ribbonRequest(arc, 90, 3, EdgeSquare), "an arc, round": ribbonRequest(arc, 90, 3, EdgeRound), "a bad seam cut open": gap} {
		s := buildRibbon(t, q)
		v, f := len(s.Solid.V)/3, len(s.Solid.T)/3
		if !s.Validated || s.Ribbon.Closed || s.Ribbon.Circuits != 1 || v-f/2 != 2 {
			t.Errorf("%s: validated %v, %+v, χ = %d, %+v", name, s.Validated, s.Ribbon, v-f/2, s.Checks)
		}
		if rel := s.Volume.Mesh/s.Volume.Expected - 1; math.Abs(rel) > 0.004 {
			t.Errorf("%s: volume off by %g", name, rel)
		}
	}
	// The gap is the distance between the ends along the curve.
	s := buildRibbon(t, gap)
	a, b := s.rings[0], s.rings[len(s.rings)-1]
	mid := func(r []vec3) vec3 {
		var c vec3
		for _, p := range r {
			c = c.add(p)
		}
		return c.mul(1 / float64(len(r)))
	}
	if d := mid(a).sub(mid(b)).norm() * 1; math.Abs(d-4) > 0.05 {
		t.Errorf("the ends stand %g mm apart, not 4", d)
	}
}

// An expression circle returns without the notebook saying so. Its ends must
// be joined, not pressed together.
func TestFormulaLoopIsJoined(t *testing.T) {
	q := circleRibbon(0.5, 0.25)
	q.Format, q.Curve = "parametric", engine3.Curve{X: "cos(t)", Y: "sin(t)", Z: "0", Max: 2 * math.Pi}
	if s := buildRibbon(t, ribbonRequest(q, 90, 3, EdgeSquare)); !s.Validated || !s.Ribbon.Turned || s.Ribbon.Circuits != 1 {
		t.Fatalf("%+v %+v", s.Ribbon, s.Checks)
	}
}

// The sense of a twist, by linking numbers: of the curve with the edge, and
// against path_test.go's own linking number of the finished solid's corners.
func TestRibbonMirrorsWithItsTwist(t *testing.T) {
	for _, c := range []struct {
		src  *engine3.Request
		want float64
	}{
		{circleRibbon(0, 0.25), 0}, {circleRibbon(0.5, 0.25), 1}, {circleRibbon(-0.5, 0.25), -1}, {circleRibbon(1, 0.25), 1}, {circleRibbon(-1.5, 0.25), -3},
		// This trefoil is left-handed, its writhe −3.337.
		{trefoilRibbon(0, 0.3, "distribute"), -3}, {trefoilRibbon(0.5, 0.3, "distribute"), -5}, {trefoilRibbon(2, 0.3, "distribute"), -1},
	} {
		s := buildRibbon(t, ribbonRequest(c.src, 120, 3, EdgeSquare))
		if s.Ribbon.Linking != c.want {
			t.Errorf("twist %g: the edge links the curve %g times, not %g", c.src.Frame.Twist, s.Ribbon.Linking, c.want)
		}
		// Corner 0 of the sections is a crease of the solid: followed
		// through the seam until it returns, it winds about the sections'
		// middles as the edge does.
		K := len(s.rings[0])
		n := len(s.rings) - 1
		var crease, middle []vec3
		for _, k := range []int{0, K / 2} {
			if k > 0 && !s.Ribbon.Turned {
				break
			}
			for i := 0; i < n; i += 3 {
				crease = append(crease, s.rings[i][k])
			}
		}
		for i := 0; i < n; i += 3 {
			var m vec3
			for _, p := range s.rings[i] {
				m = m.add(p)
			}
			middle = append(middle, m.mul(1/float64(K)))
		}
		if l := linking(middle, crease); math.Abs(l-c.want) > 1e-6 {
			t.Errorf("twist %g: the solid's crease links its middle %g times, not %g", c.src.Frame.Twist, l, c.want)
		}
	}
}

func TestFoldsAndOverlapsAreNamed(t *testing.T) {
	// The tube's bend at the trefoil's inner lobes is tighter than this
	// ribbon is wide, and its strands are nearer than twice its width.
	wide := buildRibbon(t, ribbonRequest(trefoilRibbon(0, 0.85, "distribute"), 120, 3, EdgeSquare))
	if wide.Validated || len(wide.Markers) == 0 {
		t.Errorf("a ribbon through itself passed: %+v", wide.Checks)
	}
	for _, m := range wide.Markers {
		if m.Kind == "seam" {
			t.Errorf("an overlap blamed on the seam: %+v", m)
		}
	}
	// Twist alone folds the wall: turning once in 2πR/N, the sheet bends to
	// R/N at its middle, and here that is less than half the thickness.
	spun := buildRibbon(t, ribbonRequest(circleRibbon(28, 0.25), 100, 3, EdgeSquare))
	if c := checkOf(t, spun.Checks, "offset"); spun.Validated || c.Status != StatusFail || math.Abs(c.Value-spun.Scale/28) > 0.05 {
		t.Errorf("a wall folded by its twist: %+v, want a bend of %g", c, spun.Scale/28)
	}
	// A bend's inner side: an ellipse's end, its curvature radius b²/a less
	// than the half-width, the band flat in its plane.
	tight := circleRibbon(0, 0.3)
	tight.Harmonic.Terms[0].Sine.Y = 0.5
	s := buildRibbon(t, ribbonRequest(tight, 90, 3, EdgeSquare))
	if c := checkOf(t, s.Checks, "bend"); s.Validated || c.Status != StatusFail || math.Abs(c.Value-0.25*s.Scale) > 0.05 {
		t.Errorf("a flat band past its bend: %+v", c)
	}
	found := false
	for _, m := range s.Markers {
		d := math.Abs(math.Abs(m.At[0]-s.Offset[0]) - s.Scale)
		found = found || m.Kind == "bend" && d < 0.5
	}
	if !found {
		t.Errorf("no marker at the ellipse's ends: %+v", s.Markers)
	}
}

func TestRibbonRefusals(t *testing.T) {
	for _, c := range []struct {
		field, says string
		change      func(*SurfaceSolidRequest)
	}{
		{"side", "both sides", func(q *SurfaceSolidRequest) { q.Side = SideOutward }},
		{"treatment", "encloses", func(q *SurfaceSolidRequest) { q.Treatment = TreatmentSolid }},
		{"ribbon.edge", "square or round", func(q *SurfaceSolidRequest) { q.Ribbon.Edge = "sharp" }},
		{"ribbon.gap", "gap", func(q *SurfaceSolidRequest) { q.Ribbon.Gap = 400 }},
		{"source.ribbon", "ribbon", func(q *SurfaceSolidRequest) { q.Source.Ribbon = nil }},
		{"source.ribbon.frame.width", "width", func(q *SurfaceSolidRequest) { q.Source.Ribbon.Frame.Width = 0 }},
	} {
		q := ribbonRequest(circleRibbon(0.5, 0.25), 90, 3, EdgeSquare)
		c.change(&q)
		_, err := BuildSurfaceSolid(q, DefaultSurfaceLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("%s: %v", c.field, err)
		}
	}
}

// The narrow edge is a surface too: its triangles keep the tolerance, and a
// mirrored twist gives the mirrored solid.
func TestRibbonEdgeKeepsTheTolerance(t *testing.T) {
	a := buildRibbon(t, ribbonRequest(circleRibbon(0.5, 0.25), 100, 3, EdgeSquare))
	b := buildRibbon(t, ribbonRequest(circleRibbon(-0.5, 0.25), 100, 3, EdgeSquare))
	if d := math.Abs(a.Mesh.Volume - b.Mesh.Volume); d > 1e-6 {
		t.Errorf("mirrored bands differ by %g mm³", d)
	}
	q := ribbonRequest(circleRibbon(12, 0.1), 100, 3, EdgeSquare)
	s := buildRibbon(t, q)
	rb, err := engine3.RibbonEvaluator(*q.Source.Ribbon)
	if err != nil {
		t.Fatal(err)
	}
	// Each edge triangle's longest side is the diagonal of a cell whose
	// middle is the sheet's own edge halfway between two stations.
	n, worst := s.Ribbon.Stations, 0.0
	for tr, place := range s.edgeOf {
		if place == 0 {
			continue
		}
		i, u := int(place-1)%n, -0.1
		if int(place) > n {
			u = 0.1
		}
		x, _, _, _, _, _ := rb.At(2*math.Pi*(float64(i)+0.5)/float64(n), u)
		want := ev(x).mul(s.Scale).add(vec3(s.Offset))
		long, mid := 0.0, vec3{}
		for k := range 3 {
			p, r := s.Solid.vertex(s.Solid.T[3*tr+k]), s.Solid.vertex(s.Solid.T[3*tr+(k+1)%3])
			if d := p.sub(r).norm(); d > long {
				long, mid = d, p.add(r).mul(0.5)
			}
		}
		worst = math.Max(worst, mid.sub(want).norm())
	}
	if worst > q.Tolerance || worst > s.Source.ChordError+1e-9 {
		t.Errorf("the edge strays %g mm; the report says %g, the tolerance %g", worst, s.Source.ChordError, q.Tolerance)
	}
}

// The twists offered are the nearest that close, one on each side.
func TestBadSeamOffersTheTwistsEitherSide(t *testing.T) {
	for twist, want := range map[float64][2]float64{0.45: {0.5, 0}, 0.55: {0.5, 1}, 0.1: {0, 0.5}, -0.1: {0, -0.5}, 1.2: {1, 1.5}, -0.7: {-0.5, -1}} {
		got := buildRibbon(t, ribbonRequest(circleRibbon(twist, 0.25), 100, 3, EdgeSquare)).Ribbon.Closes
		if math.Abs(got[0]-want[0]) > 1e-9 || math.Abs(got[1]-want[1]) > 1e-9 {
			t.Errorf("twist %g: offered %v, want %v", twist, got, want)
		}
	}
}
