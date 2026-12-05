package physical

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
)

// Base is the plaque under the plan: a disk of Radius, bounded by a
// regular polygon of Segments sides unless Framed, when the plan's own
// outermost loop is the plaque's edge (a frame band reaching the rim).
type Base struct {
	Radius   float64
	Segments int
	Framed   bool
}

// Levels are the heights of the plan's top and of the rest of the plaque;
// the bottom is at zero. Raised: Plan > Rest. Recessed: Plan < Rest.
type Levels struct{ Plan, Rest float64 }

// Solidify builds the plaque as a two-level height field: the plan region
// up to Plan, the rest up to Rest, both from a flat bottom, joined by
// vertical walls along the plan's loops and around the plaque's edge.
// Each top is triangulated on its own from the same loop points, so the
// walls share their edges exactly; nothing is snapped or welded.
func Solidify(c *Contours, b Base, lv Levels) (*Mesh, error) {
	return SolidifyWithin(c, b, lv, DefaultLimits)
}

// SolidifyWithin is Solidify under the given ceilings.
func SolidifyWithin(c *Contours, b Base, lv Levels, lim Limits) (*Mesh, error) {
	return solidify(c, b, lv, lim, nil)
}

// faceRefiner refines one flat face's triangles at a height, appending
// any new points; it never splits a loop edge.
type faceRefiner func(pts []complex128, tris [][3]int32, z float64) ([]complex128, [][3]int32, error)

