package engine

// An implicit study's field read for its levels (#785): its value anywhere, the
// contours of any set of levels in any window, and the places where a level
// touches itself.
//
// Two things are asked of a print that a drawing does not need.
//
//   - Its topology must not depend on the grid. A level is traced again on finer
//     grids until two in a row agree on its loops, their nesting and their sides.
//   - A level through a saddle of F crosses itself at a point. A grid joins or
//     parts its branches there by where its cells fall, up to a cell away. So the
//     saddles are found from F's gradient, and each such level is rebuilt about
//     them: its branches run to the saddle itself and turn there, from one side of
//     a sector to the other.
//
// Docs: docs/mathematics.md, A field's levels in relief.

import (
	"fmt"
	"math"
	"slices"
	"sort"
)

const (
	// MaxFieldLevels is the most levels one trace takes: a family's 64 and the
	// study's own.
	MaxFieldLevels = 65
	// MaxLevelLoops is the most closed loops of one level whose nesting is worked out.
	MaxLevelLoops = 1024
	// The grids go up to this many cells along the window's longer side.
	maxLevelCells = 2049
	// Saddles listed, and cells searched for one.
	maxSaddles, maxSaddleCells = 1024, 8192
	// A level passes through a saddle when F there is within this of it, relative
	// to F nearby: F's own rounding.
	saddleRounding = 1e-12
	// F is flat where it changes by no more than this of itself from one node to the
	// next but one: a few of its last digits.
	flatRounding = 0x1p-49
	// Radii at which each branch is followed to its saddle.
	branchSteps = 8
	// Cells of the first grid traced past the window on every side, so that a saddle
	// on its very edge is found, with the branches about it, and how far past they are
	// looked for.
	apron, saddleApron = 6, 3
)

// LevelField is an implicit study's field at a fixed shape parameter.
type LevelField struct {
	v    Implicit
	a    float64
	f    func(x, y float64) float64
	disk *diskDomain
}

// NewLevelField reads the field of v at a.
func NewLevelField(v Implicit, a float64) (*LevelField, error) {
	if err := v.validate(); err != nil {
		return nil, err
	}
	v.Family = Levels{}
	small := v
	small.Cells = minCells
	s, err := newSheet(small, a)
	if err != nil {
		return nil, err
	}
	f := &LevelField{v: v, a: a, f: s.f, disk: s.domain}
	if v.Rectangle != nil {
		e := v.Rectangle.evaluator(a)
		f.f = func(x, y float64) float64 { u, _ := e.at(x, y, false); return u }
	}
	return f, nil
}

// At is F at a point, or NaN where it has no finite value or the point lies
// beyond a membrane's edge.
func (f *LevelField) At(x, y float64) float64 {
	if d := f.disk; d != nil && !d.within(Vec{x, y}) {
		return math.NaN()
	}
	if r := f.v.Rectangle; r != nil && !(x >= 0 && x <= r.Aspect && y >= 0 && y <= 1) {
		return math.NaN()
	}
	if v := f.f(x, y); finite(v) {
		return v
	}
	return math.NaN()
}

// Membrane is the radius of the disk about the origin that a disk mode fills, or
// the width of a rectangle one unit high from the origin, each 0 where the field
// has no edge of its own.
func (f *LevelField) Membrane() (radius, width float64) {
	if f.disk != nil {
		return f.disk.R, 0
	}
	if f.v.Rectangle != nil {
		return 0, f.v.Rectangle.Aspect
	}
	return 0, 0
}

// Window is where the study looks for its curve, and Cell the size of its cells.
func (f *LevelField) Window() (Window, float64) {
	w := f.v.Window
	if r := f.v.Rectangle; r != nil {
		w = Window{XMax: r.Aspect, YMax: 1}
	}
	return w, math.Max(w.XMax-w.XMin, w.YMax-w.YMin) / float64(f.v.Cells)
}

// LevelsRequest asks for levels in a window, from a grid of Cells cells along its
// longer side. A level is what lies Inside, nil for all of the window: a contour that
// leaves it is cut there. Chords stay within Tolerance.
type LevelsRequest struct {
	Levels    []float64
	Window    Window
	Cells     int
	Tolerance float64
	Inside    func(Vec) bool
}

