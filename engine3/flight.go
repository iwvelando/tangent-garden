package engine3

import (
	"fmt"
	"math"
	"strconv"
)

// FlightRequest is an interval of a vector field's trajectories to print. A
// flight is replayed from its request, never read back from drawn samples,
// and nothing continues it past where its integration stopped. Start and End
// are times within the field's own interval; both 0 take all of it. Tilt
// rotates the paths about the x axis, then the y axis, in degrees. The
// remaining turn, about the upright z, changes nothing about how a piece
// prints.
type FlightRequest struct {
	Field FieldRequest `json:"field"`
	Start float64      `json:"start"`
	End   float64      `json:"end"`
	Tilt  [2]float64   `json:"tilt"`
}

// Flight is one trajectory over the request's interval. At gives position,
// first and second derivatives, tilted; Lo and Hi are the interval. Stop is
// how the whole trajectory ended, and Final whether the interval reaches
// that. Solver is the largest distance, over the interval up to Known,
// between this trajectory and one integrated at a hundredth of its
// tolerance, at 4,097 equal times and at every accepted step: an estimate of
// the integration's own error, not a bound.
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
	// Known is the last time compared: Hi, unless the finer solution ran out
	// of steps first.
	Known float64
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
	return f.Known, f.Solver > limit
}

func flightTilt(tilt [2]float64) func(Vec3) Vec3 {
	if tilt == [2]float64{} {
		return func(p Vec3) Vec3 { return p }
	}
	sx, cx := math.Sincos(tilt[0] * math.Pi / 180)
	sy, cy := math.Sincos(tilt[1] * math.Pi / 180)
	return func(p Vec3) Vec3 {
		p = Vec3{p.X, cx*p.Y - sx*p.Z, sx*p.Y + cx*p.Z}
		return Vec3{cy*p.X + sy*p.Z, p.Y, cy*p.Z - sy*p.X}
	}
}

// TimeWithin writes a time to so many digits, rounded up or down as asked, so
// that a limit named in a refusal is itself accepted.
func TimeWithin(t float64, digits int, up bool) string {
	text := strconv.FormatFloat(t, 'g', digits, 64)
	if v, _ := strconv.ParseFloat(text, 64); up && v < t || !up && v > t {
		step := math.Pow(10, math.Floor(math.Log10(math.Abs(t)))+1-float64(digits))
		if !up {
			step = -step
		}
		text = strconv.FormatFloat(v+step, 'g', digits, 64)
	}
	return text
}

// printedInterval is the interval asked for of a run from min to max, all of it
// where both ends are 0, once its ends and the tilt are checked.
func printedInterval(lo, hi, min, max float64, tilt [2]float64) (float64, float64, error) {
	if lo == 0 && hi == 0 {
		lo, hi = min, max
	}
	if !finite(lo) || lo < min || lo >= max {
		return 0, 0, fieldErr("start", "Start must be at least the run's own start, t = %s, and before its end.", TimeWithin(min, 8, true))
	}
	if !finite(hi) || hi <= lo {
		return 0, 0, fieldErr("end", "End must come after the start.")
	}
	if hi > max {
		return 0, 0, fieldErr("end", "End must be at most the run's own end, t = %s.", TimeWithin(max, 8, false))
	}
	for i, d := range tilt {
		if !finite(d) || math.Abs(d) > 360 {
			return 0, 0, fieldErr(fmt.Sprintf("tilt.%d", i), "Tilt must be within ±360°.")
		}
	}
	return lo, hi, nil
}

// compare measures the solver's own error: the largest distance between the
// path a and a finer solution b up to top, at 4,097 equal times of the interval
// and at the given ones.
func (f *Flight) compare(a, b func(t float64) (Vec3, bool), top float64, steps []float64) bool {
	apart := func(t float64) bool {
		p, oka := a(t)
		q, okb := b(t)
		if oka && okb {
			f.Solver = math.Max(f.Solver, p.sub(q).norm())
		}
		return oka && okb
	}
	for i := 0; i <= 4096; i++ {
		if t := math.Min(top, f.Lo+(f.Hi-f.Lo)*float64(i)/4096); t >= f.Lo && !apart(t) {
			return false
		}
		f.drift = append(f.drift, f.Solver)
	}
	for _, t := range steps {
		if t >= f.Lo && t <= top && !apart(t) {
			return false
		}
	}
	return true
}

