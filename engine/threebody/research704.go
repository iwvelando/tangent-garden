package threebody

import (
	"errors"
	"fmt"
	"math"

	"tangentgarden/engine"
	"tangentgarden/engine3"
)

// #704 research: a history longer than the study's 100 time units. It is
// the study's own integration, taken in slices so it can report progress,
// and it keeps only the accepted steps that its drawing needs: between two
// kept steps each body follows the cubic with their positions and
// velocities, and every step left out lies within a tolerance of it.

// The research limits, past which a run stops as the study's own do.
const (
	longDuration  = 100_000
	LongAttempts  = 20_000_000
	LongTolerance = 1e-5
)

// The admission limits a long history keeps in place of the study's.
var longAdmission = admission{mass: 1e-9, coordinate: 100, speed: 100, start: 1e-3}

type node struct {
	t    float64
	y    []float64
	size float64
}

// Long is a long history being integrated.
type Long struct {
	sys     *system
	h       *History
	r       *run
	tol     float64
	nodes   []node
	pending []node
	// The closest approach at an accepted step, and the largest
	// conservation errors at a kept one.
	diag   Diagnostics
	y0     []float64
	lscale float64
	full   bool
}

// NewLong begins a history of bodies with masses m from y0.
func NewLong(d int, m, y0 []float64, duration, tol float64, attempts int) *Long {
	set := DefaultSettings()
	set.MaxAttempts = attempts
	l := &Long{sys: newSystemIn(d, m), h: &History{}, tol: tol, y0: y0}
	l.diag = Diagnostics{Closest: math.Inf(1), Tolerance: set.Tolerance, Floor: set.Floor, Energy: l.sys.energy(y0)}
	nb := l.sys.n
	for i, mi := range m {
		r, v := d*i, d*nb+d*i
		l.lscale += mi * norm(d, y0[r], y0[r+1], z(d, y0, r)) * norm(d, y0[v], y0[v+1], z(d, y0, v))
	}
	if l.lscale == 0 {
		l.lscale = 1
	}
	l.r = begin(l.h, l.sys, 0, y0, duration, set, l.keep)
	return l
}

// keep takes one accepted step: the last one still pending is kept when the
// cubic past it would stray.
func (l *Long) keep(t float64, y []float64, size float64) {
	if size > l.diag.StepError {
		l.diag.StepError = size
	}
	if c, _ := l.sys.closest(y); c < l.diag.Closest {
		l.diag.Closest, l.diag.ClosestTime = c, t
	}
	n := node{t, y, size}
	if len(l.nodes) == 0 {
		l.take(n)
		return
	}
	if p := len(l.pending); p > 0 && !l.fits(n) {
		l.take(l.pending[p-1])
		l.pending = l.pending[:0]
	}
	l.pending = append(l.pending, n)
}

// fits reports whether the cubic from the last node kept to b passes within
// the tolerance of the pending steps it would replace, checked at their
// quarters.
func (l *Long) fits(b node) bool {
	a, p, c := l.nodes[len(l.nodes)-1], l.pending, l.sys.d*l.sys.n
	if len(p) >= 512 {
		return false
	}
	for _, q := range [3]int{1, 2, 3} {
		k := min(len(p)-1, q*len(p)/4)
		// A close pair is followed as finely as its own size asks.
		near, _ := l.sys.closest(p[k].y)
		if cubicMiss(c, a, b, p[k].t, p[k].y) > math.Min(l.tol, 1e-4*near) {
			return false
		}
	}
	return true
}

// cubicMiss is the largest distance in any of the first c components
// between y and the cubic from a to b at t.
func cubicMiss(c int, a, b node, t float64, y []float64) float64 {
	h := b.t - a.t
	s := (t - a.t) / h
	h00, h10 := (1+2*s)*(1-s)*(1-s), s*(1-s)*(1-s)*h
	h01, h11 := s*s*(3-2*s), s*s*(s-1)*h
	worst := 0.0
	for q := 0; q < c; q++ {
		worst = math.Max(worst, math.Abs(h00*a.y[q]+h10*a.y[c+q]+h01*b.y[q]+h11*b.y[c+q]-y[q]))
	}
	return worst
}