// LevelTraces are the levels as traced, and F's saddles where they were looked for.
type LevelTraces struct {
	Levels  []LevelTrace
	Saddles []Saddle
}

// LevelTrace is one level.
//
//   - Contours are the closed ones that lie wholly inside, and the pieces of the rest,
//     each running one point past where it is cut. Topology is of these.
//   - Contacts index the saddles the level passes through.
//   - Jumps are where F changes sign across the level without reaching it.
//   - Ends are where a contour stops inside, beside points without a value or a
//     jump.
//   - Error is the farthest any chord's middle lies from the level, estimated.
//   - Cells is the grid it was read from, and Settled whether a coarser one read
//     the same.
type LevelTrace struct {
	LevelSet
	Topology *LevelTopology
	Contacts []int
	Jumps    []Vec
	Ends     []Vec
	Error    float64
	Cells    int
	Settled  bool
	// How many pieces are more than a few cells long: one that only grazes the edge
	// of what is asked for comes and goes with the grid.
	lines int
}

// Saddle is an isolated critical point where a level crosses itself: F there, and
// the branches that meet, four at an ordinary one.
type Saddle struct {
	Point Vec
	Value float64
	Arms  int
	// The circle its branches are read on, their directions, and whether F is
	// higher between each and the next.
	radius float64
	angles []float64
	higher []bool
	size   float64 // of F about it
}

// Trace follows levels, each on finer grids until it settles.
func (f *LevelField) Trace(q LevelsRequest) (*LevelTraces, error) {
	if len(q.Levels) == 0 || len(q.Levels) > MaxFieldLevels {
		return nil, fieldErr("levels", "choose 1–%d levels", MaxFieldLevels)
	}
	if w := q.Window; q.Inside == nil {
		q.Inside = func(p Vec) bool { return p.X >= w.XMin && p.X <= w.XMax && p.Y >= w.YMin && p.Y <= w.YMax }
	}
	out := &LevelTraces{Levels: make([]LevelTrace, len(q.Levels))}
	q.Cells = max(minCells, min(q.Cells, maxLevelCells))
	out.Saddles = f.saddles(q)
	q.Window, q.Cells = widened(q.Window, q.Cells, apron)
	left := make([]int, len(q.Levels))
	for k := range left {
		left[k] = k
	}
	for cells := q.Cells; ; {
		s, err := f.sheet(q, cells)
		if err != nil {
			return nil, err
		}
		var still []int
		for _, k := range left {
			got, err := f.trace(s, q, q.Levels[k], out.Saddles)
			if err != nil {
				return nil, err
			}
			was := &out.Levels[k]
			got.Cells, got.Settled = cells, was.Topology != nil && alike(was, got)
			*was = *got
			// A level beside a saddle turns within a cell, which only smaller cells
			// follow.
			if !got.Settled || q.Tolerance > 0 && got.Error > q.Tolerance {
				still = append(still, k)
			}
		}
		if left = still; len(left) == 0 || cells >= maxLevelCells {
			return out, nil
		}
		// An odd step puts what lay on grid points inside cells.
		cells = min(2*cells+1, maxLevelCells)
	}
}

// alike reports whether two traces read a level the same.
func alike(a, b *LevelTrace) bool {
	s, t := a.Topology, b.Topology
	return !s.Unclassified && !t.Unclassified && s.Class == t.Class && a.lines == b.lines &&
		len(a.Contacts) == len(b.Contacts) && (len(a.Jumps) == 0) == (len(b.Jumps) == 0) && len(a.Ends) == len(b.Ends)
}

// sheet samples F for a print, whose budgets are its own.
func (f *LevelField) sheet(q LevelsRequest, cells int) (*sheet, error) {
	v := f.v
	v.Window, v.Cells = q.Window, cells
	s, err := newSheet(v, f.a)
	if err != nil {
		return nil, err
	}
	s.maxCrossings, s.maxPoints = 1<<22, 1<<21
	if q.Tolerance > 0 {
		s.tolerance = q.Tolerance
	}
	return s, nil
}

