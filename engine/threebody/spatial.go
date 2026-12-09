package threebody

import (
	"errors"
	"math"

	"tangentgarden/engine3"
)

// SpatialBody is one body's mass and initial state in space, in units
// with G = 1 and total mass 1.
type SpatialBody struct {
	Mass     float64      `json:"mass"`
	Position engine3.Vec3 `json:"position"`
	Velocity engine3.Vec3 `json:"velocity"`
}

// SpatialRequest is three bodies in space followed for Duration from time
// 0, sampled or keeping its steps as a planar request is: the planar request's plan, limits and events, with eighteen
// state components.
type SpatialRequest struct {
	Bodies   []SpatialBody `json:"bodies"`
	Duration float64       `json:"duration"`
	Samples  int           `json:"samples"`
}

// Validate refuses a request outside the admission limits, naming the
// field: each coordinate within ±100, the speed |v| ≤ 100 and the closest
// start 0.001 measured in space, and the planar request's masses, duration
// and samples.
func (q SpatialRequest) Validate() error {
	bodies := make([]admitted, len(q.Bodies))
	for i, b := range q.Bodies {
		p, v := b.Position, b.Velocity
		bodies[i] = admitted{b.Mass, [3]float64{p.X, p.Y, p.Z}, [3]float64{v.X, v.Y, v.Z}}
	}
	return validate(3, bodies, q.Duration, q.Samples)
}

func (q SpatialRequest) masses() []float64 {
	m := make([]float64, len(q.Bodies))
	for i, b := range q.Bodies {
		m[i] = b.Mass
	}
	return m
}

func (q SpatialRequest) initial() []float64 {
	n := len(q.Bodies)
	y := make([]float64, 6*n)
	for i, b := range q.Bodies {
		y[3*i], y[3*i+1], y[3*i+2] = b.Position.X, b.Position.Y, b.Position.Z
		y[3*n+3*i], y[3*n+3*i+1], y[3*n+3*i+2] = b.Velocity.X, b.Velocity.Y, b.Velocity.Z
	}
	return y
}

// Integrate validates the request and integrates it with the default
// settings into an immutable history.
func (q SpatialRequest) Integrate() (*History, error) { return q.integrate(DefaultSettings()) }

func (q SpatialRequest) integrate(set Settings) (*History, error) {
	if err := q.Validate(); err != nil {
		return nil, err
	}
	return integrate(newSystemIn(3, q.masses()), 0, q.initial(), q.Duration, set), nil
}

// Prepare integrates and samples a request, or follows a long one.
func (q SpatialRequest) Prepare() (*SpatialPrepared, error) {
	if q.Duration > sampledDuration {
		f, err := q.Follow()
		if err != nil {
			return nil, err
		}
		return f.wait().(*SpatialPrepared), nil
	}
	h, err := q.Integrate()
	if err != nil {
		return nil, err
	}
	return h.SampleSpatial(q.Samples)
}

// SpatialPath is one body's sampled positions and velocities in space.
type SpatialPath struct {
	Positions  []engine3.Vec3 `json:"positions"`
	Velocities []engine3.Vec3 `json:"velocities"`
}

// SpatialFinal is the state at the history's end.
type SpatialFinal struct {
	Time       float64        `json:"time"`
	Positions  []engine3.Vec3 `json:"positions"`
	Velocities []engine3.Vec3 `json:"velocities"`
}

// Plane is the plane a spatial history lies closest to. It passes through
// the starting center of mass and moves with it, and its normal is the
// least principal axis of the mass-weighted second moment
// Σ m (r − c)(r − c)ᵀ of every body about the moving center of mass c, at
// every sample and the final state, or over a long history's kept steps,
// each weighted by the time about it. It is a property of the whole sampled
// history, not of the start: a planar motion lies in it to rounding, in
// whatever plane, and so does a motion with zero angular momentum, which
// three bodies keep in one plane.
type Plane struct {
	Center engine3.Vec3 `json:"center"`
	Normal engine3.Vec3 `json:"normal"`
}