// take keeps a step, measured against the conserved quantities.
func (l *Long) take(n node) {
	l.nodes = append(l.nodes, n)
	l.measure(n.t, n.y)
}

func (l *Long) measure(t float64, y []float64) {
	s, d := l.sys, &l.diag
	e0 := d.Energy
	d.EnergyError = math.Max(d.EnergyError, math.Abs(s.energy(y)-e0)/math.Abs(e0))
	p, p0 := s.momentum(y), s.momentum(l.y0)
	d.MomentumError = math.Max(d.MomentumError, length([3]float64{p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]}))
	a, a0 := s.angular(y), s.angular(l.y0)
	d.AngularError = math.Max(d.AngularError, length([3]float64{a[0] - a0[0], a[1] - a0[1], a[2] - a0[2]})/l.lscale)
	c, c0 := s.center(y), s.center(l.y0)
	d.CenterError = math.Max(d.CenterError, length([3]float64{c[0] - c0[0] - p0[0]*t, c[1] - c0[1] - p0[1]*t, c[2] - c0[2] - p0[2]*t}))
}

func (l *Long) bytes() int { return (len(l.nodes) + 1) * (2 + 2*l.sys.d*l.sys.n) * 8 }

// Advance takes at most n attempted steps and reports whether the history
// has ended: where it would have, or where its kept steps fill the memory
// allowed.
func (l *Long) Advance(n int) bool {
	done := l.r.advance(n)
	if !done && l.bytes() > maxRetained {
		l.h.Terminal = Terminal{Reason: "exhausted", Check: "memory", Time: l.h.End}
		l.r.done, l.full, done = true, true, true
	}
	if done && len(l.pending) > 0 {
		l.take(l.pending[len(l.pending)-1])
		l.pending = nil
	}
	return done
}

func (l *Long) Terminal() Terminal { return l.h.Terminal }

// Time and Attempts are how far the run has come.
func (l *Long) Time() float64 { return l.h.End }
func (l *Long) Attempts() int { return l.h.Attempts }

// LongRequest is a long planar or spatial history, or a planar one and its
// twin.
type LongRequest struct {
	Request   *Request        `json:"request,omitempty"`
	Spatial   *SpatialRequest `json:"spatial,omitempty"`
	Twin      *Twin           `json:"twin,omitempty"`
	Tolerance float64         `json:"tolerance"`
}

func longBodies(q LongRequest) (int, []admitted, float64, error) {
	if q.Spatial != nil {
		out := make([]admitted, len(q.Spatial.Bodies))
		for i, b := range q.Spatial.Bodies {
			p, v := b.Position, b.Velocity
			out[i] = admitted{b.Mass, [3]float64{p.X, p.Y, p.Z}, [3]float64{v.X, v.Y, v.Z}}
		}
		return 3, out, q.Spatial.Duration, nil
	}
	if q.Request == nil {
		return 0, nil, 0, errors.New("a long history needs three bodies")
	}
	out := make([]admitted, len(q.Request.Bodies))
	for i, b := range q.Request.Bodies {
		out[i] = admitted{b.Mass, [3]float64{b.Position.X, b.Position.Y}, [3]float64{b.Velocity.X, b.Velocity.Y}}
	}
	return 2, out, q.Request.Duration, nil
}

func validateLong(q LongRequest) error {
	d, bodies, duration, err := longBodies(q)
	if err != nil {
		return err
	}
	if !finite(duration) || duration <= 0 || duration > longDuration {
		return fieldErr("duration", "the duration must be positive and at most %d", longDuration)
	}
	if q.Tolerance < 1e-9 || q.Tolerance > 1e-2 {
		return errors.New("the drawing tolerance must be 10⁻⁹–10⁻²")
	}
	return admitWithin(longAdmission, d, bodies, 1, 2)
}

// LongRun is a long request's runs, one after the other: the history's and,
// comparing, its twin's.
type LongRun struct {
	q    LongRequest
	runs []*Long
	at   int
	twin []Body
}

