package physical

import (
	"math"
	"math/cmplx"
	"slices"
)

// risenWay is the way from the smooth climb to landings whose steps have a
// profile, for the view (climbField.between): the smooth faces cut along the
// faces of the built surface, each corner with its height on both.
type risenWay struct {
	c    *climbField
	put  func(p [3]float64, to float64)
	cell map[[2]int][]int32
}

// landing is the label of the landing at a height.
func (c *climbField) landing(top float64) int32 {
	return c.tread[slices.Index(c.levels.tops, top)]
}

const risenCell = 2.0 // millimeters to a cell of the built triangles

func newRisenWay(c *climbField, put func(p [3]float64, to float64)) *risenWay {
	w := &risenWay{c: c, put: put, cell: map[[2]int][]int32{}}
	for i, t := range c.built.tris {
		a, b, d := c.built.pts[t.p[0]], c.built.pts[t.p[1]], c.built.pts[t.p[2]]
		w.cells([]complex128{a, b, d}, func(k [2]int) { w.cell[k] = append(w.cell[k], int32(i)) })
	}
	return w
}

func (w *risenWay) cells(poly []complex128, visit func([2]int)) {
	b := box{poly[0], poly[0]}
	for _, x := range poly {
		b.lo = complex(math.Min(real(b.lo), real(x)), math.Min(imag(b.lo), imag(x)))
		b.hi = complex(math.Max(real(b.hi), real(x)), math.Max(imag(b.hi), imag(x)))
	}
	at := func(v float64) int { return int(math.Floor(v / risenCell)) }
	for j := at(imag(b.lo)); j <= at(imag(b.hi)); j++ {
		for i := at(real(b.lo)); i <= at(real(b.hi)); i++ {
			visit([2]int{i, j})
		}
	}
}

// face cuts one of the smooth climb's faces, on the landing labeled l, where
// the built surface turns. Corners below low, on the floor or the bed, stay.
func (w *risenWay) face(poly [][3]float64, l int32, low float64) {
	plan := make([]complex128, len(poly))
	for i, p := range poly {
		plan[i] = complex(p[0], p[1])
	}
	area := 0.0
	for i := 2; i < len(plan); i++ {
		area += cross(plan[i-1]-plan[0], plan[i]-plan[0])
	}
	fan := func(ps [][3]float64, to []float64) {
		for i := 2; i < len(ps); i++ {
			for _, k := range [3]int{0, i - 1, i} {
				w.put(ps[k], to[k])
			}
		}
	}
	if math.Abs(area) < 1e-9 {
		w.wall(poly, plan, l, low, fan)
		return
	}
	// The frame's landing has its own label, and triangles, beside the lines'.
	top := w.c.planes[l].z0
	seen := map[int32]bool{}
	var over []int32
	level := true
	w.cells(plan, func(k [2]int) {
		for _, i := range w.cell[k] {
			if t := &w.c.built.tris[i]; !seen[i] && w.c.planes[t.l].z0 == top {
				seen[i] = true
				over = append(over, i)
				level = level && t.z == [3]float64{top, top, top}
			}
		}
	})
	if level {
		to := make([]float64, len(poly))
		for i := range to {
			to[i] = top
		}
		fan(poly, to)
		return
	}
	// A plane's height over a point of the plan.
	height := func(a, b, c complex128, za, zb, zc float64, x complex128) float64 {
		n := cross(b-a, c-a)
		u, v := cross(x-a, c-a)/n, cross(b-a, x-a)/n
		return za + u*(zb-za) + v*(zc-za)
	}
	// Its first three corners not on one line give the smooth face's plane.
	k := 2
	for k < len(plan)-1 && math.Abs(cross(plan[k-1]-plan[0], plan[k]-plan[0])) < 1e-9 {
		k++
	}
	for _, i := range over {
		t := w.c.built.tris[i]
		a, b, d := w.c.built.pts[t.p[0]], w.c.built.pts[t.p[1]], w.c.built.pts[t.p[2]]
		part := plan
		for _, s := range [3][2]complex128{{a, b}, {b, d}, {d, a}} {
			if part = leftOf(part, s[0], s[1]); len(part) < 3 {
				break
			}
		}
		if len(part) < 3 {
			continue
		}
		ps, to := make([][3]float64, len(part)), make([]float64, len(part))
		for q, x := range part {
			ps[q] = [3]float64{real(x), imag(x), height(plan[0], plan[k-1], plan[k], poly[0][2], poly[k-1][2], poly[k][2], x)}
			to[q] = height(a, b, d, t.z[0], t.z[1], t.z[2], x)
		}
		fan(ps, to)
	}
}