// widened is a window with n more of its cells on every side, and the cells that then
// lie along its longer side.
func widened(w Window, cells, n int) (Window, int) {
	nx, ny := gridShape(w, cells)
	x, y := float64(n)*(w.XMax-w.XMin)/float64(nx), float64(n)*(w.YMax-w.YMin)/float64(ny)
	return Window{w.XMin - x, w.XMax + x, w.YMin - y, w.YMax + y}, max(nx, ny) + 2*n
}

func (f *LevelField) trace(s *sheet, q LevelsRequest, c float64, saddles []Saddle) (*LevelTrace, error) {
	s.selectRectangleLevel(c)
	set, ok := s.level(c)
	if !ok {
		return nil, fieldErr("levels", "the level %s would cross more than %d grid edges", formatLevel(c), s.maxCrossings)
	}
	out := &LevelTrace{}
	jumps := make([]int, 0, len(s.lastRejects))
	for e := range s.lastRejects {
		jumps = append(jumps, e)
	}
	sort.Ints(jumps)
	for _, e := range jumps {
		if p := s.lastRejects[e]; q.Inside(p) && (s.domain == nil || s.domain.inside(p)) {
			out.Jumps = append(out.Jumps, p)
		}
	}
	s.refine(&set)
	if s.truncated {
		return nil, fieldErr("levels", "the levels would take more than %d points", s.maxPoints)
	}
	if s.domain != nil {
		s.domain.clip(&set)
	}
	for k := range saddles {
		if math.Abs(saddles[k].Value-c) <= saddleRounding*math.Max(math.Abs(c), saddles[k].size) {
			out.Contacts = append(out.Contacts, k)
		}
	}
	set, whole := f.through(set, saddles, out.Contacts, q.Inside)
	set.Contours = cut(set.Contours, q.Inside)
	kept := set.Contours
	out.LevelSet = set
	width := math.Max(q.Window.XMax-q.Window.XMin, q.Window.YMax-q.Window.YMin)
	for _, l := range kept {
		if _, long := levelChords([]Contour{l}); !l.Closed && long > 4*width/float64(q.Cells) {
			out.lines++
		}
	}
	out.Topology = topologyUpTo(MaxLevelLoops, set, len(out.Jumps))
	if !whole {
		out.Topology.Unclassified = true
	}
	edge := func(p Vec) bool {
		w, e := s.w, 1e-9*s.scale
		return p.X-w.XMin < e || w.XMax-p.X < e || p.Y-w.YMin < e || w.YMax-p.Y < e || s.domain != nil && s.domain.R-p.Norm() < 2*math.Hypot(s.hx, s.hy)
	}
	for _, l := range kept {
		if l.Closed {
			continue
		}
		for _, p := range []Vec{l.Points[0], l.Points[len(l.Points)-1]} {
			if q.Inside(p) && !edge(p) {
				out.Ends = append(out.Ends, p)
			}
		}
	}
	out.Error = s.strays(set, saddles, out.Contacts)
	return out, nil
}

// cut keeps what of contours lies inside, a piece at a time.
func cut(contours []Contour, inside func(Vec) bool) []Contour {
	out := []Contour{}
	for _, l := range contours {
		n := len(l.Points)
		in := make([]bool, n)
		held, out0 := 0, -1
		for i, p := range l.Points {
			if in[i] = inside(p); in[i] {
				held++
			} else if out0 < 0 {
				out0 = i
			}
		}
		if held == n {
			out = append(out, l)
			continue
		}
		if held == 0 {
			continue
		}
		pts := l.Points
		if l.Closed {
			// From a point outside, around to it again.
			pts = append(append(slices.Clone(pts[out0:]), pts[:out0]...), pts[out0])
			in = append(append(slices.Clone(in[out0:]), in[:out0]...), false)
		}
		for i := 0; i < len(pts); i++ {
			if !in[i] {
				continue
			}
			from := max(0, i-1)
			for i < len(pts) && in[i] {
				i++
			}
			out = append(out, Contour{Points: slices.Clone(pts[from:min(len(pts), i+1)])})
		}
	}
	return out
}

