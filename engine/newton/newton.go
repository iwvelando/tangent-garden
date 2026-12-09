// Package newton evaluates Newton's method for a monic polynomial given by
// its roots, p(z) = ∏(z − r_k), in float64: certified convergence to a
// root, certified attraction to a cycle that is not a root, derivative
// failure, and samples left undecided or unresolved. Newton's map is
// computed as N(z) = z − 1/S(z) with S = p′/p = Σ m_j/(z − r_j), so no
// coefficient is ever formed or executed. Every decision is about the
// exact orbit of the sample's float64 start, certified against a rigorous
// forward error bound carried through disk arithmetic; a small step or a
// small residual alone never decides.
package newton

import (
	"encoding/json"
	"fmt"
	"math"

	"tangentgarden/engine"
)

// Version names the evaluator's definitions, for provenance.
const Version = "newton/1"

// Admission limits. They bound work and storage; they are not accuracy
// claims.
const (
	// MinRoots and MaxRoots bound the roots a polynomial is given by. Past
	// eight, root colors and handles stop staying distinct on the page, so
	// two basins could read as one; the arithmetic has no such limit.
	MinRoots = 2
	MaxRoots = 8
	// MaxIterations is the largest per-sample cap: attempted Newton steps,
	// counting smoothing steps.
	MaxIterations = 2048
	// maxCoordinate bounds each root coordinate: a root lies where a view
	// can be centered (engine/escape's centers are within ±4).
	maxCoordinate = 4
	// maxStart bounds an orbit's start: the largest coordinate an admitted
	// view can sample.
	maxStart = 12
	// trapSearch bounds each free critical point's orbit while looking for
	// a cycle's trap disk, and trapGrowth the disk steps spent reducing its
	// period and widening it.
	trapSearch = 2048
	trapGrowth = 2048
	// MaxSetup is the most an evaluator spends finding traps: at most
	// MaxRoots − 2 free critical points, each searched and widened.
	MaxSetup = (MaxRoots - 2) * (trapSearch + trapGrowth)
)

// u is the unit roundoff of float64.
const u = 0x1p-53

// Cushions that round a computed bound upward and a computed comparison
// toward caution, covering the few roundings in evaluating the bounds.
const (
	up   = 1 + 0x1p-48
	down = 1 - 0x1p-48
)

// Class is a sample's palette-independent classification.
type Class int32

const (
	// Pending: not computed, or cut short by an aggregate budget.
	Pending Class = 0
	// Converged: the exact orbit entered a root's contraction disk and
	// converges to that root.
	Converged Class = 1
	// Cycle: the exact orbit entered a verified trap disk that holds no
	// root, so it converges to an attracting cycle that is not a root.
	Cycle Class = 2
	// Undecided: the cap ran out first.
	Undecided Class = 3
	// Precision: unresolved by float64. The orbit's error disk came within
	// half its own radius of a root or may hold a zero of p′, or a value
	// overflowed, before a decision.
	Precision Class = 4
	// Critical: derivative failure. p′/p's enclosure at the computed
	// iterate, from rounding alone, contains 0: p′ vanishes there to
	// within rounding, and the step is undefined.
	Critical Class = 5
)

func (c Class) String() string {
	switch c {
	case Converged:
		return "converged"
	case Cycle:
		return "cycle"
	case Undecided:
		return "undecided"
	case Precision:
		return "precision"
	case Critical:
		return "critical"
	}
	return "pending"
}

// Root is one root of the polynomial, with its persistent identity.
type Root struct {
	ID int        `json:"id"`
	At engine.Vec `json:"at"`
}

// ValidateRoots refuses a polynomial outside the admission limits, naming
// the field. Coincident roots are admitted: they form one root of higher
// multiplicity.
func ValidateRoots(roots []Root) error {
	if len(roots) < MinRoots || len(roots) > MaxRoots {
		return fieldErr("roots", "Give from %d to %d roots.", MinRoots, MaxRoots)
	}
	seen := map[int]bool{}
	for k, r := range roots {
		if r.ID < 1 || r.ID > MaxRoots {
			return fieldErr(fmt.Sprintf("roots.%d.id", k), "Number each root from 1 to %d.", MaxRoots)
		}
		if seen[r.ID] {
			return fieldErr(fmt.Sprintf("roots.%d.id", k), "Give each root its own number.")
		}
		seen[r.ID] = true
		if !finite(r.At.X) || math.Abs(r.At.X) > maxCoordinate {
			return fieldErr(fmt.Sprintf("roots.%d.at.x", k), "Place each root within ±%d.", maxCoordinate)
		}
		if !finite(r.At.Y) || math.Abs(r.At.Y) > maxCoordinate {
			return fieldErr(fmt.Sprintf("roots.%d.at.y", k), "Place each root within ±%d.", maxCoordinate)
		}
	}
	return nil
}

// Disk is one distinct root of the polynomial with its contraction disk:
// inside it, |N(z) − r| ≤ q|z − r| with q = (3m − 2)/(3m − 1) < 1. ID is
// the lowest ID among the coincident roots it stands for (Members), which
// is the ID every sample converging to it carries.
type Disk struct {
	ID           int        `json:"id"`
	Members      []int      `json:"members"`
	Center       engine.Vec `json:"center"`
	Multiplicity int        `json:"multiplicity"`
	// Radius is δ/(3(n − m) + 1) for separation δ to the nearest other
	// distinct root; +Inf when every root coincides, where
	// N(z) − r = (1 − 1/n)(z − r) everywhere. It travels as null then.
	Radius float64 `json:"-"`
}

// MarshalJSON writes an infinite radius as null.
func (d Disk) MarshalJSON() ([]byte, error) {
	type plain Disk
	return json.Marshal(struct {
		plain
		Radius *float64 `json:"radius"`
	}{plain(d), maybe(d.Radius)})
}

// Trap is a disk D with N^Period(D) ⊂ D, verified by padded disk
// arithmetic, holding no root: every orbit that enters it converges to an
// attracting cycle that is not a root. Cycle is the smallest period of a
// trap verified with the same disk; the cycle's period divides it.
type Trap struct {
	Center engine.Vec `json:"center"`
	Radius float64    `json:"radius"`
	Period int        `json:"period"`
	Cycle  int        `json:"cycle"`
}

// Sample is one evaluation. Iterate is the iterate where the class was
// decided (the cap for Undecided). Root is the converged root's ID, and 0
// otherwise; Period is the cycle's label for Cycle, and 0 otherwise.
// Smooth is a converged sample's smoothed step count, NaN if absent; Bound
// is the final error bound.
type Sample struct {
	Class    Class
	Iterate  int32
	Root     int32
	Period   int32
	Attempts int32
	Smooth   float64
	Bound    float64
}

// MarshalJSON writes the sample with its class by name and an absent
// smoothing or bound as null.
func (s Sample) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Class    string   `json:"class"`
		Iterate  int32    `json:"iterate"`
		Root     int32    `json:"root"`
		Period   int32    `json:"period"`
		Attempts int32    `json:"attempts"`
		Smooth   *float64 `json:"smooth"`
		Bound    *float64 `json:"bound"`
	}{s.Class.String(), s.Iterate, s.Root, s.Period, s.Attempts, maybe(s.Smooth), maybe(s.Bound)})
}

func maybe(x float64) *float64 {
	if math.IsNaN(x) || math.IsInf(x, 0) {
		return nil
	}
	return &x
}

func fieldErr(field, format string, args ...any) error {
	return &engine.FieldError{Field: field, Message: fmt.Sprintf(format, args...)}
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }
