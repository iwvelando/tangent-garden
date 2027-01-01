package engine3

import (
	"fmt"
	"math"

	"tangentgarden/engine/cyclic"
)

// ChaseRequest is an interval of a spatial cyclic pursuit to print. Like a
// flight it is replayed from its request, never read back from drawn samples.
// Start, End and Tilt are a FlightRequest's.
type ChaseRequest struct {
	Pursuit PursuitRequest `json:"pursuit"`
	Start   float64        `json:"start"`
	End     float64        `json:"end"`
	Tilt    [2]float64     `json:"tilt"`
}

// Chase is a replayed pursuit: the paths kept, each a Flight whose Seed is its
// pursuer's place in the chase, and how the whole run ended at End: "capture",
// for the pair Capture names, "end" where its interval ends, or "exhausted".
// No path is ever closed, since no chase comes round: its perimeter falls at
// Σ vᵢ(1 − cos θᵢ), θᵢ the turn to pursuer i's heading from that of the one
// chasing it (docs/mathematics.md, Printed chases).
type Chase struct {
	Paths   []Flight
	End     float64
	Reason  string
	Capture *cyclic.Capture
}

// chaseKnots bounds the places a path's sampling starts from: the solver's
// steps shrink without end into a capture, where the path hardly moves.
const chaseKnots = 4096

// ended says where a chase stopped, for a refusal.
func (c *Chase) ended() string {
	switch c.Reason {
	case "capture":
		return fmt.Sprintf("where pursuer %d comes within the capture distance of pursuer %d", c.Capture.Pursuer+1, c.Capture.Target+1)
	case "end":
		return "where its interval ends"
	}
	return "where its step budget runs out"
}

// run integrates the chase as the notebook does and says how it ended.
func (q ChaseRequest) run() (*spatialChase, *Chase, error) {
	ch, err := q.Pursuit.compile()
	if err != nil {
		return nil, nil, err
	}
	out := &Chase{End: ch.End, Reason: "end", Capture: ch.Capture}
	switch {
	case ch.Capture != nil:
		out.Reason = "capture"
	case ch.Exhausted:
		out.Reason = "exhausted"
	}
	if !(ch.End > q.Pursuit.Min) {
		if ch.Capture != nil {
			return nil, nil, fieldErr("pursuit.capture", "Pursuer %d starts within the capture distance of pursuer %d, so the chase ends at once.", ch.Capture.Pursuer+1, ch.Capture.Target+1)
		}
		return nil, nil, fieldErr("pursuit.max", "The chase has no interval to print.")
	}
	return ch, out, nil
}

// Chase replays the request's pursuit, whole whoever is kept, since each
// pursuer's path depends on all the others, and returns the paths keep accepts
// (nil keeps every one) over the interval. An interval past the chase's own end
// is refused, naming the last time it has, and so is a kept pursuer that never
// moves.
func (q ChaseRequest) Chase(keep func(pursuer int) bool) (*Chase, error) {
	ch, out, err := q.run()
	if err != nil {
		return nil, err
	}
	// The run as it went, to its stop: both ends 0 take all of that.
	to := q.Pursuit.Max
	if q.Start == 0 && q.End == 0 && out.Reason == "capture" {
		to = out.End
	}
	lo, hi, err := printedInterval(q.Start, q.End, q.Pursuit.Min, to, q.Tilt)
	if err != nil {
		return nil, err
	}
	if hi > out.End {
		return nil, fieldErr("end", "The chase stopped at t = %s, %s. End there or sooner.", TimeWithin(out.End, 8, false), out.ended())
	}
	finer := q.Pursuit.chase(hi, chaseTolerance/100)
	known := hi
	if finer.Exhausted {
		known = math.Max(lo, math.Min(hi, finer.End))
	}
	knots := []float64{lo}
	least := (hi - lo) / chaseKnots
	for i := 8; i < len(ch.Ts); i += 8 {
		if t := ch.Ts[i]; t-knots[len(knots)-1] >= least && hi-t >= least {
			knots = append(knots, t)
		}
	}
	knots = append(knots, hi)
	tilt := flightTilt(q.Tilt)
	for k, p := range q.Pursuit.Pursuers {
		if keep != nil && !keep(k) {
			continue
		}
		if p.Speed == 0 {
			return nil, fieldErr("pursuers", "Pursuer %d never moves, so it has no path to print: leave it out.", k+1)
		}
		at := ch.evaluationAt(k)
		place := func(c *spatialChase) func(float64) (Vec3, bool) {
			return func(t float64) (Vec3, bool) {
				if y, ok := c.State(t); ok {
					return Vec3{y[3*k], y[3*k+1], y[3*k+2]}, true
				}
				return Vec3{}, false
			}
		}
		// A generated end is short of the chase's own by its last digits.
		final := out.End-hi <= 1e-5*(out.End-q.Pursuit.Min)
		f := Flight{Seed: k, Lo: lo, Hi: hi, Final: final, Known: known, Knots: knots,
			Stop: TrajectoryEnd{Time: out.End, Reason: out.Reason, Steps: len(ch.Ts) - 1}}
		if r, ok := place(ch)(out.End); ok {
			r = tilt(r)
			f.Stop.Point = &r
		}
		f.At = func(t float64) (Vec3, Vec3, Vec3, bool) {
			r, v, a, ok := at(t)
			return tilt(r), tilt(v), tilt(a), ok
		}
		if !f.compare(place(ch), place(finer), math.Min(hi, finer.End), ch.Ts) {
			return nil, fmt.Errorf("pursuer %d has no state where its solutions are compared", k+1)
		}
		out.Paths = append(out.Paths, f)
	}
	return out, nil
}

// Reach is the last time the chase has a state.
func (q ChaseRequest) Reach() (float64, error) {
	_, c, err := q.run()
	if err != nil {
		return 0, err
	}
	return c.End, nil
}