func solidify(c *Contours, b Base, lv Levels, lim Limits, refine faceRefiner) (*Mesh, error) {
	if !(lv.Plan >= 0) || !(lv.Rest >= 0) || lv.Plan == lv.Rest || math.IsInf(lv.Plan+lv.Rest, 0) {
		return nil, errors.New("the plan and the rest need distinct heights, at least zero")
	}
	pts := append([]complex128(nil), c.Points...)
	loops := c.Loops
	planPolys, orphans := Nest(pts, loops)
	if len(orphans) > 0 {
		return nil, errors.New("a hole of the plan lies in no piece of it")
	}
	reversed := make([][]int32, len(loops))
	for i, l := range loops {
		r := make([]int32, len(l))
		for k := range l {
			r[k] = l[len(l)-1-k]
		}
		reversed[i] = r
	}
	var edge []int32 // the plaque's outline, counterclockwise
	edgeLoop := -1
	if b.Framed {
		best := 0.0
		for i, l := range loops {
			if a := Area(pts, l); a > best {
				best, edgeLoop = a, i
			}
		}
		if edgeLoop < 0 {
			return nil, errors.New("a framed plaque needs its frame")
		}
		edge = loops[edgeLoop]
	} else {
		if b.Segments < 3 {
			return nil, errors.New("the plaque needs at least three sides")
		}
		for k := range b.Segments {
			pts = append(pts, cmplx.Rect(b.Radius, 2*math.Pi*float64(k)/float64(b.Segments)))
			edge = append(edge, int32(len(pts)-1))
		}
		reversed = append(reversed, edge)
	}
	restPolys, orphans := Nest(pts, reversed)
	if b.Framed && (len(orphans) != 1 || orphans[0] != edgeLoop) || !b.Framed && len(orphans) != 0 {
		return nil, errors.New("the plan leaves the plaque")
	}

	m := &Mesh{}
	type key struct {
		p     int32
		level uint8
	}
	heights := [3]float64{0, lv.Rest, lv.Plan}
	ids := map[key]int32{}
	vid := func(p int32, level uint8) int32 {
		k := key{p, level}
		if v, ok := ids[k]; ok {
			return v
		}
		v := int32(len(m.V) / 3)
		ids[k] = v
		m.V = append(m.V, real(pts[p]), imag(pts[p]), heights[level])
		return v
	}
	tri := func(a, b, c int32) error {
		m.T = append(m.T, a, b, c)
		if len(m.T)/3 > lim.Triangles {
			return fmt.Errorf("the solid would pass its ceiling of %d triangles: choose a smaller plaque, wider lines, a crop or a coarser grid step: %w", lim.Triangles, ErrLimit)
		}
		return nil
	}
	// face fills polygons at a level, facing up, or down when flipped.
	face := func(polys []Polygon, level uint8, down bool) error {
		for _, p := range polys {
			ts, err := Triangulate(pts, p)
			if err != nil {
				return err
			}
			if refine != nil {
				if pts, ts, err = refine(pts, ts, heights[level]); err != nil {
					return err
				}
			}
			for _, t := range ts {
				a, b, c := vid(t[0], level), vid(t[1], level), vid(t[2], level)
				if down {
					b, c = c, b
				}
				if err := tri(a, b, c); err != nil {
					return err
				}
			}
		}
		return nil
	}
	// wall joins the loop's edges from level lo to level hi, facing to
	// the loop's right when right is true, else to its left.
	wall := func(l []int32, lo, hi uint8, right bool) error {
		for k := range l {
			a, b := l[k], l[(k+1)%len(l)]
			al, bl, ah, bh := vid(a, lo), vid(b, lo), vid(a, hi), vid(b, hi)
			var err error
			if right {
				if err = tri(al, bl, bh); err == nil {
					err = tri(al, bh, ah)
				}
			} else {
				if err = tri(al, bh, bl); err == nil {
					err = tri(al, ah, bh)
				}
			}
			if err != nil {
				return err
			}
		}
		return nil
	}
	// Openwork: one region alone, from the bed to its height, every loop
	// of it walled. Raised with no floor, the plan; recessed with grooves
	// through, the rest.
	if lv.Rest == 0 || lv.Plan == 0 {
		polys, level, loopsOf := planPolys, uint8(2), loops
		if lv.Plan == 0 {
			polys, level = restPolys, 1
			loopsOf = reversed
		}
		if err := face(polys, level, false); err != nil {
			return nil, err
		}
		if err := face(polys, 0, true); err != nil {
			return nil, err
		}
		for i, l := range loopsOf {
			if lv.Plan == 0 && b.Framed && i == edgeLoop {
				continue // the plaque's edge is no wall of the rest
			}
			if err := wall(l, 0, level, true); err != nil {
				return nil, err
			}
		}
		return m, nil
	}
	// The plan's top at Plan, the rest's at Rest.
	if err := face(planPolys, 2, false); err != nil {
		return nil, err
	}
	if err := face(restPolys, 1, false); err != nil {
		return nil, err
	}
	// The bottom: the outline at zero, facing down.
	if err := face([]Polygon{{Outer: edge}}, 0, true); err != nil {
		return nil, err
	}
	raised := lv.Plan > lv.Rest
	for i, l := range loops {
		if i == edgeLoop {
			continue
		}
		var err error
		if raised {
			err = wall(l, 1, 2, true)
		} else {
			err = wall(l, 2, 1, false)
		}
		if err != nil {
			return nil, err
		}
	}
	// The plaque's edge, from the bottom to the top beside it.
	side := uint8(1)
	if b.Framed {
		side = 2
	}
	if err := wall(edge, 0, side, true); err != nil {
		return nil, err
	}
	return m, nil
}

// TurnOver turns the mesh upside down about the x axis within the height
// h: (x, y, z) becomes (x, −y, h − z). It is a rotation, so the object is
// the same object, not its mirror image, and triangles keep facing out.
func (m *Mesh) TurnOver(h float64) {
	for i := 0; i < len(m.V); i += 3 {
		m.V[i+1] = -m.V[i+1]
		m.V[i+2] = h - m.V[i+2]
	}
}

// openworkFoot is the height, in millimeters, of the upright wall that
// openwork's sloped foot stands on (solidifySloped).
const openworkFoot = 0.05

// bandFlipRounds bounds the further rounds of flips a sloped band takes,
// each of Triangulate's own budget.
const bandFlipRounds = 64