// leftOf keeps the part of a convex polygon on the left of the line from a
// to b.
func leftOf(poly []complex128, a, b complex128) []complex128 {
	var out []complex128
	d := b - a
	for i, p := range poly {
		q := poly[(i+1)%len(poly)]
		u, v := cross(d, p-a), cross(d, q-a)
		if u >= 0 {
			out = append(out, p)
		}
		if u > 0 && v < 0 || u < 0 && v > 0 {
			out = append(out, p+complex(u/(u-v), 0)*(q-p))
		}
	}
	return out
}

// upright is a stretch of a wall's foot between two places the built surface
// turns on either side of it: from x0 to x1, the landings that stand on its
// higher side and its lower, 0 the floor.
type upright struct {
	x0, x1    complex128
	high, low int32
}

// along cuts the foot of an upright face from p to q into its stretches. Any
// two faces over one line are cut at the same places of it.
func (w *risenWay) along(p, q complex128) []upright {
	r := w.c.risers
	d := q - p
	long := cmplx.Abs(d)
	if long < 1e-9 {
		return nil
	}
	out := complex(-imag(d), real(d)) / complex(long, 0)
	type place struct {
		t              float64
		a, b           int32
		faceA, faceB   int32
		heightA, highB float64
	}
	at := func(t float64) (k place) {
		x := p + complex(t, 0)*d
		k.t, k.faceA, k.faceB = t, riserLevel, riserLevel
		// Beside it, or, over a round end, whose chord this is, past its rise.
		for _, off := range [3]complex128{2e-3, 0.01, 0.04} {
			if k.a, k.b = r.landingAt(x+off*out), r.landingAt(x-off*out); k.a != k.b {
				break
			}
		}
		if k.a == k.b {
			// In a sharp corner of the plan, which the two climbs' outlines cut
			// a little apart, the outer wall alone.
			off := complex(w.c.risers.g.H/2, 0)
			if a, b := r.landingAt(x+off*out), r.landingAt(x-off*out); (a == 0) != (b == 0) {
				k.a, k.b = a, b
			}
		}
		if k.a != 0 {
			k.heightA, k.faceA, _ = r.over(k.a, x)
		}
		if k.b != 0 {
			k.highB, k.faceB, _ = r.over(k.b, x)
		}
		return
	}
	alike := func(j, k place) bool {
		return j.a == k.a && j.b == k.b && j.faceA == k.faceA && j.faceB == k.faceB
	}
	// Every quarter millimeter of the line it runs on, wherever the face starts.
	axis := func(x complex128) float64 { return real(x) }
	if math.Abs(imag(d)) > math.Abs(real(d)) {
		axis = func(x complex128) float64 { return imag(x) }
	}
	const step = 0.25
	from, to := axis(p), axis(q)
	ts := []float64{0, 1}
	for k := math.Ceil(min(from, to) / step); k*step < max(from, to); k++ {
		if t := (k*step - from) / (to - from); t > 1e-6 && t < 1-1e-6 {
			ts = append(ts, t)
		}
	}
	slices.Sort(ts)
	var marks []float64
	last := at(1e-9)
	for i := 1; i < len(ts); i++ {
		next := at(math.Min(ts[i], 1-1e-9))
		for !alike(last, next) && (next.t-last.t)*long > riserAlong {
			lo, hi := last, next
			for range climbHalvings {
				if mid := at((lo.t + hi.t) / 2); alike(mid, last) {
					lo = mid
				} else {
					hi = mid
				}
			}
			marks, last = append(marks, hi.t), hi
		}
		if last = next; i < len(ts)-1 && (next.faceA != riserLevel || next.faceB != riserLevel) {
			marks = append(marks, ts[i])
		}
	}
	marks = append(marks, 1)
	var all []upright
	was := 0.0
	for _, t := range marks {
		if (t-was)*long < 1e-9 {
			continue
		}
		mid := at((was + t) / 2)
		s := upright{x0: p + complex(was, 0)*d, x1: p + complex(t, 0)*d, high: mid.a, low: mid.b}
		if mid.b != 0 && (mid.a == 0 || mid.highB > mid.heightA) {
			s.high, s.low = s.low, s.high
		}
		all = append(all, s)
		was = t
	}
	return all
}

