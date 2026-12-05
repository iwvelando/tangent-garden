// Package escape evaluates the quadratic family z² + c in float64 (#558
// research): escape, certified interior and unresolved classifications of
// parameter-plane and dynamical-plane samples, with smoothing, a distance
// estimate and orbit inspection. Every decision is certified against a
// rigorous forward error bound on the computed orbit; a finite orbit that
// neither escapes nor enters a verified trap disk is never called a member.
package escape

import (
	"encoding/json"
	"math"

	"tangentgarden/engine"
)

// Version names the evaluator's definitions, for provenance.
const Version = "escape/1"

const (
	// MaxIterations is the largest per-sample cap: attempted iterations,
	// counting smoothing steps and trap-test disk steps.
	MaxIterations = 2048
	// SmoothRadius is the radius escaped orbits continue to before
	// smoothing.
	SmoothRadius = 1024.0
	// PrecisionCap is the error bound beyond which a sample is left
	// unresolved for precision.
	PrecisionCap = 0.125
	// trapSearch bounds the critical-orbit search for the dynamical
	// plane's trap, and trapGrowth the disk steps spent widening it.
	trapSearch = MaxIterations
	trapGrowth = MaxIterations
)

// u is the unit roundoff of float64.
const u = 0x1p-53

// Cushions that round a computed bound upward and a computed comparison
// toward caution, covering the few roundings in evaluating the bounds.
const (
	up   = 1 + 0x1p-48
	down = 1 - 0x1p-48
)

// Plane names the sampled variable.
type Plane string

const (
	// Parameter samples c with z₀ = 0.
	Parameter Plane = "parameter"
	// Dynamical samples z₀ at a fixed c.
	Dynamical Plane = "dynamical"
)

// Class is a sample's palette-independent classification.
type Class int32

const (
	// Pending: not computed, or cut short by an aggregate budget.
	Pending Class = 0
	// Escaped: certified |zₙ| > max(2, |c|) for the exact orbit.
	Escaped Class = 1
	// Interior: certified bounded orbit, by a shortcut or a trap disk.
	Interior Class = 2
	// Undecided: the cap ran out with the error bound still small.
	Undecided Class = 3
	// Precision: the error bound exceeded PrecisionCap before a decision.
	Precision Class = 4
)

func (c Class) String() string {
	switch c {
	case Escaped:
		return "escaped"
	case Interior:
		return "interior"
	case Undecided:
		return "undecided"
	case Precision:
		return "precision"
	}
	return "pending"
}

// Sample is one evaluation. Iterate is the iterate where the class was
// decided (the cap for Undecided); Period, for an interior sample, is the
// smallest period of a verified trap (1 or 2 for the shortcuts): the
// attracting cycle's period divides it, and usually equals it; Smooth and Distance are NaN unless Escaped (and NaN then if the
// cap ended smoothing first). Bound is the final error bound.
type Sample struct {
	Class    Class
	Iterate  int32
	Period   int32
	Attempts int32
	Smooth   float64
	Distance float64
	Bound    float64
}

// Trap is a disk D with f^Period(D) ⊂ D, verified by padded disk
// arithmetic: every orbit that enters it is bounded. Cycle is the smallest
// period of any trap verified for the same attracting cycle; the cycle's
// period divides it.
type Trap struct {
	Center engine.Vec `json:"center"`
	Radius float64    `json:"radius"`
	Period int        `json:"period"`
	Cycle  int        `json:"cycle"`
}

// EscapeRadius is max(2, |c|): beyond it |f(z)| ≥ |z|² − |c| > |z|(|z| − 1)
// > |z|, so the orbit diverges.
func EscapeRadius(cx, cy float64) float64 { return math.Max(2, math.Hypot(cx, cy)) }

// Evaluator classifies samples of one plane; in the dynamical plane at a
// fixed c, with the trap found from c's critical orbit.
type Evaluator struct {
	plane Plane
	cx    float64
	cy    float64
	cap   int
	trap  *Trap
	setup int
}

