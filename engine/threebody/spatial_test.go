package threebody

import (
	"errors"
	"math"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine3"
)

// rotation is the proper rotation by angle about the unit axis
// (Rodrigues), as rows.
type rotation [3][3]float64

func rodrigues(axis [3]float64, angle float64) rotation {
	n := math.Sqrt(axis[0]*axis[0] + axis[1]*axis[1] + axis[2]*axis[2])
	x, y, z := axis[0]/n, axis[1]/n, axis[2]/n
	c, s := math.Cos(angle), math.Sin(angle)
	C := 1 - c
	return rotation{
		{c + x*x*C, x*y*C - z*s, x*z*C + y*s},
		{y*x*C + z*s, c + y*y*C, y*z*C - x*s},
		{z*x*C - y*s, z*y*C + x*s, c + z*z*C},
	}
}

func (r rotation) apply(v engine3.Vec3) engine3.Vec3 {
	return engine3.Vec3{
		X: r[0][0]*v.X + r[0][1]*v.Y + r[0][2]*v.Z,
		Y: r[1][0]*v.X + r[1][1]*v.Y + r[1][2]*v.Z,
		Z: r[2][0]*v.X + r[2][1]*v.Y + r[2][2]*v.Z,
	}
}

func dist3(a, b engine3.Vec3) float64 {
	return math.Sqrt((a.X-b.X)*(a.X-b.X) + (a.Y-b.Y)*(a.Y-b.Y) + (a.Z-b.Z)*(a.Z-b.Z))
}

func spatialState(bs []SpatialBody) []float64 { return SpatialRequest{Bodies: bs}.initial() }

func TestSpatialRefusalsNameTheirField(t *testing.T) {
	ok := embed(caseNamed("figure-eight").Bodies)
	base := SpatialRequest{Bodies: ok, Duration: 10, Samples: 100}
	if err := base.Validate(); err != nil {
		t.Fatalf("the embedded figure-eight is refused: %v", err)
	}
	edit := func(f func(*SpatialRequest)) SpatialRequest {
		q := base
		q.Bodies = append([]SpatialBody{}, ok...)
		f(&q)
		return q
	}
	for _, c := range []struct {
		name, field string
		q           SpatialRequest
	}{
		{"nonfinite z", "bodies.0.position.z", edit(func(q *SpatialRequest) { q.Bodies[0].Position.Z = math.NaN() })},
		{"z beyond 100", "bodies.1.position.z", edit(func(q *SpatialRequest) { q.Bodies[1].Position.Z = -100.5 })},
		{"nonfinite velocity z", "bodies.2.velocity.z", edit(func(q *SpatialRequest) { q.Bodies[2].Velocity.Z = math.Inf(1) })},
		// 100.1 along z alone: a planar speed would read 0.
		{"spatial speed", "bodies.0.velocity", edit(func(q *SpatialRequest) { q.Bodies[0].Velocity = engine3.Vec3{Z: 100.1} })},
		{"speed across all three", "bodies.0.velocity", edit(func(q *SpatialRequest) { q.Bodies[0].Velocity = engine3.Vec3{X: 60, Y: 60, Z: 60} })},
		// Bodies 1 and 3 at the same x and y, 0.0005 apart in z.
		{"close in z", "bodies.2.position", edit(func(q *SpatialRequest) {
			q.Bodies[2].Position = q.Bodies[0].Position
			q.Bodies[2].Position.Z = 0.0005
		})},
		{"mass", "bodies.1.mass", edit(func(q *SpatialRequest) { q.Bodies[1].Mass = 0 })},
		{"total", "bodies.2.mass", edit(func(q *SpatialRequest) { q.Bodies[2].Mass += 0.01 })},
		{"two bodies", "bodies", edit(func(q *SpatialRequest) { q.Bodies = q.Bodies[:2] })},
		{"duration", "duration", edit(func(q *SpatialRequest) { q.Duration = 10000.5 })},
		{"samples", "samples", edit(func(q *SpatialRequest) { q.Samples = 20001 })},
	} {
		err := c.q.Validate()
		var fe *engine.FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v, want a refusal on %s", c.name, err, c.field)
		}
	}
	// Bodies at the same x and y but 1 apart in z are well separated, and
	// 57.5 in a planar speed's terms is admitted when z carries the rest.
	q := edit(func(q *SpatialRequest) {
		q.Bodies[2].Position = q.Bodies[0].Position
		q.Bodies[2].Position.Z = 1
		q.Bodies[1].Velocity = engine3.Vec3{X: 57.5, Z: 80}
	})
	if err := q.Validate(); err != nil {
		t.Errorf("a well-separated spatial start is refused: %v", err)
	}
}