// solidifySloped builds the two-level solid with sloped sides (Slope).
// top's loops outline the plan at the relief's top and foot's at its
// foot, nested within or around them with no point shared.
// Write M for the material: the plan raised, the rest of the plaque
// recessed. Its top (M at the top) lies at the upper level, floor and
// relief, and the plaque's void at the foot (beyond M at the last
// outline) at the lower, the floor. A sloped band joins the two outlines,
// each at its own height, in place of the upright walls. Openwork, with
// the lower level at zero, has no void floor: the foot's outline stands openworkFoot
// above the bed on an upright wall, so that nothing of the slope lies on
// the bed, and the bottom is M at the foot. A framed plaque (raised
// openwork) keeps the plan's outermost loop for both outlines, its edge
// wall upright, and the foot's outermost loop, which lies on it, is set
// aside. Flat faces are refined; the band is not, since, Delaunay, every
// triangle of it spans the band between nearby loop points.
func solidifySloped(top, foot *Contours, b Base, lv Levels, lim Limits, refine faceRefiner) (*Mesh, error) {
	if !(lv.Plan >= 0) || !(lv.Rest >= 0) || lv.Plan == lv.Rest || math.IsInf(lv.Plan+lv.Rest, 0) {
		return nil, errors.New("the plan and the rest need distinct heights, at least zero")
	}
	raised := lv.Plan > lv.Rest
	upper, lower := math.Max(lv.Plan, lv.Rest), math.Min(lv.Plan, lv.Rest)
	if b.Framed && !raised {
		return nil, errors.New("only a raised plan frames its plaque")
	}
	if raised && !b.Framed && lower == 0 {
		return nil, errors.New("raised openwork needs its frame")
	}
	// Every outline's points in one list; each point's outline, 0 the top.
	pts := append([]complex128(nil), top.Points...)
	of := make([]int, len(pts))
	outlines := [][][]int32{top.Loops}
	feet := []*Contours{foot}
	for j, c := range feet {
		off := int32(len(pts))
		pts = append(pts, c.Points...)
		for range c.Points {
			of = append(of, j+1)
		}
		ls := make([][]int32, len(c.Loops))
		for i, l := range c.Loops {
			ls[i] = make([]int32, len(l))
			for k, v := range l {
				ls[i][k] = v + off
			}
		}
		outlines = append(outlines, ls)
	}
	reverse := func(ls [][]int32) [][]int32 {
		out := make([][]int32, len(ls))
		for i, l := range ls {
			r := make([]int32, len(l))
			for k := range l {
				r[k] = l[len(l)-1-k]
			}
			out[i] = r
		}
		return out
	}
	largest := func(ls [][]int32) int {
		best, at := 0.0, -1
		for i, l := range ls {
			if a := Area(pts, l); a > best {
				best, at = a, i
			}
		}
		return at
	}
	without := func(ls [][]int32, i int) [][]int32 {
		return append(append([][]int32(nil), ls[:i]...), ls[i+1:]...)
	}
	cat := func(lss ...[][]int32) [][]int32 {
		var out [][]int32
		for _, ls := range lss {
			out = append(out, ls...)
		}
		return out
	}
	var edge []int32 // the plaque's outline, counterclockwise
	if b.Framed {
		for j, ls := range outlines {
			e := largest(ls)
			if e < 0 {
				return nil, errors.New("a framed plaque needs its frame")
			}
			if j == 0 {
				edge = ls[e]
			}
			outlines[j] = without(ls, e)
		}
	} else {
		if b.Segments < 3 {
			return nil, errors.New("the plaque needs at least three sides")
		}
		for k := range b.Segments {
			pts = append(pts, cmplx.Rect(b.Radius, 2*math.Pi*float64(k)/float64(b.Segments)))
			of = append(of, -1)
			edge = append(edge, int32(len(pts)-1))
		}
	}
	for j := 1; j < len(outlines); j++ {
		outlines[j] = keepHolding(pts, outlines[j], outlines[j-1], raised)
	}
	edges := [][]int32{edge}
	last := outlines[len(outlines)-1]
	// The material at the top, the void's floor (none for openwork) and the
	// bottom, as polygons.
	var topM, void, bottom [][]int32
	switch {
	case raised && b.Framed:
		topM, bottom = cat(edges, outlines[0]), cat(edges, last)
	case raised:
		topM, void, bottom = outlines[0], cat(reverse(last), edges), edges
	default:
		topM, void, bottom = cat(reverse(outlines[0]), edges), last, edges
		if lower == 0 {
			bottom = cat(reverse(last), edges)
		}
	}
	nest := func(ls [][]int32) ([]Polygon, error) {
		polys, orphans := Nest(pts, ls)
		if len(orphans) > 0 {
			return nil, errors.New("a loop of the sloped relief lies in no piece of it")
		}
		return polys, nil
	}

	m := &Mesh{}
	// Openwork's foot stands a hair above the bed, on a short upright wall
	// along its outline, so that nothing of the slope lies on the bed.
	footZ := lower
	if lower == 0 {
		footZ = math.Min(openworkFoot, upper/4)
	}
	// height is outline j's: the top's at the upper level, the foot's at
	// its own.
	height := func(j int) float64 {
		if j == 0 {
			return upper
		}
		return footZ
	}
	type key struct {
		p int32
		z float64
	}
	ids := map[key]int32{}
	vid := func(p int32, z float64) int32 {
		k := key{p, z}
		if v, ok := ids[k]; ok {
			return v
		}
		v := int32(len(m.V) / 3)
		ids[k] = v
		m.V = append(m.V, real(pts[p]), imag(pts[p]), z)
		return v
	}
	tri := func(a, b, c int32) error {
		m.T = append(m.T, a, b, c)
		if len(m.T)/3 > lim.Triangles {
			return fmt.Errorf("the solid would pass its ceiling of %d triangles: choose a smaller plaque, wider lines, a crop or a coarser grid step: %w", lim.Triangles, ErrLimit)
		}
		return nil
	}
	face := func(loops [][]int32, z float64, down bool) error {
		polys, err := nest(loops)
		if err != nil {
			return err
		}
		for _, p := range polys {
			ts, err := Triangulate(pts, p)
			if err != nil {
				return err
			}
			if refine != nil {
				if pts, ts, err = refine(pts, ts, z); err != nil {
					return err
				}
			}
			for _, t := range ts {
				a, b, c := vid(t[0], z), vid(t[1], z), vid(t[2], z)
				if down {
					b, c = c, b
				}
				if err := tri(a, b, c); err != nil {
					return err
				}
			}
		}
		return nil
	}
	// wall joins a loop's edges from z0 up to z1, facing to its right.
	wall := func(l []int32, z0, z1 float64) error {
		for k := range l {
			a, c := l[k], l[(k+1)%len(l)]
			al, cl, ah, ch := vid(a, z0), vid(c, z0), vid(a, z1), vid(c, z1)
			if err := tri(al, cl, ch); err != nil {
				return err
			}
			if err := tri(al, ch, ah); err != nil {
				return err
			}
		}
		return nil
	}
	if err := face(topM, upper, false); err != nil {
		return nil, err
	}
	// The band, from the top's outline down to the foot's.
	for j := 1; j < len(outlines); j++ {
		var band [][]int32
		if raised {
			band = cat(outlines[j], reverse(outlines[j-1]))
		} else {
			band = cat(outlines[j-1], reverse(outlines[j]))
		}
		polys, err := nest(band)
		if err != nil {
			return nil, err
		}
		upperOf := func(v int32) bool { return of[v] == j-1 }
		zu, zl := height(j-1), height(j)
		for _, p := range polys {
			ts, err := Triangulate(pts, p)
			if err != nil {
				return nil, err
			}
			// Ear clipping fans a long, thin band, as a frame's slope
			// around the rim is, past Triangulate's own budget of flips:
			// finish making it Delaunay, so that its triangles join points
			// near each other and stay short enough for a wrap, which
			// moves each corner alone, to follow.
			for range bandFlipRounds {
				if flipWithin(pts, ts, 50*len(ts)) {
					break
				}
			}
			spanSlope(pts, ts, upperOf)
			for _, t := range ts {
				var v [3]int32
				for k := range 3 {
					z := zl
					if upperOf(t[k]) {
						z = zu
					}
					v[k] = vid(t[k], z)
				}
				if err := tri(v[0], v[1], v[2]); err != nil {
					return nil, err
				}
			}
		}
	}
	if lower > 0 {
		if err := face(void, lower, false); err != nil {
			return nil, err
		}
	} else {
		// Openwork: the foot's outline walled up from the bed, facing out
		// of the material.
		for _, l := range last {
			if !raised {
				l = reverse([][]int32{l})[0]
			}
			if err := wall(l, 0, footZ); err != nil {
				return nil, err
			}
		}
	}
	if err := face(bottom, 0, true); err != nil {
		return nil, err
	}
	// The plaque's edge, from the bottom to the top beside it.
	side := lower
	if b.Framed || !raised {
		side = upper
	}
	if err := wall(edge, 0, side); err != nil {
		return nil, err
	}
	return m, nil
}

