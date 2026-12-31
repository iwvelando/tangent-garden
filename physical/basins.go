package physical

// Newton basins as a relief (#790): where the outcomes of Newton's method meet, or how
// many steps it takes to settle.
//
//   - Every start on a square lattice fixed to the plaque in millimeters is classified by
//     the study's own certified evaluator (engine/newton), under the study's cap. Nothing
//     here reads a drawing's pixels or its colors.
//   - Borders. Basins are open and disjoint, so between two starts certified for different
//     outcomes lies a point of neither: a border point, found by halving the segment
//     between neighboring samples. The ridge is a function of the distance to the nearest
//     one, (1 − d²/r²)², half as high a chosen width across. No count of steps enters.
//   - Steps. The smoothed count ν the study shades by, averaged over the samples within a
//     blur that have one, by the same kernel. The height is in proportion to it, between
//     the counts that stand at the floor and at full height.
//   - A cycle is an outcome, and no root. Starts left undecided, unresolved or without a
//     step to take are none: they raise no border and have no count. Where they, or a
//     cycle, hold most of the blur, the place stands at full height or the floor, as asked.
//
// A ridge's terraces take the nearest of even heights, as a climb's landings do. A step
// terrace holds the places that need more steps than the one below stands for and no more
// than its own: whole counts are level sets with a meaning, so ⌈ν⌉ is kept where the
// terraces are a step apart.
// Docs: docs/mathematics.md, Newton basins in relief.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"runtime"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"tangentgarden/engine"
	escapetime "tangentgarden/engine/escape"
	"tangentgarden/engine/newton"
	"tangentgarden/engine/shorten"
)

// What a relief of Newton basins tells.
const (
	ReadBorders = "borders"
	ReadSteps   = "steps"
)

// Where a place without a count of steps stands.
const (
	UnsettledFull  = "full"
	UnsettledFloor = "floor"
)

const (
	// basinSpacing is the most a prepared solid's samples lie apart, in millimeters: well
	// under a 0.4 mm nozzle's line.
	basinSpacing = 0.25
	// basinPlace is how closely a border point is placed between two verdicts, in
	// millimeters: a tenth of what a nozzle shows, so that a straight border's ridge has
	// no teeth.
	basinPlace = 0.02
	// basinTail is the share of the plaque that automatic full height cuts off level. The
	// slowest places are spikes beside the borders that would flatten all the rest.
	basinTail = 0.01
	// maxBasinDisk is the largest disk of the plane, the half width of the widest view
	// the study admits.
	maxBasinDisk = 8
	// maxBasinStart is the largest coordinate a start may have (engine/newton).
	maxBasinStart = 12
	// frameShare is a drawing's half height over its width (web/newton: 1000 by 760).
	frameShare = 0.38
	// basinValues is the numbers a section has at each place.
	basinValues = 4
)

// halfHigh is the distance from a border at which its ridge is half as high, over the
// distance r at which it ends.
var halfHigh = math.Sqrt(1 - math.Sqrt(0.5))

// NewtonSource is a frozen Newton study: its roots by their numbers, the most steps a
// start takes, and the view it shows, whose frame an absent disk is taken from.
type NewtonSource struct {
	Roots      []newton.Root `json:"roots"`
	Iterations int           `json:"iterations"`
	View       PlaneView     `json:"view"`
}

// PlaneView is a camera on the plane: its center and the width it shows.
type PlaneView struct {
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	Span float64 `json:"span"`
}

// Basins asks for Newton basins in relief.
//
//   - Reading is ReadBorders or ReadSteps.
//   - High is the rise above the floor at full height, in millimeters.
//   - Width is how wide a border's ridge is at half its height, and Blur the kernel's
//     radius that steps are averaged over, in millimeters. Each reading needs its own.
//   - From and Full are the counts that stand at the floor and at full height. No From, or
//     a Full of 0, is automatic: the whole count below the least, and the one that all but
//     basinTail of the plaque needs, which terraces round up to a whole number of steps
//     each.
//   - Unsettled is where places without a count stand, UnsettledFull when empty.
//   - Terraces cuts the height into that many levels above the floor, 0 for none.
//   - Draft leaves out the seat, the mesh check and the package, on a coarser lattice.
type Basins struct {
	Reading   string   `json:"reading"`
	High      float64  `json:"high"`
	Width     float64  `json:"width,omitempty"`
	Blur      float64  `json:"blur,omitempty"`
	From      *float64 `json:"from,omitempty"`
	Full      float64  `json:"full,omitempty"`
	Unsettled string   `json:"unsettled,omitempty"`
	Terraces  int      `json:"terraces,omitempty"`
	Draft     bool     `json:"draft,omitempty"`
}

// BasinOutcome is a distinct root and the plaque's share that settles there.
type BasinOutcome struct {
	Root    int     `json:"root"`
	Members []int   `json:"members"`
	Share   float64 `json:"share"`
}

