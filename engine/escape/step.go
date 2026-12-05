package escape

import (
	"math"

	"tangentgarden/engine"
)

const (
	// DefaultBudget is F1's first research ceiling on one view's attempted
	// iterations, which the report measures against; the page's default
	// view budget is 1,000 M. The page enforces a view's budget across the
	// steps it runs in parallel, giving each step a reserved share as
	// Remaining; MaxBudget bounds that share.
	DefaultBudget = 50_000_000
	MaxBudget     = 500_000_000
	// sampleWork is what each sample counts against a step's allowance
	// beyond its attempts, so steps of cheap samples stay short too. It
	// shapes steps only; budgets count attempts alone.
	sampleWork = 16
	// maxC bounds the selected parameter's modulus.
	maxC = 4
	// MaxSetup is the most a dynamical step spends finding and widening its
	// trap; a step reserves it before starting.
	MaxSetup = trapSearch + trapGrowth
)

// Levels are the interlaced strides, coarsest first. Level s holds the
// samples on the s-grid that no coarser level holds, so each sample is
// computed once, at full quality.
var Levels = []int{8, 4, 2, 1}

// Request is one step of a view's progressive evaluation: level Level's
// samples from position Start, until Allowance is spent (each sample's
// attempts plus a fixed 16 for its own overhead, beyond the setup), with
// Remaining attempts left in the request's budget. With a Band, the step
// instead takes the band's rows in row-major order, at level 1: a still
// larger than a whole view is computed band by band.
type Request struct {
	Plane      Plane      `json:"plane"`
	View       View       `json:"view"`
	C          engine.Vec `json:"c"`
	Iterations int        `json:"iterations"`
	Level      int        `json:"level"`
	Start      int        `json:"start"`
	// End, when above Start, ends the step's range of positions
	// (exclusive), so several workers can share a level; 0 means the
	// level's end.
	End       int   `json:"end"`
	Allowance int   `json:"allowance"`
	Remaining int   `json:"remaining"`
	Band      *Band `json:"band,omitempty"`
}

// Band is the rows [Start, End) of a view, from the top.
type Band struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// positions is the number of samples the request's level, or its band,
// holds.
func (q Request) positions() int {
	if q.Band != nil {
		return (q.Band.End - q.Band.Start) * q.View.Width
	}
	return LevelCount(q.View, q.Level)
}

// sample is the request's k-th sample: in its band's rows in row-major
// order, or at its level.
func (q Request) sample(k int) (int, int) {
	if q.Band != nil {
		return k % q.View.Width, q.Band.Start + k/q.View.Width
	}
	return LevelSample(q.View, q.Level, k)
}

// Step is one step's samples, by sample index (row-major), with its
// accounting. Next is the level position to continue from; Done says the
// level (or the step's range) is finished; Stopped says the budget ended the request, leaving
// the samples from Next on pending. Attempts counts the setup and every
// sample's attempts, including the one the budget cut short.
type Step struct {
	Index          []int32   `json:"-"`
	Class          []int32   `json:"-"`
	Iterate        []int32   `json:"-"`
	Period         []int32   `json:"-"`
	SampleAttempts []int32   `json:"-"`
	Smooth         []float64 `json:"-"`
	Distance       []float64 `json:"-"`
	Count          int       `json:"count"`
	Next           int       `json:"next"`
	Done           bool      `json:"done"`
	Stopped        bool      `json:"stopped"`
	Attempts       int       `json:"attempts"`
	Setup          int       `json:"setup"`
	Trap           *Trap     `json:"trap"`
	Radius         float64   `json:"radius"`
	Version        string    `json:"version"`
}

// Validate refuses a request outside the admission limits, naming the
// field.
func (q Request) Validate() error {
	if q.Plane != Parameter && q.Plane != Dynamical {
		return fieldErr("plane", "Choose the parameter or the dynamical plane.")
	}
	if q.Band == nil {
		if err := q.View.Validate(); err != nil {
			return err
		}
	} else if err := q.View.validate(maxSide * maxSide); err != nil {
		return err
	}
	if q.Plane == Dynamical {
		if err := validateC(q.C); err != nil {
			return err
		}
	}
	if q.Iterations < 1 || q.Iterations > MaxIterations {
		return fieldErr("iterations", "Enter from 1 to %d iterations.", MaxIterations)
	}
	level := false
	for _, s := range Levels {
		level = level || q.Level == s
	}
	if !level {
		return fieldErr("level", "Enter a level of 8, 4, 2 or 1.")
	}
	if b := q.Band; b != nil {
		if q.Level != 1 {
			return fieldErr("level", "A band is computed at level 1.")
		}
		if b.Start < 0 || b.Start >= q.View.Height {
			return fieldErr("band.start", "Start the band within the view's rows.")
		}
		if b.End <= b.Start || b.End > q.View.Height {
			return fieldErr("band.end", "End the band within the view's rows, after its start.")
		}
		if (b.End-b.Start)*q.View.Width > MaxSamples {
			return fieldErr("band.end", "A band holds at most %d samples.", MaxSamples)
		}
	}
	if q.Start < 0 || q.Start > q.positions() {
		return fieldErr("start", "Start within the level's samples.")
	}
	if q.End != 0 && (q.End < q.Start || q.End > q.positions()) {
		return fieldErr("end", "End within the level's samples, after the start.")
	}
	if q.Allowance < 1 {
		return fieldErr("allowance", "Allow at least one attempt.")
	}
	if q.Remaining < 0 || q.Remaining > MaxBudget {
		return fieldErr("remaining", "Enter a remaining budget from 0 to %d attempts.", MaxBudget)
	}
	return nil
}