// stopped says where a trajectory ended, for a refusal.
func stopped(reason string) string {
	switch reason {
	case "end":
		return "where its interval ends"
	case "escape":
		return "where it leaves the escape radius"
	case "singular":
		return "where the field is not finite or changes too fast to follow"
	}
	return "where its step budget runs out"
}

// Flights replays the request's trajectories, numbered from 0, leaving out
// those keep refuses (nil keeps every one) before they are solved. An
// interval past where a kept trajectory stopped is refused, naming the last
// time it has, and so is one that never moves.
func (q FlightRequest) Flights(keep func(seed int) bool) ([]Flight, error) {
	if err := domain(q.Field.Min, q.Field.Max); err != nil {
		return nil, named(ends("field.min", "field.max", q.Field.Min), err)
	}
	if err := q.Field.validate(); err != nil {
		return nil, err
	}
	field, timed, err := q.Field.system()
	if err != nil {
		return nil, err
	}
	lo, hi, err := printedInterval(q.Start, q.End, q.Field.Min, q.Field.Max, q.Tilt)
	if err != nil {
		return nil, err
	}
	tilt := flightTilt(q.Tilt)
	var out []Flight
	for k, seed := range q.Field.Seeds {
		if keep != nil && !keep(k) {
			continue
		}
		if !timed && field(seed, q.Field.Min).norm() < 1e-9*(seed.norm()+1e-6*q.Field.Escape)/(q.Field.Max-q.Field.Min) {
			return nil, fieldErr("seeds", "Seed %d rests where it starts, at an equilibrium: leave it out.", k+1)
		}
		r := newTrajectory(field.system(), seed, q.Field.Min, q.Field.Max, q.Field.Escape, fieldTolerance)
		if hi > r.End {
			return nil, fieldErr("end", "Seed %d stopped at t = %s, %s. End there or sooner, or leave the seed out.", k+1, TimeWithin(r.End, 8, false), stopped(r.reason))
		}
		at := r.evaluation(field, q.Field.Max-q.Field.Min)
		f := Flight{Seed: k, Lo: lo, Hi: hi, Final: hi == r.End, Known: hi, Stop: TrajectoryEnd{Time: r.End, Reason: r.reason, Steps: max(0, r.Steps())}}
		if p, ok := r.at(r.End); ok {
			p = tilt(p)
			f.Stop.Point = &p
		}
		f.At = func(t float64) (Vec3, Vec3, Vec3, bool) {
			p, v, a, ok := at(t)
			return tilt(p), tilt(v), tilt(a), ok
		}
		finer := newTrajectory(field.system(), seed, q.Field.Min, hi, q.Field.Escape, fieldTolerance/100)
		// A run that stops early is compared up to where both reach: a step
		// short of the same escape or singularity, or well before, where the
		// finer steps ran out.
		if finer.reason == "exhausted" {
			f.Known = math.Max(lo, math.Min(hi, finer.End))
		}
		if !f.compare(r.at, finer.at, math.Min(hi, finer.End), r.Ts) {
			return nil, fmt.Errorf("seed %d has no state where its solutions are compared", k+1)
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

// Reach is the last time every kept trajectory still has a state: the end of
// the field's interval, or the earliest stop before it. A seed that rests
// where it starts has them all.
func (q FlightRequest) Reach(keep func(seed int) bool) (float64, error) {
	if err := domain(q.Field.Min, q.Field.Max); err != nil {
		return 0, named(ends("field.min", "field.max", q.Field.Min), err)
	}
	if err := q.Field.validate(); err != nil {
		return 0, err
	}
	field, _, err := q.Field.system()
	if err != nil {
		return 0, err
	}
	reach := q.Field.Max
	for k, seed := range q.Field.Seeds {
		if keep == nil || keep(k) {
			reach = math.Min(reach, newTrajectory(field.system(), seed, q.Field.Min, q.Field.Max, q.Field.Escape, fieldTolerance).End)
		}
	}
	return reach, nil
}
