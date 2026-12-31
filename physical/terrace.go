package physical

// Filled terraces (#747): a field-contour relief whose bands between
// levels rise as flat terraces rather than its lines. Levels are ranked in
// the stepped relief's rise order (levelSteps); a point's band is how many
// of them it lies past, so the field's own value decides it, in every
// island of the view alike. Band 0 is the floor; band b ≥ 1 is the stepped
// plan's tier b − 1, at the top of the level of rank b − 1. The solid is
// steppedSolid over a plan grid whose nodes take their tiers from their
// bands; a crossing between two bands lies where the sampled field itself
// crosses, and the plaque's edge closes every band it cuts. Docs:
// docs/mathematics.md, Stepped contour reliefs.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"sort"
	"strconv"
)

// TerraceReport says whether a contour relief's levels can fill as
// terraces where its disk lies, and if not, why.
type TerraceReport struct {
	Available bool   `json:"available"`
	Reason    string `json:"reason,omitempty"`
}

// terraceSource is a contour's levels, in the rise order, and, when the
// relief fills as terraces, its sampled field.
type terraceSource struct {
	contour *ContourReport
	samples *FieldSamples
	// sign is +1 where the rise order is ascending field values, −1 where
	// it is descending; levels are the levels times sign, ascending.
	sign   float64
	levels []float64
	fill   bool
	report TerraceReport
	// fills holds the band of each sample without a value: the band of
	// the samples with values around its region (bands = 255 unknown).
	fills []uint8
}

func newTerraceSource(c *ContourReport, f *FieldSamples, away, fill bool) *terraceSource {
	ts := &terraceSource{contour: c, sign: 1, fill: fill}
	if (c.Field == FieldSmooth) == away {
		ts.sign = -1
	}
	for _, l := range c.Levels {
		ts.levels = append(ts.levels, ts.sign*l.Level)
	}
	sort.Float64s(ts.levels)
	if fill {
		ts.samples = f
	}
	return ts
}

func (ts *terraceSource) name(l LevelContour) string {
	return fmt.Sprintf("Level %s = %s", fieldSymbol(ts.contour.Field), strconv.FormatFloat(l.Level, 'g', -1, 64))
}

// check decides whether the levels bound regions in the disk about c0 of
// radius r, in plane units, the region the plaque draws:
//
//   - every crossing is resolved, so a region without values meets one
//     band only;
//   - no piece ends inside the disk, so each closes along the disk's edge,
//     on the side its field rises;
//   - where the disk reaches past the view's samples, no level leaves the
//     view, so the band at the view's edge continues past it.
func (ts *terraceSource) check(c0 complex128, r float64) (rep TerraceReport) {
	c := ts.contour
	rep = TerraceReport{Available: true}
	refuse := func(reason string) { rep = TerraceReport{Reason: reason} }
	if c.View.Width < 2 || c.View.Height < 2 {
		refuse("The view needs two samples or more each way for terraces.")
		return
	}
	for _, l := range c.Levels {
		if l.Unresolved > 0 {
			refuse(ts.name(l) + " meets samples without a value: raise the iterations, or choose a level farther from the set.")
			return
		}
	}
	inside := func(p [2]float64) bool { return cmplx.Abs(complex(p[0], p[1])-c0) < r }
	for _, l := range c.Levels {
		for _, p := range l.Pieces {
			if !p.Closed && (inside(p.Points[0]) || inside(p.Points[len(p.Points)-1])) {
				refuse(ts.name(l) + " leaves the view inside the plaque: choose a disk inside the view.")
				return
			}
		}
	}
	x0, y0 := c.View.Point(0, c.View.Height-1)
	x1, y1 := c.View.Point(c.View.Width-1, 0)
	if real(c0)-r < x0 || real(c0)+r > x1 || imag(c0)-r < y0 || imag(c0)+r > y1 {
		for _, l := range c.Levels {
			if l.EdgeEnds > 0 {
				refuse("The plaque reaches past the view, which " + lowerFirst(ts.name(l)) + " leaves: choose a disk inside the view.")
				return
			}
		}
	}
	return
}

// viewDisk is the disk an automatic terraced plaque falls back on when
// the lines' own disk does not qualify: the largest about the view's
// center inside its samples, half a sample short of their edge, so that
// every piece leaving the view is cut by it and closes along its edge.
func (ts *terraceSource) viewDisk() PlanarDisk {
	v := ts.contour.View
	return PlanarDisk{X: v.Center.X, Y: v.Center.Y, Radius: (float64(min(v.Width, v.Height))/2 - 1) * v.Spacing()}
}