func validateC(c engine.Vec) error {
	if !finite(c.X) {
		return fieldErr("c.x", "Enter a finite parameter.")
	}
	if !finite(c.Y) {
		return fieldErr("c.y", "Enter a finite parameter.")
	}
	if math.Hypot(c.X, c.Y) > maxC {
		return fieldErr("c", "Enter a parameter with |c| at most %d.", maxC)
	}
	return nil
}

// Step evaluates one step. A dynamical step first finds the trap from c's
// critical orbit; with less than MaxSetup remaining it stops at once.
func (q Request) Step() (*Step, error) {
	if err := q.Validate(); err != nil {
		return nil, err
	}
	count := q.positions()
	if q.End != 0 {
		count = q.End
	}
	out := &Step{Next: q.Start, Version: Version}
	c := q.C
	if q.Plane == Parameter {
		c = engine.Vec{}
	} else {
		out.Radius = EscapeRadius(c.X, c.Y)
	}
	if q.Start == count {
		out.Done = true
		return out, nil
	}
	if q.Remaining == 0 || q.Plane == Dynamical && q.Remaining < MaxSetup {
		out.Stopped = true
		return out, nil
	}
	e := NewEvaluator(q.Plane, c, q.Iterations)
	out.Setup, out.Attempts, out.Trap = e.Setup(), e.Setup(), e.Trap()
	for k := q.Start; k < count; k++ {
		if out.Attempts-out.Setup+sampleWork*len(out.Index) >= q.Allowance {
			break
		}
		left := q.Remaining - out.Attempts
		if left <= 0 {
			out.Stopped = true
			break
		}
		i, j := q.sample(k)
		x, y := q.View.Point(i, j)
		s := e.Sample(x, y, left)
		out.Attempts += int(s.Attempts)
		if s.Class == Pending {
			out.Stopped = true
			break
		}
		out.Index = append(out.Index, int32(j*q.View.Width+i))
		out.Class = append(out.Class, int32(s.Class))
		out.Iterate = append(out.Iterate, s.Iterate)
		out.Period = append(out.Period, s.Period)
		out.SampleAttempts = append(out.SampleAttempts, s.Attempts)
		out.Smooth = append(out.Smooth, s.Smooth)
		out.Distance = append(out.Distance, s.Distance)
		out.Next = k + 1
	}
	out.Count = len(out.Index)
	out.Done = !out.Stopped && out.Next == count
	return out, nil
}

// LevelCount is the number of samples level s holds in v.
func LevelCount(v View, s int) int {
	cols, rows := ceilDiv(v.Width, s), ceilDiv(v.Height, s)
	if s == Levels[0] {
		return cols * rows
	}
	odd := cols / 2
	return (rows+1)/2*odd + rows/2*cols
}

// LevelSample is level s's k-th sample. At the coarsest level every
// multiple of s on every row of the s-grid; below it, on the s-grid's even
// rows the odd multiples of s and on its odd rows every multiple. Rows (or
// pairs of rows) are visited in a spread order, so a level the budget cuts
// short is thinned across the whole view rather than missing a band.
func LevelSample(v View, s, k int) (int, int) {
	cols, rows := ceilDiv(v.Width, s), ceilDiv(v.Height, s)
	if s == Levels[0] {
		return k % cols * s, spread(k/cols, rows) * s
	}
	odd := cols / 2
	full := rows / 2
	if k >= full*(odd+cols) {
		// The last even row, when the s-grid has an odd number of rows.
		return s * (2*(k-full*(odd+cols)) + 1), (rows - 1) * s
	}
	pair, rem := spread(k/(odd+cols), full), k%(odd+cols)
	if rem < odd {
		return s * (2*rem + 1), 2 * pair * s
	}
	return s * (rem - odd), (2*pair + 1) * s
}

// spread is a permutation of 0..n−1 that visits them in a well-spread
// order: q·g mod n, with g coprime to n near the golden section of n.
func spread(q, n int) int {
	if n <= 2 {
		return q
	}
	g := int(float64(n)*0.6180339887 + 0.5)
	for gcd(g, n) != 1 {
		g++
	}
	return q * g % n
}

func gcd(a, b int) int {
	for b != 0 {
		a, b = b, a%b
	}
	return a
}

func ceilDiv(a, b int) int { return (a + b - 1) / b }
