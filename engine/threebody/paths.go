package threebody

import (
	"fmt"
	"math"
	"strconv"
)

// Printing a history (docs/mathematics.md#orbital-sculptures-and-space-time-braids):
// each body's positions over an interval of physical time, as a world-space
// polyline in the history's own units. A spatial history gives its bodies'
// actual paths. A planar one is raised along a time axis, each position
// (x, y) at time t becoming (x, y, λt): a space-time construction, not a
// motion in space. Every point is the history's own state at its time, and
// nothing is closed, joined, separated or extrapolated.

// The bounds a plan keeps. maxPathEvaluations is a variable so that a test
// can lower it.
var maxPathEvaluations = 1_000_000

const (
	maxLift = 100
	// The coarsest tolerance, as a fraction of the paths' extent.
	maxPathTolerance = 0.1
	// How many times an interval between samples may be halved.
	maxPathDepth = 24
	// Chords between samples are refined to a quarter of the tolerance,
	// leaving the rest to simplification.
	refineShare = 0.25
	// Simplification keeps its measured error this far inside the
	// tolerance, so that rounding in a reader's similarity cannot carry it
	// past.
	toleranceMargin = 1 - 1e-9
)

// PathPlan asks for a history's bodies over [Start, End] in physical
// time. Lift is the time axis of a planar history, in lengths per time
// unit (a spatial history takes 0). Tolerance is the largest distance of a
// polyline from the history, as a fraction of the largest extent of the
// kept bodies' paths; Bodies are the bodies kept, numbered from 0 (empty
// keeps all three). Every body is returned; only the kept ones set the
// extent.
type PathPlan struct {
	Start     float64 `json:"start"`
	End       float64 `json:"end"`
	Lift      float64 `json:"lift"`
	Tolerance float64 `json:"tolerance"`
	Bodies    []int   `json:"bodies,omitempty"`
}

// BodyPath is one body's polyline: its points and the physical time of
// each, the largest distance between a chord through consecutive samples
// (and the points added between them) and the dense solution, and the
// declared Error, the largest distance of any state evaluated in the
// interval from the polyline kept. Both are sampled, at the samples and at
// three probes in each interval between them.
type BodyPath struct {
	Body    int          `json:"body"`
	Kept    bool         `json:"kept"`
	Points  [][3]float64 `json:"points"`
	Times   []float64    `json:"times"`
	Between float64      `json:"between"`
	Error   float64      `json:"error"`
}

// HistoryPaths is a history's bodies over a plan's interval: the plan, the
// terminal and whether the interval reaches it (Final), the plan's samples
// (or a long history's kept steps) within the interval, the dense states added between them and the dense
// evaluations made, the largest step error of the steps the interval
// crosses (as a fraction of the integration's tolerance), the kept paths'
// largest extent, the tolerance in lengths, and each body's path.
type HistoryPaths struct {
	Start       float64    `json:"start"`
	End         float64    `json:"end"`
	Lift        float64    `json:"lift"`
	Final       bool       `json:"final"`
	Terminal    Terminal   `json:"terminal"`
	Samples     int        `json:"samples"`
	Added       int        `json:"added"`
	Evaluations int        `json:"evaluations"`
	StepError   float64    `json:"stepError"`
	Extent      float64    `json:"extent"`
	Tolerance   float64    `json:"tolerance"`
	Bodies      []BodyPath `json:"bodies"`
}

// Paths integrates the request and returns its bodies' paths over the
// plan, sampled at the request's plan.
func (q Request) Paths(plan PathPlan) (*HistoryPaths, error) {
	return q.paths(plan, maxRetained)
}

func (q Request) paths(plan PathPlan, budget int) (*HistoryPaths, error) {
	if q.Duration > sampledDuration {
		if err := q.Validate(); err != nil {
			return nil, err
		}
		return longPaths(2, q.masses(), q.initial(), q.Duration, plan, budget)
	}
	h, err := q.Integrate()
	if err != nil {
		return nil, err
	}
	return h.Paths(q.Samples, plan)
}

