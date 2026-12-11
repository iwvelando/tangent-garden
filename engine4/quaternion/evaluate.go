package quaternion

import (
	"math"

	"tangentgarden/engine"
	"tangentgarden/engine/escape"
)

// Version names the evaluator's definitions, for provenance.
const Version = "quaternion/1"

const (
	// SmoothRadius is the radius escaped orbits continue to before
	// smoothing, as in escape/1.
	SmoothRadius = escape.SmoothRadius
	// PrecisionCap is the error bound beyond which a sample is left
	// unresolved for precision, as in escape/1.
	PrecisionCap = escape.PrecisionCap
)

// u is the unit roundoff of float64.
const u = 0x1p-53

// Cushions that round a computed bound upward and a computed comparison
// toward caution, covering the few roundings in evaluating the bounds.
const (
	up   = 1 + 0x1p-48
	down = 1 - 0x1p-48
)

// Sample is one start's evaluation, in escape/1's classes: Iterate is
// where the class was decided (the cap for Undecided); Period, for an
// interior sample, is the trap's cycle label; Smooth is the smoothed
// escape count ν, NaN unless Escaped and smoothed within the cap. Bound
// is the final error bound. There is no distance estimate: q ↦ q² is not
// conformal (its derivative stretches by 2|q| along span{1, q} and by
// 2|Re q| across it), so the complex estimate does not carry over.
type Sample struct {
	Class    escape.Class
	Iterate  int32
	Period   int32
	Attempts int32
	Smooth   float64
	Bound    float64
}

// Trap is a ball B with f^Period(B) ⊂ B, verified by padded ball
// arithmetic: every orbit that enters it is bounded. Cycle is the
// attracting cycle's period label, as in escape/1.
type Trap struct {
	Center Quat    `json:"center"`
	Radius float64 `json:"radius"`
	Period int     `json:"period"`
	Cycle  int     `json:"cycle"`
}

// magnitude is |q| without overflow; nested, so a quaternion in a complex
// subalgebra has exactly the modulus math.Hypot gives the complex number.
func magnitude(q Quat) float64 { return math.Hypot(math.Hypot(q[0], q[1]), math.Hypot(q[2], q[3])) }

// EscapeRadius is max(2, |c|): beyond it |f(q)| ≥ |q|² − |c| >
// |q|(|q| − 1) > |q|, since |q²| = |q|², so the orbit diverges.
func EscapeRadius(c Quat) float64 { return math.Max(2, magnitude(c)) }

// Evaluator classifies starts of the dynamical space at a fixed c.
type Evaluator struct {
	c      Quat
	absC   float64
	radius float64
	cap    int
	trap   *Trap
	setup  int
}

// NewEvaluator prepares an evaluator with per-sample cap iterations. The
// critical orbit of 0 stays in the complex subalgebra span{1, Im c}
// (any, for a real c), where the map is z² + c' with c' = Re c + |Im c|i.
// escape/1 searches that orbit for its attracting cycle's trap disk; the
// disk's center, carried back to span{1, Im c}, is then verified afresh as
// a ball in quaternion arithmetic, halving its radius until it passes or
// sixteen halvings fail. Any attracting cycle lies in that subalgebra:
// turning the imaginary part about Im c fixes c and commutes with the
// map, so a cycle off it would lie in a circle of cycles, which cannot
// attract. Setup reports the attempts spent.
func NewEvaluator(c Quat, cap int) *Evaluator {
	e := &Evaluator{c: c, absC: magnitude(c), radius: EscapeRadius(c), cap: cap}
	axis, v := Quat{0, 1, 0, 0}, math.Hypot(math.Hypot(c[1], c[2]), c[3])
	if v > 0 {
		axis = Quat{0, c[1] / v, c[2] / v, c[3] / v}
	}
	if c[2] == 0 && c[3] == 0 {
		// Within span{1, i} the subalgebra is exact.
		axis, v = Quat{0, 1, 0, 0}, c[1]
	}
	plane := escape.NewEvaluator(escape.Dynamical, engine.Vec{X: c[0], Y: v}, escape.MaxIterations)
	e.setup = plane.Setup()
	if t := plane.Trap(); t != nil {
		center := Quat{t.Center.X, t.Center.Y * axis[1], t.Center.Y * axis[2], t.Center.Y * axis[3]}
		r := t.Radius
		for k := 0; k <= 16; k++ {
			ok, steps := trapped(center, r, t.Period, c, e.absC)
			e.setup += steps
			if ok {
				e.trap = &Trap{Center: center, Radius: r, Period: t.Period, Cycle: t.Cycle}
				break
			}
			r /= 2
		}
	}
	return e
}

// Trap is the trap ball, or nil.
func (e *Evaluator) Trap() *Trap { return e.trap }

// Setup is the attempts NewEvaluator spent.
func (e *Evaluator) Setup() int { return e.setup }