// BasinReport is what was classified and how it stands. Shares are of the samples on the
// plaque.
type BasinReport struct {
	Reading  string  `json:"reading"`
	High     float64 `json:"high"`
	Width    float64 `json:"width,omitempty"`
	Blur     float64 `json:"blur,omitempty"`
	Terraces int     `json:"terraces,omitempty"`
	// Evaluator names the definitions, and Iterations is the cap they ran under.
	Evaluator  string `json:"evaluator"`
	Iterations int    `json:"iterations"`
	// Samples were classified, On of them on the plaque, Spacing millimeters apart.
	Samples int     `json:"samples"`
	On      int     `json:"on"`
	Spacing float64 `json:"spacing"`
	// Outcomes are the roots, by number. The rest settle at none: Cycle by proof, with
	// the Periods found, and the others without a verdict.
	Outcomes  []BasinOutcome `json:"outcomes"`
	Cycle     float64        `json:"cycle"`
	Periods   []int          `json:"periods,omitempty"`
	Undecided float64        `json:"undecided"`
	Precision float64        `json:"precision"`
	Critical  float64        `json:"critical"`
	// Borders is the border points found on the plaque, when the heights tell them,
	// CycleBorders those with a cycle on one side, and Bridged those across an
	// unresolved sample.
	Borders      int `json:"borders,omitempty"`
	CycleBorders int `json:"cycleBorders,omitempty"`
	Bridged      int `json:"bridged,omitempty"`
	// From and Full are the counts at the floor and at full height, and Each a terrace's
	// steps. Least and Peak are the least and greatest found, Below and Clipped the
	// shares under From and over Full, and Unsettled the share without a count, which
	// stands At.
	From          float64 `json:"from"`
	Full          float64 `json:"full"`
	AutomaticFrom bool    `json:"automaticFrom,omitempty"`
	AutomaticFull bool    `json:"automaticFull,omitempty"`
	Each          float64 `json:"each,omitempty"`
	Least         float64 `json:"least"`
	Peak          float64 `json:"peak"`
	Below         float64 `json:"below,omitempty"`
	Clipped       float64 `json:"clipped,omitempty"`
	Unsettled     float64 `json:"unsettled"`
	At            string  `json:"at,omitempty"`
	// Removed and Filled are the islands and pits too small to print that a terrace left
	// to the level around them, and Changed their share of the plaque.
	Removed int     `json:"removed,omitempty"`
	Filled  int     `json:"filled,omitempty"`
	Changed float64 `json:"changed,omitempty"`
	// Map is where Marks lie: its side, their distance apart, and the middle one's place.
	Map struct {
		Side int        `json:"side"`
		Step float64    `json:"step"`
		Off  [2]float64 `json:"off"`
	} `json:"map"`
	// Marks are the outcomes at the nodes of the relief's grid, row by row from the lower
	// left: a root's number, MarkCycle, or MarkUnknown. Sections run through the
	// plaque's center, visitTurns of them a degree apart, each from one edge to the
	// other in even steps: at every place the count of steps, NaN for none, its mark,
	// the distance to the nearest border, +Inf where none was sought, and the surface's height. Both
	// travel with the mesh, not in the JSON.
	Marks    []uint8   `json:"-"`
	Sections []float64 `json:"-"`
}

// The marks that are no root's number.
const (
	MarkUnknown = 0
	MarkCycle   = 255
)

// BasinBorder is a point between two outcomes, marked A and B, in millimeters from the
// plaque's center. Through says that a sample without a verdict lay between the two.
type BasinBorder struct {
	At      complex128
	A, B    uint8
	Through bool
}

// BasinField is a polynomial's plane classified over a plaque, before any width, blur or
// height, for whatever is made of it.
//
// Sample (i, j) lies at ((i − m)·Step, (j − m)·Step) + Off millimeters from the plaque's
// center, m = (Side − 1)/2, rightward and upward as the plane's x and y run; the arrays
// hold them row by row from the lower left. A millimeter is 1/Scale of the plane's units,
// and the plaque's center is its Disk's.
//
// Class is every sample's verdict. Root is the number of the root a converged one settles
// at, and 0 for the rest: a cycle is Class newton.Cycle, never a root. Steps is its
// smoothed count, NaN wherever there is none, so a measured 0 is a start already there.
// Borders are the boundary's points, wherever two neighboring verdicts prove one, once
// Trace has found them.
type BasinField struct {
	Disk    PlanarDisk
	Scale   float64
	Radius  float64
	Step    float64
	Off     complex128
	Side    int
	Class   []newton.Class
	Root    []uint8
	Steps   []float32
	Borders []BasinBorder
	Disks   []newton.Disk
	Traps   []newton.Trap
	// The evaluator the samples were classified by, for the places between them.
	between *newton.Evaluator
	traced  bool
}

// At is sample (i, j)'s place, in millimeters from the plaque's center.
func (f *BasinField) At(i, j int) complex128 {
	m := float64(f.Side-1) / 2
	return complex((float64(i)-m)*f.Step, (float64(j)-m)*f.Step) + f.Off
}

// Holds says whether sample (i, j) lies on the plaque.
func (f *BasinField) Holds(i, j int) bool { return cmplx.Abs(f.At(i, j)) <= f.Radius }

// mark is a verdict as an outcome: a root's number, MarkCycle or MarkUnknown.
func mark(c newton.Class, root uint8) uint8 {
	switch c {
	case newton.Converged:
		return root
	case newton.Cycle:
		return MarkCycle
	}
	return MarkUnknown
}

// Mark is sample k's outcome.
func (f *BasinField) Mark(k int) uint8 { return mark(f.Class[k], f.Root[k]) }

// place is the point of the plane at a place on the plaque.
func (f *BasinField) place(x complex128) (float64, float64) {
	return f.Disk.X + real(x)/f.Scale, f.Disk.Y + imag(x)/f.Scale
}

// classifications counts the lattices followed, for tests of what a draft keeps.
var classifications atomic.Int64

// classifyBasins classifies a lattice step apart out to reach millimeters from the center
// of a plaque of radius R that shows the disk at scale, its middle sample off from the
// plaque's middle. A start past the evaluator's own range is left pending.
func classifyBasins(roots []newton.Root, cap int, disk PlanarDisk, R, scale, step, reach float64, off complex128, tell func(Stage)) (*BasinField, error) {
	classifications.Add(1)
	side := 2*int(math.Ceil(reach/step)) + 1
	n := side * side
	f := &BasinField{Disk: disk, Scale: scale, Radius: R, Step: step, Off: off, Side: side,
		Class: make([]newton.Class, n), Root: make([]uint8, n), Steps: make([]float32, n)}
	e := newton.NewEvaluator(roots, cap)
	f.Disks, f.Traps, f.between = e.Disks(), e.Traps(), e
	row := byRow("basins", side, tell)
	for j := range side {
		for i := range side {
			k := j*side + i
			f.Steps[k] = float32(math.NaN())
			x, y := f.place(f.At(i, j))
			if math.Abs(x) > maxBasinStart || math.Abs(y) > maxBasinStart {
				continue
			}
			s := e.Sample(x, y, cap)
			f.Class[k], f.Root[k] = s.Class, uint8(s.Root)
			if s.Class == newton.Converged {
				f.Steps[k] = float32(s.Smooth)
			}
		}
		row(j + 1)
	}
	return f, nil
}

