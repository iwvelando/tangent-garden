package engine

import (
	"math"
	"sort"
)

// looseField is the tolerance of a trajectory's second solution, a hundred times
// the first's, which says how far the first can be trusted.
const looseField = 100 * fieldTolerance

// FlowReached says that a line runs to the end of the interval asked for. It ends
// otherwise for a TrajectoryEnd's reasons: "escape", "singular" or "exhausted".
const FlowReached = "reached"

// Why a seed has no line.
const (
	// FlowOutside is a seed outside the escape circle.
	FlowOutside = "outside"
	// FlowUndefined is a seed where the field has no value, or changes too fast to
	// leave.
	FlowUndefined = "undefined"
	// FlowGone is one whose trajectory has no part in the interval.
	FlowGone = "gone"
)

// FlowRun is a planar vector field's trajectories solved for a caller that reads
// them at any time, between samples too, before the seeds' own time as well as
// after it. Every seed is where it is at Seed, the start of the study's domain, and
// time runs one way on both sides of it: what lies before is found by solving the
// field in reverse. Timed is whether the field reads t.
type FlowRun struct {
	Seed, From, To float64
	Timed          bool
	Lines          []*FlowLine
}

// FlowLine is one seed's trajectory over the interval, known from From to To, and
// why it goes no further each way: Back and Ahead. None, when not empty, is why
// there is no line at all.
type FlowLine struct {
	From, To    float64
	Back, Ahead string
	None        string
	seed        float64
	f           odeFunc
	past, next  *flowHalf
}

// flowHalf is a trajectory one way from its seed, in the time since, or before, it.
type flowHalf struct {
	run, loose *trajectory
	f          odeFunc
	// The distance run by each accepted step, and the integral of the speed's
	// square, once either is asked for.
	far, square []float64
}

// gauss are the nodes and weights of a 5-point rule on 0–1.
var gauss = [5][2]float64{
	{.5 - .4530899229693320, .1184634425280945}, {.5 - .2692346550528416, .2393143352496833}, {.5, .2844444444444445},
	{.5 + .2692346550528416, .2393143352496833}, {.5 + .4530899229693320, .1184634425280945},
}

// RunFlow solves a vector field's curve from each seed over the times from–to,
// which need not hold the seeds' own, and again at a looser tolerance. Within the
// study's domain each trajectory is the study's.
func RunFlow(c Curve, from, to float64) (*FlowRun, error) {
	if c.Format != "field" {
		return nil, fieldErr("format", "only a vector field's trajectories can be followed as a flow")
	}
	if err := c.checkDomain(); err != nil {
		return nil, err
	}
	if err := c.Field.validate(); err != nil {
		return nil, within("field", err)
	}
	// The bounds of a domain hold for the interval too.
	if err := (Curve{Min: from, Max: to}).checkDomain(); err != nil {
		return nil, err
	}
	f, timed, err := c.Field.system(c.A)
	if err != nil {
		return nil, within("field", err)
	}
	back := func(s float64, p, out []float64) {
		f(c.Min-s, p, out)
		out[0], out[1] = -out[0], -out[1]
	}
	r := &FlowRun{Seed: c.Min, From: from, To: to, Timed: timed}
	for _, s := range c.Field.Seeds {
		half := func(f odeFunc, end float64) *flowHalf {
			return &flowHalf{f: f, run: newTrajectory(f, s, 0, end, c.Field.Escape, fieldTolerance),
				loose: newTrajectory(f, s, 0, end, c.Field.Escape, looseField)}
		}
		l := &FlowLine{seed: c.Min, f: f, From: c.Min, To: c.Min, Back: FlowReached, Ahead: FlowReached}
		r.Lines = append(r.Lines, l)
		if math.Hypot(s.X, s.Y) > c.Field.Escape {
			l.None = FlowOutside
			continue
		}
		if from < c.Min {
			l.past = half(back, c.Min-from)
			l.From = c.Min - l.past.run.End
			if l.past.run.Complete {
				l.From = from
			} else {
				l.Back = l.past.run.reason
			}
		}
		if to > c.Min {
			// Solved as the study solves it, to the end of its domain or past it.
			end := math.Max(c.Max, to)
			l.next = half(func(s float64, p, out []float64) { f(c.Min+s, p, out) }, end-c.Min)
			if l.To = c.Min + l.next.run.End; l.next.run.Complete {
				l.To = end // the sum can round short of it
			} else if l.To < to {
				l.Ahead = l.next.run.reason
			}
		}
		switch {
		case (l.past == nil || l.past.run.reason == "singular" && l.past.run.End == 0) &&
			(l.next == nil || l.next.run.reason == "singular" && l.next.run.End == 0):
			l.None = FlowUndefined
		case l.To <= from || l.From >= to || !(l.To > l.From):
			l.None = FlowGone
		default:
			l.From, l.To = math.Max(l.From, from), math.Min(l.To, to)
		}
	}
	return r, nil
}

// half is the part of the line that holds time t, and t in its own time.
func (l *FlowLine) half(t float64) (*flowHalf, float64) {
	if t < l.seed && l.past != nil || l.next == nil {
		return l.past, math.Min(l.seed-t, l.past.run.End)
	}
	return l.next, math.Min(t-l.seed, l.next.run.End)
}