// strays estimates how far chords lie from the level, from F and its gradient at
// their middles. Beside a contact, where the gradient vanishes, the branches were
// placed on the level themselves.
func (s *sheet) strays(set LevelSet, saddles []Saddle, at []int) float64 {
	far := 0.0
	for _, l := range set.Contours {
		n := len(l.Points)
		for i := range n {
			if i == n-1 && !l.Closed {
				break
			}
			p, r := l.Points[i], l.Points[(i+1)%n]
			mid, chord := p.Add(r).Mul(.5), r.Sub(p).Norm()
			if slices.ContainsFunc(at, func(k int) bool { return mid.Sub(saddles[k].Point).Norm() < saddles[k].radius }) {
				continue
			}
			v, d := s.valueGradient(mid)
			// No farther than half the chord, past which it is another branch.
			if off := math.Abs(v-set.Level) / d.Norm(); off > far && finite(off) {
				far = math.Max(far, math.Min(off, chord/2))
			}
		}
	}
	return far
}

// saddles finds F's isolated saddles in the window. A cell where both components
// of the gradient change sign, or vanish, may hold a critical point: Newton's
// method on the gradient finds it, and F around it on a circle says what it is.
// Only a crossing, where F − F(s) changes sign four times or more, is kept. Cells
// where F is flat to its own rounding qualify too, and could be all but a few: they
// wait until the rest have been searched.
func (f *LevelField) saddles(q LevelsRequest) []Saddle {
	w, n := widened(q.Window, q.Cells, saddleApron)
	nx, ny := gridShape(w, n)
	hx, hy := (w.XMax-w.XMin)/float64(nx), (w.YMax-w.YMin)/float64(ny)
	h := math.Min(hx, hy)
	row := nx + 1
	at := func(i, j int) Vec { return Vec{w.XMin + hx*float64(i), w.YMin + hy*float64(j)} }
	v := make([]float64, row*(ny+1))
	for k := range v {
		p := at(k%row, k/row)
		v[k] = f.At(p.X, p.Y)
	}
	// Central differences, from the nodes on either side.
	slope := func(i, j int) (Vec, bool) {
		if i == 0 || j == 0 || i == nx || j == ny {
			return Vec{}, false
		}
		k := j*row + i
		d := Vec{(v[k+1] - v[k-1]) / hx, (v[k+row] - v[k-row]) / hy}
		return d, d.Valid()
	}
	turns := func(a [4]float64) bool { return slices.Min(a[:]) <= 0 && slices.Max(a[:]) >= 0 }
	var cells, level [][2]int
	for j := 1; j < ny-1; j++ {
		for i := 1; i < nx-1; i++ {
			var gx, gy [4]float64
			ok, flat := true, true
			for q, c := range [4][2]int{{0, 0}, {1, 0}, {1, 1}, {0, 1}} {
				d, good := slope(i+c[0], j+c[1])
				gx[q], gy[q], ok = d.X, d.Y, ok && good
				most := flatRounding * math.Abs(v[(j+c[1])*row+i+c[0]])
				flat = flat && math.Abs(d.X)*hx <= most && math.Abs(d.Y)*hy <= most
			}
			if !ok || !turns(gx) || !turns(gy) {
				continue
			}
			if !flat {
				cells = append(cells, [2]int{i, j})
			} else if len(level) < maxSaddleCells {
				level = append(level, [2]int{i, j})
			}
		}
	}
	cells = append(cells, level...)
	var found []Saddle
	for _, c := range cells[:min(len(cells), maxSaddleCells)] {
		mid := at(c[0], c[1]).Add(Vec{hx / 2, hy / 2})
		s, ok := f.critical(mid, h)
		if !ok || s.Sub(mid).Norm() > 3*h || slices.ContainsFunc(found, func(o Saddle) bool { return o.Point.Sub(s).Norm() < h/4 }) {
			continue
		}
		if x, ok := f.crossing(s, 2.5*h); ok && len(found) < maxSaddles {
			found = append(found, x)
		}
	}
	// Each circle keeps clear of the other saddles.
	for i := range found {
		near := math.Inf(1)
		for j := range found {
			if i != j {
				near = math.Min(near, found[i].Point.Sub(found[j].Point).Norm())
			}
		}
		if found[i].radius > 0.45*near {
			if x, ok := f.crossing(found[i].Point, 0.45*near); ok {
				found[i] = x
			}
		}
	}
	return found
}