// NewEvaluator prepares an evaluator with per-sample cap iterations. In
// the dynamical plane it follows c's critical orbit for up to 2,048
// iterations, whatever the cap, looking for an attracting cycle's trap
// disk, then widens the disk; Setup reports those attempts.
func NewEvaluator(plane Plane, c engine.Vec, cap int) *Evaluator {
	e := &Evaluator{plane: plane, cx: c.X, cy: c.Y, cap: cap}
	if plane == Dynamical {
		k := kernel{cx: c.X, cy: c.Y, parameter: true}
		k.prepare()
		s, trap, _ := k.run([2]float64{}, trapSearch, nil)
		e.setup = int(s.Attempts)
		if s.Class == Interior && trap != nil {
			e.setup += widen(trap, c.X, c.Y, trapGrowth)
			e.trap = trap
		}
	}
	return e
}

// Trap is the dynamical plane's trap disk, or nil.
func (e *Evaluator) Trap() *Trap { return e.trap }

// Setup is the attempts NewEvaluator spent.
func (e *Evaluator) Setup() int { return e.setup }

// Sample classifies the sample at (x, y): c in the parameter plane, z₀ in
// the dynamical plane. It attempts at most min(cap, limit) iterations; a
// sample that limit cuts short of the cap is Pending.
func (e *Evaluator) Sample(x, y float64, limit int) Sample {
	s, _, cut := e.kernelAt(x, y).run(e.start(x, y), min(e.cap, limit), nil)
	if cut && limit < e.cap {
		return pending(s.Attempts)
	}
	return s
}

func (e *Evaluator) kernelAt(x, y float64) *kernel {
	k := &kernel{cx: e.cx, cy: e.cy, trap: e.trap}
	if e.plane == Parameter {
		k = &kernel{cx: x, cy: y, parameter: true, shortcuts: true}
	}
	k.prepare()
	return k
}

func (e *Evaluator) start(x, y float64) [2]float64 {
	if e.plane == Parameter {
		return [2]float64{0, 0}
	}
	return [2]float64{x, y}
}

func pending(attempts int32) Sample {
	return Sample{Class: Pending, Attempts: attempts, Smooth: math.NaN(), Distance: math.NaN()}
}

// kernel iterates z² + c for one c. In the parameter plane it may use the
// cardioid and period-2 shortcuts and searches for its own trap disk by
// Brent cycle detection; in the dynamical plane it checks a given trap.
type kernel struct {
	cx, cy    float64
	absC      float64
	radius    float64
	parameter bool
	shortcuts bool
	trap      *Trap
}

func (k *kernel) prepare() {
	k.absC = math.Hypot(k.cx, k.cy)
	k.radius = math.Max(2, k.absC)
}

// recorder receives each computed iterate with its error bound.
type recorder func(x, y, bound float64)

// run follows the orbit from z₀ = start for at most limit attempts. It
// returns the sample, with Undecided when the limit ran out; in the
// parameter plane the trap that certified it, if any; and whether the
// limit ended the run (undecided, or smoothing unfinished), so the caller
// can tell the cap from a shorter limit.
func (k *kernel) run(start [2]float64, limit int, record recorder) (Sample, *Trap, bool) {
	nan := math.NaN()
	s := Sample{Smooth: nan, Distance: nan}
	if record != nil {
		record(start[0], start[1], 0)
	}
	if k.shortcuts {
		if period := shortcut(k.cx, k.cy); period > 0 {
			s.Class, s.Period = Interior, int32(period)
			return s, nil, false
		}
	}
	x, y := start[0], start[1]
	// The derivative: in z₀ (dynamical, z′₀ = 1) or in c (parameter,
	// z′₀ = 0).
	dx, dy := 1.0, 0.0
	if k.parameter {
		dx = 0
	}
	e := 0.0
	attempts := 0
	// Brent cycle detection, in the parameter plane.
	sx, sy := x, y
	power, lam := 1, 0
	threshold := 0x1p-10
	for n := 0; ; n++ {
		abs2 := x*x + y*y
		abs := math.Sqrt(abs2)
		if abs*down > (k.radius+e)*up {
			s.Class, s.Iterate, s.Bound = Escaped, int32(n), e
			return s, nil, !k.smooth(&s, x, y, dx, dy, n, attempts, limit, record)
		}
		if e > PrecisionCap {
			s.Class, s.Iterate, s.Bound, s.Attempts = Precision, int32(n), e, int32(attempts)
			return s, nil, false
		}
		if t := k.trap; t != nil {
			ox, oy := x-t.Center.X, y-t.Center.Y
			if math.Sqrt(ox*ox+oy*oy)*up+e < t.Radius*down {
				s.Class, s.Iterate, s.Period, s.Bound, s.Attempts = Interior, int32(n), int32(t.Cycle), e, int32(attempts)
				return s, nil, false
			}
		}
		if k.parameter && n > 0 {
			lam++
			ox, oy := x-sx, y-sy
			if d := math.Sqrt(ox*ox + oy*oy); d < threshold {
				trap, spent := k.tryTrap(x, y, lam, math.Max(d, e), limit-attempts)
				attempts += spent
				if trap != nil && e < trap.Radius*down {
					period, spent := reduce(trap, k.cx, k.cy, limit-attempts)
					attempts += spent
					trap.Cycle = period
					s.Class, s.Iterate, s.Period, s.Bound, s.Attempts = Interior, int32(n), int32(period), e, int32(attempts)
					if attempts > limit {
						s.Class, s.Attempts = Undecided, int32(limit)
						return s, nil, true
					}
					return s, trap, false
				}
				threshold = d / 16
			}
			if lam == power {
				sx, sy = x, y
				power *= 2
				lam = 0
			}
		}
		if attempts >= limit {
			s.Class, s.Iterate, s.Bound, s.Attempts = Undecided, int32(n), e, int32(attempts)
			return s, nil, true
		}
		// The error bound: f(z) − f(ẑ) = (z − ẑ)(z + ẑ), plus the rounding
		// of one step under the standard model, at most 6u|ẑ|² + 2u|c|.
		e = ((2*abs+e)*e + 8*u*(abs2+k.absC)) * up
		dx, dy = 2*(x*dx-y*dy), 2*(x*dy+y*dx)
		if k.parameter {
			dx++
		}
		x, y = x*x-y*y+k.cx, 2*x*y+k.cy
		attempts++
		if record != nil {
			record(x, y, e)
		}
	}
}

// smooth continues an escaped orbit from iterate n, within the limit,
// until |zₘ| > SmoothRadius, then sets the smoothed escape
// ν = m − log₂(ln|zₘ| / ln SmoothRadius) and the distance estimate
// |zₘ| ln|zₘ| / |z′ₘ|. It reports false if the limit came first, leaving
// both absent.
func (k *kernel) smooth(s *Sample, x, y, dx, dy float64, n, attempts, limit int, record recorder) bool {
	m := n
	for math.Hypot(x, y) <= SmoothRadius {
		if attempts >= limit {
			s.Attempts = int32(attempts)
			return false
		}
		dx, dy = 2*(x*dx-y*dy), 2*(x*dy+y*dx)
		if k.parameter {
			dx++
		}
		x, y = x*x-y*y+k.cx, 2*x*y+k.cy
		attempts++
		m++
		if record != nil {
			record(x, y, math.NaN())
		}
	}
	s.Attempts = int32(attempts)
	abs := math.Hypot(x, y)
	ln := math.Log(abs)
	s.Smooth = float64(m) - math.Log2(ln/math.Log(SmoothRadius))
	// A derivative too large to represent leaves an estimate of 0.
	s.Distance = abs / math.Hypot(dx, dy) * ln
	if math.IsNaN(s.Distance) {
		s.Distance = 0
	}
	return true
}

// tryTrap tests disks about (x, y) for f^p(D) ⊂ D at radii a few times
// d, the larger of the observed return distance and the iterate's error
// bound (so a disk that passes holds the exact iterate), spending at most
// limit disk steps; it returns the first that passes and the steps spent.
func (k *kernel) tryTrap(x, y float64, p int, d float64, limit int) (*Trap, int) {
	base := math.Max(d, 0x1p-45*(1+math.Hypot(x, y)))
	spent := 0
	for _, f := range []float64{4, 32, 256, 2048} {
		ok, steps := trapped(x, y, base*f, p, k.cx, k.cy, limit-spent)
		spent += steps
		if ok {
			return &Trap{Center: engine.Vec{X: x, Y: y}, Radius: base * f, Period: p, Cycle: p}, spent
		}
		if spent >= limit {
			break
		}
	}
	return nil, spent
}

