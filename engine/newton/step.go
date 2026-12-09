package newton

import (
	"tangentgarden/engine/escape"
)

// sampleWork is what each sample counts against a step's allowance beyond
// its attempts, so steps of cheap samples stay short too. It shapes steps
// only; budgets count attempts alone.
const sampleWork = 16

// Request is one step of a view's progressive evaluation, over engine/escape's
// views, interlaced levels and row bands: level Level's samples from
// position Start (to End, or the level's end when 0), until Allowance is
// spent (each sample's attempts plus 16 for its own overhead, beyond the
// setup), with Remaining attempts left in the view's budget. With a Band,
// the step takes the band's rows in row-major order, at level 1.
type Request struct {
	View       escape.View  `json:"view"`
	Roots      []Root       `json:"roots"`
	Iterations int          `json:"iterations"`
	Level      int          `json:"level"`
	Start      int          `json:"start"`
	End        int          `json:"end"`
	Allowance  int          `json:"allowance"`
	Remaining  int          `json:"remaining"`
	Band       *escape.Band `json:"band,omitempty"`
}

// positions is the number of samples the request's level, or its band,
// holds.
func (q Request) positions() int {
	if q.Band != nil {
		return (q.Band.End - q.Band.Start) * q.View.Width
	}
	return escape.LevelCount(q.View, q.Level)
}

// sample is the request's k-th sample: in its band's rows in row-major
// order, or at its level.
func (q Request) sample(k int) (int, int) {
	if q.Band != nil {
		return k % q.View.Width, q.Band.Start + k/q.View.Width
	}
	return escape.LevelSample(q.View, q.Level, k)
}

// Step is one step's samples, by sample index (row-major), with its
// accounting, as engine/escape's: Next is the position to continue from;
// Done says the level (or the step's range) is finished; Stopped says the
// budget ended the request, leaving the samples from Next pending.
// Attempts counts the setup and every sample's attempts. Disks and Traps
// are what the samples' decisions refer to.
type Step struct {
	Index          []int32   `json:"-"`
	Class          []int32   `json:"-"`
	Iterate        []int32   `json:"-"`
	Root           []int32   `json:"-"`
	Period         []int32   `json:"-"`
	SampleAttempts []int32   `json:"-"`
	Smooth         []float64 `json:"-"`
	Count          int       `json:"count"`
	Next           int       `json:"next"`
	Done           bool      `json:"done"`
	Stopped        bool      `json:"stopped"`
	Attempts       int       `json:"attempts"`
	Setup          int       `json:"setup"`
	Disks          []Disk    `json:"disks"`
	Traps          []Trap    `json:"traps"`
	Version        string    `json:"version"`
}

// Validate refuses a request outside the admission limits, naming the
// field.
func (q Request) Validate() error {
	if err := ValidateRoots(q.Roots); err != nil {
		return err
	}
	if q.Band == nil {
		if err := q.View.Validate(); err != nil {
			return err
		}
	} else if err := q.View.ValidateBand(); err != nil {
		return err
	}
	if q.Iterations < 1 || q.Iterations > MaxIterations {
		return fieldErr("iterations", "Enter from 1 to %d iterations.", MaxIterations)
	}
	level := false
	for _, s := range escape.Levels {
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
		if (b.End-b.Start)*q.View.Width > escape.MaxSamples {
			return fieldErr("band.end", "A band holds at most %d samples.", escape.MaxSamples)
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
	if q.Remaining < 0 || q.Remaining > escape.MaxBudget {
		return fieldErr("remaining", "Enter a remaining budget from 0 to %d attempts.", escape.MaxBudget)
	}
	return nil
}

// Step evaluates one step. The evaluator first searches for traps; a step
// with less than MaxSetup remaining stops at once, so a view never spends
// beyond its budget.
func (q Request) Step() (*Step, error) {
	if err := q.Validate(); err != nil {
		return nil, err
	}
	count := q.positions()
	if q.End != 0 {
		count = q.End
	}
	out := &Step{Next: q.Start, Version: Version}
	if q.Start == count {
		out.Done = true
		return out, nil
	}
	if q.Remaining < MaxSetup || q.Remaining == 0 {
		out.Stopped = true
		return out, nil
	}
	e := NewEvaluator(q.Roots, q.Iterations)
	out.Setup, out.Attempts, out.Disks, out.Traps = e.Setup(), e.Setup(), e.Disks(), e.Traps()
	// The most samples the step can hold, so its fields are allocated once:
	// growing them sample by sample costs WebAssembly more than the
	// arithmetic.
	most := min(count-q.Start, q.Allowance/sampleWork+1)
	out.Index = make([]int32, 0, most)
	out.Class = make([]int32, 0, most)
	out.Iterate = make([]int32, 0, most)
	out.Root = make([]int32, 0, most)
	out.Period = make([]int32, 0, most)
	out.SampleAttempts = make([]int32, 0, most)
	out.Smooth = make([]float64, 0, most)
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
		out.Root = append(out.Root, s.Root)
		out.Period = append(out.Period, s.Period)
		out.SampleAttempts = append(out.SampleAttempts, s.Attempts)
		out.Smooth = append(out.Smooth, s.Smooth)
		out.Next = k + 1
	}
	out.Count = len(out.Index)
	out.Done = !out.Stopped && out.Next == count
	return out, nil
}
