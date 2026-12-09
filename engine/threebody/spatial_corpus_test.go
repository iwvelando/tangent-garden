package threebody

import (
	"math"
	"testing"

	"tangentgarden/engine3"
)

// centered is a start's positions and velocities about the center of mass.
func centered(bs []SpatialBody) (r, v [][3]float64) {
	var c, p [3]float64
	for _, b := range bs {
		c[0], c[1], c[2] = c[0]+b.Mass*b.Position.X, c[1]+b.Mass*b.Position.Y, c[2]+b.Mass*b.Position.Z
		p[0], p[1], p[2] = p[0]+b.Mass*b.Velocity.X, p[1]+b.Mass*b.Velocity.Y, p[2]+b.Mass*b.Velocity.Z
	}
	for _, b := range bs {
		r = append(r, [3]float64{b.Position.X - c[0], b.Position.Y - c[1], b.Position.Z - c[2]})
		v = append(v, [3]float64{b.Velocity.X - p[0], b.Velocity.Y - p[1], b.Velocity.Z - p[2]})
	}
	return r, v
}

// span is det(G)/tr(G)³ for the Gram matrix G = Σ uuᵀ of the vectors: 0
// when they lie in a plane, and at most 1/27.
func span(us [][3]float64) float64 {
	var g [3][3]float64
	for _, u := range us {
		for a := 0; a < 3; a++ {
			for b := 0; b < 3; b++ {
				g[a][b] += u[a] * u[b]
			}
		}
	}
	det := g[0][0]*(g[1][1]*g[2][2]-g[1][2]*g[2][1]) - g[0][1]*(g[1][0]*g[2][2]-g[1][2]*g[2][0]) + g[0][2]*(g[1][0]*g[2][1]-g[1][1]*g[2][0])
	tr := g[0][0] + g[1][1] + g[2][2]
	return det / (tr * tr * tr)
}

func angularOf(bs []SpatialBody) [3]float64 {
	r, v := centered(bs)
	var l [3]float64
	for i, b := range bs {
		x := [3]float64{r[i][1]*v[i][2] - r[i][2]*v[i][1], r[i][2]*v[i][0] - r[i][0]*v[i][2], r[i][0]*v[i][1] - r[i][1]*v[i][0]}
		for q := range l {
			l[q] += b.Mass * x[q]
		}
	}
	return l
}

// Each spatial case starts from positions and velocities that no plane
// holds, with angular momentum, and its history leaves every plane.
func TestSpatialCorpusIsNonplanar(t *testing.T) {
	// Measured thickness over each default duration: inclined triple 0.38,
	// twisted eight 0.57, lifted Burrau 0.65 (arm64).
	// The shells reach 1.2 and 1.3, the farthest the light body starts from
	// the pair's plane, and the Moon 2.3·10⁻⁴, the tilt of its orbit.
	least := map[string]float64{"inclined-triple": 0.3, "twisted-eight": 0.45, "spatial-pythagorean": 0.4, "woven-shell": 1, "polar-shell": 1, "earth-moon-sun": 2e-4}
	for _, c := range SpatialCorpus() {
		if c.Embedded {
			continue
		}
		q := SpatialRequest{Bodies: c.Bodies, Duration: c.Duration, Samples: 2001}
		if err := q.Validate(); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if c.Periodicity == "" || c.Stability == "" || c.Observed == "" || c.Source == "" {
			t.Errorf("%s is not classified, evidenced and sourced", c.Name)
		}
		r, v := centered(c.Bodies)
		// The Moon's orbit is small beside the Earth's, and both are light.
		small := 1.0
		if c.Name == "earth-moon-sun" {
			small = 1e-3
		}
		if s := span(append(r, v...)); s < 1e-6*small*small {
			t.Errorf("%s: the start spans %.3g of space: it lies in a plane", c.Name, s)
		}
		l := angularOf(c.Bodies)
		if math.Sqrt(l[0]*l[0]+l[1]*l[1]+l[2]*l[2]) < 1e-3*small {
			t.Errorf("%s: angular momentum %v", c.Name, l)
		}
		p, err := q.Prepare()
		if err != nil {
			t.Fatal(err)
		}
		if p.Diagnostics.Thickness < least[c.Name] {
			t.Errorf("%s: thickness %.3g, want at least %g", c.Name, p.Diagnostics.Thickness, least[c.Name])
		}
		t.Logf("%s: span %.3g, thickness %.3g at %.1f, %s at %.2f", c.Name, span(append(r, v...)), p.Diagnostics.Thickness, p.Diagnostics.ThicknessTime, p.Terminal.Reason, p.Final.Time)
	}
}