// Paths integrates the spatial request and returns its bodies' paths.
func (q SpatialRequest) Paths(plan PathPlan) (*HistoryPaths, error) {
	if q.Duration > sampledDuration {
		if err := q.Validate(); err != nil {
			return nil, err
		}
		return longPaths(3, q.masses(), q.initial(), q.Duration, plan, maxRetained)
	}
	h, err := q.Integrate()
	if err != nil {
		return nil, err
	}
	return h.Paths(q.Samples, plan)
}

// ended says how a history ended, for a refusal.
func ended(t Terminal) string {
	switch t.Reason {
	case "end":
		return "its duration"
	case "encounter":
		return fmt.Sprintf("an encounter of bodies %d and %d", t.Pair[0], t.Pair[1])
	case "unresolved":
		return "a step it could not resolve"
	case "exhausted":
		return "its step budget"
	case "drift":
		return "its energy budget"
	case "memory":
		return "the memory allowed"
	}
	return "a state that is not finite"
}

func (h *History) checkPlan(plan PathPlan) (map[int]bool, error) {
	if len(h.ys) == 0 {
		return nil, fieldErr("plan.start", "The history has no states to print.")
	}
	if !finite(plan.Start) || plan.Start < h.t0 {
		return nil, fieldErr("plan.start", "The start must be a time of at least %s.", strconv.FormatFloat(h.t0, 'g', 6, 64))
	}
	if !finite(plan.End) || plan.End <= plan.Start {
		return nil, fieldErr("plan.end", "The end must come after the start.")
	}
	if plan.End > h.End {
		return nil, fieldErr("plan.end", "The history ends at t = %s, at %s: the interval cannot pass it.", strconv.FormatFloat(h.End, 'g', 6, 64), ended(h.Terminal))
	}
	if h.sys.d == 3 {
		if plan.Lift != 0 {
			return nil, fieldErr("plan.lift", "A spatial history moves in space; it has no time axis.")
		}
	} else if !(plan.Lift > 0) {
		return nil, fieldErr("plan.lift", "The time axis must rise: enter a length above 0 per time unit.")
	} else if plan.Lift > maxLift {
		return nil, fieldErr("plan.lift", "The time axis rises at most %d lengths per time unit.", maxLift)
	}
	if !(plan.Tolerance > 0 && plan.Tolerance <= maxPathTolerance) {
		return nil, fieldErr("plan.tolerance", "The tolerance must be above 0 and at most %g of the paths' extent.", maxPathTolerance)
	}
	kept := map[int]bool{}
	for _, i := range plan.Bodies {
		if i < 0 || i >= h.sys.n || kept[i] {
			return nil, fieldErr("plan.bodies", "Bodies are numbered 0–%d, each kept at most once.", h.sys.n-1)
		}
		kept[i] = true
	}
	if len(kept) == 0 {
		for i := range h.sys.n {
			kept[i] = true
		}
	}
	return kept, nil
}

// segmentDistance is the distance from p to the segment ab.
func segmentDistance(p, a, b [3]float64) float64 {
	ab, ap := sub3(b, a), sub3(p, a)
	s := 0.0
	if l := dot3(ab, ab); l > 0 {
		s = math.Max(0, math.Min(1, dot3(ap, ab)/l))
	}
	q := [3]float64{p[0] - a[0] - s*ab[0], p[1] - a[1] - s*ab[1], p[2] - a[2] - s*ab[2]}
	return math.Sqrt(dot3(q, q))
}

