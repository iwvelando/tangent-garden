package threebody

import (
	"math"

	"tangentgarden/engine/ode"
)

// Settings are the integration's tolerances and budgets.
type Settings struct {
	// Local error per step, relative to 1 + |y| component by component.
	Tolerance float64
	// A pair closer than Floor ends the history with an encounter.
	Floor float64
	// Attempted steps, accepted plus rejected, and rejections in a row.
	MaxAttempts, MaxRejections int
	// The relative energy error that ends the history with drift; 0 for none.
	DriftBudget float64
	// No step is longer than Eta times any pair's separation over its
	// relative speed, or its free-fall time √(r³/(mᵢ+mⱼ)).
	Eta float64
}

// DefaultSettings are the admission settings, chosen by the #552
// measurements: at 10⁻¹² regular corpus paths stay within 10⁻⁷ of the
// reference over 100 time units; a pericenter of 10⁻⁴ costs about 10⁻⁸ in
// relative energy (10⁻⁵ costs 5·10⁻⁷, and 10⁻⁶ collapses the step); and the
// corpus's largest energy error, 1.3·10⁻⁸ in Burrau's problem, sits two
// orders inside the drift budget.
func DefaultSettings() Settings {
	return Settings{Tolerance: 1e-12, Floor: 1e-4, MaxAttempts: 200000, MaxRejections: 32, DriftBudget: 1e-6, Eta: 0.25}
}

// longSettings are a long history's: the same, with attempts for its
// duration.
func longSettings() Settings {
	set := DefaultSettings()
	set.MaxAttempts = longAttempts
	return set
}

// Terminal is why and where a history ends. Reason is "end" at the horizon,
// "encounter" where a pair comes within the floor, "unresolved" where the
// step size collapses or too many steps in a row are rejected, "exhausted"
// where the attempt budget runs out, "drift" where the energy error leaves
// its budget, "memory" where a long history's kept steps fill the memory
// allowed, or "nonfinite" where the starting accelerations are not finite. Check names the test that stopped it; Pair (bodies numbered from
// 1) and Separation describe an encounter.
type Terminal struct {
	Reason     string  `json:"reason"`
	Check      string  `json:"check"`
	Time       float64 `json:"time"`
	Pair       [2]int  `json:"pair"`
	Separation float64 `json:"separation"`
}

// History is an integrated system from T0 to End: the accepted steps it
// owns, and the dense solution between them. A state between two steps is
// one step of the same method from the earlier, as in package ode. Nothing
// is known past End, and nothing is interpolated across the terminal.
type History struct {
	sys    *system
	t0, hi float64
	ts     []float64
	ys     [][]float64
	// Each accepted step's error estimate, as a fraction of the tolerance.
	sizes []float64

	End                          float64
	Terminal                     Terminal
	Accepted, Rejected, Attempts int
	settings                     Settings
}

// integrate follows y0 from t0 for duration, by Dormand–Prince 5(4).
func integrate(s *system, t0 float64, y0 []float64, duration float64, set Settings) *History {
	r := begin(s, t0, y0, duration, set, nil)
	for !r.advance(math.MaxInt) {
	}
	return r.h
}

// run is an integration that can be taken in slices: the same steps,
// however many at a time. It hands each accepted step to keep, which by
// default adds it to the history; a history whose keep does otherwise has
// no steps of its own, only its end, terminal and counts. A keep that
// ends the history sets its terminal and done.
type run struct {
	h       *History
	keep    func(t float64, y []float64, size float64)
	f       func(t float64, y, out []float64)
	finite  bool
	w       ode.Stages
	y, e    []float64
	e0      float64
	t, step float64
	// Rejections in a row, and the shortest step.
	streak int
	floor  float64
	done   bool
}

func begin(s *system, t0 float64, y0 []float64, duration float64, set Settings, keep func(t float64, y []float64, size float64)) *run {
	h := &History{sys: s, t0: t0, hi: t0 + duration, End: t0, settings: set}
	if keep == nil {
		keep = func(t float64, y []float64, size float64) {
			h.ts, h.ys, h.sizes = append(h.ts, t), append(h.ys, y), append(h.sizes, size)
		}
	}
	r := &run{h: h, keep: keep, y: append([]float64{}, y0...), t: t0, step: duration}
	// Relative to the duration up to 100 and held there, so that a longer
	// history does not give up sooner at a close approach.
	r.floor = 1e-12 * math.Min(duration, sampledDuration)
	a := make([]float64, s.d*s.n)
	if !s.accel(r.y, a) || !finiteAll(r.y) {
		h.Terminal = Terminal{Reason: "nonfinite", Check: "initial state", Time: t0}
		r.done = true
		return r
	}
	keep(t0, r.y, 0)
	r.f = func(t float64, y, out []float64) {
		s.deriv(t, y, out)
		if !finiteAll(out) || !finiteAll(y) {
			r.finite = false
		}
	}
	r.e = make([]float64, len(r.y))
	r.e0 = s.energy(r.y)
	return r
}

