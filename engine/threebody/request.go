package threebody

import (
	"fmt"
	"math"

	"tangentgarden/engine"
)

// Admission limits (docs/mathematics.md#three-body-limits-and-their-reasons).
// They bound the work and storage of a history; they are not accuracy
// claims.
const (
	// About where the heaviest history measured, Burrau's problem in space,
	// fills the memory allowed (t = 8,278 in WASM).
	maxDuration = 10000
	// The longest history sampled evenly. Past it, where even samples would
	// draw visible polygons, the integration's own steps are kept instead.
	sampledDuration = 100
	maxSamples      = 20000
	// A history's starting limits. Nothing measured fails at the first
	// three: a mass of 0 would leave the energy check meaningless, and the
	// others are ten times anything the study's units call for.
	minMass       = 1e-9
	maxCoordinate = 100
	maxSpeed      = 100
	// The closest two bodies may start, ten times the encounter floor.
	// Closer pairs only spend the step budget.
	minStart = 1e-3
	// The steps a long history may attempt: a bound on work, a minute and
	// more of it.
	longAttempts = 20_000_000
	// The retained integration data allowed: accepted or kept steps and
	// samples. A bound on what a phone must hold.
	maxRetained = 64 << 20
)

// Body is one body's mass and initial state, in units with G = 1 and
// total mass 1.
type Body struct {
	Mass     float64    `json:"mass"`
	Position engine.Vec `json:"position"`
	Velocity engine.Vec `json:"velocity"`
}

// Request is three bodies followed for Duration from time 0. Up to 100 the
// history is sampled at Samples evenly spaced physical times from 0 to
// Duration inclusive; past it Samples is not used, and the history keeps
// the integration's own steps (Prepared.Kept).
type Request struct {
	Bodies   []Body  `json:"bodies"`
	Duration float64 `json:"duration"`
	Samples  int     `json:"samples"`
}

