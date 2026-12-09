package newton

import (
	"math"
	"math/cmplx"
	"slices"

	"tangentgarden/engine"
)

// Evaluator classifies starts for one polynomial with a per-sample cap. It
// finds the distinct roots and their contraction disks, and searches the
// free critical points' orbits once for traps of cycles that are not
// roots.
type Evaluator struct {
	cap    int
	degree int
	// The distinct roots, as disks, ordered by position.
	disks []Disk
	// scale is the largest distance of a distinct root from their mean,
	// and 0 when every root coincides.
	scale float64
	traps []Trap
	setup int
	// The disks' centers and radii as flat arrays, for the inner loops.
	cx, cy, radius []float64
	// Scratch for one step, by distinct root.
	t      []complex128
	tAbs   []float64
	gamma  []float64
	weight []float64
}

// NewEvaluator prepares an evaluator for admitted roots (ValidateRoots).
// It follows each free critical point for up to 2,048 steps, whatever the
// cap, looking for a cycle's trap; Setup reports those attempts.
func NewEvaluator(roots []Root, cap int) *Evaluator {
	e := &Evaluator{cap: cap, degree: len(roots)}
	e.disks = distinct(roots)
	k := len(e.disks)
	e.t = make([]complex128, k)
	e.tAbs = make([]float64, k)
	e.gamma = make([]float64, k)
	e.weight = make([]float64, k)
	e.cx = make([]float64, k)
	e.cy = make([]float64, k)
	e.radius = make([]float64, k)
	for j, d := range e.disks {
		e.weight[j] = float64(d.Multiplicity)
		e.cx[j], e.cy[j], e.radius[j] = d.Center.X, d.Center.Y, d.Radius
	}
	if k > 1 {
		var mx, my float64
		for _, d := range e.disks {
			mx += d.Center.X * float64(d.Multiplicity)
			my += d.Center.Y * float64(d.Multiplicity)
		}
		mx /= float64(e.degree)
		my /= float64(e.degree)
		for _, d := range e.disks {
			e.scale = math.Max(e.scale, math.Hypot(d.Center.X-mx, d.Center.Y-my))
		}
		e.findTraps()
	}
	return e
}

// distinct groups coincident roots: each distinct position becomes one
// disk with its multiplicity, identified by its lowest member ID, with the
// contraction radius δ/(3(n − m) + 1), δ the distance to the nearest other
// distinct root. Disks are ordered by position, so the arithmetic does not
// depend on how the roots are numbered or listed.
func distinct(roots []Root) []Disk {
	var disks []Disk
	for _, r := range roots {
		found := false
		for k := range disks {
			if disks[k].Center.X == r.At.X && disks[k].Center.Y == r.At.Y {
				disks[k].Members = append(disks[k].Members, r.ID)
				disks[k].Multiplicity++
				found = true
				break
			}
		}
		if !found {
			disks = append(disks, Disk{Center: r.At, Multiplicity: 1, Members: []int{r.ID}})
		}
	}
	n := len(roots)
	for k := range disks {
		d := &disks[k]
		slices.Sort(d.Members)
		d.ID = d.Members[0]
		sep := math.Inf(1)
		for j, o := range disks {
			if j != k {
				sep = math.Min(sep, math.Hypot(d.Center.X-o.Center.X, d.Center.Y-o.Center.Y))
			}
		}
		// The theorem in the package comment of step: for |w| ≤ ρ, Σ over
		// the other roots of m_j/|z − r_j| ≤ (n − m)/(δ − ρ), and
		// ρ(n − m)/(δ − ρ) ≤ ⅓ exactly when ρ ≤ δ/(3(n − m) + 1).
		d.Radius = sep * down / float64(3*(n-d.Multiplicity)+1) * down
	}
	slices.SortFunc(disks, func(a, b Disk) int {
		if a.Center.X != b.Center.X {
			return cmpFloat(a.Center.X, b.Center.X)
		}
		return cmpFloat(a.Center.Y, b.Center.Y)
	})
	return disks
}

func cmpFloat(a, b float64) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

// Disks are the distinct roots with their contraction disks, by position.
func (e *Evaluator) Disks() []Disk { return e.disks }