// byRow tells how far a pass over n rows has come, now and then.
func byRow(name string, n int, tell func(Stage)) func(done int) {
	start, told := time.Now(), time.Now()
	return func(done int) {
		if tell == nil || time.Since(told) < 100*time.Millisecond {
			return
		}
		told = time.Now()
		tell(Stage{Name: name, Progress: shorten.Progress{Step: done, Of: n, Left: time.Since(start).Seconds() * float64(n-done) / float64(done)}})
	}
}

// Trace finds the border points between neighbors of different outcomes, along the
// lattice's rows and columns, once. A single sample without a verdict between two outcomes
// is bridged; a wider gap says nothing of where a border lies, and has none. A start
// without a verdict met on the way is taken for the point: the border is less than Step
// from it, and nothing says where.
func (f *BasinField) Trace(tell func(Stage)) {
	if f.traced {
		return
	}
	f.traced = true
	var out []BasinBorder
	n := f.Side
	halvings := int(math.Ceil(math.Log2(math.Max(1, f.Step/basinPlace))))
	row := byRow("borders", n, tell)
	between := func(k, l int, a, b complex128, through bool) {
		p, q := f.Mark(k), f.Mark(l)
		if p == q || p == MarkUnknown || q == MarkUnknown {
			return
		}
		// The start a is always the first outcome's, and b another's.
		for range halvings {
			m := (a + b) / 2
			x, y := f.place(m)
			s := f.between.Sample(x, y, math.MaxInt)
			switch c := mark(s.Class, uint8(s.Root)); c {
			case p:
				a = m
			case MarkUnknown:
				out = append(out, BasinBorder{At: m, A: p, B: q, Through: through})
				return
			default:
				b, q = m, c
			}
		}
		out = append(out, BasinBorder{At: (a + b) / 2, A: p, B: q, Through: through})
	}
	for j := range n {
		for i := range n {
			k := j*n + i
			if i+1 < n {
				between(k, k+1, f.At(i, j), f.At(i+1, j), false)
				if i+2 < n && f.Mark(k+1) == MarkUnknown {
					between(k, k+2, f.At(i, j), f.At(i+2, j), true)
				}
			}
			if j+1 < n {
				between(k, k+n, f.At(i, j), f.At(i, j+1), false)
				if j+2 < n && f.Mark(k+n) == MarkUnknown {
					between(k, k+2*n, f.At(i, j), f.At(i, j+2), true)
				}
			}
		}
		row(j + 1)
	}
	f.Borders = out
}

// nearest finds the closest of many points, kept in square cells.
type nearest struct {
	cell       float64
	x0, y0     float64
	nx, ny     int
	from       []int32 // where each cell's points start, and the last's end
	x, y       []float64
	everything bool
}

func newNearest(points []BasinBorder, cell float64) *nearest {
	n := &nearest{cell: cell}
	if len(points) == 0 {
		return n
	}
	x1, y1 := math.Inf(-1), math.Inf(-1)
	n.x0, n.y0 = math.Inf(1), math.Inf(1)
	for _, p := range points {
		n.x0, x1 = math.Min(n.x0, real(p.At)), math.Max(x1, real(p.At))
		n.y0, y1 = math.Min(n.y0, imag(p.At)), math.Max(y1, imag(p.At))
	}
	n.nx, n.ny = int((x1-n.x0)/cell)+1, int((y1-n.y0)/cell)+1
	in := func(p BasinBorder) int {
		return int((imag(p.At)-n.y0)/cell)*n.nx + int((real(p.At)-n.x0)/cell)
	}
	n.from = make([]int32, n.nx*n.ny+1)
	for _, p := range points {
		n.from[in(p)+1]++
	}
	for c := range n.nx * n.ny {
		n.from[c+1] += n.from[c]
	}
	n.x, n.y = make([]float64, len(points)), make([]float64, len(points))
	at := slices.Clone(n.from)
	for _, p := range points {
		c := in(p)
		n.x[at[c]], n.y[at[c]] = real(p.At), imag(p.At)
		at[c]++
	}
	return n
}

// to is the distance from a point to the closest, or +Inf when none lies within limit.
func (n *nearest) to(p complex128, limit float64) float64 {
	if len(n.x) == 0 {
		return math.Inf(1)
	}
	x, y := real(p), imag(p)
	ci, cj := int(math.Floor((x-n.x0)/n.cell)), int(math.Floor((y-n.y0)/n.cell))
	best := limit * limit
	found := false
	scan := func(i, j int) {
		if i < 0 || j < 0 || i >= n.nx || j >= n.ny {
			return
		}
		for k := n.from[j*n.nx+i]; k < n.from[j*n.nx+i+1]; k++ {
			dx, dy := n.x[k]-x, n.y[k]-y
			if d := dx*dx + dy*dy; d <= best {
				best, found = d, true
			}
		}
	}
	// Ring by ring: every point of ring k lies at least k − 1 cells away, and rings past
	// the last cell are empty.
	last := max(ci, n.nx-1-ci, cj, n.ny-1-cj, 0)
	for k := 0; k <= last; k++ {
		if far := float64(k-1) * n.cell; k > 0 && far > 0 && far*far > best {
			break
		}
		if k == 0 {
			scan(ci, cj)
			continue
		}
		for i := max(ci-k, 0); i <= min(ci+k, n.nx-1); i++ {
			scan(i, cj-k)
			scan(i, cj+k)
		}
		for j := max(cj-k+1, 0); j <= min(cj+k-1, n.ny-1); j++ {
			scan(ci-k, j)
			scan(ci+k, j)
		}
	}
	if !found {
		return math.Inf(1)
	}
	return math.Sqrt(best)
}