// Radius is the escape radius max(2, |c|).
func (e *Evaluator) Radius() float64 { return e.radius }

// Cap is the per-sample cap.
func (e *Evaluator) Cap() int { return e.cap }

// trapped reports whether the padded ball-arithmetic enclosure of
// f^p(B(m, r)) lies strictly inside the ball: f(B(m, ρ)) lies in
// B(m² + c, 2|m|ρ + ρ²), since (m + h)² − m² = mh + hm + h² and the norm
// is multiplicative, and the computed center is within 8u(|m|² + |c|) of
// the exact one (see run).
func trapped(m Quat, r float64, p int, c Quat, absC float64) (bool, int) {
	x, rho := m, r
	for k := 0; k < p; k++ {
		abs2 := x[0]*x[0] + x[1]*x[1] + x[2]*x[2] + x[3]*x[3]
		rho = (2*math.Sqrt(abs2)*rho + rho*rho + 8*u*(abs2+absC)) * up
		x = step(x, c)
		if !(rho < 4) {
			return false, k + 1
		}
	}
	d := Quat{x[0] - m[0], x[1] - m[1], x[2] - m[2], x[3] - m[3]}
	return math.Sqrt(d[0]*d[0]+d[1]*d[1]+d[2]*d[2]+d[3]*d[3])*up+rho < r*down, p
}

// step is q² + c in the evaluator's own order of operations.
func step(q, c Quat) Quat {
	t := 2 * q[0]
	return Quat{q[0]*q[0] - q[1]*q[1] - q[2]*q[2] - q[3]*q[3] + c[0], t*q[1] + c[1], t*q[2] + c[2], t*q[3] + c[3]}
}

// Sample classifies the start q. It attempts at most min(cap, limit)
// iterations; a sample that limit cuts short of the cap is Pending.
func (e *Evaluator) Sample(q Quat, limit int) Sample { return e.sample(q, limit, 0) }

// sample is Sample, but an escaped orbit that passes SmoothRadius at an
// iterate m with m < level is left unsmoothed, Smooth −∞: its count is
// at most m (see smooth), so it lies outside the shell at that level,
// and only that is known until Sample, from the same start, says more.
func (e *Evaluator) sample(q Quat, limit int, level float64) Sample {
	s, cut := e.run(q, min(e.cap, limit), nil, level)
	if cut && limit < e.cap {
		return Sample{Class: escape.Pending, Attempts: s.Attempts, Smooth: math.NaN(), Bound: math.NaN()}
	}
	return s
}

// Orbit records each computed iterate from q with its error bound, up to
// iterate n or the sample's decision, whichever is first.
func (e *Evaluator) Orbit(q Quat, n int, record func(q Quat, bound float64)) Sample {
	count := 0
	s, _ := e.run(q, e.cap, func(q Quat, bound float64) {
		if count <= n && !math.IsNaN(bound) {
			record(q, bound)
		}
		count++
	}, 0)
	return s
}

// run follows the orbit from q for at most limit attempts. It returns the
// sample, Undecided when the limit ran out, and whether the limit ended
// the run (undecided, or smoothing unfinished).
//
// The error bound eₙ ≥ |q̂ₙ − qₙ| is the distance of the computed orbit
// from the exact orbit of the exact float64 start. Since
// (q + δ)² − q² = qδ + δq + δ², with |qδ| = |q||δ|, an exact step stretches
// it to (2|q̂| + e)e. One computed step adds its rounding: the real part
// sums four rounded squares and c₀ (at most γ₅(|q|² + |c₀|)), each
// imaginary part rounds 2q₀qₖ and adds cₖ (at most γ₂(2|q₀||qₖ| + |cₖ|)),
// and since 2|q₀||v| ≤ |q|² the vector of errors is below
// 7u|q|² + 5u|c₀| + 2u|cᵥ| plus terms of order u², within 8u(|q|² + |c|).
// A fused multiply-add rounds once where the standard model rounds twice,
// so it only lowers the error, on arm64 or amd64 alike.
func (e *Evaluator) run(q Quat, limit int, record func(Quat, float64), level float64) (Sample, bool) {
	s := Sample{Smooth: math.NaN()}
	if record != nil {
		record(q, 0)
	}
	err := 0.0
	attempts := 0
	for n := 0; ; n++ {
		abs2 := q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]
		abs := math.Sqrt(abs2)
		if abs*down > (e.radius+err)*up {
			s.Class, s.Iterate, s.Bound = escape.Escaped, int32(n), err
			return s, !e.smooth(&s, q, n, attempts, limit, record, level)
		}
		if err > PrecisionCap {
			s.Class, s.Iterate, s.Bound, s.Attempts = escape.Precision, int32(n), err, int32(attempts)
			return s, false
		}
		if t := e.trap; t != nil {
			d0, d1, d2, d3 := q[0]-t.Center[0], q[1]-t.Center[1], q[2]-t.Center[2], q[3]-t.Center[3]
			if math.Sqrt(d0*d0+d1*d1+d2*d2+d3*d3)*up+err < t.Radius*down {
				s.Class, s.Iterate, s.Period, s.Bound, s.Attempts = escape.Interior, int32(n), int32(t.Cycle), err, int32(attempts)
				return s, false
			}
		}
		if attempts >= limit {
			s.Class, s.Iterate, s.Bound, s.Attempts = escape.Undecided, int32(n), err, int32(attempts)
			return s, true
		}
		err = ((2*abs+err)*err + 8*u*(abs2+e.absC)) * up
		q = step(q, e.c)
		attempts++
		if record != nil {
			record(q, err)
		}
	}
}