// Traps are the verified traps of cycles that are not roots.
func (e *Evaluator) Traps() []Trap { return e.traps }

// Setup is the attempts NewEvaluator spent.
func (e *Evaluator) Setup() int { return e.setup }

// status is how one step ended.
type status int

const (
	stepped status = iota
	// critical: S's enclosure at the computed iterate, from rounding
	// alone, contains 0.
	critical
	// unresolved: the error disk came within half its radius of a root or
	// may hold a zero of p′, or a value overflowed.
	unresolved
)

// step encloses Newton's map over the disk D(z, err) holding the exact
// iterate: it returns the computed N(z), and a bound on the distance from
// it of N at every point of the disk, including rounding. With err = 0 the
// bound covers the rounding of N(z) alone.
//
// With t_j = 1/(z − r_j) and weights m_j, S = Σ m_j t_j. Over the disk each
// reciprocal lies in D(t_j, γ_j): |1/w − 1/a| ≤ err/(|a|(|a| − err)) for
// |w − a| ≤ err, plus 16u|t_j| for rounding. The exact N(z) lies within
// κ of the computed one, and by the mean value theorem along a segment
// N moves at most L·err over the disk, where L bounds
// |N′| = |S² + S′|/|S|² = |P|/|S|² with
// P = Σ m_j(m_j − 1)t_j² + 2Σ_{j<k} m_j m_k t_j t_k, enclosed by disk
// products. P is formed without cancellation, so near a simple root L is
// small and the bound contracts as the orbit does.
func (e *Evaluator) step(z complex128, err float64) (complex128, float64, status) {
	var s complex128
	var sumAbs, sigma0, sigmaE, rough float64
	n := float64(e.degree)
	zx, zy := real(z), imag(z)
	for j := range e.cx {
		ax, ay := zx-e.cx[j], zy-e.cy[j]
		A, inv := normInv(ax, ay)
		if A == 0 || err >= A/2 {
			return z, err, unresolved
		}
		t := complex(ax*inv, -ay*inv)
		T := 1 / A
		e.t[j], e.tAbs[j] = t, T
		m := e.weight[j]
		s += complex(m, 0) * t
		sumAbs += m * T
		rounding := 16 * u * T
		sigma0 += m * rounding
		g := rounding
		if err > 0 {
			g += err / (A * (A - err)) * up
		}
		e.gamma[j] = g
		sigmaE += m * g
		rough += m * (T + g) * (T + g)
	}
	summation := 2 * n * u * sumAbs
	sigma0 += summation
	sigmaE += summation
	S, invS := normInv(real(s), imag(s))
	if !finite(S) || !finite(sigmaE) {
		return z, err, unresolved
	}
	// p′ vanishes within rounding at the computed iterate itself: a
	// derivative failure. Otherwise, an error disk wide enough to hold a
	// zero of p′ leaves the step unresolved.
	if S*down <= sigma0*up {
		return z, err, critical
	}
	if S*down <= sigmaE*up {
		return z, err, unresolved
	}
	q := complex(real(s)*invS, -imag(s)*invS)
	next := z - q
	kappa := sigma0/(S*(S-sigma0)) + 8*u/S + 2*u*norm(real(next), imag(next))
	bound := kappa
	// While the error is still at rounding's scale, the rough bound
	// |N′| = |1 + S′/S²| ≤ 1 + Σ m_j(|t_j| + γ_j)²/(|S| − σ)², which costs
	// one sum, serves: its slack (about 2 near a root) only doubles an
	// error of 2⁻⁴⁰ a step. Past that, the tight bound below.
	if err > 0 {
		den := S - sigmaE
		rough = (1 + rough*(1+4*float64(e.degree)*u)/(den*den)) * up * up
		if rough*err <= 0x1p-40*(norm(real(z), imag(z))+e.scale) {
			bound += rough * err
			err = 0
		}
	}
	if err > 0 {
		var p complex128
		var pr, pAbs float64
		for j := range e.disks {
			tj, Tj, gj, mj := e.t[j], e.tAbs[j], e.gamma[j], e.weight[j]
			if mj > 1 {
				w := mj * (mj - 1)
				p += complex(w, 0) * tj * tj
				pr += w * (2*Tj*gj + gj*gj)
				pAbs += w * Tj * Tj
			}
			for k := j + 1; k < len(e.disks); k++ {
				tk, Tk, gk := e.t[k], e.tAbs[k], e.gamma[k]
				w := 2 * mj * e.weight[k]
				p += complex(w, 0) * tj * tk
				pr += w * (Tj*gk + Tk*gj + gj*gk)
				pAbs += w * Tj * Tk
			}
		}
		pr += 4 * n * n * u * pAbs
		den := S - sigmaE
		L := (norm(real(p), imag(p)) + pr) / (den * den) * up * up
		bound += L * err
	}
	bound *= up
	if !finite(real(next)) || !finite(imag(next)) || !finite(bound) {
		return z, err, unresolved
	}
	return next, bound, stepped
}