// counts are the mean steps at the nodes of the relief's grid over the samples within blur
// that have a count, weighed by the kernel, and the weight's share that has none, 1 where
// nothing does. every is how many samples a grid step is.
func (f *BasinField) counts(blur, step float64, n, every int, radius float64) (mean, none *densityGrid) {
	mean = &densityGrid{n: n, step: step, rho: make([]float64, n*n), off: f.Off}
	none = &densityGrid{n: n, step: step, rho: make([]float64, n*n), off: f.Off}
	// The samples in bins some whole odd number of grid steps wide, so that a wide blur
	// costs no more than a narrow one.
	wide := binSteps(blur, step) * every
	if wide%2 == 0 {
		wide--
	}
	half := (wide - 1) / 2
	m := (f.Side - 1) / 2
	reach := (m - half) / wide
	bins := 2*reach + 1
	sum, held := make([]float64, bins*bins), make([]float64, bins*bins)
	for b := range sum {
		i0, j0 := m+(b%bins-reach)*wide, m+(b/bins-reach)*wide
		for j := j0 - half; j <= j0+half; j++ {
			for i := i0 - half; i <= i0+half; i++ {
				if v := float64(f.Steps[j*f.Side+i]); !math.IsNaN(v) {
					sum[b] += v
					held[b]++
				}
			}
		}
	}
	side := float64(wide) * f.Step
	whole := float64(wide * wide)
	mid := (n - 1) / 2
	for l := range n {
		for k := range n {
			at := l*n + k
			x, y := float64(k-mid)*step, float64(l-mid)*step
			none.rho[at] = 1
			if x*x+y*y > radius*radius {
				continue
			}
			i0, i1 := int(math.Ceil((x-blur)/side)), int(math.Floor((x+blur)/side))
			j0, j1 := int(math.Ceil((y-blur)/side)), int(math.Floor((y+blur)/side))
			var v, w, all float64
			for j := max(j0, -reach); j <= min(j1, reach); j++ {
				dy := float64(j)*side - y
				for i := max(i0, -reach); i <= min(i1, reach); i++ {
					dx := float64(i)*side - x
					q := 1 - (dx*dx+dy*dy)/(blur*blur)
					if q <= 0 {
						continue
					}
					q *= q
					b := (j+reach)*bins + i + reach
					v, w, all = v+q*sum[b], w+q*held[b], all+q*whole
				}
			}
			if w > 0 {
				mean.rho[at], none.rho[at] = v/w, 1-w/all
			}
		}
	}
	return mean, none
}

func (b *Basins) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	in := func(v float64) bool { return v >= minBlur && v <= maxBlur }
	count := func(v float64) bool { return v >= 0 && v <= newton.MaxIterations }
	switch {
	case q.Source.Kind != PlanarNewton:
		return bad("basins", "Only a polynomial under Newton's method has basins.")
	case b.Reading != ReadBorders && b.Reading != ReadSteps:
		return bad("basins.reading", "Choose borders or steps.")
	case !(b.High > 0) || b.High > maxClimbHigh:
		return bad("basins.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
	case b.Reading == ReadBorders && !in(b.Width):
		return bad("basins.width", "The ridge's width must be 0.2–300 mm.")
	case b.Reading == ReadSteps && !in(b.Blur):
		return bad("basins.blur", "The blur's radius must be 0.2–300 mm.")
	case !count(b.floorAt()):
		return bad("basins.from", "The floor's steps must be 0–2,048, or automatic.")
	case !count(b.Full):
		return bad("basins.full", "Full height's steps must be 0–2,048, or automatic.")
	case b.Full > 0 && b.Full <= b.floorAt():
		return bad("basins.full", "Full height's steps must be above the floor's.")
	case b.Unsettled != "" && b.Unsettled != UnsettledFull && b.Unsettled != UnsettledFloor:
		return bad("basins.unsettled", "Choose full height or the floor.")
	case b.Terraces < 0 || b.Terraces > maxClimbLevels:
		return bad("basins.terraces", fmt.Sprintf("Terraces must be a whole number, 1–%s.", grouped(maxClimbLevels)))
	case q.Climb != nil:
		return bad("climb", "Basins stand by their borders or steps alone.")
	case q.Density != nil:
		return bad("density", "Newton basins have no lines to crowd.")
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "Basins stand in raised relief.")
	case !(q.Design.Floor > 0):
		return bad("design.floor", "Basins need a floor to stand on.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "Basins print face up.")
	case q.Design.Simplify:
		return bad("design.simplify", "Basins have no lines to thin.")
	case q.Rim == RimFrame:
		return bad("rim", "Basins stand without a frame.")
	}
	if d := q.Disk; d != nil {
		switch {
		case !(math.Abs(d.X) <= 4):
			return bad("disk.x", "The disk's center must be within ±4.")
		case !(math.Abs(d.Y) <= 4):
			return bad("disk.y", "The disk's center must be within ±4.")
		case !(d.Radius > 0) || d.Radius > maxBasinDisk:
			return bad("disk.radius", fmt.Sprintf("The disk's radius must be above 0 and at most %d.", maxBasinDisk))
		}
	}
	return q.Source.Newton.validate()
}