func lowerFirst(s string) string { return "l" + s[1:] }

// bandOf is how many levels a field value lies past.
func (ts *terraceSource) bandOf(v float64) int {
	return sort.Search(len(ts.levels), func(i int) bool { return ts.levels[i] > ts.sign*v })
}

// fillBands gives every sample without a value the band of the samples
// with values around its region. With every crossing resolved they agree:
// a level that crossed between two of them would meet a sample without a
// value. Each region is flooded a row's run at a time.
func (ts *terraceSource) fillBands() {
	f := ts.samples
	W, H := f.View.Width, f.View.Height
	ts.fills = make([]uint8, W*H)
	for k := range ts.fills {
		ts.fills[k] = 255
	}
	nan := func(i, j int) bool { return math.IsNaN(f.Values[j*W+i]) }
	type seed struct{ i, j int }
	var stack []seed
	flood := func(i, j int, b uint8) {
		stack = append(stack[:0], seed{i, j})
		for len(stack) > 0 {
			s := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			row := s.j * W
			if !nan(s.i, s.j) || ts.fills[row+s.i] != 255 {
				continue
			}
			a, z := s.i, s.i
			for a > 0 && nan(a-1, s.j) && ts.fills[row+a-1] == 255 {
				a--
			}
			for z < W-1 && nan(z+1, s.j) && ts.fills[row+z+1] == 255 {
				z++
			}
			for i := a; i <= z; i++ {
				ts.fills[row+i] = b
			}
			for _, j := range []int{s.j - 1, s.j + 1} {
				if j < 0 || j >= H {
					continue
				}
				run := false
				for i := a; i <= z; i++ {
					open := nan(i, j) && ts.fills[j*W+i] == 255
					if open && !run {
						stack = append(stack, seed{i, j})
					}
					run = open
				}
			}
		}
	}
	for j := range H {
		for i := range W {
			v := f.Values[j*W+i]
			if math.IsNaN(v) {
				continue
			}
			b := uint8(ts.bandOf(v))
			for _, n := range [4][2]int{{i - 1, j}, {i + 1, j}, {i, j - 1}, {i, j + 1}} {
				if n[0] >= 0 && n[0] < W && n[1] >= 0 && n[1] < H && nan(n[0], n[1]) && ts.fills[n[1]*W+n[0]] == 255 {
					flood(n[0], n[1], b)
				}
			}
		}
	}
}

// bandAt is the band at a plane point: by the bilinear interpolant of its
// sample cell's corners where all four carry a value, which the contour's
// saddle decider also follows, or else the band of the cell's corners. A
// point past the view's samples takes the band of the nearest sample at
// its edge, which check admits only where no level leaves the view.
func (ts *terraceSource) bandAt(z complex128) (int, bool) {
	f := ts.samples
	v := f.View
	W, H := v.Width, v.Height
	d := v.Spacing()
	u := (real(z)-v.Center.X)/d + float64(W-1)/2
	w := (v.Center.Y-imag(z))/d + float64(H-1)/2
	u = math.Min(math.Max(u, 0), float64(W-1))
	w = math.Min(math.Max(w, 0), float64(H-1))
	i := min(int(u), W-2)
	j := min(int(w), H-2)
	fx, fy := u-float64(i), w-float64(j)
	ks := [4]int{j*W + i, j*W + i + 1, (j+1)*W + i, (j+1)*W + i + 1}
	a := [4]float64{f.Values[ks[0]], f.Values[ks[1]], f.Values[ks[2]], f.Values[ks[3]]}
	known := 0
	for _, x := range a {
		if !math.IsNaN(x) {
			known++
		}
	}
	if known == 4 {
		s := (a[0]*(1-fx)+a[1]*fx)*(1-fy) + (a[2]*(1-fx)+a[3]*fx)*fy
		return ts.bandOf(s), true
	}
	band := -1
	for q, x := range a {
		b := -1
		if math.IsNaN(x) {
			if fb := ts.fills[ks[q]]; fb != 255 {
				b = int(fb)
			}
		} else {
			b = ts.bandOf(x)
		}
		if b < 0 || band >= 0 && b != band {
			return 0, false
		}
		band = b
	}
	return band, true
}

// errBand is a band that the sampled field cannot settle: check refuses
// every view where one could arise.
var errBand = errors.New("a terrace's band is not settled by the sampled field")