func fieldErr(field, format string, args ...any) error {
	return &engine.FieldError{Field: field, Message: fmt.Sprintf(format, args...)}
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

// Validate refuses a request outside the admission limits, naming the
// field: a coordinate on its own path, and the speed and a close start on
// the vector they constrain.
func (q Request) Validate() error {
	bodies := make([]admitted, len(q.Bodies))
	for i, b := range q.Bodies {
		bodies[i] = admitted{b.Mass, [3]float64{b.Position.X, b.Position.Y}, [3]float64{b.Velocity.X, b.Velocity.Y}}
	}
	return validate(2, bodies, q.Duration, q.Samples)
}

// admitted is one body's mass and initial state as admission reads it, in
// either dimension.
type admitted struct {
	mass     float64
	pos, vel [3]float64
}

var axes = [3]string{"x", "y", "z"}

// validate applies the admission limits in d dimensions: three bodies,
// each mass in [10⁻⁹, 1] and the total 1, every coordinate finite and
// within ±100, every velocity component finite and the speed at most 100,
// no two bodies starting closer than 0.001, and the duration and samples.
func validate(d int, bodies []admitted, duration float64, samples int) error {
	if len(bodies) != 3 {
		return fieldErr("bodies", "a three-body study has exactly three bodies")
	}
	total := 0.0
	for i, b := range bodies {
		path := fmt.Sprintf("bodies.%d", i)
		if !finite(b.mass) || b.mass < minMass || b.mass > 1 {
			return fieldErr(path+".mass", "body %d: the mass must be at least 10⁻⁹ and at most 1", i+1)
		}
		total += b.mass
		for c := 0; c < d; c++ {
			if v := b.pos[c]; !finite(v) || math.Abs(v) > maxCoordinate {
				return fieldErr(path+".position."+axes[c], "body %d: the position must be finite and within ±100", i+1)
			}
		}
		for c := 0; c < d; c++ {
			if !finite(b.vel[c]) {
				return fieldErr(path+".velocity."+axes[c], "body %d: the velocity must be finite", i+1)
			}
		}
		if speed := norm(d, b.vel[0], b.vel[1], b.vel[2]); speed > maxSpeed {
			return fieldErr(path+".velocity", "body %d: the speed must be at most 100; it is %.6g", i+1, speed)
		}
	}
	if math.Abs(total-1) > 1e-12 {
		return fieldErr("bodies.2.mass", "the masses must sum to 1; they sum to %.15g", total)
	}
	for j := 1; j < 3; j++ {
		for i := 0; i < j; i++ {
			a, b := bodies[i].pos, bodies[j].pos
			if norm(d, b[0]-a[0], b[1]-a[1], b[2]-a[2]) < minStart {
				return fieldErr(fmt.Sprintf("bodies.%d.position", j), "bodies %d and %d must start at least 0.001 apart", i+1, j+1)
			}
		}
	}
	if !finite(duration) || duration <= 0 || duration > maxDuration {
		return fieldErr("duration", "the duration must be positive and at most 10,000")
	}
	if samples < 2 || samples > maxSamples {
		return fieldErr("samples", "the samples must be 2–20000")
	}
	return nil
}

func (q Request) masses() []float64 {
	m := make([]float64, len(q.Bodies))
	for i, b := range q.Bodies {
		m[i] = b.Mass
	}
	return m
}

func (q Request) initial() []float64 {
	n := len(q.Bodies)
	y := make([]float64, 4*n)
	for i, b := range q.Bodies {
		y[2*i], y[2*i+1] = b.Position.X, b.Position.Y
		y[2*n+2*i], y[2*n+2*i+1] = b.Velocity.X, b.Velocity.Y
	}
	return y
}

// Integrate validates the request and integrates it with the default
// settings into an immutable history.
func (q Request) Integrate() (*History, error) {
	return q.integrate(DefaultSettings())
}

func (q Request) integrate(set Settings) (*History, error) {
	if err := q.Validate(); err != nil {
		return nil, err
	}
	return integrate(newSystem(q.masses()), 0, q.initial(), q.Duration, set), nil
}

// Path is one body's sampled positions and velocities.
type Path struct {
	Positions  []engine.Vec `json:"positions"`
	Velocities []engine.Vec `json:"velocities"`
}

// Final is the state at the history's end, whether or not it falls on a
// sample time.
type Final struct {
	Time       float64      `json:"time"`
	Positions  []engine.Vec `json:"positions"`
	Velocities []engine.Vec `json:"velocities"`
}

// Diagnostics measure the history against the conserved quantities and its
// own budgets. Errors are the largest over the available samples and the
// final state (the kept steps, of a long history): relative energy error;
// linear momentum change; angular
// momentum change relative to Σ m|r||v| at the start (or 1 if that is 0);
// and the center of mass's distance from its straight line c₀ + P₀t.
// Closest is the smallest separation at an accepted step.
type Diagnostics struct {
	Energy        float64 `json:"energy"`
	EnergyError   float64 `json:"energyError"`
	MomentumError float64 `json:"momentumError"`
	AngularError  float64 `json:"angularError"`
	CenterError   float64 `json:"centerError"`
	Closest       float64 `json:"closest"`
	ClosestTime   float64 `json:"closestTime"`
	StepError     float64 `json:"stepError"`
	Tolerance     float64 `json:"tolerance"`
	Floor         float64 `json:"floor"`
	RetainedBytes int     `json:"retainedBytes"`
}

// Prepared is a sampled history: the plan's times, the samples at those up
// to the end (Available of them), each sample's step error as a fraction of
// the tolerance, the final state, and why the history ended. Samples never
// reach past the end; the final state is the only state after the last.
//
// A history longer than 100 has no even samples: Times, Paths and
// StepErrors are empty, and Kept holds the Available steps it keeps, one
// after the other, each its time, the bodies' positions and their
// velocities. Between two of them each body follows the cubic those define
// (see keeping).
type Prepared struct {
	Times       []float64   `json:"times"`
	Available   int         `json:"available"`
	Paths       []Path      `json:"paths"`
	StepErrors  []float64   `json:"stepErrors"`
	Kept        []float64   `json:"kept,omitempty"`
	Final       Final       `json:"final"`
	Terminal    Terminal    `json:"terminal"`
	Accepted    int         `json:"accepted"`
	Rejected    int         `json:"rejected"`
	Attempts    int         `json:"attempts"`
	Diagnostics Diagnostics `json:"diagnostics"`
}

// Times is the sampling plan: n evenly spaced times from 0 to duration.
func Times(duration float64, n int) []float64 {
	out := make([]float64, n)
	for k := range out {
		out[k] = duration * float64(k) / float64(n-1)
	}
	out[n-1] = duration
	return out
}

// Retained is the history's retained bytes: its steps' times, errors and
// states.
func (h *History) Retained() int { return len(h.ts) * (2 + len(h.ys[0])) * 8 }

// Prepare integrates and samples a request, or follows a long one.
func (q Request) Prepare() (*Prepared, error) {
	if q.Duration > sampledDuration {
		f, err := q.Follow()
		if err != nil {
			return nil, err
		}
		return f.wait().(*Prepared), nil
	}
	h, err := q.Integrate()
	if err != nil {
		return nil, err
	}
	return h.Sample(q.Samples)
}

// Sample evaluates the history at its plan's times, up to its end.
func (h *History) Sample(n int) (*Prepared, error) {
	nb := h.sys.n
	if h.sys.d != 2 {
		return nil, errDimension
	}
	out := &Prepared{Paths: make([]Path, nb), Terminal: h.Terminal, Accepted: h.Accepted, Rejected: h.Rejected, Attempts: h.Attempts}
	at := func(y []float64, i int) (engine.Vec, engine.Vec) {
		return engine.Vec{X: y[2*i], Y: y[2*i+1]}, engine.Vec{X: y[2*nb+2*i], Y: y[2*nb+2*i+1]}
	}
	sm, err := h.sample(n, func(y []float64) {
		for i := 0; i < nb; i++ {
			r, v := at(y, i)
			out.Paths[i].Positions = append(out.Paths[i].Positions, r)
			out.Paths[i].Velocities = append(out.Paths[i].Velocities, v)
		}
	}, nil)
	if err != nil {
		return nil, err
	}
	out.Times, out.Available, out.StepErrors, out.Diagnostics = sm.times, sm.available, sm.stepErrors, sm.diagnostics
	if sm.final != nil {
		out.Final = Final{Time: h.End}
		for i := 0; i < nb; i++ {
			r, v := at(sm.final, i)
			out.Final.Positions = append(out.Final.Positions, r)
			out.Final.Velocities = append(out.Final.Velocities, v)
		}
	}
	return out, nil
}

// sampling is a history evaluated at its plan, in either dimension: the
// times, the samples available, their step errors, the final state (nil
// when the history has no state) and the diagnostics.
type sampling struct {
	times       []float64
	available   int
	stepErrors  []float64
	final       []float64
	diagnostics Diagnostics
}

// sample evaluates the history at n evenly spaced times up to its end,
// handing each state to emit in order, and measures it. Each sample and
// the final state are also handed to also, when given, with their time.
func (h *History) sample(n int, emit func(y []float64), also func(t float64, y []float64)) (sampling, error) {
	if n < 2 || n > maxSamples {
		return sampling{}, fieldErr("samples", "the samples must be 2–20000")
	}
	s, nb, dim := h.sys, h.sys.n, h.sys.d
	times := Times(h.hi-h.t0, n)
	for k := range times {
		times[k] += h.t0
	}
	out := sampling{times: times}
	if len(h.ys) == 0 {
		return out, nil
	}
	k3 := func(v [3]float64) float64 { return norm(3, v[0], v[1], v[2]) }
	y0 := h.ys[0]
	e0, p0, l0, c0 := s.energy(y0), s.momentum(y0), s.angular(y0), s.center(y0)
	lscale := 0.0
	for i, m := range s.m {
		r, v := dim*i, dim*nb+dim*i
		lscale += m * norm(dim, y0[r], y0[r+1], z(dim, y0, r)) * norm(dim, y0[v], y0[v+1], z(dim, y0, v))
	}
	if lscale == 0 {
		lscale = 1
	}
	d := &out.diagnostics
	d.Energy, d.Tolerance, d.Floor = e0, h.settings.Tolerance, h.settings.Floor
	measure := func(t float64, y []float64) {
		d.EnergyError = math.Max(d.EnergyError, math.Abs(s.energy(y)-e0)/math.Abs(e0))
		p := s.momentum(y)
		d.MomentumError = math.Max(d.MomentumError, norm(dim, p[0]-p0[0], p[1]-p0[1], p[2]-p0[2]))
		l := s.angular(y)
		d.AngularError = math.Max(d.AngularError, k3([3]float64{l[0] - l0[0], l[1] - l0[1], l[2] - l0[2]})/lscale)
		c := s.center(y)
		w := t - h.t0
		d.CenterError = math.Max(d.CenterError, norm(dim, c[0]-c0[0]-p0[0]*w, c[1]-c0[1]-p0[1]*w, c[2]-c0[2]-p0[2]*w))
		if also != nil {
			also(t, y)
		}
	}
	for k, t := range times {
		if t > h.End {
			break
		}
		y, _ := h.State(t)
		out.available++
		emit(y)
		out.stepErrors = append(out.stepErrors, h.sizes[h.stepAt(t)])
		measure(times[k], y)
	}
	out.final, _ = h.State(h.End)
	measure(h.End, out.final)
	d.Closest = math.Inf(1)
	for k, y := range h.ys {
		if c, _ := s.closest(y); c < d.Closest {
			d.Closest, d.ClosestTime = c, h.ts[k]
		}
	}
	for _, e := range out.stepErrors {
		d.StepError = math.Max(d.StepError, e)
	}
	d.RetainedBytes = h.Retained() + out.available*(1+2*dim*nb)*8 + len(times)*8
	if d.RetainedBytes > maxRetained {
		return sampling{}, fmt.Errorf("the history needs %d bytes, more than the 64 MiB allowed", d.RetainedBytes)
	}
	return out, nil
}

// stepAt is the index of the step that holds t: the accepted step whose
// error the dense state at t carries. A state at a step's start is that
// step's accepted state, which carries the previous step's error.
func (h *History) stepAt(t float64) int {
	k, top := 0, len(h.ts)-1
	for k < top {
		mid := (k + top + 1) / 2
		if h.ts[mid] <= t {
			k = mid
		} else {
			top = mid - 1
		}
	}
	if k+1 < len(h.ts) && t > h.ts[k] {
		return k + 1
	}
	return k
}