// validate holds the source to the evaluator's own limits, naming its fields.
func (s *NewtonSource) validate() error {
	at := func(err error) error {
		var fe *engine.FieldError
		if errors.As(err, &fe) {
			return &FieldError{"source.newton." + fe.Field, fe.Message}
		}
		return err
	}
	if err := newton.ValidateRoots(s.Roots); err != nil {
		return at(err)
	}
	if s.Iterations < 1 || s.Iterations > newton.MaxIterations {
		return &FieldError{"source.newton.iterations", fmt.Sprintf("Enter from 1 to %d iterations.", newton.MaxIterations)}
	}
	return at(escapetime.View{Center: engine.Vec{X: s.View.X, Y: s.View.Y}, Span: s.View.Span, Width: 1, Height: 1}.Validate())
}

// basinRead is what a relief reads of its polynomial: the plane classified over the part
// of it on the plaque.
type basinRead struct {
	disk  PlanarDisk
	auto  bool
	every int
	field *BasinField
	// away is how far the sections' places lie from a border, which no width or height
	// changes.
	away []float64
}

// distances are the sections' places' from the nearest border, measured once for a drawing
// that follows a control.
func (o *basinRead) distances(sections []complex128, near *nearest) []float64 {
	lastBasins.Lock()
	defer lastBasins.Unlock()
	if !o.field.traced {
		return slices.Repeat([]float64{math.Inf(1)}, len(sections))
	}
	if len(o.away) != len(sections) {
		o.away = make([]float64, len(sections))
		for k, x := range sections {
			o.away[k] = near.to(x, math.Inf(1))
		}
	}
	return o.away
}

// lastBasins is the last draft's, so that a control that leaves the samples alone
// classifies nothing again.
var lastBasins struct {
	sync.Mutex
	key string
	*basinRead
}

// field classifies the request's plane, or takes the last draft's. R and rho are the
// plaque's radius and the drawing's, and step the relief's grid step, in millimeters.
func (b *Basins) field(q *PlanarSolidRequest, R, rho, step float64, tell func(Stage)) (*basinRead, error) {
	src := q.Source.Newton
	o := &basinRead{every: 1, auto: q.Disk == nil}
	if o.auto {
		o.disk = PlanarDisk{X: src.View.X, Y: src.View.Y, Radius: frameShare * src.View.Span}
	} else {
		o.disk = *q.Disk
	}
	// As far past the rim as a border raises what lies inside it.
	reach := R + math.Max(2*step, b.ends())
	// Room for this kernel and those a slider passes next.
	if b.Reading == ReadSteps || b.Draft {
		reach = R + math.Exp2(math.Ceil(math.Log2(max(b.Blur, b.Width))))
	}
	if b.Draft {
		reach = math.Max(reach, R+4) // the other reading's, too
	}
	reach = math.Min(reach, 2*R)
	if !b.Draft {
		o.every = int(math.Ceil(step/basinSpacing - 1e-9))
	}
	spacing := step / float64(o.every)
	scale := rho / o.disk.Radius
	// The study's own floor on how close two starts may lie.
	view := escapetime.View{Center: engine.Vec{X: o.disk.X, Y: o.disk.Y}, Span: 2 * reach / scale, Width: 1, Height: 1}
	if spacing/scale < view.Floor() {
		return nil, &FieldError{"disk.radius", "This part of the plane passes float64's precision: neighboring starts would no longer be distinct."}
	}
	off := offMiddle(step) // where the relief's own grid stands
	lastBasins.Lock()
	defer lastBasins.Unlock()
	roots, err := json.Marshal(src.Roots)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprint(spacing, reach, R, scale, o.disk, src.Iterations, string(roots))
	if b.Draft && lastBasins.key == key {
		if b.Reading == ReadBorders {
			lastBasins.field.Trace(nil)
		}
		return lastBasins.basinRead, nil
	}
	lastBasins.key, lastBasins.basinRead = "", nil
	if o.field, err = classifyBasins(src.Roots, src.Iterations, o.disk, R, scale, spacing, reach, off, tell); err != nil {
		return nil, err
	}
	if b.Reading == ReadBorders {
		o.field.Trace(tell)
	}
	if b.Draft {
		lastBasins.key, lastBasins.basinRead = key, o
	}
	return o, nil
}

// basinStep is the grid's step when a request leaves it out: as visits' of a blur as wide
// as the kernel, or the ridge. A draft's is one for every reading and width, so that a
// slider finds its samples already classified.
func basinStep(b *Basins, diameter float64, lim Limits) float64 {
	wide := b.Blur
	if b.Reading == ReadBorders {
		wide = b.Width
	}
	if b.Draft {
		return math.Max(diameter/400, math.Min(0.3, wide/4))
	}
	return visitStep(&Visits{Blur: wide}, diameter, lim)
}

// floorAt is the count asked to stand at the floor, 0 when that is automatic.
func (b *Basins) floorAt() float64 {
	if b.From == nil {
		return 0
	}
	return *b.From
}

// span settles the counts at the floor and at full height, most being what all but the
// slowest places need. stands says that places without a count stand at full height,
// whatever the rest do.
func (b *Basins) span(r *BasinReport, most float64, stands bool) error {
	r.From, r.Full = b.floorAt(), b.Full
	r.AutomaticFrom, r.AutomaticFull = b.From == nil, b.Full == 0
	if r.AutomaticFrom {
		r.From = math.Floor(r.Least)
		if !r.AutomaticFull && r.From >= r.Full {
			r.From = 0
		}
	}
	if !r.AutomaticFrom && r.From >= r.Peak && (r.AutomaticFull || !stands) {
		return &FieldError{"basins.from", fmt.Sprintf("No place needs more than %.3g steps. Lower the floor's steps, or leave them automatic.", r.Peak)}
	}
	if r.AutomaticFull {
		if r.Full = most; !(most > r.From) {
			r.Full = r.Peak
		}
		if n := float64(b.Terraces); n > 0 {
			r.Full = r.From + n*math.Max(1, math.Ceil((r.Full-r.From)/n-1e-9))
		}
		if !(r.Full > r.From) {
			return &FieldError{"basins.from", fmt.Sprintf("No place needs more than %.3g steps. Lower the floor's steps, or leave them automatic.", r.Peak)}
		}
	}
	if b.Terraces > 0 {
		r.Each = (r.Full - r.From) / float64(b.Terraces)
	}
	return nil
}

