package newton

import (
	"math"

	"tangentgarden/engine"
)

// OrbitRequest inspects one start's orbit.
type OrbitRequest struct {
	Roots      []Root     `json:"roots"`
	Start      engine.Vec `json:"start"`
	Iterations int        `json:"iterations"`
}

// Orbit is the iterates the evaluator computed for one start, through its
// decision and any smoothing steps, with the error bound of each iterate
// up to the decision, the monic residual |p(z_n)| of each iterate (a
// diagnostic that never classifies; nil where it overflows float64), the
// sample it yields (the same as its field's), and the disk or trap that
// certified it.
type Orbit struct {
	Points    []engine.Vec `json:"points"`
	Bounds    []float64    `json:"bounds"`
	Residuals []*float64   `json:"residuals"`
	Sample    Sample       `json:"sample"`
	Disk      *Disk        `json:"disk"`
	Trap      *Trap        `json:"trap"`
	Version   string       `json:"version"`
}

// Orbit follows the request's start with the field evaluator.
func (q OrbitRequest) Orbit() (*Orbit, error) {
	if err := ValidateRoots(q.Roots); err != nil {
		return nil, err
	}
	if !finite(q.Start.X) || math.Abs(q.Start.X) > maxStart {
		return nil, fieldErr("start.x", "Enter a start within ±%d.", maxStart)
	}
	if !finite(q.Start.Y) || math.Abs(q.Start.Y) > maxStart {
		return nil, fieldErr("start.y", "Enter a start within ±%d.", maxStart)
	}
	if q.Iterations < 1 || q.Iterations > MaxIterations {
		return nil, fieldErr("iterations", "Enter from 1 to %d iterations.", MaxIterations)
	}
	e := NewEvaluator(q.Roots, q.Iterations)
	out := &Orbit{Version: Version}
	var bounds []float64
	s, k, _ := e.run(complex(q.Start.X, q.Start.Y), q.Iterations, func(z complex128, bound float64) {
		out.Points = append(out.Points, engine.Vec{X: real(z), Y: imag(z)})
		bounds = append(bounds, bound)
		r := residual(e.disks, z)
		out.Residuals = append(out.Residuals, maybe(r))
	})
	out.Sample = s
	out.Bounds = bounds[:min(int(s.Iterate)+1, len(bounds))]
	switch {
	case s.Class == Converged && k >= 0:
		d := e.disks[k]
		out.Disk = &d
	case s.Class == Cycle && k >= 0:
		t := e.traps[k]
		out.Trap = &t
	}
	return out, nil
}

// residual is |p(z)| for the monic p: ∏|z − r_j|^m_j.
func residual(disks []Disk, z complex128) float64 {
	r := 1.0
	for _, d := range disks {
		a := math.Hypot(real(z)-d.Center.X, imag(z)-d.Center.Y)
		for range d.Multiplicity {
			r *= a
		}
	}
	return r
}