// SpatialDiagnostics are the planar diagnostics, with the angular momentum
// error the vector's |L − L₀| relative to Σ m|r||v| and the momentum and
// center errors measured in space, and: AngularMomentum, the starting
// angular momentum about the center of mass (the invariable plane's
// normal, when it is not zero); the history's Plane; and Thickness, the
// largest distance of any body from that plane at the samples and the
// final state, with the time it was reached.
type SpatialDiagnostics struct {
	Diagnostics
	AngularMomentum engine3.Vec3 `json:"angularMomentum"`
	Plane           Plane        `json:"plane"`
	Thickness       float64      `json:"thickness"`
	ThicknessTime   float64      `json:"thicknessTime"`
}

// SpatialPrepared is a sampled spatial history, as Prepared is a planar
// one: the plan's times, the samples up to the end (Available of them),
// each sample's step error, the final state and the terminal.
type SpatialPrepared struct {
	Times       []float64          `json:"times"`
	Available   int                `json:"available"`
	Paths       []SpatialPath      `json:"paths"`
	StepErrors  []float64          `json:"stepErrors"`
	Kept        []float64          `json:"kept,omitempty"`
	Final       SpatialFinal       `json:"final"`
	Terminal    Terminal           `json:"terminal"`
	Accepted    int                `json:"accepted"`
	Rejected    int                `json:"rejected"`
	Attempts    int                `json:"attempts"`
	Diagnostics SpatialDiagnostics `json:"diagnostics"`
}

var errDimension = errors.New("the history is sampled in its own dimension")

// leastAxis is the unit eigenvector of the symmetric matrix a with the
// smallest eigenvalue, by cyclic Jacobi rotations. A zero off-diagonal
// entry is never rotated, so a matrix already block-diagonal keeps its
// axes exactly: a history at z = 0 has the normal (0, 0, 1).
func leastAxis(a [3][3]float64) [3]float64 {
	v := [3][3]float64{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}
	for sweep := 0; sweep < 64; sweep++ {
		off := math.Abs(a[0][1]) + math.Abs(a[0][2]) + math.Abs(a[1][2])
		if off == 0 || off <= 1e-30*(math.Abs(a[0][0])+math.Abs(a[1][1])+math.Abs(a[2][2])) {
			break
		}
		for _, pq := range [3][2]int{{0, 1}, {0, 2}, {1, 2}} {
			p, q := pq[0], pq[1]
			if a[p][q] == 0 {
				continue
			}
			theta := (a[q][q] - a[p][p]) / (2 * a[p][q])
			t := math.Copysign(1, theta) / (math.Abs(theta) + math.Sqrt(theta*theta+1))
			c := 1 / math.Sqrt(t*t+1)
			sn := t * c
			for k := 0; k < 3; k++ {
				akp, akq := a[k][p], a[k][q]
				a[k][p], a[k][q] = c*akp-sn*akq, sn*akp+c*akq
			}
			for k := 0; k < 3; k++ {
				apk, aqk := a[p][k], a[q][k]
				a[p][k], a[q][k] = c*apk-sn*aqk, sn*apk+c*aqk
			}
			for k := 0; k < 3; k++ {
				vkp, vkq := v[k][p], v[k][q]
				v[k][p], v[k][q] = c*vkp-sn*vkq, sn*vkp+c*vkq
			}
		}
	}
	least := 0
	for k := 1; k < 3; k++ {
		if a[k][k] < a[least][least] {
			least = k
		}
	}
	n := [3]float64{v[0][least], v[1][least], v[2][least]}
	l := length(n)
	return [3]float64{n[0] / l, n[1] / l, n[2] / l}
}

