package threebody

import (
	"fmt"
	"math"

	"tangentgarden/engine"
)

// One period of a history as a loop of evenly spaced phases: the states at t₀ + kT/N for k = 0 … N−1. The state at t₀ + T
// is not among them: it is the first again, so repeating it would hold the
// picture still for a step at every turn.

// LoopTolerance is how far each labeled body may be from where it started,
// in lengths and in speeds, for the orbit to close. The figure-eight
// returns within 7·10⁻¹⁰. Its published initial state ends at the eighth
// decimal, and half a unit there (5·10⁻⁹) moves its return by 6·10⁻⁸, so a
// miss up to 10⁻⁷ cannot be told from the data's own rounding. An orbit
// nudged by 10⁻⁶ misses by a hundred times more.
const LoopTolerance = 1e-7

// The return is looked for within this share of the period either side of
// it, at this many times before it is narrowed.
const (
	returnShare  = 0.1
	returnProbes = 400
)

// maxLoopCount bounds the states an untrusted request can ask for; each
// costs about a microsecond.
const maxLoopCount = 1_000_000

// LoopPlan asks for Count phases of the orbit from Start that returns after
// about Period. A published period is rounded, so it only says where to
// look: the loop's own period is the history's measured return.
type LoopPlan struct {
	Start  float64 `json:"start"`
	Period float64 `json:"period"`
	Count  int     `json:"count"`
	// Path asks for each body's closed path as well, at this many times.
	Path int `json:"path"`
}

// Phase is the bodies' positions at one physical time, in body order.
type Phase struct {
	Time      float64       `json:"time"`
	Positions [3]engine.Vec `json:"positions"`
}

// Loop is a plan's phases, when the orbit closes, and the evidence. Period
// is when the labeled bodies come nearest their start, around the period
// asked for, and Position and Velocity are the farthest any of them is
// from it then; Asked is the position miss at the period asked for. With
// the bodies allowed to trade places, Unlabeled is the nearest return,
// where Trade[i] is the body whose start body i stands at; when they have
// only traded places, Period, Position and Velocity are for that moment.
// An orbit that does not close has no frames, and Reason says why.
type Loop struct {
	Start     float64 `json:"start"`
	Count     int     `json:"count"`
	Period    float64 `json:"period"`
	Eligible  bool    `json:"eligible"`
	Reason    string  `json:"reason,omitempty"`
	Tolerance float64 `json:"tolerance"`
	Position  float64 `json:"position"`
	Velocity  float64 `json:"velocity"`
	Asked     float64 `json:"asked"`
	Unlabeled float64 `json:"unlabeled"`
	Trade     [3]int  `json:"trade"`
	End       float64 `json:"end"`
	// Frames, and Paths, the bodies' positions at Path even times over the
	// period, the first not repeated, are for whoever draws the loop; only
	// the evidence is reported.
	Frames []Phase         `json:"-"`
	Paths  [3][]engine.Vec `json:"-"`
}

// miss is the largest distance between body i of a and body trade[i] of b,
// from offset o of each state (0 for positions, 6 for velocities).
func miss(a, b []float64, o int, trade [3]int) float64 {
	worst := 0.0
	for i, j := range trade {
		worst = math.Max(worst, math.Hypot(a[o+2*i]-b[o+2*j], a[o+2*i+1]-b[o+2*j+1]))
	}
	return worst
}

var (
	asLabeled = [3]int{0, 1, 2}
	trades    = [][3]int{{0, 1, 2}, {1, 2, 0}, {2, 0, 1}, {0, 2, 1}, {2, 1, 0}, {1, 0, 2}}
)