// Kicking the figure-eight's bodies out of its plane in a way that keeps
// its zero angular momentum (body 3 up, bodies 1 and 2 half as far down)
// leaves it planar, in a tilted plane: three bodies with no angular
// momentum move in one plane. A rotated or tilted planar orbit is not a
// spatial result.
func TestZeroAngularMomentumKickStaysPlanar(t *testing.T) {
	bs := embed(caseNamed("figure-eight").Bodies)
	bs[2].Velocity.Z = 0.1
	bs[0].Velocity.Z, bs[1].Velocity.Z = -0.05, -0.05
	if l := angularOf(bs); length(l) > 1e-15 {
		t.Fatalf("angular momentum %v", l)
	}
	r, v := centered(bs)
	if s := span(append(r, v...)); s > 1e-15 {
		t.Errorf("the kicked start spans %.3g: it should lie in a plane", s)
	}
	p, err := SpatialRequest{Bodies: bs, Duration: 100, Samples: 2001}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	high := 0.0
	for i := range p.Paths {
		for _, x := range p.Paths[i].Positions {
			high = math.Max(high, math.Abs(x.Z))
		}
	}
	if high < 0.05 {
		t.Fatalf("the kick hardly leaves z = 0 (%g)", high)
	}
	if p.Diagnostics.Thickness > 1e-12 {
		t.Errorf("thickness %.3g: a zero angular momentum history left its plane", p.Diagnostics.Thickness)
	}
	t.Logf("|z| up to %.3f, thickness %.3g", high, p.Diagnostics.Thickness)
}

// worstAgainst is the largest position difference from the double-double
// reference at each sample, and the first sample times past 10⁻⁶ and 10⁻³.
func worstAgainst(t *testing.T, q SpatialRequest) (*SpatialPrepared, [][]dd, []float64) {
	t.Helper()
	p, err := q.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	ref, _ := taylorRunIn(3, ddFrom, q.masses(), q.initial(), p.Times, 1e-28, 30)
	d := make([]float64, p.Available)
	for k := range d {
		for i := 0; i < 3; i++ {
			x := p.Paths[i].Positions[k]
			for a, g := range [3]float64{x.X, x.Y, x.Z} {
				d[k] = math.Max(d[k], math.Abs(g-ref[k][3*i+a].Float()))
			}
		}
	}
	return p, ref, d
}

func firstPast(times, d []float64, th float64) float64 {
	for k, x := range d {
		if x > th {
			return times[k]
		}
	}
	return math.Inf(1)
}

// The production histories against the independent 3D reference.
func TestSpatialCorpusAgainstTheReference(t *testing.T) {
	for _, c := range []struct {
		name  string
		worst float64
	}{
		// Measured over 100 units: 2.3·10⁻⁸ and 3.6·10⁻⁹ (arm64).
		{"inclined-triple", 1e-7},
		{"twisted-eight", 2e-8},
	} {
		q := SpatialRequest{Bodies: spatialCaseNamed(c.name).Bodies, Duration: 100, Samples: 2001}
		p, _, d := worstAgainst(t, q)
		w := 0.0
		for _, x := range d {
			w = math.Max(w, x)
		}
		if p.Terminal.Reason != "end" || w > c.worst {
			t.Errorf("%s: %s, worst %.3g (max %g)", c.name, p.Terminal.Reason, w, c.worst)
		}
		t.Logf("%s: worst %.3g", c.name, w)
	}
	// The lifted Burrau problem is sensitive: an agreement horizon, never
	// a bound over the whole duration. Measured 21.6 (10⁻⁶) and 35.8 (10⁻³)
	// in WASM, 20.1 and 34.1 on arm64, 21.7 and 37.5 on amd64 without FMA;
	// the bounds sit below every platform's.
	c := spatialCaseNamed("spatial-pythagorean")
	q := SpatialRequest{Bodies: c.Bodies, Duration: c.Duration, Samples: 2001}
	p, _, d := worstAgainst(t, q)
	h6, h3 := firstPast(p.Times, d, 1e-6), firstPast(p.Times, d, 1e-3)
	if h6 < 17 || h3 < 28 {
		t.Errorf("agreement until %.2f (10⁻⁶) and %.2f (10⁻³)", h6, h3)
	}
	if math.IsInf(h3, 1) {
		t.Error("the lifted Burrau problem agrees throughout: it no longer exercises a finite horizon")
	}
	// No outcome is asserted: under perturbations of 10⁻¹³ the reference
	// has body 1 gone by t = 100 in five of nine runs and no body gone in
	// the others (the report, SPATIAL_REPORT=1).
	t.Logf("lifted Burrau: within 10⁻⁶ until %.2f, 10⁻³ until %.2f", h6, h3)
}