// The spatial forces against independent pairwise sums, off every
// coordinate plane, and Newton's third law.
func TestSpatialAccelerationsMatchPairwiseCases(t *testing.T) {
	m := []float64{0.5, 0.3, 0.2}
	r := []engine3.Vec3{{X: 0.1, Y: -0.2, Z: 0.3}, {X: -0.7, Y: 0.4, Z: -0.1}, {X: 0.2, Y: 0.9, Z: 0.8}}
	y := make([]float64, 18)
	for i, p := range r {
		y[3*i], y[3*i+1], y[3*i+2] = p.X, p.Y, p.Z
	}
	a := make([]float64, 9)
	if !newSystemIn(3, m).accel(y, a) {
		t.Fatal("finite configuration reported nonfinite")
	}
	var total [3]float64
	for i := range r {
		var want engine3.Vec3
		for j := range r {
			if j == i {
				continue
			}
			d := engine3.Vec3{X: r[j].X - r[i].X, Y: r[j].Y - r[i].Y, Z: r[j].Z - r[i].Z}
			n := math.Sqrt(d.X*d.X + d.Y*d.Y + d.Z*d.Z)
			f := m[j] / (n * n * n)
			want.X += f * d.X
			want.Y += f * d.Y
			want.Z += f * d.Z
		}
		near(t, "ax", a[3*i], want.X, 1e-14)
		near(t, "ay", a[3*i+1], want.Y, 1e-14)
		near(t, "az", a[3*i+2], want.Z, 1e-14)
		for c := 0; c < 3; c++ {
			total[c] += m[i] * a[3*i+c]
		}
	}
	for c := 0; c < 3; c++ {
		near(t, "Σ m a", total[c], 0, 1e-15)
	}
}

// The declared equivalence policy: a planar configuration placed at z = 0
// is the planar history bit for bit, on the same build, and never leaves
// z = 0. Every corpus case, through its terminal or to 100.
func TestPlanarEmbeddingIsThePlanarHistory(t *testing.T) {
	for _, c := range Corpus() {
		c.Duration = math.Min(c.Duration, sampledDuration)
		pq := Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 4000}
		p, err := pq.Prepare()
		if err != nil {
			t.Fatal(err)
		}
		s, err := SpatialRequest{Bodies: embed(c.Bodies), Duration: c.Duration, Samples: 4000}.Prepare()
		if err != nil {
			t.Fatal(err)
		}
		if s.Available != p.Available || s.Terminal != p.Terminal || s.Accepted != p.Accepted || s.Rejected != p.Rejected || s.Attempts != p.Attempts {
			t.Fatalf("%s: spatial %d samples %+v (%d/%d/%d), planar %d %+v (%d/%d/%d)", c.Name,
				s.Available, s.Terminal, s.Accepted, s.Rejected, s.Attempts, p.Available, p.Terminal, p.Accepted, p.Rejected, p.Attempts)
		}
		same := func(what string, a engine3.Vec3, b engine.Vec) {
			if a.X != b.X || a.Y != b.Y || a.Z != 0 {
				t.Fatalf("%s: %s %+v, planar %+v", c.Name, what, a, b)
			}
		}
		for i := 0; i < 3; i++ {
			for k := 0; k < p.Available; k++ {
				same("position", s.Paths[i].Positions[k], p.Paths[i].Positions[k])
				same("velocity", s.Paths[i].Velocities[k], p.Paths[i].Velocities[k])
			}
			same("final position", s.Final.Positions[i], p.Final.Positions[i])
			same("final velocity", s.Final.Velocities[i], p.Final.Velocities[i])
		}
		for k := range p.StepErrors {
			if s.StepErrors[k] != p.StepErrors[k] {
				t.Fatalf("%s: step error %d differs", c.Name, k)
			}
		}
		dp, ds := p.Diagnostics, s.Diagnostics.Diagnostics
		// The retained bytes count three coordinates per body: six more
		// floats in each accepted state (and the start) and in each sample.
		if got, want := ds.RetainedBytes-dp.RetainedBytes, (p.Accepted+1+p.Available)*6*8; got != want {
			t.Errorf("%s: spatial history retains %d bytes more than planar, want %d", c.Name, got, want)
		}
		// Everything else is the planar value exactly.
		dp.RetainedBytes, ds.RetainedBytes = 0, 0
		if dp != ds {
			t.Errorf("%s: diagnostics %+v, planar %+v", c.Name, ds, dp)
		}
		if s.Diagnostics.Thickness != 0 {
			t.Errorf("%s: an embedded planar history has thickness %g", c.Name, s.Diagnostics.Thickness)
		}
		if n := s.Diagnostics.Plane.Normal; n.X != 0 || n.Y != 0 || math.Abs(n.Z) != 1 {
			t.Errorf("%s: plane normal %+v, want ±z", c.Name, n)
		}
	}
}