// keepHolding drops the foot's loops that bound material holding none of
// the top's: a piece of the foot with no line on it (raised, a
// counterclockwise loop), or a hole of the foot's void with no web on it
// (recessed, a clockwise loop), with any loops inside it. Such pieces are
// sampling's leftovers, too small to print, and openwork would make them
// sheets of no thickness.
func keepHolding(pts []complex128, foot, top [][]int32, raised bool) [][]int32 {
	drop := make([]bool, len(foot))
	for i, l := range foot {
		if (Area(pts, l) > 0) != raised {
			continue
		}
		holds := false
		for _, t := range top {
			if inLoop(pts, l, pts[t[0]]) {
				holds = true
				break
			}
		}
		if !holds {
			drop[i] = true
			for j, m := range foot {
				if j != i && inLoop(pts, l, pts[m[0]]) {
					drop[j] = true
				}
			}
		}
	}
	var out [][]int32
	for i, l := range foot {
		if !drop[i] {
			out = append(out, l)
		}
	}
	return out
}

// spanSlope flips the sloped face's edges so that its triangles span the
// slope: a triangle whose corners all lie on one outline, the top's (up)
// or the foot's, would lie flat at that level, and flipping its edge with
// a neighbor whose far corner lies on the other outline makes two that
// span it, where their quadrilateral is convex. Each flip leaves one flat
// triangle fewer.
func spanSlope(pts []complex128, tris [][3]int32, up func(int32) bool) {
	type slot struct{ t, k int32 }
	edge := make(map[[2]int32]slot, 3*len(tris))
	for i, tr := range tris {
		for k := range 3 {
			edge[[2]int32{tr[k], tr[(k+1)%3]}] = slot{int32(i), int32(k)}
		}
	}
	flat := func(t [3]int32) bool { return up(t[0]) == up(t[1]) && up(t[1]) == up(t[2]) }
	for changed := true; changed; {
		changed = false
		for i := range tris {
			if !flat(tris[i]) {
				continue
			}
			for k := range 3 {
				t := tris[i]
				a, b, c := t[k], t[(k+1)%3], t[(k+2)%3]
				s, ok := edge[[2]int32{b, a}]
				if !ok {
					continue
				}
				d := tris[s.t][(s.k+2)%3]
				if up(d) == up(c) {
					continue
				}
				// The new triangles c, a, d and d, b, c must both turn left.
				if cross(pts[a]-pts[c], pts[d]-pts[c]) <= 0 || cross(pts[b]-pts[d], pts[c]-pts[d]) <= 0 {
					continue
				}
				t1, t2 := int32(i), s.t
				for _, x := range [][2]int32{{a, b}, {b, c}, {c, a}, {b, a}, {a, d}, {d, b}} {
					delete(edge, x)
				}
				tris[t1] = [3]int32{c, a, d}
				tris[t2] = [3]int32{d, b, c}
				for _, t := range []int32{t1, t2} {
					for k := range 3 {
						edge[[2]int32{tris[t][k], tris[t][(k+1)%3]}] = slot{t, int32(k)}
					}
				}
				changed = true
				break
			}
		}
	}
}