// critical follows Newton's method on F's gradient from p, in cells of size h.
func (f *LevelField) critical(p Vec, h float64) (Vec, bool) {
	e := 1e-3 * h
	slope := func(p Vec) Vec {
		d := func(u Vec) float64 {
			at := func(k float64) float64 { q := p.Add(u.Mul(k * e)); return f.At(q.X, q.Y) }
			return (at(-2) - 8*at(-1) + 8*at(1) - at(2)) / (12 * e)
		}
		return Vec{d(Vec{1, 0}), d(Vec{0, 1})}
	}
	start, b := p, 1e-2*h
	last := 0.0
	for range 80 {
		g := slope(p)
		xp, xm, yp, ym := slope(p.Add(Vec{b, 0})), slope(p.Sub(Vec{b, 0})), slope(p.Add(Vec{0, b})), slope(p.Sub(Vec{0, b}))
		xx, yy := (xp.X-xm.X)/(2*b), (yp.Y-ym.Y)/(2*b)
		xy := ((yp.X-ym.X)/(2*b) + (xp.Y-xm.Y)/(2*b)) / 2
		det := xx*yy - xy*xy
		step := Vec{(yy*g.X - xy*g.Y) / det, (xx*g.Y - xy*g.X) / det}
		if !step.Valid() {
			// The second derivatives vanish, or F has no value beside it.
			return p, g.Valid()
		}
		// Where F's first terms vanish too, as at a monkey saddle, each step falls
		// short in the same proportion: the rest of the way is taken at once.
		n := step.Norm()
		if ratio := n / last; last > 0 && ratio > 0.4 && ratio < 0.99 {
			step, n = step.Mul(1/(1-ratio)), 0
		}
		last = n
		if n := step.Norm(); n > h {
			step = step.Mul(h / n)
		}
		p = p.Sub(step)
		if p.Sub(start).Norm() > 4*h {
			return p, false
		}
		if step.Norm() <= 1e-10*h {
			break
		}
	}
	return p, true
}

// crossing reads the branches of F = F(p) that meet at p on the largest circle, up
// to r, inside which their number never changes.
func (f *LevelField) crossing(p Vec, r float64) (Saddle, bool) {
	const n = 720
	c := f.At(p.X, p.Y)
	if math.IsNaN(c) {
		return Saddle{}, false
	}
	at := func(r, t float64) float64 {
		s, u := math.Sincos(t)
		return f.At(p.X+r*u, p.Y+r*s) - c
	}
	// The directions F − F(p) changes sign in, on one circle, and the sides.
	read := func(r float64) (angles []float64, higher []bool, size float64, ok bool) {
		v := make([]float64, n)
		for k := range v {
			v[k] = at(r, 2*math.Pi*(float64(k)+.37)/n)
			if math.IsNaN(v[k]) {
				return nil, nil, 0, false
			}
			size = math.Max(size, math.Abs(v[k]))
		}
		for k := range v {
			if (v[k] >= 0) == (v[(k+1)%n] >= 0) {
				continue
			}
			lo, hi := 2*math.Pi*(float64(k)+.37)/n, 2*math.Pi*(float64(k)+1.37)/n
			angles = append(angles, f.branch(at, r, lo, hi))
			higher = append(higher, v[(k+1)%n] >= 0)
		}
		return angles, higher, size, true
	}
	for range 5 {
		angles, higher, size, ok := read(r)
		for k := 2; ok && k <= 8 && len(angles) >= 4; k *= 2 {
			var inner []float64
			inner, _, _, ok = read(r / float64(k))
			ok = ok && len(inner) == len(angles)
		}
		if ok && len(angles) >= 4 {
			return Saddle{Point: p, Value: c, Arms: len(angles), radius: r, angles: angles, higher: higher, size: size + math.Abs(c)}, true
		}
		r /= 2
	}
	return Saddle{}, false
}