// Reflecting z is a symmetry the arithmetic keeps exactly: every z term
// enters squared or linearly, so the mirrored start gives the mirrored
// history bit for bit.
func TestMirrorInZIsExact(t *testing.T) {
	bs := []SpatialBody{
		{Mass: 0.5, Position: engine3.Vec3{X: -0.3, Y: 0.1, Z: 0.2}, Velocity: engine3.Vec3{X: 0.1, Y: -0.6, Z: 0.15}},
		{Mass: 0.3, Position: engine3.Vec3{X: 0.6, Y: -0.2, Z: -0.1}, Velocity: engine3.Vec3{X: -0.2, Y: 0.7, Z: -0.3}},
		{Mass: 0.2, Position: engine3.Vec3{X: 0.1, Y: 0.8, Z: -0.4}, Velocity: engine3.Vec3{X: -0.4, Y: 0.1, Z: 0.1}},
	}
	mirror := make([]SpatialBody, 3)
	for i, b := range bs {
		mirror[i] = b
		mirror[i].Position.Z, mirror[i].Velocity.Z = -b.Position.Z, -b.Velocity.Z
	}
	a, err := SpatialRequest{Bodies: bs, Duration: 20, Samples: 2001}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	b, err := SpatialRequest{Bodies: mirror, Duration: 20, Samples: 2001}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	if a.Attempts != b.Attempts || a.Available != b.Available {
		t.Fatalf("mirror stepped differently: %d against %d attempts", a.Attempts, b.Attempts)
	}
	moved := 0.0
	for i := 0; i < 3; i++ {
		for k := 0; k < a.Available; k++ {
			p, q := a.Paths[i].Positions[k], b.Paths[i].Positions[k]
			if p.X != q.X || p.Y != q.Y || p.Z != -q.Z {
				t.Fatalf("body %d sample %d: %+v against mirrored %+v", i+1, k, p, q)
			}
			moved = math.Max(moved, math.Abs(p.Z))
		}
	}
	if moved < 0.1 {
		t.Fatalf("the fixture hardly leaves z = 0 (%g), so the mirror is not exercised", moved)
	}
}