// Begin validates a long request and starts it.
func (q LongRequest) Begin() (*LongRun, error) {
	if q.Tolerance == 0 {
		q.Tolerance = LongTolerance
	}
	if err := validateLong(q); err != nil {
		return nil, err
	}
	out := &LongRun{q: q}
	if q.Spatial != nil {
		out.runs = []*Long{NewLong(3, q.Spatial.masses(), q.Spatial.initial(), q.Spatial.Duration, q.Tolerance, LongAttempts)}
		return out, nil
	}
	out.runs = []*Long{NewLong(2, q.Request.masses(), q.Request.initial(), q.Request.Duration, q.Tolerance, LongAttempts)}
	if q.Twin != nil {
		if err := q.Twin.Validate(); err != nil {
			return nil, err
		}
		t := *q.Request
		t.Bodies = q.Twin.Apply(t.Bodies)
		if err := validateLong(LongRequest{Request: &t, Tolerance: q.Tolerance}); err != nil {
			var named *engine.FieldError
			if errors.As(err, &named) {
				return nil, fieldErr("twin.size", "the twin's starting state is refused: %s", named.Message)
			}
			return nil, err
		}
		out.twin = t.Bodies
		out.runs = append(out.runs, NewLong(2, t.masses(), t.initial(), t.Duration, q.Tolerance, LongAttempts))
	}
	return out, nil
}

// Advance takes at most n attempted steps and reports whether every run has
// ended.
func (r *LongRun) Advance(n int) bool {
	if r.at < len(r.runs) && r.runs[r.at].Advance(n) {
		r.at++
	}
	return r.at == len(r.runs)
}

// Progress is the fraction of the physical time asked for that is done, and
// the steps attempted.
func (r *LongRun) Progress() (float64, int) {
	p, a := 0.0, 0
	for i, l := range r.runs {
		if i < r.at {
			p++
		} else {
			p += l.Time() / (l.h.hi - l.h.t0)
		}
		a += l.Attempts()
	}
	return p / float64(len(r.runs)), a
}

// Nodes are the kept steps in all.
func (r *LongRun) Nodes() int {
	n := 0
	for _, l := range r.runs {
		n += len(l.nodes)
	}
	return n
}

// LongPrepared is a long planar history as the study's Prepared, with its
// kept steps in place of evenly spaced samples: Kept holds, step after step,
// the time, the bodies' positions and their velocities.
type LongPrepared struct {
	Prepared
	Kept []float64 `json:"kept"`
}

// LongSpatial is a long spatial one.
type LongSpatial struct {
	SpatialPrepared
	Kept []float64 `json:"kept"`
}

func flat(nodes []node) []float64 {
	out := make([]float64, 0, len(nodes)*(1+len(nodes[0].y)))
	for _, n := range nodes {
		out = append(append(out, n.t), n.y...)
	}
	return out
}

// LongPair is a long history and its twin, both at the union of their kept
// steps' times.
type LongPair struct {
	Reference  *LongPrepared `json:"reference"`
	Twin       *LongPrepared `json:"twin"`
	Bodies     []Body        `json:"bodies"`
	Comparison Comparison    `json:"comparison"`
}

// Finish is the run's result, once every run has ended.
func (r *LongRun) Finish() (any, error) {
	if r.at < len(r.runs) {
		return nil, errors.New("the history is still being integrated")
	}
	for _, l := range r.runs {
		if len(l.nodes) == 0 {
			return nil, errors.New("the starting forces are not finite")
		}
	}
	if r.q.Spatial != nil {
		return r.runs[0].spatial(), nil
	}
	if r.q.Twin == nil {
		return r.runs[0].planar(r.runs[0].nodes), nil
	}
	return r.pair()
}

func (l *Long) planar(nodes []node) *LongPrepared {
	out := &LongPrepared{Kept: flat(nodes)}
	nb := l.sys.n
	at := func(y []float64, i int) (engine.Vec, engine.Vec) {
		return engine.Vec{X: y[2*i], Y: y[2*i+1]}, engine.Vec{X: y[2*nb+2*i], Y: y[2*nb+2*i+1]}
	}
	last := nodes[len(nodes)-1]
	out.Final = Final{Time: last.t}
	for i := 0; i < nb; i++ {
		p, v := at(last.y, i)
		out.Final.Positions, out.Final.Velocities = append(out.Final.Positions, p), append(out.Final.Velocities, v)
	}
	out.Available = len(nodes)
	l.totals(&out.Terminal, &out.Accepted, &out.Rejected, &out.Attempts, &out.Diagnostics, len(nodes))
	return out
}

