package threebody

import (
	"errors"
	"math"

	"tangentgarden/engine"
	"tangentgarden/engine3"
)

// A long history, past sampledDuration, is the same integration taken in
// slices, so that it can report its progress. It keeps only the accepted
// steps its drawing needs: between two kept steps each body follows the
// cubic with their positions and velocities, and the steps left out lie
// within a tolerance of it
// (docs/mathematics.md#long-three-body-histories).

const (
	// The largest distance between a body and its cubic, and the same as a
	// fraction of the closest pair's separation, so that a close pair is
	// followed as finely as its own size asks.
	keptTolerance = 1e-5
	keptShare     = 1e-4
	// The most steps one cubic replaces.
	maxPending = 512
)

// node is one accepted step.
type node struct {
	t    float64
	y    []float64
	size float64
}

// nodeBytes is what one kept step counts toward the memory allowed: its
// time, error estimate and state.
func nodeBytes(d int) int { return (2 + 6*d) * 8 }

// keeping is a long history being integrated: the steps kept so far, those
// since the last of them, and the diagnostics. The closest approach is
// measured at every accepted step, and the conserved quantities at every
// kept one.
type keeping struct {
	sys     *system
	r       *run
	y0      []float64
	nodes   []node
	pending []node
	most    int
	diag    Diagnostics
	lscale  float64
}

func newKeeping(d int, m, y0 []float64, duration float64, budget int) *keeping {
	set := longSettings()
	l := &keeping{sys: newSystemIn(d, m), y0: y0, most: budget / nodeBytes(d)}
	l.diag = Diagnostics{Closest: math.Inf(1), Tolerance: set.Tolerance, Floor: set.Floor, Energy: l.sys.energy(y0)}
	k := d * l.sys.n
	for i, mi := range m {
		r, v := d*i, k+d*i
		l.lscale += mi * norm(d, y0[r], y0[r+1], z(d, y0, r)) * norm(d, y0[v], y0[v+1], z(d, y0, v))
	}
	if l.lscale == 0 {
		l.lscale = 1
	}
	l.r = begin(l.sys, 0, y0, duration, set, l.keep)
	return l
}

// keep takes one accepted step. The step before it is kept when the cubic
// from the last kept step to this one would stray from those between. One
// place is left for the history's last step.
func (l *keeping) keep(t float64, y []float64, size float64) {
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
	if len(l.nodes) >= l.most-1 {
		l.r.h.Terminal = Terminal{Reason: "memory", Check: "kept steps", Time: t}
		l.r.done = true
	}
}