// lnSmooth is ln 1024, computed once: math.Log is not folded as a
// constant, and every escaped sample divides by it.
var lnSmooth = math.Log(SmoothRadius)

// below reports that |q| is certainly at most SmoothRadius, so magnitude
// would say so too: the square norm, within 3u of its exact value, is a
// billionth below SmoothRadius², far beyond magnitude's rounding. Only an
// iterate near the radius pays for magnitude's three Hypots, and every
// decision is as magnitude alone would make it.
func below(q Quat) bool {
	return q[0]*q[0]+q[1]*q[1]+q[2]*q[2]+q[3]*q[3] < SmoothRadius*SmoothRadius*(1-1e-9)
}

// smooth continues an escaped orbit from iterate n, within the limit,
// until |qₘ| > SmoothRadius, then sets ν = m − log₂(ln|qₘ| / ln
// SmoothRadius). It reports false if the limit came first, leaving ν
// absent.
func (e *Evaluator) smooth(s *Sample, q Quat, n, attempts, limit int, record func(Quat, float64), level float64) bool {
	m := n
	for below(q) || magnitude(q) <= SmoothRadius {
		if attempts >= limit {
			s.Attempts = int32(attempts)
			return false
		}
		q = step(q, e.c)
		attempts++
		m++
		if record != nil {
			record(q, math.NaN())
		}
	}
	s.Attempts = int32(attempts)
	// |qₘ| > SmoothRadius, so ln|qₘ| / ln SmoothRadius ≥ 1 within a few
	// ulps and ν ≤ m + 10⁻¹⁵: below the level when m is.
	if float64(m)+1e-9 < level {
		s.Smooth = math.Inf(-1)
		return true
	}
	s.Smooth = float64(m) - math.Log2(math.Log(magnitude(q))/lnSmooth)
	return true
}

// count is q's smoothed escape count clamped at ceiling (Sample.Count),
// from at most ⌈ceiling⌉ + 1 attempts: an orbit not escaped and smoothed
// by then has ν ≥ ceiling. It returns NaN where a precision loss comes
// first, and the attempts spent.
func (e *Evaluator) count(q Quat, ceiling float64) (float64, int) {
	limit := int(math.Ceil(ceiling)) + 1
	s, _ := e.run(q, limit, nil, 0)
	return s.Count(ceiling, limit), int(s.Attempts)
}

// gradient is ∇ν at q along the three directions of frame, from the
// orbit's own derivative: d(q² + c) = q dq + dq q, which for
// dq = (h₀, h) is 2(q₀h₀ − v·h, q₀h + h₀v), carried from dq₀ = frame[k]
// to the smoothing iterate m, where ν = m − log₂(ln|qₘ| / ln 1024) gives
// ∂ν = −(qₘ · ∂qₘ) / (ln 2 · ln|qₘ| · |qₘ|²). It reports false where the
// orbit does not pass 1,024 within limit attempts, and the attempts spent.
func (e *Evaluator) gradient(q Quat, frame [3]Quat, limit int) ([3]float64, int, bool) {
	d := frame
	for n := 0; n <= limit; n++ {
		if !below(q) && magnitude(q) > SmoothRadius {
			abs2 := q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]
			scale := -1 / (math.Ln2 * 0.5 * math.Log(abs2) * abs2)
			var g [3]float64
			for k := range 3 {
				g[k] = scale * (q[0]*d[k][0] + q[1]*d[k][1] + q[2]*d[k][2] + q[3]*d[k][3])
			}
			return g, n, finite(g[0]) && finite(g[1]) && finite(g[2])
		}
		if n == limit {
			break
		}
		for k := range 3 {
			h := d[k]
			d[k] = Quat{2 * (q[0]*h[0] - q[1]*h[1] - q[2]*h[2] - q[3]*h[3]), 2 * (q[0]*h[1] + h[0]*q[1]), 2 * (q[0]*h[2] + h[0]*q[2]), 2 * (q[0]*h[3] + h[0]*q[3])}
		}
		q = step(q, e.c)
	}
	return [3]float64{}, limit, false
}