// Rotating, translating and boosting a start moves its history with it:
// x(t) ↦ R x(t) + c + w t. A planar orbit turned off every coordinate
// plane is compared with the planar history it came from.
func TestSpatialHistoriesAreRotationCovariant(t *testing.T) {
	R := rodrigues([3]float64{1, -2, 3}, 0.9)
	shift := engine3.Vec3{X: 0.3, Y: -0.2, Z: 0.5}
	boost := engine3.Vec3{X: 0.01, Y: 0.02, Z: -0.03}
	for _, c := range []struct {
		name string
		dur  float64
		tol  float64
	}{
		// Measured worst differences over 100 units (arm64): figure-eight
		// 9.6·10⁻¹⁰, Routh's triangle 9.2·10⁻¹⁰, hierarchical 4.4·10⁻⁹;
		// the bounds allow about five times that.
		{"figure-eight", 100, 5e-9},
		{"lagrange-routh", 100, 5e-9},
		{"hierarchical", 100, 2e-8},
	} {
		bs := caseNamed(c.name).Bodies
		p, err := Request{Bodies: bs, Duration: c.dur, Samples: 2001}.Prepare()
		if err != nil {
			t.Fatal(err)
		}
		turned := make([]SpatialBody, 3)
		for i, b := range embed(bs) {
			r, v := R.apply(b.Position), R.apply(b.Velocity)
			turned[i] = SpatialBody{Mass: b.Mass,
				Position: engine3.Vec3{X: r.X + shift.X, Y: r.Y + shift.Y, Z: r.Z + shift.Z},
				Velocity: engine3.Vec3{X: v.X + boost.X, Y: v.Y + boost.Y, Z: v.Z + boost.Z}}
		}
		s, err := SpatialRequest{Bodies: turned, Duration: c.dur, Samples: 2001}.Prepare()
		if err != nil {
			t.Fatal(err)
		}
		if s.Terminal.Reason != "end" || p.Terminal.Reason != "end" {
			t.Fatalf("%s: terminals %+v and %+v", c.name, s.Terminal, p.Terminal)
		}
		worst := 0.0
		for i := 0; i < 3; i++ {
			for k := 0; k < p.Available; k++ {
				tt := p.Times[k]
				q := p.Paths[i].Positions[k]
				r := R.apply(engine3.Vec3{X: q.X, Y: q.Y})
				want := engine3.Vec3{X: r.X + shift.X + boost.X*tt, Y: r.Y + shift.Y + boost.Y*tt, Z: r.Z + shift.Z + boost.Z*tt}
				worst = math.Max(worst, dist3(s.Paths[i].Positions[k], want))
			}
		}
		if worst > c.tol {
			t.Errorf("%s: worst difference %.3g from the turned planar history (max %g)", c.name, worst, c.tol)
		}
		// The turned orbit is still planar: its plane is the turned one, and
		// its thickness is rounding.
		n, want := s.Diagnostics.Plane.Normal, R.apply(engine3.Vec3{Z: 1})
		if a := math.Abs(n.X*want.X + n.Y*want.Y + n.Z*want.Z); a < 1-1e-14 {
			t.Errorf("%s: plane normal %+v, want ±%+v", c.name, n, want)
		}
		if s.Diagnostics.Thickness > 1e-10 {
			t.Errorf("%s: a turned planar orbit has thickness %.3g", c.name, s.Diagnostics.Thickness)
		}
		t.Logf("%s: worst %.3g, thickness %.3g", c.name, worst, s.Diagnostics.Thickness)
	}
}