func sub3(a, b [3]float64) [3]float64 { return [3]float64{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }
func dot3(a, b [3]float64) float64    { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }

// Paths returns the history's bodies over the plan's interval, with the
// plan's samples counted as the history was sampled. Each body's states
// are taken at the interval's start, at every sample time strictly
// inside it and at its end, from the dense solution, so a sample time's
// point is the study's sample bit for bit and an end at the terminal is
// the final state. A chord between consecutive states whose probes, at its
// quarters, stray more than a quarter of the tolerance from it is halved
// (at most 24 times), adding the dense state at its middle. Each body's
// states are then simplified greedily: from each point kept, the farthest
// state whose chord passes within the tolerance of every state and probe
// it skips. The tolerance is a fraction of the kept bodies' points' own
// extent, which a reader such as the path solid scales by.
func (h *History) Paths(samples int, plan PathPlan) (*HistoryPaths, error) {
	if samples < 2 || samples > maxSamples {
		return nil, fieldErr("samples", "the samples must be 2–20000")
	}
	times := Times(h.hi-h.t0, samples)
	for k := range times {
		times[k] += h.t0
	}
	return h.pathsThrough(times, plan)
}

// pathsThrough is Paths from the states at the given sample times.
func (h *History) pathsThrough(samples []float64, plan PathPlan) (*HistoryPaths, error) {
	kept, err := h.checkPlan(plan)
	if err != nil {
		return nil, err
	}
	d, nb := h.sys.d, h.sys.n
	out := &HistoryPaths{Start: plan.Start, End: plan.End, Lift: plan.Lift, Final: plan.End == h.End, Terminal: h.Terminal}
	positions := func(t float64) ([][3]float64, error) {
		out.Evaluations++
		if out.Evaluations > maxPathEvaluations {
			return nil, fieldErr("plan.tolerance", "This interval turns too sharply to follow within the path error: shorten it or raise the path error.")
		}
		y, ok := h.State(t)
		if !ok {
			return nil, fmt.Errorf("the history has no state at t = %g", t)
		}
		p := make([][3]float64, nb)
		for i := range nb {
			if d == 3 {
				p[i] = [3]float64{y[3*i], y[3*i+1], y[3*i+2]}
			} else {
				p[i] = [3]float64{y[2*i], y[2*i+1], plan.Lift * t}
			}
		}
		return p, nil
	}
	extent := func(states [][][3]float64) float64 {
		lo := [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}
		hi := [3]float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
		for _, s := range states {
			for i, p := range s {
				if !kept[i] {
					continue
				}
				for k := range 3 {
					lo[k], hi[k] = math.Min(lo[k], p[k]), math.Max(hi[k], p[k])
				}
			}
		}
		return math.Max(hi[0]-lo[0], math.Max(hi[1]-lo[1], hi[2]-lo[2]))
	}

	// The states at the start, the sample times inside and the end.
	ts := []float64{plan.Start}
	for _, t := range samples {
		if t >= plan.Start && t <= plan.End {
			out.Samples++
		}
		if t > plan.Start && t < plan.End {
			ts = append(ts, t)
		}
	}
	ts = append(ts, plan.End)
	nodes := make([][][3]float64, len(ts))
	for k, t := range ts {
		if nodes[k], err = positions(t); err != nil {
			return nil, err
		}
	}
	for k := h.stepAt(plan.Start); k <= h.stepAt(plan.End); k++ {
		out.StepError = math.Max(out.StepError, h.sizes[k])
	}
	coarse := extent(nodes)
	if !(coarse > 0) {
		return nil, fieldErr("plan.end", "The bodies kept do not move over this interval.")
	}

	// Refinement: the states kept between samples, each body's probes in
	// each refined interval, and each body's largest probe distance.
	limit := refineShare * plan.Tolerance * coarse
	times := []float64{ts[0]}
	states := [][][3]float64{nodes[0]}
	probes := [][][3][3]float64{}
	between := make([]float64, nb)
	var refine func(a, b float64, pa, pb [][3]float64, depth int) error
	refine = func(a, b float64, pa, pb [][3]float64, depth int) error {
		var at [3][][3]float64
		dev := make([]float64, nb)
		worst := 0.0
		for k := range 3 {
			p, err := positions(a + (b-a)*float64(k+1)/4)
			if err != nil {
				return err
			}
			at[k] = p
			for i := range nb {
				dev[i] = math.Max(dev[i], segmentDistance(p[i], pa[i], pb[i]))
				worst = math.Max(worst, dev[i])
			}
		}
		if worst > limit && depth < maxPathDepth {
			mid := a + (b-a)*2/4
			if err := refine(a, mid, pa, at[1], depth+1); err != nil {
				return err
			}
			out.Added++
			return refine(mid, b, at[1], pb, depth+1)
		}
		pr := make([][3][3]float64, nb)
		for i := range nb {
			pr[i] = [3][3]float64{at[0][i], at[1][i], at[2][i]}
			between[i] = math.Max(between[i], dev[i])
		}
		probes = append(probes, pr)
		times = append(times, b)
		states = append(states, pb)
		return nil
	}
	for k := 1; k < len(ts); k++ {
		if err := refine(ts[k-1], ts[k], nodes[k-1], nodes[k], 0); err != nil {
			return nil, err
		}
	}
	// Simplifying can pull the kept points inside the states' box by the
	// distance it allows on each side, so it allows a little less: then
	// every distance stays within the tolerance of the kept points' own
	// extent, the one a reader scales by.
	fine := extent(states)
	accept := plan.Tolerance * fine * (1 - 2*plan.Tolerance) * toleranceMargin

	for i := range nb {
		path := BodyPath{Body: i, Kept: kept[i], Between: between[i]}
		n := len(states)
		point := func(k int) [3]float64 { return states[k][i] }
		// fit is the largest distance of the states and probes from a to j
		// from the chord between them.
		fit := func(a, j int) float64 {
			pa, pj := point(a), point(j)
			e := 0.0
			for k := a; k < j; k++ {
				if k > a {
					e = math.Max(e, segmentDistance(point(k), pa, pj))
				}
				for _, p := range probes[k][i] {
					e = math.Max(e, segmentDistance(p, pa, pj))
				}
			}
			return e
		}
		keep := func(k int) {
			p := point(k)
			if m := len(path.Points); m > 0 && path.Points[m-1] == p {
				// A body at rest: one point for its place.
				path.Times[m-1] = times[k]
				return
			}
			path.Points = append(path.Points, p)
			path.Times = append(path.Times, times[k])
		}
		keep(0)
		for a := 0; a < n-1; {
			stop := n - 1
			// Double the reach while it fits, then halve back to the
			// farthest fit found; a single interval is always taken.
			best, err1 := a+1, fit(a, a+1)
			lo, hi := a+1, stop+1
			for step := 2; a+step <= stop; step *= 2 {
				if e := fit(a, a+step); e <= accept {
					best, err1, lo = a+step, e, a+step
				} else {
					hi = a + step
					break
				}
			}
			for hi-lo > 1 {
				mid := (lo + hi) / 2
				if e := fit(a, mid); e <= accept {
					best, err1, lo = mid, e, mid
				} else {
					hi = mid
				}
			}
			path.Error = math.Max(path.Error, err1)
			keep(best)
			a = best
		}
		if len(path.Points) < 2 {
			return nil, fieldErr("plan.end", "Body %d does not move over this interval.", i+1)
		}
		// An end kept in place of the last point moves to the end's time.
		path.Times[len(path.Times)-1] = times[n-1]
		out.Bodies = append(out.Bodies, path)
	}
	lo := [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := [3]float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for _, b := range out.Bodies {
		for _, p := range b.Points {
			for k := range 3 {
				if b.Kept {
					lo[k], hi[k] = math.Min(lo[k], p[k]), math.Max(hi[k], p[k])
				}
			}
		}
	}
	out.Extent = math.Max(hi[0]-lo[0], math.Max(hi[1]-lo[1], hi[2]-lo[2]))
	out.Tolerance = plan.Tolerance * out.Extent
	return out, nil
}