// Loop integrates the request as far as the return is looked for and samples
// one period of it.
func (q Request) Loop(plan LoopPlan) (*Loop, error) {
	if !finite(plan.Start) || plan.Start < 0 {
		return nil, fieldErr("loop.start", "The first phase must be at a time of 0 or later.")
	}
	if !finite(plan.Period) || plan.Period <= 0 {
		return nil, fieldErr("loop.period", "The period must be above 0.")
	}
	if plan.Count < 2 || plan.Count > maxLoopCount {
		return nil, fieldErr("loop.count", "A loop needs 2 to %d phases.", maxLoopCount)
	}
	if plan.Path < 0 || plan.Path > maxLoopCount {
		return nil, fieldErr("loop.path", "A path has at most %d points.", maxLoopCount)
	}
	if err := q.Validate(); err != nil {
		return nil, err
	}
	q.Duration = math.Min(q.Duration, plan.Start+plan.Period*(1+returnShare))
	h, err := q.Integrate()
	if err != nil {
		return nil, err
	}
	out := &Loop{Start: plan.Start, Count: plan.Count, Period: plan.Period, Tolerance: LoopTolerance, End: h.End, Trade: asLabeled}
	first, ok := h.State(plan.Start)
	asked, reached := h.State(plan.Start + plan.Period)
	if !ok || !reached {
		out.Reason = fmt.Sprintf("The history ends at t = %.6g, at %s, before one period is complete.", h.End, ended(h.Terminal))
		return out, nil
	}
	out.Asked = miss(asked, first, 0, asLabeled)
	out.Position, out.Period = h.nearestReturn(first, plan, asLabeled)
	last, _ := h.State(plan.Start + out.Period)
	out.Velocity = miss(last, first, 6, asLabeled)
	out.Unlabeled = out.Position
	traded := out.Period
	for _, p := range trades {
		if m, t := h.nearestReturn(first, plan, p); m < out.Unlabeled {
			out.Unlabeled, out.Trade, traded = m, p, t
		}
	}
	if out.Position > LoopTolerance || out.Velocity > LoopTolerance {
		if out.Trade != asLabeled && out.Unlabeled <= LoopTolerance {
			// Judge the labeled miss at the moment they trade.
			last, _ := h.State(plan.Start + traded)
			out.Period = traded
			out.Position, out.Velocity = miss(last, first, 0, asLabeled), miss(last, first, 6, asLabeled)
			out.Reason = "The bodies have only traded places: the picture returns, but each body stands where another started."
		} else {
			out.Reason = fmt.Sprintf("The motion does not return: even at its nearest, a body is %.2g from where it started.", out.Position)
		}
		return out, nil
	}
	out.Eligible = true
	out.Frames = make([]Phase, plan.Count)
	for k := range out.Frames {
		t := plan.Start + out.Period*float64(k)/float64(plan.Count)
		y, _ := h.State(t)
		out.Frames[k].Time = t
		for i := range out.Frames[k].Positions {
			out.Frames[k].Positions[i] = engine.Vec{X: y[2*i], Y: y[2*i+1]}
		}
	}
	for k := range plan.Path {
		y, _ := h.State(plan.Start + out.Period*float64(k)/float64(plan.Path))
		for i := range out.Paths {
			out.Paths[i] = append(out.Paths[i], engine.Vec{X: y[2*i], Y: y[2*i+1]})
		}
	}
	return out, nil
}

// nearestReturn is the smallest position miss around the period, with the
// bodies traded as given, and how long after the start it comes: the least
// of evenly spaced probes, narrowed by golden section between its
// neighbors.
func (h *History) nearestReturn(first []float64, plan LoopPlan, trade [3]int) (float64, float64) {
	at := func(t float64) float64 {
		y, ok := h.State(plan.Start + t)
		if !ok {
			return math.Inf(1)
		}
		return miss(y, first, 0, trade)
	}
	best, when := at(plan.Period), plan.Period
	step := 2 * returnShare * plan.Period / returnProbes
	for k := 0; k <= returnProbes; k++ {
		t := plan.Period*(1-returnShare) + float64(k)*step
		if m := at(t); m < best {
			best, when = m, t
		}
	}
	const g = 0.6180339887498949
	lo, hi := when-step, when+step
	for range 80 {
		a, b := hi-g*(hi-lo), lo+g*(hi-lo)
		if at(a) < at(b) {
			hi = b
		} else {
			lo = a
		}
	}
	if m := at((lo + hi) / 2); m < best {
		best, when = m, (lo+hi)/2
	}
	return best, when
}