// An inclined Kepler orbit, the planar oracle turned into space: positions
// and velocities at and between steps, and the momentum, angular momentum
// and center of mass, all three components.
func TestInclinedKeplerOrbitMatchesTheOracle(t *testing.T) {
	R := rodrigues([3]float64{0.4, 1, -0.7}, 1.2)
	k := kepler{m1: 0.7, m2: 0.3, a: 1, e: 0.6, c0: [2]float64{0.25, -0.5}, w: [2]float64{0.05, 0.02}}
	turn := func(y []float64) []float64 {
		out := make([]float64, 12)
		for b := 0; b < 4; b++ {
			v := R.apply(engine3.Vec3{X: y[2*b], Y: y[2*b+1]})
			out[3*b], out[3*b+1], out[3*b+2] = v.X, v.Y, v.Z
		}
		return out
	}
	T := k.period()
	s := newSystemIn(3, []float64{0.7, 0.3})
	h := integrate(s, 0, turn(k.at(0)), 10*T, DefaultSettings())
	if h.Terminal.Reason != "end" {
		t.Fatalf("terminal %+v", h.Terminal)
	}
	worstR, worstV := 0.0, 0.0
	check := func(when float64) {
		got, _ := h.State(when)
		want := turn(k.at(when))
		worstR = math.Max(worstR, maxDiff(got, want, 0, 6))
		worstV = math.Max(worstV, maxDiff(got, want, 6, 12))
	}
	for i := 0; i+1 < len(h.ts); i++ {
		check(h.ts[i])
		check((h.ts[i] + h.ts[i+1]) / 2)
	}
	check(10 * T)
	// The planar orbit's bounds (kepler_test.go) at e = 0.6.
	if worstR > 5e-9 || worstV > 1.5e-8 {
		t.Errorf("worst position error %.3g, velocity %.3g", worstR, worstV)
	}
	y0, _ := h.State(0)
	y1, _ := h.State(10 * T)
	p0, p1 := s.momentum(y0), s.momentum(y1)
	l0, l1 := s.angular(y0), s.angular(y1)
	// Momentum changes only by the rounding of each step's equal and
	// opposite forces: 10⁻¹⁵ on arm64 and 2·10⁻¹⁵ on amd64 over ten periods.
	for c := 0; c < 3; c++ {
		near(t, "momentum", p1[c], p0[c], 1e-13)
		near(t, "angular momentum", l1[c], l0[c], 1e-11)
	}
	// The angular momentum lies along the turned z axis.
	n := R.apply(engine3.Vec3{Z: 1})
	ln := math.Sqrt(l0[0]*l0[0] + l0[1]*l0[1] + l0[2]*l0[2])
	near(t, "L along the orbit normal", (l0[0]*n.X+l0[1]*n.Y+l0[2]*n.Z)/ln, 1, 1e-14)
	c1 := s.center(y1)
	w := R.apply(engine3.Vec3{X: 0.05, Y: 0.02})
	c0 := R.apply(engine3.Vec3{X: 0.25, Y: -0.5})
	near(t, "c.z", c1[2], c0.Z+w.Z*10*T, 1e-12)
}

// A tilted head-on fall: bodies 1 and 2 fall together along a line off the
// coordinate planes. The history ends at the floor at the planar case's
// time, between output times, with nothing sampled after it.
func TestSpatialEncounterBetweenOutputTimes(t *testing.T) {
	c := caseNamed("head-on")
	R := rodrigues([3]float64{2, 1, 2}, 0.7)
	bs := embed(c.Bodies)
	for i := range bs {
		bs[i].Position = R.apply(bs[i].Position)
	}
	s, err := SpatialRequest{Bodies: bs, Duration: 2, Samples: 11}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	p, _ := Request{Bodies: c.Bodies, Duration: 2, Samples: 11}.Prepare()
	if s.Terminal.Reason != "encounter" || s.Terminal.Pair != [2]int{1, 2} {
		t.Fatalf("terminal %+v", s.Terminal)
	}
	near(t, "encounter time", s.Terminal.Time, p.Terminal.Time, 1e-9)
	near(t, "separation", s.Terminal.Separation, 1e-4, 1e-9)
	if got := dist3(s.Final.Positions[0], s.Final.Positions[1]); math.Abs(got-s.Terminal.Separation) > 1e-15 {
		t.Errorf("final separation %g, terminal %g", got, s.Terminal.Separation)
	}
	// Samples at 0, 0.2, 0.4: the encounter at 0.4126 falls between 0.4
	// and 0.6.
	if s.Available != 3 || len(s.Paths[0].Positions) != 3 {
		t.Errorf("%d samples available, want 3", s.Available)
	}
}