func (l *Long) totals(t *Terminal, accepted, rejected, attempts *int, d *Diagnostics, n int) {
	*t, *accepted, *rejected, *attempts = l.h.Terminal, l.h.Accepted, l.h.Rejected, l.h.Attempts
	*d = l.diag
	d.RetainedBytes = n * (2 + 2*l.sys.d*l.sys.n) * 8
}

func (l *Long) spatial() *LongSpatial {
	s, nb, nodes := l.sys, l.sys.n, l.nodes
	out := &LongSpatial{Kept: flat(nodes)}
	at := func(y []float64, i int) (engine3.Vec3, engine3.Vec3) {
		v := 3*nb + 3*i
		return engine3.Vec3{X: y[3*i], Y: y[3*i+1], Z: y[3*i+2]}, engine3.Vec3{X: y[v], Y: y[v+1], Z: y[v+2]}
	}
	// The second moment, each kept step weighted by the time about it, as
	// evenly spaced samples weigh it.
	var moment [3][3]float64
	for k, n := range nodes {
		lo, hi := nodes[max(0, k-1)].t, nodes[min(len(nodes)-1, k+1)].t
		c := s.center(n.y)
		for i, m := range s.m {
			r := [3]float64{n.y[3*i] - c[0], n.y[3*i+1] - c[1], n.y[3*i+2] - c[2]}
			for p := 0; p < 3; p++ {
				for q := 0; q < 3; q++ {
					moment[p][q] += (hi - lo) * m * r[p] * r[q]
				}
			}
		}
	}
	last := nodes[len(nodes)-1]
	out.Final = SpatialFinal{Time: last.t}
	for i := 0; i < nb; i++ {
		p, v := at(last.y, i)
		out.Final.Positions, out.Final.Velocities = append(out.Final.Positions, p), append(out.Final.Velocities, v)
	}
	out.Available = len(nodes)
	d := &out.Diagnostics
	l.totals(&out.Terminal, &out.Accepted, &out.Rejected, &out.Attempts, &d.Diagnostics, len(nodes))
	lm := s.angularAbout(nodes[0].y)
	d.AngularMomentum = engine3.Vec3{X: lm[0], Y: lm[1], Z: lm[2]}
	nv := leastAxis(moment)
	c0 := s.center(nodes[0].y)
	d.Plane = Plane{Center: engine3.Vec3{X: c0[0], Y: c0[1], Z: c0[2]}, Normal: engine3.Vec3{X: nv[0], Y: nv[1], Z: nv[2]}}
	for _, n := range nodes {
		c := s.center(n.y)
		for i := 0; i < nb; i++ {
			off := math.Abs((n.y[3*i]-c[0])*nv[0] + (n.y[3*i+1]-c[1])*nv[1] + (n.y[3*i+2]-c[2])*nv[2])
			if off > d.Thickness {
				d.Thickness, d.ThicknessTime = off, n.t
			}
		}
	}
	return out
}