// root is the disk whose contraction disk certainly holds every point
// within err of z, or −1.
func (e *Evaluator) root(z complex128, err float64) int {
	zx, zy := real(z), imag(z)
	for j := range e.cx {
		dist := norm(zx-e.cx[j], zy-e.cy[j])
		if (dist*(1+4*u)+err)*up < e.radius[j]*down {
			return j
		}
	}
	return -1
}

// trap is the trap that certainly holds every point within err of z, or
// −1.
func (e *Evaluator) trap(z complex128, err float64) int {
	for k, t := range e.traps {
		if norm(real(z)-t.Center.X, imag(z)-t.Center.Y)*up+err < t.Radius*down {
			return k
		}
	}
	return -1
}

// norm is |(x, y)|, by the square root of the sum of squares where that
// cannot overflow or lose precision to underflow, within 2u of the exact
// value, as math.Hypot is; math.Hypot elsewhere. It is several times
// faster, and every bound allows for 2u.
func norm(x, y float64) float64 {
	if s := x*x + y*y; s > 0x1p-1000 && s < 0x1p1000 {
		return math.Sqrt(s)
	}
	return math.Hypot(x, y)
}

// normInv is norm(x, y) and 1/norm(x, y)², the latter within 4u.
func normInv(x, y float64) (float64, float64) {
	if s := x*x + y*y; s > 0x1p-1000 && s < 0x1p1000 {
		return math.Sqrt(s), 1 / s
	}
	a := math.Hypot(x, y)
	return a, 1 / a / a
}

// recorder receives each computed iterate with its error bound (NaN after
// the decision).
type recorder func(z complex128, bound float64)

// Sample classifies the start (x, y). It attempts at most min(cap, limit)
// steps; a sample that limit cuts short of the cap is Pending.
func (e *Evaluator) Sample(x, y float64, limit int) Sample {
	s, _, cut := e.run(complex(x, y), min(e.cap, limit), nil)
	if cut && limit < e.cap {
		return Sample{Class: Pending, Attempts: s.Attempts, Smooth: math.NaN(), Bound: math.NaN()}
	}
	return s
}

// run follows the orbit from z₀ for at most limit attempts. It returns
// the sample, the index of the disk or trap that decided it (−1 if none),
// and whether the limit ended the run (undecided, or smoothing
// unfinished).
func (e *Evaluator) run(z complex128, limit int, record recorder) (Sample, int, bool) {
	s := Sample{Smooth: math.NaN()}
	err := 0.0
	attempts := 0
	if record != nil {
		record(z, 0)
	}
	for n := 0; ; n++ {
		if j := e.root(z, err); j >= 0 {
			d := e.disks[j]
			s.Class, s.Iterate, s.Root, s.Bound = Converged, int32(n), int32(d.ID), err
			cut := e.smooth(&s, z, j, n, attempts, limit, record)
			return s, j, cut
		}
		if k := e.trap(z, err); k >= 0 {
			s.Class, s.Iterate, s.Period, s.Bound, s.Attempts = Cycle, int32(n), int32(e.traps[k].Cycle), err, int32(attempts)
			return s, k, false
		}
		if attempts >= limit {
			s.Class, s.Iterate, s.Bound, s.Attempts = Undecided, int32(n), err, int32(attempts)
			return s, -1, true
		}
		next, bound, st := e.step(z, err)
		switch st {
		case critical:
			s.Class, s.Iterate, s.Bound, s.Attempts = Critical, int32(n), err, int32(attempts)
			return s, -1, false
		case unresolved:
			s.Class, s.Iterate, s.Bound, s.Attempts = Precision, int32(n), err, int32(attempts)
			return s, -1, false
		}
		z, err = next, bound
		attempts++
		if record != nil {
			record(z, err)
		}
	}
}