// Every conserved quantity, all three components, on a nonplanar start
// with momentum out of the plane: the center of mass on its line c₀ + P₀t.
func TestSpatialConservation(t *testing.T) {
	bs := []SpatialBody{
		{Mass: 0.5, Position: engine3.Vec3{X: -0.3, Y: 0.1, Z: 0.2}, Velocity: engine3.Vec3{X: 0.1, Y: -0.6, Z: 0.15}},
		{Mass: 0.3, Position: engine3.Vec3{X: 0.6, Y: -0.2, Z: -0.1}, Velocity: engine3.Vec3{X: -0.2, Y: 0.7, Z: -0.3}},
		{Mass: 0.2, Position: engine3.Vec3{X: 0.1, Y: 0.8, Z: -0.4}, Velocity: engine3.Vec3{X: -0.4, Y: 0.1, Z: 0.4}},
	}
	q := SpatialRequest{Bodies: bs, Duration: 20, Samples: 2001}
	p, err := q.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	s := newSystemIn(3, q.masses())
	y0 := q.initial()
	P := s.momentum(y0)
	if math.Abs(P[2]) < 0.01 {
		t.Fatalf("the fixture's momentum has no z (%v)", P)
	}
	d := p.Diagnostics
	if d.EnergyError > 1e-9 || d.MomentumError > 1e-14 || d.AngularError > 1e-10 || d.CenterError > 1e-13 {
		t.Errorf("conservation %+v", d.Diagnostics)
	}
	// Independently: the angular momentum vector and the center at the
	// end, from the sampled state.
	k := p.Available - 1
	var l, c engine3.Vec3
	for i, m := range q.masses() {
		r, v := p.Paths[i].Positions[k], p.Paths[i].Velocities[k]
		l.X += m * (r.Y*v.Z - r.Z*v.Y)
		l.Y += m * (r.Z*v.X - r.X*v.Z)
		l.Z += m * (r.X*v.Y - r.Y*v.X)
		c.X, c.Y, c.Z = c.X+m*r.X, c.Y+m*r.Y, c.Z+m*r.Z
	}
	L0 := s.angular(y0)
	near(t, "Lx", l.X, L0[0], 1e-10)
	near(t, "Ly", l.Y, L0[1], 1e-10)
	near(t, "Lz", l.Z, L0[2], 1e-10)
	C0 := s.center(y0)
	near(t, "c.z", c.Z, C0[2]+P[2]*20, 1e-12)
	// The reported angular momentum is about the center of mass.
	var lc engine3.Vec3
	for i, b := range bs {
		r := engine3.Vec3{X: b.Position.X - C0[0], Y: b.Position.Y - C0[1], Z: b.Position.Z - C0[2]}
		v := engine3.Vec3{X: b.Velocity.X - P[0], Y: b.Velocity.Y - P[1], Z: b.Velocity.Z - P[2]}
		m := bs[i].Mass
		lc.X += m * (r.Y*v.Z - r.Z*v.Y)
		lc.Y += m * (r.Z*v.X - r.X*v.Z)
		lc.Z += m * (r.X*v.Y - r.Y*v.X)
	}
	if dist3(lc, d.AngularMomentum) > 1e-15 {
		t.Errorf("reported angular momentum %+v, about the center %+v", d.AngularMomentum, lc)
	}
	if d.Thickness < 0.05 {
		t.Errorf("a nonplanar start has thickness only %g", d.Thickness)
	}
}

// The output count never changes the integration: shared times give
// bit-identical spatial samples.
func TestSpatialSamplesDoNotDependOnTheirCount(t *testing.T) {
	bs := []SpatialBody{
		{Mass: 0.5, Position: engine3.Vec3{X: -0.3, Y: 0.1, Z: 0.2}, Velocity: engine3.Vec3{X: 0.1, Y: -0.6, Z: 0.15}},
		{Mass: 0.3, Position: engine3.Vec3{X: 0.6, Y: -0.2, Z: -0.1}, Velocity: engine3.Vec3{X: -0.2, Y: 0.7, Z: -0.3}},
		{Mass: 0.2, Position: engine3.Vec3{X: 0.1, Y: 0.8, Z: -0.4}, Velocity: engine3.Vec3{X: -0.4, Y: 0.1, Z: 0.1}},
	}
	a, _ := SpatialRequest{Bodies: bs, Duration: 10, Samples: 1001}.Prepare()
	b, _ := SpatialRequest{Bodies: bs, Duration: 10, Samples: 2001}.Prepare()
	for k := 0; k < a.Available; k++ {
		if a.Times[k] != b.Times[2*k] {
			t.Fatalf("plan times %d differ", k)
		}
		for i := 0; i < 3; i++ {
			if a.Paths[i].Positions[k] != b.Paths[i].Positions[2*k] || a.Paths[i].Velocities[k] != b.Paths[i].Velocities[2*k] {
				t.Fatalf("sample %d of body %d depends on the count", k, i+1)
			}
		}
	}
}