// pair integrates both again to evaluate each at the other's kept times,
// so their separation is the integration's and never the cubics'.
func (r *LongRun) pair() (*LongPair, error) {
	a, b := r.runs[0], r.runs[1]
	var times []float64
	end := math.Min(a.Time(), b.Time())
	for i, j := 0, 0; i < len(a.nodes) || j < len(b.nodes); {
		switch {
		case j == len(b.nodes) || i < len(a.nodes) && a.nodes[i].t < b.nodes[j].t:
			times = append(times, a.nodes[i].t)
			i++
		case i == len(a.nodes) || b.nodes[j].t < a.nodes[i].t:
			times = append(times, b.nodes[j].t)
			j++
		default:
			times = append(times, a.nodes[i].t)
			i, j = i+1, j+1
		}
	}
	na, nb := a.at(times), b.at(times)
	if bytes := (len(na) + len(nb)) * 14 * 8; bytes > maxRetained {
		return nil, fmt.Errorf("the pair needs %d bytes, more than the 64 MiB allowed", bytes)
	}
	out := &LongPair{Reference: a.planar(na), Twin: b.planar(nb), Bodies: r.twin}
	c := &out.Comparison
	for _, th := range crossingThresholds {
		c.Crossings = append(c.Crossings, Crossing{Threshold: th})
	}
	for k := 0; k < len(na) && k < len(nb) && na[k].t <= end; k++ {
		sep, speed := 0.0, 0.0
		for i := 0; i < 3; i++ {
			sep = math.Max(sep, math.Hypot(nb[k].y[2*i]-na[k].y[2*i], nb[k].y[2*i+1]-na[k].y[2*i+1]))
			speed = math.Max(speed, math.Hypot(nb[k].y[6+2*i]-na[k].y[6+2*i], nb[k].y[7+2*i]-na[k].y[7+2*i]))
		}
		c.Separation, c.SpeedSeparation = append(c.Separation, sep), append(c.SpeedSeparation, speed)
		if sep > c.Largest {
			c.Largest, c.LargestTime = sep, na[k].t
		}
		for j := range c.Crossings {
			if x := &c.Crossings[j]; !x.Reached && sep >= x.Threshold {
				x.Reached, x.Time = true, na[k].t
			}
		}
		c.Common++
		c.End = na[k].t
	}
	c.RetainedBytes = out.Reference.Diagnostics.RetainedBytes + out.Twin.Diagnostics.RetainedBytes + 16*c.Common
	return out, nil
}

// at integrates the run again and returns its states at the times up to its
// end, from the dense solution.
func (l *Long) at(times []float64) []node {
	var out []node
	h := &History{}
	var pt float64
	var py []float64
	i := 0
	set := l.h.settings
	r := begin(h, l.sys, 0, l.y0, l.h.hi, set, func(t float64, y []float64, size float64) {
		for i < len(times) && times[i] <= t {
			if times[i] == t {
				out = append(out, node{t, y, size})
			} else {
				out = append(out, node{times[i], h.dense(pt, py, times[i]-pt), size})
			}
			i++
		}
		pt, py = t, y
	})
	for !r.advance(math.MaxInt) {
	}
	return out
}

// LongPaths is a long history's bodies over a plan, for a print: only the
// steps the interval crosses are kept.
func LongPaths(q LongRequest, samples int, plan PathPlan) (*HistoryPaths, error) {
	if q.Tolerance == 0 {
		q.Tolerance = LongTolerance
	}
	if err := validateLong(q); err != nil {
		return nil, err
	}
	set := DefaultSettings()
	set.MaxAttempts = LongAttempts
	h := &History{}
	var s *system
	var y0 []float64
	var duration float64
	if q.Spatial != nil {
		s, y0, duration = newSystemIn(3, q.Spatial.masses()), q.Spatial.initial(), q.Spatial.Duration
	} else {
		s, y0, duration = newSystem(q.Request.masses()), q.Request.initial(), q.Request.Duration
	}
	past := false
	r := begin(h, s, 0, y0, duration, set, func(t float64, y []float64, size float64) {
		if t <= plan.Start && len(h.ts) == 1 {
			h.ts, h.ys, h.sizes = h.ts[:0], h.ys[:0], h.sizes[:0]
		}
		h.ts, h.ys, h.sizes = append(h.ts, t), append(h.ys, y), append(h.sizes, size)
		past = t >= plan.End
	})
	for !past && !r.advance(1) {
		if h.Retained() > maxRetained {
			return nil, fieldErr("plan.end", "This interval keeps more than 64 MiB of steps: shorten it.")
		}
	}
	if !r.done {
		h.Terminal = Terminal{Reason: "end", Check: "horizon", Time: duration}
	}
	if len(h.ts) == 0 {
		return nil, errors.New("the starting forces are not finite")
	}
	h.t0, h.hi = h.ts[0], math.Max(h.End, plan.End)
	return h.Paths(samples, plan)
}