// branch bisects the circle of radius r between two directions on opposite sides.
func (f *LevelField) branch(at func(r, t float64) float64, r, lo, hi float64) float64 {
	from := at(r, lo) >= 0
	for range 52 {
		if mid := (lo + hi) / 2; (at(r, mid) >= 0) == from {
			lo = mid
		} else {
			hi = mid
		}
	}
	return (lo + hi) / 2
}

// arm is branch j of a saddle from its circle in to the saddle, both included.
func (f *LevelField) arm(s Saddle, j int) []Vec {
	at := func(r, t float64) float64 {
		y, x := math.Sincos(t)
		return f.At(s.Point.X+r*x, s.Point.Y+r*y) - s.Value
	}
	n := len(s.angles)
	// The branch keeps between the middles of the sectors beside it.
	before, after := s.angles[(j+n-1)%n], s.angles[(j+1)%n]
	if before > s.angles[j] {
		before -= 2 * math.Pi
	}
	if after < s.angles[j] {
		after += 2 * math.Pi
	}
	lo, hi := (before+s.angles[j])/2, (after+s.angles[j])/2
	t := s.angles[j]
	out := []Vec{}
	for m := branchSteps; m > 0; m-- {
		r := s.radius * float64(m) / branchSteps
		if m < branchSteps && (at(r, lo) >= 0) != (at(r, hi) >= 0) {
			t = f.branch(at, r, lo, hi)
		}
		y, x := math.Sincos(t)
		out = append(out, Vec{s.Point.X + r*x, s.Point.Y + r*y})
	}
	return append(out, s.Point)
}