// A history samples only in its own dimension.
func TestSamplingKeepsItsDimension(t *testing.T) {
	h, err := SpatialRequest{Bodies: embed(caseNamed("figure-eight").Bodies), Duration: 1, Samples: 10}.Integrate()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.Sample(10); err == nil {
		t.Error("a spatial history sampled into planar paths")
	}
	p, _ := Request{Bodies: caseNamed("figure-eight").Bodies, Duration: 1, Samples: 10}.Integrate()
	if _, err := p.SampleSpatial(10); err == nil {
		t.Error("a planar history sampled into spatial paths")
	}
}

// The spent attempt budget at three coordinates fits the retained limit.
func TestSpatialBudgetFitsTheRetainedLimit(t *testing.T) {
	set := DefaultSettings()
	set.Tolerance = 1e-14
	set.DriftBudget = 0
	bs := embed(caseNamed("pythagorean").Bodies)
	bs[0].Velocity.Z = 0.05
	q := SpatialRequest{Bodies: bs, Duration: 100, Samples: maxSamples}
	h, err := q.integrate(set)
	if err != nil {
		t.Fatal(err)
	}
	if h.Terminal.Reason != "exhausted" {
		t.Fatalf("terminal %+v: the fixture should spend the budget", h.Terminal)
	}
	p, err := h.SampleSpatial(maxSamples)
	if err != nil {
		t.Fatal(err)
	}
	if p.Diagnostics.RetainedBytes > maxRetained || p.Diagnostics.RetainedBytes < 30<<20 {
		t.Errorf("retained %d bytes", p.Diagnostics.RetainedBytes)
	}
	t.Logf("exhausted at t = %.2f; %.1f MiB", h.End, float64(p.Diagnostics.RetainedBytes)/(1<<20))
}

// turnedKepler is a planar two-body state (positions then velocities)
// turned into space by R.
func turnedKepler(R rotation, y []float64) []float64 {
	out := make([]float64, 12)
	for b := 0; b < 4; b++ {
		v := R.apply(engine3.Vec3{X: y[2*b], Y: y[2*b+1]})
		out[3*b], out[3*b+1], out[3*b+2] = v.X, v.Y, v.Z
	}
	return out
}

// The planar interior-minimum encounter (events_test.go), turned so the
// orbit stands in a plane through the z axis: the pericenter is found by
// the radial velocity's sign change with its z term.
func TestSpatialEncounterInsideAStep(t *testing.T) {
	R := rodrigues([3]float64{1, 0, 0}, math.Pi/2)
	k := fromApocenter(1, 0.99) // pericenter 0.01
	q := k.a * (1 - k.e)
	set := DefaultSettings()
	set.Floor = q * (1 + 1e-7)
	h := integrate(newSystemIn(3, []float64{0.7, 0.3}), 0, turnedKepler(R, k.at(0)), 10, set)
	if h.Terminal.Reason != "encounter" || h.Terminal.Check != "interior minimum" {
		t.Fatalf("terminal %+v, want an encounter at an interior minimum", h.Terminal)
	}
	near(t, "encounter time", h.End, k.crossing(set.Floor), 1e-7)
	set.Floor = q * (1 - 1e-6)
	h = integrate(newSystemIn(3, []float64{0.7, 0.3}), 0, turnedKepler(R, k.at(0)), 10, set)
	if h.Terminal.Reason != "end" {
		t.Fatalf("near miss ended %+v", h.Terminal)
	}
}

// The step limit in space: each pair's separation over its relative speed
// and its free-fall time, with every coordinate. Here the relative
// velocities are along z alone.
func TestSpatialStepLimit(t *testing.T) {
	m := []float64{0.5, 0.3, 0.2}
	r := [][3]float64{{0, 0, 0}, {1, 0, 0}, {0, 2, 0}}
	v := [][3]float64{{0, 0, 0}, {0, 0, 40}, {0, 0, -1}}
	y := make([]float64, 18)
	for i := range r {
		for a := 0; a < 3; a++ {
			y[3*i+a], y[9+3*i+a] = r[i][a], v[i][a]
		}
	}
	want := math.Inf(1)
	for _, p := range [][2]int{{0, 1}, {0, 2}, {1, 2}} {
		i, j := p[0], p[1]
		d := math.Sqrt(math.Pow(r[j][0]-r[i][0], 2) + math.Pow(r[j][1]-r[i][1], 2) + math.Pow(r[j][2]-r[i][2], 2))
		u := math.Sqrt(math.Pow(v[j][0]-v[i][0], 2) + math.Pow(v[j][1]-v[i][1], 2) + math.Pow(v[j][2]-v[i][2], 2))
		want = math.Min(want, math.Min(d/u, math.Sqrt(d*d*d/(m[i]+m[j]))))
	}
	// Bodies 1 and 2 cross their separation in 1/40.
	near(t, "step limit", newSystemIn(3, m).stepLimit(y), want, 1e-15)
	near(t, "step limit", want, 1.0/40, 1e-15)
}

