package engine

import "math"

// Bend is how the base curve turns at one parameter, as Diagnostics describes
// it at a sample: its point, its speed per unit of the parameter, its unit
// tangent, nil at a stationary or undefined one, and its signed curvature,
// positive where it turns left, nil where it has none, as at a cusp, a corner or
// a jump, or none that resolves. Flat marks a curvature the stencil cannot tell
// from 0, which Curvature then gives as read, and Within is how far off it may
// be.
//
// Where the diagnostics' own spacing leaves the second derivative uncertain,
// finer ones are tried, so a ripple too quick for it still has a curvature and
// a true break has none at any spacing.
type Bend struct {
	T         float64
	Point     Vec
	Speed     float64
	Tangent   *Vec
	Curvature *float64
	Within    float64
	Flat      bool
}

// bendSettled is the uncertainty of a second derivative, as a share of it, at
// which no finer spacing is tried.
const bendSettled = 1e-3

// bend reads d, the curve or its local copy, at t.
func bend(d curveFunc, t, lo, hi, radius float64) Bend {
	b := Bend{T: t}
	p := d(t)
	least := math.Inf(1)
	for _, finer := range []float64{1, 8, 64} {
		s := baseStencil(lo, hi)
		s.h /= finer
		v, a := s.derivatives(d, t)
		if finer == 1 {
			// The tangent, as describe takes it.
			b.Speed = v.Norm()
			if !(b.Speed >= 1e-9*(p.Norm()+radius)) || !v.Valid() {
				return b
			}
			u := v.Unit()
			b.Tangent = &u
		}
		ok, resolution := s.checked(d, t, v, a, 2)
		if !ok || !(resolution < least) || !(v.Norm() > 0) {
			continue
		}
		least = resolution
		// The tangent too: a wider spacing can reach across a corner.
		u := v.Unit()
		b.Speed, b.Tangent = v.Norm(), &u
		kappa := v.Cross(a) / (v.Norm() * v.Norm() * v.Norm())
		b.Curvature, b.Within, b.Flat = &kappa, resolution/(v.Norm()*v.Norm()), unresolved(v, a, resolution)
		if resolution <= 10*bendSettled*a.Norm() {
			break
		}
	}
	return b
}

// Bending is a study's base curve, whatever its construction: its uniform
// samples, nil where it is undefined, their refinement, and how it bends at any
// parameter of its domain.
type Bending struct {
	Samples []*Vec
	Path    *RefinedPath
	At      func(t float64) Bend
	Min     float64
	Max     float64
}

// T is the parameter at a position in sample steps, as RefinedPath.At gives it.
func (b *Bending) T(at float64) float64 {
	n := float64(len(b.Samples) - 1)
	return b.Min*(1-at/n) + b.Max*at/n
}

// ComputeBending samples and refines q's base curve and nothing it makes: a
// construction that fails at a corner leaves no gap in the curve itself.
func ComputeBending(q Request) (*Bending, error) {
	q.Kind, q.Input = "inversion", ""
	if q.Samples < 64 || q.Samples > 32768 {
		return nil, fieldErr("samples", "samples must be 64–32768")
	}
	if !refines(q.Curve.Format) {
		return nil, fieldErr("curve.format", "a curve bends at every parameter only when it can be evaluated there")
	}
	if q.View != nil && !q.View.valid() {
		return nil, fieldErr("view", "the view must be a rectangle with finite corners")
	}
	if err := q.admitWork(); err != nil {
		return nil, err
	}
	f, err := q.compiled()
	if err != nil {
		return nil, within("curve", err)
	}
	g, stop, _ := q.counted(f)
	lo, hi := q.Curve.Min, q.Curve.Max
	b := &Bending{Samples: make([]*Vec, q.Samples), Min: lo, Max: hi}
	for j := range b.Samples {
		b.Samples[j] = point(g(sampleTAt(lo, hi, q.Samples, j)))
	}
	b.Path, _ = refinePath(b.Samples, nil, func(t float64) *Vec { return point(g(t)) }, lo, hi, q.View, pathRounding{}, stop)
	// Far from the origin the curve's own coordinates have no precision left
	// for a second derivative (localDiagnostics).
	d := f
	if local := q.localDiagnostics(b.Samples); local != nil {
		d = local.at
	}
	radius := studyRadius(b.Samples)
	b.At = func(t float64) Bend {
		p := f(t)
		if !p.Valid() {
			return Bend{T: t, Point: p}
		}
		e := bend(d, t, lo, hi, radius)
		e.Point = p
		return e
	}
	return b, nil
}