// ends is how far from a border its ridge does.
func (b *Basins) ends() float64 { return b.Width / 2 / halfHigh }

// ridge is a border's share of the high rise at a distance from it.
func (b *Basins) ridge(d float64) float64 {
	r := b.ends()
	if q := 1 - d*d/(r*r); q > 0 {
		return q * q
	}
	return 0
}

// buildBasins prepares a relief of a polynomial's Newton basins.
func buildBasins(q PlanarSolidRequest, lim Limits, tell func(Stage)) (*PlanarSolid, error) {
	if err := q.validate(); err != nil {
		return nil, err
	}
	b := q.Basins
	lap, millis := laps()
	q.Version = SettingsVersion
	q.Rim = RimOpen
	R := q.Diameter / 2
	if q.Border == 0 {
		q.Border = math.Min(densityBorder, R/4)
	}
	if q.Grid == 0 {
		q.Grid = basinStep(b, q.Diameter, lim)
	}
	n := densityNodes(q.Diameter, q.Grid)
	if n*n > lim.Nodes {
		return nil, &FieldError{"grid", fmt.Sprintf("A %g mm grid step needs %s field nodes, more than %s: choose a coarser one.", q.Grid, grouped(float64(n*n)), grouped(float64(lim.Nodes)))}
	}
	rho := R - q.Border
	if rho < 4*q.Grid {
		return nil, &FieldError{"grid", "The grid step is too coarse for the plaque."}
	}
	// A seat grows the floor to its backing; the settings keep the floor asked for.
	flat := q.Design.Floor
	q.Design.Floor = seatFloor(q.Mount, flat)
	levels, err := evenLevels(b.Terraces, b.High, "basins.terraces", q)
	if err != nil {
		return nil, err
	}
	o, err := b.field(&q, R, rho, q.Grid, tell)
	if err != nil {
		return nil, err
	}
	lap("source")
	if tell != nil && !b.Draft {
		tell(Stage{Name: "solid"})
	}
	f := o.field
	r := f.report(q.Source.Newton.Iterations)
	r.Reading, r.High, r.Terraces = b.Reading, b.High, b.Terraces
	s := &PlanarSolid{Radius: R, Grid: q.Grid, Tolerance: q.Tolerance, Disk: o.disk, Automatic: o.auto, Scale: f.Scale, Clip: R, BasinReport: r,
		Levels: Levels{Rest: q.Design.Floor, Plan: q.Design.Floor + b.High},
		Checks: []CheckItem{}, Problems: []Cell{}, Paths: []PlanarPath{}}
	s.Source = PlanarSourceReport{Kind: q.Source.Kind, Members: 1, Points: len(f.Class)}
	s.Stats.Nodes = n * n
	// The shares of the high rise at the grid's nodes, and where they are of no count.
	var g, none *densityGrid
	near := newNearest(f.Borders, math.Max(1, q.Diameter/200))
	sections := acrossPlaque(R, max(b.Blur, b.Width))
	told := make([]float64, len(sections))
	inside := 0
	each := func(g *densityGrid, do func(k int)) {
		for k := range g.rho {
			if cmplx.Abs(g.at(k%n, k/n)) <= R {
				do(k)
			}
		}
	}
	if b.Reading == ReadBorders {
		r.Width = b.Width
		if r.Borders == 0 {
			settled := 0
			for _, c := range r.Outcomes {
				if c.Share > 0 {
					settled++
				}
			}
			if r.Cycle > 0 {
				settled++
			}
			if settled > 1 {
				return nil, &FieldError{"disk", "Undecided starts lie between the basins, so no border is certain. Give the study more iterations."}
			}
			return nil, &FieldError{"disk", "No border crosses the plaque: every start on it that settles does so in one place."}
		}
		g = &densityGrid{n: n, step: q.Grid, rho: make([]float64, n*n), off: f.Off}
		for k := range g.rho {
			if x := g.at(k%n, k/n); cmplx.Abs(x) <= R+2*q.Grid {
				g.rho[k] = b.ridge(near.to(x, b.ends()))
			}
		}
		each(g, func(int) { inside++ })
		for i, x := range sections {
			told[i] = f.stepsAt(x)
		}
		s.Top = q.Design.Floor + b.High
	} else {
		r.Blur, r.At = b.Blur, b.Unsettled
		if r.At == "" {
			r.At = UnsettledFull
		}
		if len(f.Disks) == 1 {
			return nil, &FieldError{"source.newton.roots", "Every root lies in one place, so nothing measures how near an orbit comes."}
		}
		g, none = f.counts(b.Blur, q.Grid, n, o.every, R+2*q.Grid)
		r.Least, r.Peak = math.Inf(1), math.Inf(-1)
		unsettled := 0
		var counts []float64
		each(g, func(k int) {
			inside++
			if none.rho[k] > 0.5 {
				unsettled++
				return
			}
			counts = append(counts, g.rho[k])
		})
		r.Unsettled = float64(unsettled) / float64(inside)
		if unsettled == inside {
			return nil, &FieldError{"disk", "No start on the plaque settles at a root within the study's steps."}
		}
		slices.Sort(counts)
		r.Least, r.Peak = counts[0], counts[len(counts)-1]
		stands := 0.0
		if r.At == UnsettledFull {
			stands = 1
		}
		if err := b.span(r, counts[int((1-basinTail)*float64(len(counts)-1))], unsettled > 0 && stands == 1); err != nil {
			return nil, err
		}
		for i, x := range sections {
			if told[i] = g.between(x); none.between(x) > 0.5 {
				told[i] = math.NaN()
			}
		}
		below, over := 0, 0
		each(g, func(k int) {
			switch v := g.rho[k]; {
			case none.rho[k] > 0.5:
			case v < r.From:
				below++
			case v > r.Full:
				over++
			}
		})
		r.Below, r.Clipped = float64(below)/float64(inside), float64(over)/float64(inside)
		shift := 0.0
		if n := float64(b.Terraces); n > 0 {
			// The nearest level of a share half a terrace higher is the level that holds
			// it; a hair less keeps a whole count on its own.
			shift = (0.5 - 1e-9) / n
		}
		for k, v := range g.rho {
			if none.rho[k] > 0.5 {
				g.rho[k] = stands
				continue
			}
			g.rho[k] = math.Max(0, math.Min(1, (v-r.From)/(r.Full-r.From)+shift))
		}
		s.Top = q.Design.Floor + b.High*math.Max(0, math.Min(1, (r.Peak-r.From)/(r.Full-r.From)))
		if unsettled > 0 && stands == 1 {
			s.Top = q.Design.Floor + b.High
		}
	}
	r.Map.Side, r.Map.Step, r.Map.Off = n, q.Grid, [2]float64{real(f.Off), imag(f.Off)}
	r.Marks = f.marks(n, o.every)
	lap("field")
	// The share at any place: across the edge of a place without a count each side keeps
	// its own, so that one wall stands there and not every terrace between.
	at := g.between
	if none != nil {
		at = func(x complex128) float64 { return g.beside(none, x) }
	}
	height := make([]float64, len(sections))
	var m *Mesh
	if levels == nil {
		for k, x := range sections {
			height[k] = q.Design.Floor + b.High*g.between(x)
		}
		for k := range g.rho {
			g.rho[k] *= b.High
		}
		if m, err = fieldSolid(g, R, q.Design.Floor, b.High/densityFine, lim); err != nil {
			return nil, err
		}
		s.Stats.Deviation = b.High / densityFine
	} else {
		least := q.Profile.XYDetail // a spot as wide as the finest wall
		nodes := int(math.Ceil(math.Pi / 4 * least * least / (q.Grid * q.Grid)))
		changed := 0
		r.Removed, r.Filled, changed = clearSpecks(g, b.Terraces, nodes, rho)
		r.Changed = float64(changed) / float64(inside)
		if m, err = s.terraces(at, levels, rho, q, lim, b.emptied(r)); err != nil {
			return nil, err
		}
		for k, x := range sections {
			height[k] = q.Design.Floor
			if t := bandOf(at(x), b.Terraces); t > 0 && cmplx.Abs(x) < rho {
				height[k] = levels.tops[t-1]
			}
		}
	}
	away := o.distances(sections, near)
	for k, x := range sections {
		r.Sections = append(r.Sections, told[k], float64(f.markAt(x)), away[k], height[k])
	}
	g, none = nil, nil
	runtime.GC()
	lap("solid")
	s.Stats.Millis = millis
	if b.Draft {
		s.draft(m, q)
		return s, nil
	}
	s.sourceRecord = map[string]any{"basins": r}
	if err := s.finish(m, q, flat, "Newton basins", map[string]string{ReadBorders: "basin borders", ReadSteps: "steps to settle"}[b.Reading], lim, lap); err != nil {
		return nil, err
	}
	s.judge(q, s.basinChecks(q))
	return s, nil
}