// on is where a place x of the wall that stood on landing l of the smooth
// climb goes: to the surface beside it where that landing is one of its two
// sides', or past them, and to its own height between.
func (w *risenWay) on(s upright, l int32, x complex128) float64 {
	c := w.c
	top := c.planes[l].z0
	low, lowest := 0.0, math.Inf(-1)
	if s.low != 0 {
		low, lowest = c.risers.height(s.low, x), c.planes[s.low].z0
	}
	if s.low != 0 && top <= lowest {
		return low
	}
	if s.high == 0 {
		return top
	}
	high := c.risers.height(s.high, x)
	if top >= c.planes[s.high].z0 {
		return high
	}
	return math.Max(low, math.Min(high, top))
}

// wall cuts an upright face where the built surface beside it turns.
func (w *risenWay) wall(poly [][3]float64, plan []complex128, l int32, low float64, fan func([][3]float64, []float64)) {
	// Its two ends in the plan.
	p, q := plan[0], plan[0]
	for _, x := range plan {
		if cmplx.Abs(x-p) > cmplx.Abs(q-p) {
			q = x
		}
	}
	for _, x := range plan {
		if cmplx.Abs(x-q) > cmplx.Abs(p-q) {
			p = x
		}
	}
	d := q - p
	if d == 0 {
		return
	}
	for _, s := range w.along(p, q) {
		part := poly
		for _, side := range [2]struct {
			x   complex128
			way float64
		}{{s.x0, 1}, {s.x1, -1}} {
			if side.x == p || side.x == q {
				continue
			}
			off := func(a [3]float64) float64 { return side.way * dot(complex(a[0], a[1])-side.x, d) }
			var out [][3]float64
			for k, a := range part {
				b := part[(k+1)%len(part)]
				u, v := off(a), off(b)
				if u >= 0 {
					out = append(out, a)
				}
				if u > 0 && v < 0 || u < 0 && v > 0 {
					t := u / (u - v)
					out = append(out, [3]float64{a[0] + t*(b[0]-a[0]), a[1] + t*(b[1]-a[1]), a[2] + t*(b[2]-a[2])})
				}
			}
			part = out
		}
		if len(part) < 3 {
			continue
		}
		to := make([]float64, len(part))
		for k, x := range part {
			if to[k] = x[2]; x[2] >= low {
				to[k] = w.on(s, l, complex(x[0], x[1]))
			}
		}
		fan(part, to)
	}
}

// riser opens a step between landings lo and hi along p to r, where the smooth
// climb passes from one to the other: what upright wall their profile leaves,
// or, on a wall's own face, the part of it between their heights.
func (w *risenWay) riser(p, r [3]float64, lo, hi int32, wall bool) {
	a, b := complex(p[0], p[1]), complex(r[0], r[1])
	quad := func(x, y complex128, x0, x1, y0, y1 float64) {
		if x1-x0 < climbWeld && y1-y0 < climbWeld {
			return
		}
		at := func(x complex128) [3]float64 { return [3]float64{real(x), imag(x), p[2]} }
		w.put(at(x), x0)
		w.put(at(y), y0)
		w.put(at(y), y1)
		w.put(at(x), x0)
		w.put(at(y), y1)
		w.put(at(x), x1)
	}
	if wall {
		for _, s := range w.along(a, b) {
			quad(s.x0, s.x1, w.on(s, lo, s.x0), w.on(s, hi, s.x0), w.on(s, lo, s.x1), w.on(s, hi, s.x1))
		}
		return
	}
	ts := append(append([]float64{0, 1}, w.c.risers.breaks(lo, a, b)...), w.c.risers.breaks(hi, a, b)...)
	slices.Sort(ts)
	for i := 1; i < len(ts); i++ {
		if ts[i] == ts[i-1] {
			continue
		}
		x, y := a+complex(ts[i-1], 0)*(b-a), a+complex(ts[i], 0)*(b-a)
		quad(x, y, w.c.risers.height(lo, x), w.c.risers.height(hi, x), w.c.risers.height(lo, y), w.c.risers.height(hi, y))
	}
}