// advance takes at most n attempted steps and reports whether the history
// has ended.
func (r *run) advance(n int) bool {
	if r.done {
		return true
	}
	h, s, set := r.h, r.h.sys, r.h.settings
	t, y, step, e, w := r.t, r.y, r.step, r.e, &r.w
	stop := func(reason, check string) {
		h.Terminal = Terminal{Reason: reason, Check: check, Time: t}
		r.done = true
	}
	for taken := 0; taken < n; {
		if t >= h.hi {
			stop("end", "horizon")
			break
		}
		if r.streak >= set.MaxRejections {
			stop("unresolved", "rejections")
			break
		}
		if h.Attempts >= set.MaxAttempts {
			stop("exhausted", "attempts")
			break
		}
		step = math.Min(step, set.Eta*s.stepLimit(y))
		last := t+step >= h.hi
		if last {
			step = h.hi - t
		} else if step < r.floor {
			stop("unresolved", "step size")
			break
		}
		h.Attempts++
		taken++
		r.finite = true
		next := w.Step(r.f, t, y, step, true)
		size := math.Inf(1)
		if r.finite {
			w.Estimate(step, e)
			size = 0
			for q := range e {
				size = math.Max(size, math.Abs(e[q])/(set.Tolerance*(1+math.Max(math.Abs(y[q]), math.Abs(next[q])))))
			}
			if math.IsNaN(size) {
				size = math.Inf(1)
			}
		}
		if size > 1 {
			h.Rejected++
			r.streak++
			if math.IsInf(size, 1) {
				step *= .25
			} else {
				step *= math.Max(.2, .9*math.Pow(size, -.2))
			}
			continue
		}
		r.streak = 0
		next = append([]float64{}, next...)
		if d, pair, check, ok := h.encounter(t, y, step, next); ok {
			at := h.dense(t, y, d)
			h.Accepted++
			r.keep(t+d, at, size)
			p := s.pairs[pair]
			sep := s.separation(at, p[0], p[1])
			t += d
			h.Terminal = Terminal{Reason: "encounter", Check: check, Time: t, Pair: [2]int{p[0] + 1, p[1] + 1}, Separation: sep}
			r.done = true
			break
		}
		if set.DriftBudget > 0 && math.Abs(s.energy(next)-r.e0) > set.DriftBudget*math.Abs(r.e0) {
			stop("drift", "energy")
			break
		}
		h.Accepted++
		if t += step; last {
			t = h.hi
		}
		y = next
		r.keep(t, next, size)
		if r.done {
			break
		}
		if size == 0 {
			step *= 5
		} else {
			step *= math.Min(5, .9*math.Pow(size, -.2))
		}
	}
	r.t, r.y, r.step = t, y, step
	h.End = t
	return r.done
}

func finiteAll(v []float64) bool {
	for _, x := range v {
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return false
		}
	}
	return true
}

// stepLimit is the shortest of every pair's separation over its relative
// speed and its free-fall time.
func (s *system) stepLimit(y []float64) float64 {
	d, k := s.d, s.d*s.n
	best := math.Inf(1)
	for _, p := range s.pairs {
		i, j := d*p[0], d*p[1]
		r := s.separation(y, p[0], p[1])
		if v := norm(d, y[k+j]-y[k+i], y[k+j+1]-y[k+i+1], z(d, y, k+j)-z(d, y, k+i)); v > 0 {
			best = math.Min(best, r/v)
		}
		best = math.Min(best, math.Sqrt(r*r*r/(s.m[p[0]]+s.m[p[1]])))
	}
	return best
}

// dense is one step of the method from y at t by d, a copy the caller owns.
func (h *History) dense(t float64, y []float64, d float64) []float64 {
	if d == 0 {
		return append([]float64{}, y...)
	}
	var w ode.Stages
	return append([]float64{}, w.Step(h.sys.deriv, t, y, d, false)...)
}

// encounter finds the first time within the accepted step from y at t by
// step that a pair comes within the floor: at the step's end, or at a
// minimum inside the step, where the pair's radial velocity changes sign on
// the dense solution. It returns the offset of the last moment at or above
// the floor, the pair, and the check that found it.
func (h *History) encounter(t float64, y []float64, step float64, next []float64) (float64, int, string, bool) {
	s, floor := h.sys, h.settings.Floor
	dim, k := s.d, s.d*s.n
	sep := func(y []float64, p [2]int) float64 { return s.separation(y, p[0], p[1]) }
	radial := func(y []float64, p [2]int) float64 {
		i, j := dim*p[0], dim*p[1]
		dx, dy := y[j]-y[i], y[j+1]-y[i+1]
		r := dx*(y[k+j]-y[k+i]) + dy*(y[k+j+1]-y[k+i+1])
		if dim == 3 {
			r += (y[j+2] - y[i+2]) * (y[k+j+2] - y[k+i+2])
		}
		return r
	}
	// The largest offset in [lo, hi] where below(d) is false, given that it
	// is false at lo and true at hi.
	bisect := func(lo, hi float64, below func(float64) bool) float64 {
		for {
			mid := (lo + hi) / 2
			if mid <= lo || mid >= hi {
				return lo
			}
			if below(mid) {
				hi = mid
			} else {
				lo = mid
			}
		}
	}
	best, at, how := math.Inf(1), -1, ""
	for n, p := range s.pairs {
		end, check := -1.0, ""
		if sep(next, p) < floor {
			end, check = step, "step end"
		} else if radial(y, p) < 0 && radial(next, p) > 0 {
			d := bisect(0, step, func(d float64) bool { return radial(h.dense(t, y, d), p) >= 0 })
			if sep(h.dense(t, y, d), p) < floor {
				end, check = d, "interior minimum"
			}
		}
		if end < 0 {
			continue
		}
		d := bisect(0, end, func(d float64) bool { return sep(h.dense(t, y, d), p) < floor })
		if d < best {
			best, at, how = d, n, check
		}
	}
	return best, at, how, at >= 0
}

// State returns a copy of the state at t, positions then velocities, while
// it is known.
func (h *History) State(t float64) ([]float64, bool) {
	if len(h.ts) == 0 || !(t >= h.t0 && t <= h.End) {
		return nil, false
	}
	k, top := 0, len(h.ts)-1
	for k < top {
		mid := (k + top + 1) / 2
		if h.ts[mid] <= t {
			k = mid
		} else {
			top = mid - 1
		}
	}
	return h.dense(h.ts[k], h.ys[k], t-h.ts[k]), true
}