// smoothTarget is the fraction of a disk's radius the smoothed count
// measures to.
const smoothTarget = 0x1p-4

// smooth continues a converged orbit from iterate n, within the limit,
// until its distance d to the root falls below τ = 2⁻⁴ times the disk's
// radius (or reaches 0). With d_{m−1} ≥ τ > d_m it sets the smoothed count
// ν = (m − 1) + (ln d_{m−1} − ln τ)/(ln d_{m−1} − ln d_m), the step at
// which the log distance crosses τ, interpolated linearly: continuous as
// the start moves, whether convergence is quadratic or, at a multiple
// root, linear. It reports true if the limit came first, leaving ν absent.
// When every root coincides there is no scale to measure against, and ν
// stays absent.
func (e *Evaluator) smooth(s *Sample, z complex128, j, n, attempts, limit int, record recorder) bool {
	d := e.disks[j]
	s.Attempts = int32(attempts)
	if math.IsInf(d.Radius, 1) {
		return false
	}
	tau := d.Radius * smoothTarget
	r := complex(d.Center.X, d.Center.Y)
	prev := cmplx.Abs(z - r)
	if prev < tau {
		s.Smooth = 0
		return false
	}
	for m := n + 1; ; m++ {
		if attempts >= limit {
			s.Attempts = int32(attempts)
			return true
		}
		next, _, st := e.step(z, 0)
		if st != stepped {
			// Not reached inside a contraction disk, where S ≠ 0; the count
			// stays absent.
			s.Attempts = int32(attempts)
			return false
		}
		z = next
		attempts++
		if record != nil {
			record(z, math.NaN())
		}
		dist := cmplx.Abs(z - r)
		if dist < tau {
			f := 1.0
			if dist > 0 {
				f = (math.Log(prev) - math.Log(tau)) / (math.Log(prev) - math.Log(dist))
			}
			s.Smooth = float64(m-1) + f
			s.Attempts = int32(attempts)
			return false
		}
		prev = dist
	}
}

// findTraps follows each free critical point of Newton's map, the zeros of
// p″ (every attracting cycle attracts one), looking for a close return by
// Brent's method; a proposed center and period are verified as a trap
// disk N^p(D) ⊂ D holding no root, then the period is reduced and the disk
// widened. The critical points come from the distinct roots in position
// order, each repeated by its multiplicity, so the traps do not depend on
// how the roots are listed.
func (e *Evaluator) findTraps() {
	var ordered []complex128
	for _, d := range e.disks {
		for range d.Multiplicity {
			ordered = append(ordered, complex(d.Center.X, d.Center.Y))
		}
	}
	for _, c := range criticalPoints(ordered) {
		spent := 0
		z := c
		saved := z
		power, lam := 1, 0
		threshold := 0x1p-10 * e.scale
		for spent < trapSearch {
			if e.root(z, 0) >= 0 || e.trap(z, 0) >= 0 {
				break
			}
			next, _, st := e.step(z, 0)
			if st != stepped {
				break
			}
			z = next
			spent++
			lam++
			if d := cmplx.Abs(z - saved); d < threshold {
				trap, steps := e.tryTrap(z, lam, d, trapSearch-spent)
				spent += steps
				if trap != nil {
					spent += e.settle(trap)
					e.traps = append(e.traps, *trap)
					break
				}
				threshold = d / 16
			}
			if lam == power {
				saved = z
				power *= 2
				lam = 0
			}
		}
		e.setup += spent
	}
}

// tryTrap tests disks about z for N^p(D) ⊂ D at radii a few times d, the
// observed return distance (at least 2⁻⁴⁰ of the roots' scale), spending at
// most limit disk steps.
func (e *Evaluator) tryTrap(z complex128, p int, d float64, limit int) (*Trap, int) {
	base := math.Max(d, 0x1p-40*(cmplx.Abs(z)+e.scale))
	spent := 0
	for _, f := range []float64{4, 32, 256, 2048} {
		ok, steps := e.trapped(z, base*f, p, limit-spent)
		spent += steps
		if ok {
			return &Trap{Center: engine.Vec{X: real(z), Y: imag(z)}, Radius: base * f, Period: p, Cycle: p}, spent
		}
		if spent >= limit {
			break
		}
	}
	return nil, spent
}