// grid is the plan's field and each node's tier for a terraced relief:
// the plan p's frame and clip, as Sample makes them without strokes, with
// each node inside the clip taking the band at its point (c0 + x/scale in
// the plane). Nodes of band 1 or more lie in the plan at tier band − 1.
func (ts *terraceSource) grid(p Plan, h, cap float64, lim Limits, c0 complex128, scale float64) (*Grid, []int16, error) {
	p.Strokes = nil
	g, err := Sample(p, h, cap, lim)
	if err != nil {
		return nil, nil, err
	}
	ts.fillBands()
	return bandGrid(g, p, h, func(x complex128) (int, bool) { return ts.bandAt(c0 + x/complex(scale, 0)) })
}

// bandGrid makes a plan's empty field g the terraces of the bands bandAt gives,
// 0 for the floor, at each point of the plaque inside the clip, or says it cannot.
func bandGrid(g *Grid, p Plan, h float64, bandAt func(x complex128) (int, bool)) (*Grid, []int16, error) {
	n := g.NX * g.NY
	tier := make([]int16, n)
	for k := range n {
		x := g.At(k%g.NX, k/g.NX)
		r := cmplx.Abs(x)
		if r >= p.Clip {
			continue
		}
		b, ok := bandAt(x)
		if !ok {
			return nil, nil, errBand
		}
		if b == 0 {
			continue
		}
		v := r - p.Clip
		if math.Abs(v) < snap*h {
			v = -snap * h
		}
		g.F[k] = v
		tier[k] = int16(b - 1)
	}
	// A node's band: its tier's, inside the plan and the clip; 0 outside
	// the plan.
	band := func(k int) (int, bool) {
		if cmplx.Abs(g.At(k%g.NX, k/g.NX)) >= p.Clip {
			return 0, false
		}
		if g.F[k] < 0 {
			return int(tier[k]) + 1, true
		}
		return 0, true
	}
	var failed bool
	// reach is where the band first reaches the target along the edge from k to l, whose
	// ends lie either side of it: found by bisection on the sampled field, within the clip
	// by convexity.
	reach := func(k, l, target int, falls bool) float64 {
		a, b := g.At(k%g.NX, k/g.NX), g.At(l%g.NX, l/g.NX)
		// past reports whether the point t along the edge has reached
		// the target band; it holds at the higher band's end.
		past := func(t float64) bool {
			bt, ok := bandAt(a + complex(t, 0)*(b-a))
			if !ok {
				failed = true
			}
			return bt >= target
		}
		t0, t1 := 0.0, 1.0
		if falls {
			t0, t1 = 1, 0
		}
		for range 48 {
			mid := (t0 + t1) / 2
			if past(mid) {
				t1 = mid
			} else {
				t0 = mid
			}
		}
		return math.Min(math.Max((t0+t1)/2, snap), 1-snap)
	}
	g.terrace = &terraceEdges{
		// Between two bands inside the clip, the one crossing lies where the
		// band first reaches their middle.
		cross: func(k, l int) (float64, bool) {
			bk, ok := band(k)
			if !ok {
				return 0, false
			}
			bl, ok := band(l)
			if !ok || bk == bl {
				return 0, false
			}
			lo, hi := min(bk, bl), max(bk, bl)
			return reach(k, l, lo+(hi-lo+1)/2, bk > bl), true
		},
		reach: func(k, l, target int) (float64, bool) {
			bk, ok := band(k)
			if !ok {
				return 0, false
			}
			if _, ok := band(l); !ok {
				return 0, false
			}
			return reach(k, l, target, bk >= target), true
		},
		// A saddle cell's center decides whether its inside corners join.
		inside: func(x complex128, t int16) bool {
			r := cmplx.Abs(x)
			if r < p.Clip {
				b, ok := bandAt(x)
				if !ok {
					failed = true
				}
				return b >= int(t)+1
			}
			return t == 0 && p.Frame > 0 && math.Abs(r-(p.Clip+p.Frame/2)) < p.Frame/2 && r < p.Outer
		},
		failed: &failed,
	}
	return g, tier, nil
}

// terraceEdges are a terraced plan's own crossings: cross places the
// vertex on the edge from node k to node l (t from k) where the bands
// differ inside the clip, or declines; inside decides a saddle cell by
// whether its center lies in the region of tier t or above.
//
// Reach is where the edge from node k to node l, whose ends lie either side of it, first
// reaches a band. Own, when it is set, places tier t's crossing of the edge from node k to node l by
// itself, where cross gives one place to all the tiers an edge passes: walls closer than a
// grid step then keep apart, each on its own level (ownSegments).
type terraceEdges struct {
	cross  func(k, l int) (float64, bool)
	own    func(k, l int, t int16) float64
	reach  func(k, l, band int) (float64, bool)
	inside func(x complex128, t int16) bool
	failed *bool
}
