package physical

import (
	"errors"
	"math"
	"slices"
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
	s, err := BuildSurfaceSolid(q, q.Limits())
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

// with returns the request with its ribbon's settings changed.
func (q SurfaceSolidRequest) with(change func(*RibbonSettings)) SurfaceSolidRequest {
	r := *q.Ribbon
	change(&r)
	q.Ribbon = &r
	return q
}

func (m RibbonRemedy) apply(r *RibbonSettings) {
	switch m.Kind {
	case RemedyTwist:
		r.Twist = &m.Twist
	case RemedySpread:
		r.Closure = "distribute"
	case RemedyGap:
		r.Gap = m.Gap
	case RemedyWidth:
		r.Width = &m.Width
	}
}

// A seam that fails to meet is named at its place and nowhere else, and
// every remedy offered for it prints.
func TestBadSeamIsNamedNotJoined(t *testing.T) {
	for _, c := range []struct {
		name  string
		src   *engine3.Request
		size  float64
		kinds string
		at    vec3
	}{
		{"trefoil as carried", trefoilRibbon(0, 0.3, "seam"), 120, "spread twist twist gap", vec3{2.8, 0, 0}},
		{"trefoil spread, a little twist", trefoilRibbon(0.2, 0.3, "distribute"), 120, "twist twist gap", vec3{2.8, 0, 0}},
		{"circle short of a half turn", circleRibbon(0.45, 0.25), 100, "twist twist gap", vec3{1, 0, 0}},
		// Its ends lie along the radius, so a gap is narrower at their inner
		// corners.
		{"wide circle past no turn", circleRibbon(0.05, 0.8), 100, "twist twist gap", vec3{1, 0, 0}},
		// Spreading closes only a whole number of half turns.
		{"trefoil as carried, a little twist", trefoilRibbon(0.1, 0.3, "seam"), 120, "twist twist gap", vec3{2.8, 0, 0}},
	} {
		q := ribbonRequest(c.src, c.size, 3, EdgeSquare)
		s := buildRibbon(t, q)
		if i := checkOf(t, s.Checks, "seam"); s.Validated || i.Status != StatusFail || s.Ribbon.Closed || s.Ribbon.Circuits != 1 {
			t.Fatalf("%s: %+v", c.name, i)
		}
		for _, k := range s.Checks {
			if k.Required && k.Status != StatusPass && k.ID != "seam" {
				t.Errorf("%s: the seam's fault is laid on %s: %s", c.name, k.ID, k.Detail)
			}
		}
		// One marker, at the curve's own start, in the solid's place.
		at := c.at.mul(s.Scale).add(vec3(s.Offset))
		if len(s.Markers) != 1 || s.Markers[0].Kind != "seam" || vec3(s.Markers[0].At).sub(at).norm() > 1e-6 {
			t.Errorf("%s: markers %+v, want one at %v", c.name, s.Markers, at)
		}
		kinds, turned := "", map[bool]int{}
		for _, m := range s.Ribbon.Remedies {
			kinds += m.Kind + " "
			r := buildRibbon(t, q.with(m.apply))
			if !r.Validated {
				t.Errorf("%s: the remedy %+v does not print: %+v", c.name, m, r.Checks)
			}
			if m.Kind == RemedyGap && m.Gap > 2 {
				t.Errorf("%s: a gap of %g mm is wider than it need be", c.name, m.Gap)
			}
			if m.Kind == RemedyTwist {
				turned[r.Ribbon.Turned]++
			}
			if m.Turned != r.Ribbon.Turned {
				t.Errorf("%s: %+v says turned %v, and the strip is %v", c.name, m, m.Turned, r.Ribbon.Turned)
			}
			if r.Ribbon.Closed == (m.Kind == RemedyGap) {
				t.Errorf("%s: %+v left the strip closed %v", c.name, m, r.Ribbon.Closed)
			}
		}
		if strings.TrimSpace(kinds) != c.kinds || turned[true] != 1 || turned[false] != 1 {
			t.Errorf("%s: offered %s, want %s; %v", c.name, kinds, c.kinds, turned)
		}
	}
	// A good seam needs none.
	if s := buildRibbon(t, ribbonRequest(circleRibbon(0.5, 0.25), 90, 3, EdgeSquare)); len(s.Ribbon.Remedies) != 0 {
		t.Errorf("a good seam was offered %+v", s.Ribbon.Remedies)
	}
}

// A remedy must leave the strip no worse: what closes a seam can carry the
// strip through itself or fold its wall, and a round edge reaches past the
// sheet, so its ends miss by more and stand nearer.
func TestRemediesBringNoNewFault(t *testing.T) {
	round := func(q SurfaceSolidRequest, tolerance, gap float64) SurfaceSolidRequest {
		q.Ribbon.Edge, q.Tolerance, q.Profile.Gap = EdgeRound, tolerance, gap
		return q
	}
	cinquefoil := trefoilRibbon(-1.99, 0.207, "distribute")
	cinquefoil.P, cinquefoil.Q = 2, 5
	usual := DefaultProfiles()[0].Gap
	for _, c := range []struct {
		name, kinds string
		q           SurfaceSolidRequest
	}{
		{"a turn that overlaps", "twist gap", round(ribbonRequest(trefoilRibbon(-1.23, 0.68, "seam"), 60, 3, ""), 0.1, usual)},
		{"a spread already made", "twist twist gap", round(ribbonRequest(cinquefoil, 120, 3, ""), 0.3, usual)},
		{"round ends", "twist twist gap", round(ribbonRequest(circleRibbon(0.05, 0.6), 30, 3, ""), 0.1, usual)},
		{"thick round ends", "twist twist gap", round(ribbonRequest(circleRibbon(0.05, 0.15), 30, 6, ""), 0.1, usual)},
	} {
		s := buildRibbon(t, c.q)
		passed := map[string]bool{}
		for _, k := range s.Checks {
			passed[k.ID] = k.Status == StatusPass
		}
		// Not measured, or what was to be mended, while the ends met unjoined.
		passed["wall"], passed["gap"], passed["seam"] = true, true, true
		kinds := ""
		for _, m := range s.Ribbon.Remedies {
			if m.Kind == RemedyBase {
				continue
			}
			kinds += m.Kind + " "
			for _, k := range buildRibbon(t, c.q.with(m.apply)).Checks {
				if k.Required && k.Status != StatusPass && passed[k.ID] {
					t.Errorf("%s: %+v brings a fault: %s, %s", c.name, m, k.ID, k.Detail)
				}
			}
		}
		if strings.TrimSpace(kinds) != c.kinds {
			t.Errorf("%s: offered %q, want %q", c.name, kinds, c.kinds)
		}
	}
}

// The print's own width, twist and closure take the study's place, and the
// study goes into the file as it was.
func TestRibbonSettingsReplaceTheStudys(t *testing.T) {
	own, half, wide := ribbonRequest(trefoilRibbon(0.2, 0.2, "seam"), 120, 3, EdgeSquare), 0.5, 0.3
	s := buildRibbon(t, own.with(func(r *RibbonSettings) { r.Twist, r.Width, r.Closure = &half, &wide, "distribute" }))
	want := buildRibbon(t, ribbonRequest(trefoilRibbon(0.5, 0.3, "distribute"), 120, 3, EdgeSquare))
	if !s.Validated || !slices.Equal(s.Solid.V, want.Solid.V) || !slices.Equal(s.Solid.T, want.Solid.T) {
		t.Errorf("the print's own settings give another solid: %+v, want %+v", s.Ribbon, want.Ribbon)
	}
	f := s.Settings.Source.Ribbon.Frame
	if f.Twist != 0.2 || f.Width != 0.2 || f.Closure != "seam" || *s.Settings.Ribbon.Twist != 0.5 {
		t.Errorf("the study's own frame was not kept: %+v", f)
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
	// A trefoil wider than half the distance between its strands passes
	// through itself, three times about its axis.
	wide := buildRibbon(t, ribbonRequest(trefoilRibbon(0, 0.85, "distribute"), 140, 3, EdgeSquare))
	c := checkOf(t, wide.Checks, "overlap")
	if wide.Validated || c.Status != StatusFail || c.Value != 3 || len(wide.Markers) != 3 {
		t.Errorf("a ribbon through itself: %+v, markers %+v", c, wide.Markers)
	}
	for _, m := range wide.Markers {
		if m.Kind != "overlap" {
			t.Errorf("an overlap called something else: %+v", m)
		}
		// Two strands' sheets, far apart along the knot, meet there.
		if d := strandsNear(t, wide, m.At); d[0] > 2.5 || d[1] > 2.5 {
			t.Errorf("the marker at %v lies %v mm from two strands", m.At, d)
		}
	}
	// What lies near an overlap says nothing about walls and gaps.
	for _, id := range []string{"wall", "gap"} {
		if c := checkOf(t, wide.Checks, id); c.Required || c.Status != StatusUnresolved {
			t.Errorf("%s beside an overlap: %+v", id, c)
		}
	}
	// However finely it is cut, they are three places.
	for _, tolerance := range []float64{0.3, 0.015} {
		q := ribbonRequest(trefoilRibbon(0, 0.85, "distribute"), 140, 3, EdgeSquare)
		q.Tolerance = tolerance
		if c := checkOf(t, buildRibbon(t, q).Checks, "overlap"); c.Value != 3 {
			t.Errorf("within %g mm it overlaps in %g places", tolerance, c.Value)
		}
	}
	if c := checkOf(t, buildRibbon(t, ribbonRequest(trefoilRibbon(0, 0.3, "distribute"), 140, 3, EdgeSquare)).Checks, "overlap"); !c.Required || c.Status != StatusPass {
		t.Errorf("a clear trefoil: %+v", c)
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
	tight.Harmonic.Terms[0] = engine3.HarmonicTerm{Frequency: 1, Cosine: engine3.Vec3{Y: 0.5}, Sine: engine3.Vec3{X: 1}}
	tight.Frame.Reference = engine3.Vec3{Y: 1}
	s := buildRibbon(t, ribbonRequest(tight, 90, 3, EdgeSquare))
	if c := checkOf(t, s.Checks, "bend"); s.Validated || c.Status != StatusFail || math.Abs(c.Value-0.25*s.Scale) > 0.05 {
		t.Errorf("a flat band past its bend: %+v", c)
	}
	if c := checkOf(t, s.Checks, "mesh"); c.Status != StatusFail {
		t.Errorf("a folded band's mesh: %+v", c)
	}
	// The width offered is the widest that does not fold, less a little.
	if r := s.Ribbon.Remedies; len(r) != 1 || r[0].Kind != RemedyWidth || r[0].Width >= 0.25 || r[0].Width < 0.23 {
		t.Errorf("offered %+v for a bend of 0.25", r)
	} else if fixed := buildRibbon(t, ribbonRequest(tight, 90, 3, EdgeSquare).with(r[0].apply)); !fixed.Validated {
		t.Errorf("the narrower ribbon does not print: %+v", fixed.Checks)
	}
	found := false
	for _, m := range s.Markers {
		if m.Kind == "overlap" {
			t.Errorf("a fold called an overlap: %+v", m)
		}
		d := math.Abs(math.Abs(m.At[0]-s.Offset[0]) - s.Scale)
		found = found || m.Kind == "bend" && d < 0.5
	}
	if !found {
		t.Errorf("no marker at the ellipse's ends: %+v", s.Markers)
	}
}

// strandsNear gives the distances, in millimeters, from a point of the print
// to its two nearest strands: local minima of the distance to the sheet
// along the curve.
func strandsNear(t *testing.T, s *SurfaceSolid, at [3]float64) []float64 {
	rb, err := engine3.RibbonEvaluator(*s.Settings.Source.Ribbon)
	if err != nil {
		t.Fatal(err)
	}
	const n = 1440
	d := make([]float64, n)
	for i := range d {
		d[i] = math.Inf(1)
		for j := range 41 {
			x, _, _, _, _, _ := rb.At(rb.UMin+(rb.UMax-rb.UMin)*float64(i)/n, rb.VMin+(rb.VMax-rb.VMin)*float64(j)/40)
			d[i] = math.Min(d[i], ev(x).mul(s.Scale).add(vec3(s.Offset)).sub(vec3(at)).norm())
		}
	}
	var least []float64
	for i := range d {
		low := true
		for k := -60; k <= 60; k++ {
			low = low && d[i] <= d[((i+k)%n+n)%n]
		}
		if low {
			least = append(least, d[i])
		}
	}
	slices.Sort(least)
	return append(least, math.Inf(1), math.Inf(1))[:2]
}

// How a ribbon stands: what each pose leaves hanging, and how far it tips.
func TestRibbonStands(t *testing.T) {
	flat := ribbonRequest(circleRibbon(0.5, 0.25), 100, 3, EdgeSquare)
	up := flat
	up.Orientation, up.Base = OrientAuto, &SurfaceBase{Kind: BaseDisk, Thickness: 3, Sink: 2, Margin: 6}
	a, b := buildRibbon(t, flat), buildRibbon(t, up)
	for name, s := range map[string]*SurfaceSolid{"flat": a, "upright": b} {
		p := s.Ribbon.Poses
		if len(p) != 2 || p[0].Kind != OrientStudy || p[1].Kind != OrientAuto || p[1].Overhang > p[0].Overhang/2 || p[1].Height < 90 || p[0].Height > 60 {
			t.Errorf("%s: %+v", name, p)
		}
		used := p[0]
		if name == "upright" {
			used = p[1]
		}
		if used.Overhang != s.Orientation.Overhang {
			t.Errorf("%s: the pose chosen hangs %g, its report says %g", name, used.Overhang, s.Orientation.Overhang)
		}
	}
	// Upright it tips about its disk's rim: its center of mass over the
	// rim's nearest point, independently from the file's own triangles.
	var volume float64
	var mass vec3
	for i := 0; i < len(b.Solid.T); i += 3 {
		p, q, r := b.Solid.vertex(b.Solid.T[i]), b.Solid.vertex(b.Solid.T[i+1]), b.Solid.vertex(b.Solid.T[i+2])
		v := p.dot(q.cross(r)) / 6
		volume, mass = volume+v, mass.add(p.add(q).add(r).mul(v/4))
	}
	mass = mass.mul(1 / volume)
	d := b.Bases[0]
	want := math.Atan2(d.Outer-math.Hypot(mass[0]-d.Center[0], mass[1]-d.Center[1]), mass[2]) * 180 / math.Pi
	c := checkOf(t, b.Checks, "stand")
	if c.Required || math.Abs(b.Ribbon.Tip-want) > 0.3 || c.Status != StatusPass || c.Value != b.Ribbon.Tip {
		t.Errorf("tips past %g°, want %g°: %+v", b.Ribbon.Tip, want, c)
	}
	// The least overhang often rests beside its weight. The base widens until
	// it holds, by half a millimeter less than would not.
	band := ribbonRequest(trefoilRibbon(2, 0.35, "distribute"), 100, 2, EdgeSquare)
	band.Orientation, band.Base = OrientAuto, &SurfaceBase{Kind: BaseDisk, Thickness: 2.4, Sink: 1.5, Margin: 4}
	narrow := buildRibbon(t, band)
	if n := narrow.Ribbon; n.Tip >= leastTip || len(n.Remedies) != 1 || n.Remedies[0].Kind != RemedyBase || checkOf(t, narrow.Checks, "stand").Status != StatusWarn || !narrow.Validated {
		t.Fatalf("on a narrow base: tips past %g°, offered %+v", n.Tip, n.Remedies)
	}
	margin := narrow.Ribbon.Remedies[0].Margin
	on := func(margin float64, holds bool) *SurfaceSolid {
		q := band
		q.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 2.4, Sink: 1.5, Margin: margin}
		return buildRibbon(t, q.with(func(r *RibbonSettings) { r.Holds = holds }))
	}
	held, by := on(4, true), on(margin, false)
	if h := held.Ribbon; h.Tip < leastTip || h.Tip > leastTip+3 || len(h.Remedies) != 0 || held.Bases[0] != by.Bases[0] || held.Orientation.Overhang != narrow.Orientation.Overhang {
		t.Errorf("held: tips past %g°, on %+v against %+v", h.Tip, held.Bases, by.Bases)
	}
	if s := on(margin-0.5, false); s.Ribbon.Tip >= leastTip+1 {
		t.Errorf("a margin of %g mm already tips only past %g°", margin-0.5, s.Ribbon.Tip)
	}
	if s := on(margin+5, true); s.Bases[0].Outer != on(margin+5, false).Bases[0].Outer {
		t.Error("a margin that holds was changed")
	}
	// On no base at all it does not stay up, and one is offered.
	up.Base = nil
	s := buildRibbon(t, up)
	if c := checkOf(t, s.Checks, "stand"); s.Ribbon.Tip > 0 || c.Status != StatusWarn || !s.Validated || !strings.Contains(c.Detail, "does not keep this pose") || len(s.Ribbon.Remedies) != 1 || s.Ribbon.Remedies[0].Kind != RemedyBase {
		t.Errorf("on no base it tips past %g°: %+v, offered %+v", s.Ribbon.Tip, c, s.Ribbon.Remedies)
	}
	// Lying as the study stands, there is nothing to hold up.
	if r := buildRibbon(t, flat); len(r.Ribbon.Remedies) != 0 || checkOf(t, r.Checks, "stand").Status != StatusPass {
		t.Errorf("lying down: %+v, %+v", r.Ribbon.Remedies, checkOf(t, r.Checks, "stand"))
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
		{"ribbon.width", "width", func(q *SurfaceSolidRequest) { q.Ribbon.Width = new(float64) }},
		{"ribbon.twist", "100 turns", func(q *SurfaceSolidRequest) { v := 1e6; q.Ribbon.Twist = &v }},
		{"ribbon.closure", "seam", func(q *SurfaceSolidRequest) { q.Ribbon.Closure = "glued" }},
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

// The twists offered are the nearest that close, one on each side, and read as
// short numbers.
func TestBadSeamOffersTheTwistsEitherSide(t *testing.T) {
	for twist, want := range map[float64][2]float64{0.45: {0, 0.5}, 0.55: {0.5, 1}, 0.1: {0, 0.5}, -0.1: {-0.5, 0}, 1.2: {1, 1.5}, -0.7: {-1, -0.5}} {
		var got []float64
		for _, m := range buildRibbon(t, ribbonRequest(circleRibbon(twist, 0.25), 100, 3, EdgeSquare)).Ribbon.Remedies {
			if m.Kind == RemedyTwist {
				got = append(got, m.Twist)
			}
		}
		if !slices.Equal(got, want[:]) || math.Signbit(got[0]) != (got[0] < 0) || math.Signbit(got[1]) != (got[1] < 0) {
			t.Errorf("twist %g: offered %v, want %v", twist, got, want)
		}
	}
}

// A fine ribbon is bounded by its triangles alone, counted before they are
// made: the sheet's own ceilings refused these.
func TestRibbonCeilings(t *testing.T) {
	fine := ribbonRequest(trefoilRibbon(0.5, 0.3, "distribute"), 140, 3, EdgeSquare)
	fine.Tolerance = 0.005
	if s := buildRibbon(t, fine); !s.Validated || 2*s.Stats.Triangles < DefaultSurfaceLimits.Triangles || s.Stats.RayTests < DefaultSurfaceLimits.RayTests {
		t.Errorf("valid %v with %d triangles and %d ray tests", s.Validated, s.Stats.Triangles, s.Stats.RayTests)
	}
	fine.Ribbon.Edge, fine.Tolerance = EdgeRound, 0.002
	_, err := BuildSurfaceSolid(fine, fine.Limits())
	if !errors.Is(err, ErrLimit) || !strings.Contains(err.Error(), "a phone's memory") || !strings.Contains(err.Error(), "raise the tolerance") {
		t.Errorf("past the ceiling: %v", err)
	}
}