// fits reports whether the cubic from the last kept step to b passes within
// the tolerance of the pending steps it would replace, checked at their
// quarters.
func (l *keeping) fits(b node) bool {
	a, p, c := l.nodes[len(l.nodes)-1], l.pending, l.sys.d*l.sys.n
	if len(p) >= maxPending {
		return false
	}
	for q := 1; q <= 3; q++ {
		k := min(len(p)-1, q*len(p)/4)
		near, _ := l.sys.closest(p[k].y)
		if cubicMiss(c, a, b, p[k].t, p[k].y) > math.Min(keptTolerance, keptShare*near) {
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

// take keeps a step and measures it against the conserved quantities, as
// sample measures a sample.
func (l *keeping) take(n node) {
	l.nodes = append(l.nodes, n)
	s, d, t := l.sys, &l.diag, n.t
	d.EnergyError = math.Max(d.EnergyError, math.Abs(s.energy(n.y)-d.Energy)/math.Abs(d.Energy))
	p, p0 := s.momentum(n.y), s.momentum(l.y0)
	d.MomentumError = math.Max(d.MomentumError, length([3]float64{p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]}))
	a, a0 := s.angular(n.y), s.angular(l.y0)
	d.AngularError = math.Max(d.AngularError, length([3]float64{a[0] - a0[0], a[1] - a0[1], a[2] - a0[2]})/l.lscale)
	c, c0 := s.center(n.y), s.center(l.y0)
	d.CenterError = math.Max(d.CenterError, length([3]float64{c[0] - c0[0] - p0[0]*t, c[1] - c0[1] - p0[1]*t, c[2] - c0[2] - p0[2]*t}))
}

func (l *keeping) bytes() int { return len(l.nodes) * nodeBytes(l.sys.d) }

// advance takes at most n attempted steps and reports whether the history
// has ended. Its last step is always kept.
func (l *keeping) advance(n int) bool {
	done := l.r.advance(n)
	if done && len(l.pending) > 0 {
		l.take(l.pending[len(l.pending)-1])
		l.pending = nil
	}
	return done
}

func (l *keeping) progress() (float64, int) {
	h := l.r.h
	if l.r.done {
		return 1, h.Attempts
	}
	return (h.End - h.t0) / (h.hi - h.t0), h.Attempts
}

// revisiting integrates a kept history again to evaluate it at given times
// within it, from the dense solution.
type revisiting struct {
	of    *keeping
	times []float64
	nodes []node
	r     *run
}

func newRevisiting(l *keeping, times []float64) *revisiting {
	v := &revisiting{of: l, times: times}
	var pt float64
	var py []float64
	i := 0
	v.r = begin(l.sys, 0, l.y0, l.r.h.hi, l.r.h.settings, func(t float64, y []float64, size float64) {
		for ; i < len(times) && times[i] <= t; i++ {
			if times[i] == t {
				v.nodes = append(v.nodes, node{t, y, size})
			} else {
				v.nodes = append(v.nodes, node{times[i], l.r.h.dense(pt, py, times[i]-pt), size})
			}
		}
		pt, py = t, y
		if i == len(times) && v.r != nil {
			v.r.done = true
		}
	})
	v.r.done = v.r.done || i == len(times)
	return v
}

func (v *revisiting) advance(n int) bool { return v.r.advance(n) }

func (v *revisiting) progress() (float64, int) {
	if v.r.done {
		return 1, v.r.h.Attempts
	}
	return v.r.h.End / v.times[len(v.times)-1], v.r.h.Attempts
}

// stage is one integration of a following.
type stage interface {
	advance(n int) bool
	progress() (float64, int)
}

// Following is a request being followed: its integrations, one after the
// other, and its result.
type Following struct {
	stages []stage
	at     int
	// The stages that follow once the first have ended, when they need
	// what those found.
	then   func() []stage
	total  int
	result func() any
}

// Progress is how far a following has come: the fraction of its
// integrations' physical time, and the steps attempted.
type Progress struct {
	Done     bool    `json:"done"`
	Fraction float64 `json:"fraction"`
	Attempts int     `json:"attempts"`
}

// Advance takes at most n attempted steps and reports whether the
// following has ended.
func (f *Following) Advance(n int) bool {
	if f.at < len(f.stages) && f.stages[f.at].advance(n) {
		f.at++
		if f.at == len(f.stages) && f.then != nil {
			f.stages, f.then = append(f.stages, f.then()...), nil
		}
	}
	return f.at == len(f.stages)
}

func (f *Following) Progress() Progress {
	p := Progress{Done: f.at == len(f.stages)}
	for i, s := range f.stages {
		part, attempts := s.progress()
		if i < f.at {
			part = 1
		}
		p.Fraction += part / float64(f.total)
		p.Attempts += attempts
	}
	if p.Done {
		p.Fraction = 1
	}
	return p
}

// Result is the following's result once it has ended: the request's
// *Prepared, *SpatialPrepared or *Pair.
func (f *Following) Result() any { return f.result() }

func (f *Following) wait() any {
	for !f.Advance(math.MaxInt) {
	}
	return f.Result()
}

var errForces = errors.New("the starting forces are not finite")

// Follow begins a planar request, to be advanced in slices.
func (q Request) Follow() (*Following, error) { return q.follow(maxRetained) }

func (q Request) follow(budget int) (*Following, error) {
	if err := q.Validate(); err != nil {
		return nil, err
	}
	l := newKeeping(2, q.masses(), q.initial(), q.Duration, budget)
	if len(l.nodes) == 0 {
		return nil, errForces
	}
	return &Following{stages: []stage{l}, total: 1, result: func() any { return l.planar(l.nodes) }}, nil
}

// Follow begins a spatial request, to be advanced in slices.
func (q SpatialRequest) Follow() (*Following, error) { return q.follow(maxRetained) }

func (q SpatialRequest) follow(budget int) (*Following, error) {
	if err := q.Validate(); err != nil {
		return nil, err
	}
	l := newKeeping(3, q.masses(), q.initial(), q.Duration, budget)
	if len(l.nodes) == 0 {
		return nil, errForces
	}
	return &Following{stages: []stage{l}, total: 1, result: func() any { return l.spatial() }}, nil
}

// Follow begins a pair, to be advanced in slices: the history, its twin,
// and each again at both's kept times.
func (q PairRequest) Follow() (*Following, error) { return q.follow(maxRetained) }

func (q PairRequest) follow(budget int) (*Following, error) {
	twin, err := q.twin()
	if err != nil {
		return nil, err
	}
	// Each history is kept at both's times, with the separations at them.
	// Each may keep what always fits the budget.
	each := budget / (2*nodeBytes(2) + 16) / 2 * nodeBytes(2)
	a := newKeeping(2, q.Request.masses(), q.Request.initial(), q.Request.Duration, each)
	b := newKeeping(2, twin.masses(), twin.initial(), twin.Duration, each)
	if len(a.nodes) == 0 || len(b.nodes) == 0 {
		return nil, errForces
	}
	var va, vb *revisiting
	return &Following{
		stages: []stage{a, b},
		total:  4,
		then: func() []stage {
			va, vb = newRevisiting(a, sharedTimes(a, b)), newRevisiting(b, sharedTimes(b, a))
			return []stage{va, vb}
		},
		result: func() any {
			out := &Pair{Reference: a.planar(va.nodes), Twin: b.planar(vb.nodes), Bodies: twin.Bodies}
			out.Comparison = compare(min(len(va.nodes), len(vb.nodes)), func(k int) (at, d, v float64) {
				ya, yb := va.nodes[k].y, vb.nodes[k].y
				for i := 0; i < 3; i++ {
					d = math.Max(d, math.Hypot(yb[2*i]-ya[2*i], yb[2*i+1]-ya[2*i+1]))
					v = math.Max(v, math.Hypot(yb[6+2*i]-ya[6+2*i], yb[7+2*i]-ya[7+2*i]))
				}
				return va.nodes[k].t, d, v
			})
			c := &out.Comparison
			c.RetainedBytes = out.Reference.Diagnostics.RetainedBytes + out.Twin.Diagnostics.RetainedBytes + 16*c.Common
			return out
		},
	}, nil
}

// sharedTimes are the times a or b keeps a step at, up to a's end.
func sharedTimes(a, b *keeping) []float64 {
	var out []float64
	for i, j := 0, 0; i < len(a.nodes); {
		at := a.nodes[i].t
		if j < len(b.nodes) && b.nodes[j].t < at {
			at = b.nodes[j].t
		}
		out = append(out, at)
		if a.nodes[i].t == at {
			i++
		}
		if j < len(b.nodes) && b.nodes[j].t == at {
			j++
		}
	}
	return out
}

// flat is the nodes as Prepared.Kept lists them.
func flat(nodes []node) []float64 {
	out := make([]float64, 0, len(nodes)*(1+len(nodes[0].y)))
	for _, n := range nodes {
		out = append(append(out, n.t), n.y...)
	}
	return out
}

// planar is the history as its request's result, keeping the given steps.
func (l *keeping) planar(nodes []node) *Prepared {
	h, nb := l.r.h, l.sys.n
	out := &Prepared{Times: []float64{}, Paths: []Path{}, StepErrors: []float64{}, Kept: flat(nodes), Available: len(nodes),
		Terminal: h.Terminal, Accepted: h.Accepted, Rejected: h.Rejected, Attempts: h.Attempts, Diagnostics: l.diag}
	last := nodes[len(nodes)-1]
	out.Final = Final{Time: last.t}
	for i := 0; i < nb; i++ {
		y := last.y
		out.Final.Positions = append(out.Final.Positions, engine.Vec{X: y[2*i], Y: y[2*i+1]})
		out.Final.Velocities = append(out.Final.Velocities, engine.Vec{X: y[2*nb+2*i], Y: y[2*nb+2*i+1]})
	}
	out.Diagnostics.RetainedBytes = len(nodes) * nodeBytes(2)
	return out
}

func (l *keeping) spatial() *SpatialPrepared {
	s, h, nb, nodes := l.sys, l.r.h, l.sys.n, l.nodes
	out := &SpatialPrepared{Times: []float64{}, Paths: []SpatialPath{}, StepErrors: []float64{}, Kept: flat(nodes), Available: len(nodes),
		Terminal: h.Terminal, Accepted: h.Accepted, Rejected: h.Rejected, Attempts: h.Attempts}
	last := nodes[len(nodes)-1]
	out.Final = SpatialFinal{Time: last.t}
	for i := 0; i < nb; i++ {
		y, v := last.y, 3*nb+3*i
		out.Final.Positions = append(out.Final.Positions, engine3.Vec3{X: y[3*i], Y: y[3*i+1], Z: y[3*i+2]})
		out.Final.Velocities = append(out.Final.Velocities, engine3.Vec3{X: y[v], Y: y[v+1], Z: y[v+2]})
	}
	d := &out.Diagnostics
	d.Diagnostics = l.diag
	d.RetainedBytes = l.bytes()
	lm := s.angularAbout(nodes[0].y)
	d.AngularMomentum = vec3(lm)
	// The second moment, each kept step weighted by the time about it, as
	// evenly spaced samples weigh it.
	var moment [3][3]float64
	for k, n := range nodes {
		w := nodes[min(len(nodes)-1, k+1)].t - nodes[max(0, k-1)].t
		c := s.center(n.y)
		for i, m := range s.m {
			r := [3]float64{n.y[3*i] - c[0], n.y[3*i+1] - c[1], n.y[3*i+2] - c[2]}
			for p := 0; p < 3; p++ {
				for q := 0; q < 3; q++ {
					moment[p][q] += w * m * r[p] * r[q]
				}
			}
		}
	}
	nv := leastAxis(moment)
	d.Plane = Plane{Center: vec3(s.center(nodes[0].y)), Normal: vec3(nv)}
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

// longPaths is a long history's bodies over a plan: integrated to the
// interval's end, holding only the accepted steps it crosses, and sampled
// at the kept ones among them. Nothing is known of a history's end past
// the interval.
func longPaths(d int, m, y0 []float64, duration float64, plan PathPlan, budget int) (*HistoryPaths, error) {
	l := newKeeping(d, m, y0, duration, maxRetained)
	if len(l.nodes) == 0 {
		return nil, errForces
	}
	// A plan refused whatever the history does is refused at once.
	h := &History{sys: l.sys, hi: l.r.h.hi, settings: l.r.h.settings, End: math.Inf(1), ys: [][]float64{y0}}
	if _, err := h.checkPlan(plan); err != nil {
		return nil, err
	}
	h.ys = nil
	add := func(t float64, y []float64, size float64) {
		// A step wholly before the interval is let go.
		if len(h.ts) == 1 && t <= plan.Start {
			h.ts, h.ys, h.sizes = h.ts[:0], h.ys[:0], h.sizes[:0]
		}
		h.ts, h.ys, h.sizes = append(h.ts, t), append(h.ys, y), append(h.sizes, size)
	}
	add(0, l.nodes[0].y, 0)
	past := false
	l.r.keep = func(t float64, y []float64, size float64) {
		l.keep(t, y, size)
		add(t, y, size)
		past = t >= plan.End
	}
	for !past && !l.advance(1) {
		if h.Retained() > budget {
			return nil, fieldErr("plan.end", "This interval needs more than 64 MiB of steps: shorten it.")
		}
	}
	// A history that ends where the interval does has yet to find out.
	if l.r.h.End == plan.End {
		l.advance(1)
	}
	h.End = l.r.h.End
	if l.r.done {
		h.Terminal = l.r.h.Terminal
	}
	var times []float64
	for _, n := range l.nodes {
		times = append(times, n.t)
	}
	out, err := h.pathsThrough(times, plan)
	if err == nil && !l.r.done {
		out.Final = false
	}
	return out, err
}