// through rebuilds a level about the saddles it passes through. What the grid drew
// inside each one's circle is cut away, and the ends left on the circle are joined
// along the branches through the saddle, each turning there around one sector. Of
// the two ways to turn, about the lower sectors or the higher, the level takes the
// one that makes more loops inside: two lobes that touch, rather than one line
// crossing itself. It reports false where the ends do not match the branches.
func (f *LevelField) through(set LevelSet, saddles []Saddle, at []int, inside func(Vec) bool) (LevelSet, bool) {
	if len(at) == 0 {
		return set, true
	}
	type place struct{ saddle, arm int } // −1 at a contour's own end
	type piece struct {
		points     []Vec
		from, into place
	}
	free := place{-1, -1}
	within := func(p Vec) int {
		for _, k := range at {
			if p.Sub(saddles[k].Point).Norm() < saddles[k].radius {
				return k
			}
		}
		return -1
	}
	nearest := func(k int, p Vec) place {
		d := p.Sub(saddles[k].Point)
		t, best, arm := math.Atan2(d.Y, d.X), math.Inf(1), 0
		for j, a := range saddles[k].angles {
			if off := math.Abs(math.Remainder(t-a, 2*math.Pi)); off < best {
				best, arm = off, j
			}
		}
		return place{k, arm}
	}
	var pieces []piece
	loops := []Contour{} // untouched
	for _, l := range set.Contours {
		// Points between, so that no chord steps over a circle. They only say where
		// it is: they lie off the level, and none is kept.
		var pts []Vec
		var added []bool
		n := len(l.Points)
		for i := range n {
			pts, added = append(pts, l.Points[i]), append(added, false)
			if i == n-1 && !l.Closed {
				break
			}
			a, b := l.Points[i], l.Points[(i+1)%n]
			for _, k := range at {
				s := saddles[k]
				if d := b.Sub(a).Norm(); d > s.radius/4 && a.Sub(s.Point).Norm() < s.radius+d {
					for m, parts := 1, int(math.Ceil(4*d/s.radius)); m < parts; m++ {
						pts, added = append(pts, a.Add(b.Sub(a).Mul(float64(m)/float64(parts)))), append(added, true)
					}
					break
				}
			}
		}
		in := make([]int, len(pts))
		met, start := false, -1
		for i, p := range pts {
			if in[i] = within(p); in[i] >= 0 {
				met = true
			} else if i > 0 && in[i-1] >= 0 && start < 0 {
				start = i
			}
		}
		if !met {
			loops = append(loops, l)
			continue
		}
		if l.Closed {
			// From where it first leaves a circle.
			if start < 0 {
				if in[0] >= 0 {
					continue // all of it lies inside
				}
				start = 0
			}
			pts, in = append(slices.Clone(pts[start:]), pts[:start]...), append(slices.Clone(in[start:]), in[:start]...)
			added = append(slices.Clone(added[start:]), added[:start]...)
		}
		var now *piece
		for i, p := range pts {
			if in[i] >= 0 {
				if now != nil {
					now.into = nearest(in[i], pts[i-1])
					pieces, now = append(pieces, *now), nil
				}
				continue
			}
			if now == nil {
				now = &piece{from: free, into: free}
				if i > 0 {
					now.from = nearest(in[i-1], p)
				} else if l.Closed {
					now.from = nearest(in[len(in)-1], p)
				}
			}
			if !added[i] {
				now.points = append(now.points, p)
			}
		}
		if now != nil {
			pieces = append(pieces, *now)
		}
	}
	// Every branch must meet one end, and lines come in and go out by turns.
	starts, ends := map[place]int{}, map[place]bool{}
	matched := 0
	for i, p := range pieces {
		if p.from != free {
			if _, twice := starts[p.from]; twice || ends[p.from] {
				return set, false
			}
			starts[p.from] = i
			matched++
		}
		if p.into != free {
			if _, twice := starts[p.into]; twice || ends[p.into] {
				return set, false
			}
			ends[p.into] = true
			matched++
		}
	}
	arms := 0
	for _, k := range at {
		arms += saddles[k].Arms
	}
	if matched != arms {
		return set, false
	}
	join := func(higher bool) (out []Contour, closed int, ok bool) {
		out = slices.Clone(loops)
		used := make([]bool, len(pieces))
		// The branch across the sector on the chosen side.
		turn := func(p place) place {
			s := saddles[p.saddle]
			if s.higher[p.arm] == higher {
				return place{p.saddle, (p.arm + 1) % s.Arms}
			}
			return place{p.saddle, (p.arm + s.Arms - 1) % s.Arms}
		}
		follow := func(i int) bool {
			first := i
			var pts []Vec
			for {
				used[i] = true
				pts = append(pts, pieces[i].points...)
				p := pieces[i].into
				if p == free {
					out = append(out, Contour{Points: pts})
					return true
				}
				q := turn(p)
				in, away := f.arm(saddles[p.saddle], p.arm), f.arm(saddles[q.saddle], q.arm)
				slices.Reverse(away)
				pts = append(append(pts, in...), away[1:]...)
				next, ok := starts[q]
				if !ok {
					return false
				}
				if next == first {
					out = append(out, Contour{Points: pts, Closed: true})
					return true
				}
				if used[next] {
					return false
				}
				i = next
			}
		}
		for i, p := range pieces {
			if p.from == free && !follow(i) {
				return nil, 0, false
			}
		}
		for i := range pieces {
			if !used[i] && !follow(i) {
				return nil, 0, false
			}
		}
		for _, l := range cut(out, inside) {
			if l.Closed {
				closed++
			}
		}
		return out, closed, true
	}
	low, n, ok := join(false)
	high, m, also := join(true)
	if !ok && !also {
		return set, false
	}
	if also && (!ok || m > n) {
		low = high
	}
	return LevelSet{Level: set.Level, Contours: low}, true
}

// Narrowest is the angle of the narrowest sector between two neighboring branches,
// in radians.
func (s Saddle) Narrowest() float64 {
	least := 2 * math.Pi
	for j, a := range s.angles {
		least = math.Min(least, math.Mod(s.angles[(j+1)%len(s.angles)]-a+4*math.Pi, 2*math.Pi))
	}
	return least
}

func (s Saddle) String() string {
	return fmt.Sprintf("%d branches at (%g, %g), where F = %g", s.Arms, s.Point.X, s.Point.Y, s.Value)
}