// At is where the line is at time t and the field there, false outside From–To.
func (l *FlowLine) At(t float64) (p, v Vec, ok bool) {
	if l.None != "" || !(t >= l.From && t <= l.To) {
		return Vec{}, Vec{}, false
	}
	h, s := l.half(t)
	if p, ok = h.run.at(math.Max(s, 0)); !ok {
		return Vec{}, Vec{}, false
	}
	var out [2]float64
	l.f(t, []float64{p.X, p.Y}, out[:])
	return p, Vec{out[0], out[1]}, true
}

// Apart is how far the line lies at t from the looser solution, or from that one's
// end if it stopped sooner.
func (l *FlowLine) Apart(t float64) float64 {
	p, _, ok := l.At(t)
	if !ok {
		return math.NaN()
	}
	h, s := l.half(t)
	q, ok := h.loose.at(math.Min(math.Max(s, 0), h.loose.End))
	if !ok {
		return math.NaN()
	}
	return p.Sub(q).Norm()
}

// speed is how fast the half runs at its own time s.
func (h *flowHalf) speed(s float64) float64 {
	p, ok := h.run.at(s)
	if !ok {
		return 0
	}
	var out [2]float64
	h.f(s, []float64{p.X, p.Y}, out[:])
	if v := math.Hypot(out[0], out[1]); finite(v) {
		return v
	}
	return 0
}

// over integrates the speed and its square between two times within one step.
func (h *flowHalf) over(a, b float64) (far, square float64) {
	for _, g := range gauss {
		v := h.speed(a + (b-a)*g[0])
		far += g[1] * (b - a) * v
		square += g[1] * (b - a) * v * v
	}
	return far, square
}

// upTo is the distance run by the half's own time s, and the integral of the
// speed's square.
func (h *flowHalf) upTo(s float64) (far, square float64) {
	ts := h.run.Ts
	if h.far == nil {
		h.far, h.square = make([]float64, len(ts)), make([]float64, len(ts))
		for k := 1; k < len(ts); k++ {
			d, q := h.over(ts[k-1], ts[k])
			h.far[k], h.square[k] = h.far[k-1]+d, h.square[k-1]+q
		}
	}
	k := max(0, sort.SearchFloat64s(ts, s)-1)
	if k+1 < len(ts) && ts[k+1] == s {
		return h.far[k+1], h.square[k+1]
	}
	d, q := h.over(ts[k], s)
	return h.far[k] + d, h.square[k] + q
}

// between integrates over the times a to b, within From–To.
func (l *FlowLine) between(a, b float64) (far, square float64) {
	at := func(t float64) (float64, float64) {
		h, s := l.half(t)
		d, q := h.upTo(math.Max(s, 0))
		if h == l.past {
			return -d, -q
		}
		return d, q
	}
	d0, q0 := at(a)
	d1, q1 := at(b)
	return d1 - d0, q1 - q0
}

// Run is the distance the line runs from time a to b, both within From–To.
func (l *FlowLine) Run(a, b float64) float64 {
	d, _ := l.between(a, b)
	return d
}

// Mean is the line's mean speed from a to b over its length rather than its time,
// ∫v² dt / ∫v dt, with that length. A long wait beside a point at rest adds nothing
// to it.
func (l *FlowLine) Mean(a, b float64) (mean, length float64) {
	d, q := l.between(a, b)
	if !(d > 0) {
		return 0, 0
	}
	return q / d, d
}

// Pace is a line's speed at one time.
type Pace struct{ T, Speed float64 }

// Extremes are the fastest and the slowest the line runs between times a and b.
func (l *FlowLine) Extremes(a, b float64) (fast, slow Pace) {
	times := []float64{a, b}
	for _, h := range []*flowHalf{l.past, l.next} {
		if h == nil {
			continue
		}
		sign := 1.0
		if h == l.past {
			sign = -1
		}
		ts := h.run.Ts
		for k := range ts {
			end := h.run.End
			if k+1 < len(ts) {
				end = ts[k+1]
			}
			times = append(times, l.seed+sign*ts[k])
			for _, g := range gauss {
				times = append(times, l.seed+sign*(ts[k]+(end-ts[k])*g[0]))
			}
		}
	}
	sort.Float64s(times)
	read := func(t float64) (float64, bool) {
		_, v, ok := l.At(t)
		n := v.Norm()
		return n, ok && finite(n)
	}
	best := [2]Pace{}
	at := [2]int{-1, -1}
	for i, t := range times {
		if t < a || t > b {
			continue
		}
		v, ok := read(t)
		if !ok {
			continue
		}
		if at[0] < 0 || v > best[0].Speed {
			best[0], at[0] = Pace{t, v}, i
		}
		if at[1] < 0 || v < best[1].Speed {
			best[1], at[1] = Pace{t, v}, i
		}
	}
	for k, sign := range []float64{1, -1} {
		if at[k] < 0 {
			continue
		}
		// It lies between the readings beside the best one.
		lo, hi := math.Max(a, times[max(0, at[k]-1)]), math.Min(b, times[min(len(times)-1, at[k]+1)])
		for range 60 {
			u, w := lo+(hi-lo)/3, hi-(hi-lo)/3
			vu, _ := read(u)
			vw, _ := read(w)
			for _, p := range []Pace{{u, vu}, {w, vw}} {
				if sign*p.Speed > sign*best[k].Speed {
					best[k] = p
				}
			}
			if sign*vu < sign*vw {
				lo = u
			} else {
				hi = w
			}
		}
	}
	return best[0], best[1]
}