// trapped reports whether the padded disk-arithmetic enclosure of
// f^p(D((x, y), r)) lies strictly inside the disk: f(D(m, ρ)) lies in
// D(m² + c, 2|m|ρ + ρ²), and the computed center m² + c is within
// 8u(|m|² + |c|) of the exact one. It spends at most limit steps.
func trapped(x, y, r float64, p int, cx, cy float64, limit int) (bool, int) {
	absC := math.Hypot(cx, cy)
	mx, my, rho := x, y, r
	for k := 0; k < p; k++ {
		if k >= limit {
			return false, k
		}
		abs2 := mx*mx + my*my
		abs := math.Sqrt(abs2)
		rho = (2*abs*rho + rho*rho + 8*u*(abs2+absC)) * up
		mx, my = mx*mx-my*my+cx, 2*mx*my+cy
		if !(rho < 4) {
			return false, k + 1
		}
	}
	ox, oy := mx-x, my-y
	return math.Sqrt(ox*ox+oy*oy)*up+rho < r*down, p
}

// reduce looks for a smaller period than a verified trap's p. A quadratic
// polynomial has at most one attracting cycle, so a verified trap of any
// period q proves that the cycle's period divides q. It tries each proper
// divisor q of p, smallest first: the same disk, then a disk about the
// point Newton's method finds for f^q(z) = z from the trap's center. It
// returns the smallest q verified (p if none) and the steps spent, which
// may pass limit by at most one test; the caller then discards the result.
// Newton's point need not be exact: only the disk test certifies.
func reduce(t *Trap, cx, cy float64, limit int) (int, int) {
	spent := 0
	near := &kernel{cx: cx, cy: cy}
	for q := 1; q < t.Period; q++ {
		if t.Period%q != 0 {
			continue
		}
		if spent >= limit {
			return t.Period, spent
		}
		ok, steps := trapped(t.Center.X, t.Center.Y, t.Radius, q, cx, cy, limit-spent)
		spent += steps
		if ok {
			return q, spent
		}
		z := complex(t.Center.X, t.Center.Y)
		c := complex(cx, cy)
		var g complex128
		for k := 0; k < 6; k++ {
			w, dw := z, complex(1, 0)
			for j := 0; j < q; j++ {
				dw *= 2 * w
				w = w*w + c
			}
			spent += q
			g = w - z
			if dw == 1 || cmplxNaN(g) {
				break
			}
			z -= g / (dw - 1)
		}
		w := z
		for j := 0; j < q; j++ {
			w = w*w + c
		}
		spent += q
		if cmplxNaN(z) || cmplxNaN(w) {
			continue
		}
		trap, steps := near.tryTrap(real(z), imag(z), q, abs(w-z), limit-spent)
		spent += steps
		if trap != nil {
			return q, spent
		}
	}
	return t.Period, spent
}

func abs(z complex128) float64 { return math.Hypot(real(z), imag(z)) }

func cmplxNaN(z complex128) bool { return !finite(real(z)) || !finite(imag(z)) }

// widen doubles a verified trap's radius while the wider disk still
// passes, spending at most limit disk steps, and returns the steps spent.
func widen(t *Trap, cx, cy float64, limit int) int {
	spent := 0
	for spent+t.Period <= limit {
		ok, steps := trapped(t.Center.X, t.Center.Y, 2*t.Radius, t.Period, cx, cy, limit-spent)
		spent += steps
		if !ok {
			break
		}
		t.Radius *= 2
	}
	return spent
}

// shortcut is 1 inside the main cardioid, 2 inside the period-2 disk and 0
// otherwise, with margins that cover the rounding of the tests.
func shortcut(x, y float64) int {
	a := x - 0.25
	q := a*a + y*y
	lhs := q * (q + a)
	rhs := 0.25 * y * y
	if lhs+16*u*(q*(q+math.Abs(a))+rhs) < rhs {
		return 1
	}
	b := x + 1
	r := b*b + y*y
	if r+16*u*(r+0.0625) < 0.0625 {
		return 2
	}
	return 0
}

// MarshalJSON writes the sample with its class by name and an absent
// smoothing or distance as null.
func (s Sample) MarshalJSON() ([]byte, error) {
	maybe := func(x float64) *float64 {
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil
		}
		return &x
	}
	return json.Marshal(struct {
		Class    string   `json:"class"`
		Iterate  int32    `json:"iterate"`
		Period   int32    `json:"period"`
		Attempts int32    `json:"attempts"`
		Smooth   *float64 `json:"smooth"`
		Distance *float64 `json:"distance"`
		Bound    *float64 `json:"bound"`
	}{s.Class.String(), s.Iterate, s.Period, s.Attempts, maybe(s.Smooth), maybe(s.Distance), maybe(s.Bound)})
}