func cross(a, b [3]float64) [3]float64 {
	return [3]float64{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}

func length(a [3]float64) float64 { return norm(3, a[0], a[1], a[2]) }

// angularAbout is the angular momentum about the center of mass.
func (s *system) angularAbout(y []float64) [3]float64 {
	k := 3 * s.n
	c, p := s.center(y), s.momentum(y)
	total := 0.0
	for _, m := range s.m {
		total += m
	}
	var l [3]float64
	for i, m := range s.m {
		r := [3]float64{y[3*i] - c[0], y[3*i+1] - c[1], y[3*i+2] - c[2]}
		v := [3]float64{y[k+3*i] - p[0]/total, y[k+3*i+1] - p[1]/total, y[k+3*i+2] - p[2]/total}
		x := cross(r, v)
		for q := range l {
			l[q] += m * x[q]
		}
	}
	return l
}

// SampleSpatial evaluates a spatial history at its plan's times, up to its
// end.
func (h *History) SampleSpatial(n int) (*SpatialPrepared, error) {
	s, nb := h.sys, h.sys.n
	if s.d != 3 {
		return nil, errDimension
	}
	out := &SpatialPrepared{Paths: make([]SpatialPath, nb), Terminal: h.Terminal, Accepted: h.Accepted, Rejected: h.Rejected, Attempts: h.Attempts}
	at := func(y []float64, i int) (engine3.Vec3, engine3.Vec3) {
		v := 3*nb + 3*i
		return engine3.Vec3{X: y[3*i], Y: y[3*i+1], Z: y[3*i+2]}, engine3.Vec3{X: y[v], Y: y[v+1], Z: y[v+2]}
	}
	// The second moment about the moving center of mass, at every sample
	// and the final state.
	var moment [3][3]float64
	second := func(_ float64, y []float64) {
		c := s.center(y)
		for i, m := range s.m {
			r := [3]float64{y[3*i] - c[0], y[3*i+1] - c[1], y[3*i+2] - c[2]}
			for p := 0; p < 3; p++ {
				for q := 0; q < 3; q++ {
					moment[p][q] += m * r[p] * r[q]
				}
			}
		}
	}
	sm, err := h.sample(n, func(y []float64) {
		for i := 0; i < nb; i++ {
			r, v := at(y, i)
			out.Paths[i].Positions = append(out.Paths[i].Positions, r)
			out.Paths[i].Velocities = append(out.Paths[i].Velocities, v)
		}
	}, second)
	if err != nil {
		return nil, err
	}
	d := &out.Diagnostics
	out.Times, out.Available, out.StepErrors, d.Diagnostics = sm.times, sm.available, sm.stepErrors, sm.diagnostics
	if sm.final == nil {
		return out, nil
	}
	l := s.angularAbout(h.ys[0])
	d.AngularMomentum = engine3.Vec3{X: l[0], Y: l[1], Z: l[2]}
	out.Final = SpatialFinal{Time: h.End}
	for i := 0; i < nb; i++ {
		r, v := at(sm.final, i)
		out.Final.Positions = append(out.Final.Positions, r)
		out.Final.Velocities = append(out.Final.Velocities, v)
	}
	nv := leastAxis(moment)
	c0 := s.center(h.ys[0])
	d.Plane = Plane{Center: engine3.Vec3{X: c0[0], Y: c0[1], Z: c0[2]}, Normal: engine3.Vec3{X: nv[0], Y: nv[1], Z: nv[2]}}
	thick := func(t float64, rs []engine3.Vec3) {
		var c [3]float64
		for i, r := range rs {
			c[0], c[1], c[2] = c[0]+s.m[i]*r.X, c[1]+s.m[i]*r.Y, c[2]+s.m[i]*r.Z
		}
		total := 0.0
		for _, m := range s.m {
			total += m
		}
		for _, r := range rs {
			off := math.Abs((r.X-c[0]/total)*nv[0] + (r.Y-c[1]/total)*nv[1] + (r.Z-c[2]/total)*nv[2])
			if off > d.Thickness {
				d.Thickness, d.ThicknessTime = off, t
			}
		}
	}
	rs := make([]engine3.Vec3, nb)
	for k := 0; k < out.Available; k++ {
		for i := range rs {
			rs[i] = out.Paths[i].Positions[k]
		}
		thick(out.Times[k], rs)
	}
	thick(h.End, out.Final.Positions)
	return out, nil
}