// trapped reports whether D(z, r) holds no root and the enclosure of
// N^p(D) lies strictly inside it, spending at most limit disk steps.
func (e *Evaluator) trapped(z complex128, r float64, p int, limit int) (bool, int) {
	for _, d := range e.disks {
		if math.Hypot(real(z)-d.Center.X, imag(z)-d.Center.Y)*down <= r*up {
			return false, 0
		}
	}
	m, rho := z, r
	for k := 0; k < p; k++ {
		if k >= limit {
			return false, k
		}
		next, bound, st := e.step(m, rho)
		if st != stepped {
			return false, k + 1
		}
		m, rho = next, bound
	}
	return cmplx.Abs(m-z)*up+rho < r*down, p
}

// settle reduces a verified trap's period, then widens it, spending each
// stage's disk steps out of the one allowance trapGrowth, which every step
// reserves with the search's.
func (e *Evaluator) settle(t *Trap) int {
	spent := e.reduce(t, trapGrowth)
	return spent + e.widen(t, trapGrowth-spent)
}

// reduce tries each proper divisor q of the trap's period with the same
// disk, smallest first, and labels the trap with the smallest verified.
func (e *Evaluator) reduce(t *Trap, limit int) int {
	spent := 0
	c := complex(t.Center.X, t.Center.Y)
	for q := 1; q < t.Period && spent < limit; q++ {
		if t.Period%q != 0 {
			continue
		}
		ok, steps := e.trapped(c, t.Radius, q, limit-spent)
		spent += steps
		if ok {
			t.Cycle = q
			break
		}
	}
	return spent
}

// widen doubles the trap's radius while the wider disk still passes.
func (e *Evaluator) widen(t *Trap, limit int) int {
	spent := 0
	c := complex(t.Center.X, t.Center.Y)
	for spent+t.Period <= limit {
		ok, steps := e.trapped(c, 2*t.Radius, t.Period, limit-spent)
		spent += steps
		if !ok {
			break
		}
		t.Radius *= 2
	}
	return spent
}

// criticalPoints approximates the zeros of p″, the free critical points of
// Newton's map, by the Durand–Kerner iteration from fixed starts. They
// need not be exact: they only seed the search, and only a verified trap
// certifies.
func criticalPoints(roots []complex128) []complex128 {
	n := len(roots)
	if n < 3 {
		return nil
	}
	// p's coefficients, highest first, then p″'s, made monic.
	coef := []complex128{1}
	for _, w := range roots {
		next := make([]complex128, len(coef)+1)
		for k, c := range coef {
			next[k] += c
			next[k+1] -= c * w
		}
		coef = next
	}
	deg := n - 2
	second := make([]complex128, deg+1)
	for k := 0; k <= deg; k++ {
		power := float64(n - k)
		second[k] = coef[k] * complex(power*(power-1), 0)
	}
	lead := second[0]
	for k := range second {
		second[k] /= lead
	}
	eval := func(z complex128) complex128 {
		v := complex128(0)
		for _, c := range second {
			v = v*z + c
		}
		return v
	}
	var radius float64
	for _, c := range second[1:] {
		radius = math.Max(radius, cmplx.Abs(c))
	}
	radius = 1 + radius
	zs := make([]complex128, deg)
	for k := range zs {
		zs[k] = cmplx.Rect(radius, 0.4+2*math.Pi*float64(k)/float64(deg))
	}
	for range 500 {
		for k := range zs {
			den := complex128(1)
			for j := range zs {
				if j != k {
					den *= zs[k] - zs[j]
				}
			}
			if den != 0 {
				zs[k] -= eval(zs[k]) / den
			}
		}
	}
	out := zs[:0]
	for _, z := range zs {
		if finite(real(z)) && finite(imag(z)) {
			out = append(out, z)
		}
	}
	return out
}