// emptied says what to change where no terrace stands.
func (b *Basins) emptied(r *BasinReport) *FieldError {
	if r.Removed > 0 {
		wider := map[string]string{ReadBorders: "Widen the ridge", ReadSteps: "Widen the blur"}[b.Reading]
		return &FieldError{"basins.terraces", "Every terrace is too small to print. " + wider + ", or ask for more terraces."}
	}
	return &FieldError{"basins.full", "No place needs steps enough to reach the lowest terrace. Lower full height's steps, or ask for more terraces."}
}

// beside is the field at a point from those of its cell's corners on the same side of the
// half that none passes there.
func (g *densityGrid) beside(none *densityGrid, x complex128) float64 {
	y := x - g.off
	mid := float64(g.n-1) / 2
	u, v := real(y)/g.step+mid, imag(y)/g.step+mid
	i, j := max(0, min(g.n-2, int(u))), max(0, min(g.n-2, int(v)))
	u, v = u-float64(i), v-float64(j)
	k := j*g.n + i
	corners := [4]int{k, k + 1, k + g.n, k + g.n + 1}
	weights := [4]float64{(1 - v) * (1 - u), (1 - v) * u, v * (1 - u), v * u}
	first := none.rho[k] > 0.5
	if !slices.ContainsFunc(corners[1:], func(c int) bool { return none.rho[c] > 0.5 != first }) {
		return g.between(x)
	}
	side := none.between(x) > 0.5
	sum, all := 0.0, 0.0
	for c, k := range corners {
		if none.rho[k] > 0.5 == side {
			sum, all = sum+weights[c]*g.rho[k], all+weights[c]
		}
	}
	if all == 0 {
		return g.between(x)
	}
	return sum / all
}

// closest is the sample closest to a place.
func (f *BasinField) closest(x complex128) int {
	m := float64(f.Side-1) / 2
	x -= f.Off
	on := func(v float64) int { return max(0, min(f.Side-1, int(math.Round(v/f.Step+m)))) }
	return on(imag(x))*f.Side + on(real(x))
}
func (f *BasinField) markAt(x complex128) uint8    { return f.Mark(f.closest(x)) }
func (f *BasinField) stepsAt(x complex128) float64 { return float64(f.Steps[f.closest(x)]) }