// innerOrbit is the inner binary's eccentricity and its inclination to the
// third body's orbit about it, in degrees, from bodies 1 and 2.
func innerOrbit(bs []SpatialBody, r, v []engine3.Vec3) (float64, float64) {
	a := func(x engine3.Vec3) [3]float64 { return [3]float64{x.X, x.Y, x.Z} }
	m1, m2 := bs[0].Mass, bs[1].Mass
	mu := m1 + m2
	dr, dv := sub3(a(r[1]), a(r[0])), sub3(a(v[1]), a(v[0]))
	h := cross(dr, dv)
	vh := cross(dv, h)
	n := length(dr)
	e := length([3]float64{vh[0]/mu - dr[0]/n, vh[1]/mu - dr[1]/n, vh[2]/mu - dr[2]/n})
	cb, cv := [3]float64{}, [3]float64{}
	for q := 0; q < 3; q++ {
		cb[q] = (m1*a(r[0])[q] + m2*a(r[1])[q]) / mu
		cv[q] = (m1*a(v[0])[q] + m2*a(v[1])[q]) / mu
	}
	H := cross(sub3(a(r[2]), cb), sub3(a(v[2]), cv))
	cos := dot3(h, H) / (length(h) * length(H))
	return e, math.Acos(math.Max(-1, math.Min(1, cos))) * 180 / math.Pi
}

// The inclined triple trades inclination for eccentricity and back.
func TestInclinedTripleExchangesEccentricityAndInclination(t *testing.T) {
	c := spatialCaseNamed("inclined-triple")
	p, err := SpatialRequest{Bodies: c.Bodies, Duration: 100, Samples: 2001}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	at := func(k int) (float64, float64) {
		r, v := make([]engine3.Vec3, 3), make([]engine3.Vec3, 3)
		for i := 0; i < 3; i++ {
			r[i], v[i] = p.Paths[i].Positions[k], p.Paths[i].Velocities[k]
		}
		return innerOrbit(c.Bodies, r, v)
	}
	e0, i0 := at(0)
	near(t, "starting eccentricity", e0, 0, 1e-12)
	near(t, "starting inclination", i0, 60, 1e-9)
	peak, peakAt, lowest := 0.0, 0, 90.0
	for k := 0; k < p.Available; k++ {
		e, inc := at(k)
		if e > peak {
			peak, peakAt = e, k
		}
		lowest = math.Min(lowest, inc)
	}
	_, atPeak := at(peakAt)
	eEnd, iEnd := at(p.Available - 1)
	// Measured: e up to 0.70 at t = 78.5 with the inclination 47.7°, the
	// least 45.8°; at 100, e = 0.36 and the inclination 60.5°.
	if peak < 0.6 || atPeak > 52 || lowest > 50 || eEnd > 0.45 || iEnd < 56 {
		t.Errorf("peak e %.3f at t = %.1f (inclination %.1f°), least inclination %.1f°, at the end e %.3f, %.1f°",
			peak, p.Times[peakAt], atPeak, lowest, eEnd, iEnd)
	}
	t.Logf("peak e %.3f at t = %.1f (inclination %.1f°), least %.1f°, end e %.3f, %.1f°", peak, p.Times[peakAt], atPeak, lowest, eEnd, iEnd)
}

