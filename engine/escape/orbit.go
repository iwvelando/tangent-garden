package escape

import (
	"math"

	"tangentgarden/engine"
)

// maxStart bounds an orbit's start: the largest coordinate an admitted
// view can sample.
const maxStart = maxCenter + maxSpan/2

// OrbitRequest inspects one sample's orbit: z₀ = Start at C in the
// dynamical plane, or z₀ = 0 at c = Start in the parameter plane.
type OrbitRequest struct {
	Plane      Plane      `json:"plane"`
	C          engine.Vec `json:"c"`
	Start      engine.Vec `json:"start"`
	Iterations int        `json:"iterations"`
}

// Orbit is the iterates the evaluator computed for one sample, through
// its decision and any smoothing steps, with the error bound of each
// iterate up to the decision, the sample it yields (the same as its
// field's), and the trap that certified an interior sample.
type Orbit struct {
	Points  []engine.Vec `json:"points"`
	Bounds  []float64    `json:"bounds"`
	Sample  Sample       `json:"sample"`
	Trap    *Trap        `json:"trap"`
	Radius  float64      `json:"radius"`
	Version string       `json:"version"`
}

// Orbit follows the request's sample with the field evaluator.
func (q OrbitRequest) Orbit() (*Orbit, error) {
	if q.Plane != Parameter && q.Plane != Dynamical {
		return nil, fieldErr("plane", "Choose the parameter or the dynamical plane.")
	}
	if !finite(q.Start.X) || math.Abs(q.Start.X) > maxStart {
		return nil, fieldErr("start.x", "Enter a start within ±%d.", maxStart)
	}
	if !finite(q.Start.Y) || math.Abs(q.Start.Y) > maxStart {
		return nil, fieldErr("start.y", "Enter a start within ±%d.", maxStart)
	}
	if q.Plane == Dynamical {
		if err := validateC(q.C); err != nil {
			return nil, err
		}
	} else if math.Hypot(q.Start.X, q.Start.Y) > maxC {
		return nil, fieldErr("start", "Enter a parameter with |c| at most %d.", maxC)
	}
	if q.Iterations < 1 || q.Iterations > MaxIterations {
		return nil, fieldErr("iterations", "Enter from 1 to %d iterations.", MaxIterations)
	}
	c := q.C
	if q.Plane == Parameter {
		c = engine.Vec{}
	}
	e := NewEvaluator(q.Plane, c, q.Iterations)
	k := e.kernelAt(q.Start.X, q.Start.Y)
	out := &Orbit{Version: Version, Radius: k.radius}
	var bounds []float64
	s, trap, _ := k.run(e.start(q.Start.X, q.Start.Y), q.Iterations, func(x, y, bound float64) {
		out.Points = append(out.Points, engine.Vec{X: x, Y: y})
		bounds = append(bounds, bound)
	})
	out.Sample = s
	n := min(int(s.Iterate)+1, len(bounds))
	out.Bounds = bounds[:n]
	out.Trap = e.Trap()
	if trap != nil {
		out.Trap = trap
	}
	if s.Class != Interior {
		out.Trap = nil
	}
	return out, nil
}
