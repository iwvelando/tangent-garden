package engine3

import (
	"fmt"
	"math"
	"strconv"
)

// Research prototype (#793): a vector-field trajectory as a curve a print
// can follow. A flight is replayed from its request, never read back from
// drawn samples, and nothing continues it past where its integration
// stopped.

// FlightRequest is an interval of a field's trajectories to print. Seeds
// names the trajectories, numbered from 0 (empty takes every one). Start and
// End are times of the field's own interval; both 0 take all of it. Turn
// rotates the paths about the x, then the y, then the z axis, in degrees.
type FlightRequest struct {
	Field FieldRequest `json:"field"`
	Seeds []int        `json:"seeds,omitempty"`
	Start float64      `json:"start,omitempty"`
	End   float64      `json:"end,omitempty"`
	Turn  [3]float64   `json:"turn"`
}

// Flight is one trajectory over the request's interval. At gives position,
// first and second derivatives, turned; Lo and Hi are the interval. Stop is
// how the whole trajectory ended, and Final whether the interval reaches
// that. Solver is the largest distance, over the interval, between this
// trajectory and one integrated at a hundredth of its tolerance, at 4,097
// equal times and at every accepted step: an estimate of the integration's
// own error, not a bound.
type Flight struct {
	Seed   int
	At     func(t float64) (r, v, a Vec3, ok bool)
	Lo, Hi float64
	// Knots are times from Lo to Hi to start sampling from: the ends and
	// every eighth accepted step, which follow the path's own turns however
	// long the interval is.
	Knots  []float64
	Stop   TrajectoryEnd
	Final  bool
	Solver float64
	// drift is that distance's running maximum over the equal times.
	drift []float64
}

// Parts returns the first of the compared times at which the two solutions
// lie more than limit apart, and whether they ever do.
func (f Flight) Parts(limit float64) (float64, bool) {
	for i, d := range f.drift {
		if d > limit {
			return f.Lo + (f.Hi-f.Lo)*float64(i)/float64(len(f.drift)-1), true
		}
	}
	return f.Hi, f.Solver > limit
}

func flightTurn(turn [3]float64) func(Vec3) Vec3 {
	if turn == [3]float64{} {
		return func(p Vec3) Vec3 { return p }
	}
	sx, cx := math.Sincos(turn[0] * math.Pi / 180)
	sy, cy := math.Sincos(turn[1] * math.Pi / 180)
	sz, cz := math.Sincos(turn[2] * math.Pi / 180)
	return func(p Vec3) Vec3 {
		p = Vec3{p.X, cx*p.Y - sx*p.Z, sx*p.Y + cx*p.Z}
		p = Vec3{cy*p.X + sy*p.Z, p.Y, cy*p.Z - sy*p.X}
		return Vec3{cz*p.X - sz*p.Y, sz*p.X + cz*p.Y, p.Z}
	}
}

func stopped(reason string) string {
	switch reason {
	case "end":
		return "the end of its interval"
	case "escape":
		return "the escape radius"
	case "singular":
		return "a point where the field is not finite"
	}
	return "its step budget"
}

// Flights replays the request's trajectories. An interval past where a
// trajectory stopped is refused, naming the last time it has.
func (q FlightRequest) Flights() ([]Flight, error) {
	flow, err := q.Field.compile()
	if err != nil {
		return nil, err
	}
	lo, hi := q.Start, q.End
	if lo == 0 && hi == 0 {
		lo, hi = q.Field.Min, q.Field.Max
	}
	if !finite(lo) || lo < q.Field.Min {
		return nil, fieldErr("start", "the start must be at least the field's own start")
	}
	if !finite(hi) || hi <= lo {
		return nil, fieldErr("end", "the end must come after the start")
	}
	for _, d := range q.Turn {
		if !finite(d) {
			return nil, fieldErr("turn", "the turn must be finite")
		}
	}
	seeds := q.Seeds
	if len(seeds) == 0 {
		for i := range q.Field.Seeds {
			seeds = append(seeds, i)
		}
	}
	turn := flightTurn(q.Turn)
	var out []Flight
	seen := map[int]bool{}
	for _, k := range seeds {
		if k < 0 || k >= len(flow.flows) || seen[k] {
			return nil, fieldErr("seeds", "seeds are numbered 0–%d, each at most once", len(flow.flows)-1)
		}
		seen[k] = true
		r := flow.flows[k]
		if hi > r.End && !(r.Complete && hi <= q.Field.Max) {
			return nil, fieldErr("end", "seed %d stopped at t = %s, at %s: the interval cannot pass it", k+1, strconv.FormatFloat(r.End, 'g', 8, 64), stopped(r.reason))
		}
		at := r.evaluation(flow.f, q.Field.Max-q.Field.Min)
		f := Flight{Seed: k, Lo: lo, Hi: hi, Final: hi == r.End, Stop: TrajectoryEnd{Time: r.End, Reason: r.reason, Steps: max(0, r.Steps())}}
		if p, ok := r.at(r.End); ok {
			p = turn(p)
			f.Stop.Point = &p
		}
		f.At = func(t float64) (Vec3, Vec3, Vec3, bool) {
			p, v, a, ok := at(t)
			return turn(p), turn(v), turn(a), ok
		}
		finer := newTrajectory(flow.f.system(), q.Field.Seeds[k], q.Field.Min, hi, q.Field.Escape, fieldTolerance/100)
		apart := func(t float64) error {
			a, oka := r.at(t)
			b, okb := finer.at(t)
			if !oka || !okb {
				return fmt.Errorf("seed %d has no state at t = %g at both tolerances", k+1, t)
			}
			f.Solver = math.Max(f.Solver, a.sub(b).norm())
			return nil
		}
		// A run that stops early is compared up to where both reach.
		top := math.Min(hi, finer.End)
		for i := 0; i <= 4096; i++ {
			if err := apart(math.Min(top, lo+(hi-lo)*float64(i)/4096)); err != nil {
				return nil, err
			}
			f.drift = append(f.drift, f.Solver)
		}
		for _, t := range r.Ts {
			if t >= lo && t <= top {
				if err := apart(t); err != nil {
					return nil, err
				}
			}
		}
		f.Knots = []float64{lo}
		for i := 8; i < len(r.Ts); i += 8 {
			if t := r.Ts[i]; t > lo && t < hi {
				f.Knots = append(f.Knots, t)
			}
		}
		f.Knots = append(f.Knots, hi)
		out = append(out, f)
	}
	return out, nil
}