// The twisted eight leaves its starting plane steadily.
func TestTwistedEightTipsOutOfItsPlane(t *testing.T) {
	c := spatialCaseNamed("twisted-eight")
	p, err := SpatialRequest{Bodies: c.Bodies, Duration: 100, Samples: 2001}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	high := func(lo, hi float64) float64 {
		z := 0.0
		for k, tt := range p.Times[:p.Available] {
			if tt >= lo && tt <= hi {
				for i := 0; i < 3; i++ {
					z = math.Max(z, math.Abs(p.Paths[i].Positions[k].Z))
				}
			}
		}
		return z
	}
	early, late := high(0, 10), high(90, 100)
	// Measured: 0.15 in the first 10 units and 1.03 in the last 10.
	if early > 0.2 || late < 0.9 {
		t.Errorf("|z| up to %.3f in the first 10 units and %.3f in the last", early, late)
	}
	t.Logf("|z| up to %.3f early, %.3f late", early, late)
}

// A genuinely spatial history is rotation covariant too.
func TestNonplanarHistoryIsRotationCovariant(t *testing.T) {
	R := rodrigues([3]float64{-0.3, 0.8, 0.5}, 2.2)
	c := spatialCaseNamed("twisted-eight")
	a, _ := SpatialRequest{Bodies: c.Bodies, Duration: 100, Samples: 1001}.Prepare()
	turned := append([]SpatialBody{}, c.Bodies...)
	for i := range turned {
		turned[i].Position, turned[i].Velocity = R.apply(turned[i].Position), R.apply(turned[i].Velocity)
	}
	b, _ := SpatialRequest{Bodies: turned, Duration: 100, Samples: 1001}.Prepare()
	worst := 0.0
	for i := 0; i < 3; i++ {
		for k := 0; k < a.Available; k++ {
			worst = math.Max(worst, dist3(b.Paths[i].Positions[k], R.apply(a.Paths[i].Positions[k])))
		}
	}
	// Measured 1.5·10⁻⁹.
	if worst > 1e-8 {
		t.Errorf("worst %.3g", worst)
	}
	near(t, "thickness", b.Diagnostics.Thickness, a.Diagnostics.Thickness, 1e-9)
	t.Logf("worst %.3g", worst)
}

// Reversing every velocity at t returns the inclined triple to its start.
func TestSpatialReverseTimeReturns(t *testing.T) {
	c := spatialCaseNamed("inclined-triple")
	const T = 30.0
	a, _ := SpatialRequest{Bodies: c.Bodies, Duration: T, Samples: 2}.Prepare()
	back := make([]SpatialBody, 3)
	for i := range back {
		v := a.Final.Velocities[i]
		back[i] = SpatialBody{Mass: c.Bodies[i].Mass, Position: a.Final.Positions[i], Velocity: engine3.Vec3{X: -v.X, Y: -v.Y, Z: -v.Z}}
	}
	b, _ := SpatialRequest{Bodies: back, Duration: T, Samples: 2}.Prepare()
	worst := 0.0
	for i := 0; i < 3; i++ {
		worst = math.Max(worst, dist3(b.Final.Positions[i], c.Bodies[i].Position))
	}
	// Measured 5·10⁻⁹.
	if worst > 5e-8 {
		t.Errorf("returned within %.3g", worst)
	}
	t.Logf("returned within %.3g", worst)
}

// The planar reference is the planar figure-eight at z = 0, unchanged: its
// state, duration and classifications are the planar case's, and its
// history is the planar history (TestPlanarEmbeddingIsThePlanarHistory).
func TestSpatialCorpusEmbedsThePlanarFigureEight(t *testing.T) {
	var embedded []SpatialCase
	for _, c := range SpatialCorpus() {
		if c.Embedded {
			embedded = append(embedded, c)
		}
	}
	if len(embedded) != 1 {
		t.Fatalf("%d embedded planar cases, want 1", len(embedded))
	}
	c, planar := embedded[0], caseNamed("figure-eight")
	if c.Planar != planar.Name || c.Duration != planar.Duration || c.Periodicity != planar.Periodicity || c.Stability != planar.Stability || c.Source != planar.Source {
		t.Errorf("%s is not the planar figure-eight's: %+v", c.Name, c)
	}
	for i, b := range c.Bodies {
		p := planar.Bodies[i]
		if b != (SpatialBody{Mass: p.Mass, Position: engine3.Vec3{X: p.Position.X, Y: p.Position.Y}, Velocity: engine3.Vec3{X: p.Velocity.X, Y: p.Velocity.Y}}) {
			t.Errorf("body %d %+v, planar %+v", i, b, p)
		}
	}
}