// The plane's normal is the second moment's least axis, also when two
// eigenvalues are equal, and a block-diagonal moment keeps its axes.
func TestLeastAxis(t *testing.T) {
	if n := leastAxis([3][3]float64{{2, 0, 0}, {0, 2, 0}, {0, 0, 0}}); n != [3]float64{0, 0, 1} {
		t.Errorf("least axis of diag(2, 2, 0): %v", n)
	}
	if n := leastAxis([3][3]float64{{3, 0, 0}, {0, 1, 0}, {0, 0, 2}}); n != [3]float64{0, 1, 0} {
		t.Errorf("least axis of diag(3, 1, 2): %v", n)
	}
	// Equal diagonals with a zero between them, and another entry not zero:
	// the zero is never rotated (0/0 would poison every axis). The xz block
	// [[2, 0.5], [0.5, 1]] has least eigenvalue (3 − √2)/2 along
	// (1, 0, −(1 + √2)).
	e := leastAxis([3][3]float64{{2, 0, 0.5}, {0, 2, 0}, {0.5, 0, 1}})
	w := 1 + math.Sqrt2
	near(t, "|e · axis|", math.Abs(e[0]-w*e[2])/math.Sqrt(1+w*w), 1, 1e-14)
	// R diag(5, 4, 1) Rᵀ has least axis R e₃.
	R := rodrigues([3]float64{2, -1, 0.5}, 0.8)
	var a [3][3]float64
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			for k, e := range []float64{5, 4, 1} {
				a[i][j] += R[i][k] * e * R[j][k]
			}
		}
	}
	n, want := leastAxis(a), R.apply(engine3.Vec3{Z: 1})
	near(t, "|n · R e₃|", math.Abs(n[0]*want.X+n[1]*want.Y+n[2]*want.Z), 1, 1e-14)
}

// Thickness counts the terminal state, which an encounter puts between
// samples: here the only state after the start, and the farthest.
func TestThicknessCountsTheFinalState(t *testing.T) {
	bs := []SpatialBody{
		{Mass: 0.45, Position: engine3.Vec3{X: -0.25}},
		{Mass: 0.45, Position: engine3.Vec3{X: 0.25}},
		{Mass: 0.1, Position: engine3.Vec3{Y: 1}, Velocity: engine3.Vec3{X: 1, Z: 1}},
	}
	// The farthest any body is from this history's plane is at the end.
	p, err := SpatialRequest{Bodies: bs, Duration: 2, Samples: 2}.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	if p.Terminal.Reason != "encounter" || p.Available != 1 {
		t.Fatalf("terminal %+v with %d samples", p.Terminal, p.Available)
	}
	n, c := p.Diagnostics.Plane.Normal, engine3.Vec3{}
	for i, b := range bs {
		r := p.Final.Positions[i]
		c.X, c.Y, c.Z = c.X+b.Mass*r.X, c.Y+b.Mass*r.Y, c.Z+b.Mass*r.Z
	}
	far := 0.0
	for _, r := range p.Final.Positions {
		far = math.Max(far, math.Abs((r.X-c.X)*n.X+(r.Y-c.Y)*n.Y+(r.Z-c.Z)*n.Z))
	}
	if far < 0.01 || p.Diagnostics.Thickness < far {
		t.Errorf("thickness %.3g, the final state alone %.3g", p.Diagnostics.Thickness, far)
	}
	near(t, "thickness time", p.Diagnostics.ThicknessTime, p.Final.Time, 0)
}