// marks are the outcomes at the nodes of a grid every samples apart.
func (f *BasinField) marks(n, every int) []uint8 {
	out := make([]uint8, n*n)
	m, mid := (f.Side-1)/2, (n-1)/2
	for k := range out {
		if i, j := m+(k%n-mid)*every, m+(k/n-mid)*every; i >= 0 && j >= 0 && i < f.Side && j < f.Side {
			out[k] = f.Mark(j*f.Side + i)
		}
	}
	return out
}

// report counts the samples on the plaque by their verdicts, and its borders.
func (f *BasinField) report(cap int) *BasinReport {
	r := &BasinReport{Evaluator: newton.Version, Iterations: cap, Samples: len(f.Class), Spacing: f.Step}
	var class [6]int
	var root [newton.MaxRoots + 1]int
	for k, c := range f.Class {
		if f.Holds(k%f.Side, k/f.Side) {
			r.On++
			class[c]++
			root[f.Root[k]]++
		}
	}
	share := func(n int) float64 { return float64(n) / float64(max(1, r.On)) }
	for _, d := range f.Disks {
		r.Outcomes = append(r.Outcomes, BasinOutcome{Root: d.ID, Members: d.Members, Share: share(root[d.ID])})
	}
	slices.SortFunc(r.Outcomes, func(a, b BasinOutcome) int { return a.Root - b.Root })
	r.Cycle = share(class[newton.Cycle])
	if class[newton.Cycle] > 0 {
		for _, t := range f.Traps {
			r.Periods = append(r.Periods, t.Cycle)
		}
		slices.Sort(r.Periods)
		r.Periods = slices.Compact(r.Periods)
	}
	// A start past the evaluator's range is as undecided as one the cap cut short.
	r.Undecided = share(class[newton.Undecided] + class[newton.Pending])
	r.Precision, r.Critical = share(class[newton.Precision]), share(class[newton.Critical])
	for _, p := range f.Borders {
		if cmplx.Abs(p.At) > f.Radius {
			continue
		}
		r.Borders++
		if p.A == MarkCycle || p.B == MarkCycle {
			r.CycleBorders++
		}
		if p.Through {
			r.Bridged++
		}
	}
	return r
}

func (s *PlanarSolid) basinChecks(q PlanarSolidRequest) []CheckItem {
	b, p, r := q.Basins, q.Profile, s.BasinReport
	out := []CheckItem{
		floorCheck(q.Design, p),
		{ID: "relief", Label: "Relief height", Required: true, Status: pass(b.High >= p.ZDetail), Evidence: Exact,
			Value: b.High, Limit: p.ZDetail, Hint: "Raise it to at least the finest height step."},
	}
	wide, fine := b.Blur, "Widen the blur, or lower the grid step."
	if b.Reading == ReadBorders {
		wide, fine = b.Width, "Widen the ridge, or lower the grid step."
		out = append(out, CheckItem{ID: "ridge", Label: "Narrowest ridge", Required: true, Status: pass(b.Width >= p.XYDetail), Evidence: Exact,
			Value: b.Width, Limit: p.XYDetail, Detail: "a border alone, at half its height", Hint: "Widen the ridge."})
	} else {
		out = append(out, CheckItem{ID: "ridge", Label: "Narrowest ridge", Required: true, Status: pass(ridgeShare*b.Blur >= p.XYDetail), Evidence: Conservative,
			Value: ridgeShare * b.Blur, Limit: p.XYDetail, Detail: "a lone thread of slow starts, as wide as the blur leaves it at half its height", Hint: "Widen the blur."})
	}
	out = append(out, layerNote("layers-low", "Lower top in layers", s.Levels.Rest, p), layerNote("layers-high", "Upper top in layers", s.Top, p))
	out = append(out, meshChecks(s.Mesh, "")...)
	out = append(out, CheckItem{ID: "resolution", Label: "Grid fine enough", Required: true, Evidence: Exact,
		Status: pass(q.Grid <= wide/4*(1+1e-9)), Value: q.Grid, Limit: wide / 4, Hint: fine})
	starts := CheckItem{ID: "starts", Label: "Starts classified", Evidence: Sampled, Status: StatusPass, Value: float64(r.On),
		Detail: fmt.Sprintf("%s starts on the plaque, %.2g mm apart, each settles at a root", grouped(float64(r.On)), r.Spacing)}
	var left []string
	for _, c := range []struct {
		share float64
		what  string
	}{{r.Cycle, "on a cycle that is no root"}, {r.Undecided, fmt.Sprintf("undecided after %s steps", grouped(float64(r.Iterations)))},
		{r.Precision, "past float64's precision"}, {r.Critical, "where the derivative vanishes"}} {
		if c.share > 0 {
			left = append(left, fmt.Sprintf("%.2g%% %s", 100*c.share, c.what))
		}
	}
	if left != nil {
		what := left[0]
		if len(left) > 1 {
			what = listed(left)
		}
		starts.Status = StatusWarn
		starts.Detail = fmt.Sprintf("of %s starts on the plaque, %.2g mm apart, %s", grouped(float64(r.On)), r.Spacing, what)
	}
	out = append(out, starts)
	if s.ClimbReport != nil {
		out = append(out, s.cutChecks(p, r.Removed, r.Filled, r.Changed)...)
	}
	return append(out, envelopeCheck(q, s.Top))
}

// drafted says whether a request is for a drawing alone.
func (q *PlanarSolidRequest) drafted() bool {
	return q.Visits != nil && q.Visits.Draft || q.Basins != nil && q.Basins.Draft || q.Light != nil && q.Light.Draft
}
