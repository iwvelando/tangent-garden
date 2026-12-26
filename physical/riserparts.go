package physical

import (
	"fmt"
	"math"
	"math/cmplx"
	"slices"
)

// The parts by filament of a terraced climb whose steps have a profile
// (#948): the portable solid cut level at each band's plane, from its own
// triangles. A sloped face that crosses a plane is cut there, so the filament
// changes on one layer everywhere, partway up that face.

// risenTop are the landings' triangles as they were built, by the plan's
// points, with each corner's height, and the heights at each point.
type risenTop struct {
	tris   []risenTriangle
	pts    []complex128
	levels [][]float64
	// side is a landing's height at a point of its border.
	side func(p, l int32) float64
}

type risenTriangle struct {
	l int32
	p [3]int32
	z [3]float64
}

// riserSnap is how near a band's plane, in millimeters, a corner counts as on
// it.
const riserSnap = 2 * riserAlong

// risenSide is a border with its two sides' heights at its ends, a then b.
type risenSide struct {
	a, b        int32
	left, right [2]float64
}

// cutSides puts a point on each border wherever either side passes one of the
// planes, and joins it to the triangles on both, so that every part's faces
// and walls share it. It returns each new point's heights, left and right.
func cutSides(sides []risenSide, tris []risenTriangle, pts []complex128, planes []float64) ([]risenSide, []risenTriangle, []complex128, map[int32][2]float64) {
	type mark struct {
		p int32
		z float64
	}
	on := map[[2]int32][]mark{} // by a triangle's side, in its own direction
	heights := map[int32][2]float64{}
	var out []risenSide
	for _, s := range sides {
		var ts []float64
		for _, z := range [2][2]float64{s.left, s.right} {
			for _, p := range planes {
				if z[0] < p && z[1] > p || z[0] > p && z[1] < p {
					ts = append(ts, (p-z[0])/(z[1]-z[0]))
				}
			}
		}
		if len(ts) == 0 {
			out = append(out, s)
			continue
		}
		slices.Sort(ts)
		at := func(z [2]float64, t float64) float64 {
			v := z[0] + t*(z[1]-z[0])
			for _, p := range planes {
				if math.Abs(v-p) < 1e-9 {
					return p
				}
			}
			return v
		}
		last, was := s, 0.0
		var left, right []mark
		for _, t := range ts {
			if t-was < 1e-9 || 1-t < 1e-9 {
				continue
			}
			was = t
			x := int32(len(pts))
			pts = append(pts, pts[s.a]+complex(t, 0)*(pts[s.b]-pts[s.a]))
			h := [2]float64{at(s.left, t), at(s.right, t)}
			heights[x] = h
			left, right = append(left, mark{x, h[0]}), append(right, mark{x, h[1]})
			out = append(out, risenSide{last.a, x, [2]float64{last.left[0], h[0]}, [2]float64{last.right[0], h[1]}})
			last = risenSide{x, s.b, [2]float64{h[0], s.left[1]}, [2]float64{h[1], s.right[1]}}
		}
		out = append(out, last)
		slices.Reverse(right)
		on[[2]int32{s.a, s.b}], on[[2]int32{s.b, s.a}] = left, right
	}
	var cut []risenTriangle
	for _, t := range tris {
		for work := []risenTriangle{t}; len(work) > 0; {
			t := work[len(work)-1]
			work = work[:len(work)-1]
			k := 0
			for k < 3 && len(on[[2]int32{t.p[k], t.p[(k+1)%3]}]) == 0 {
				k++
			}
			if k == 3 {
				cut = append(cut, t)
				continue
			}
			b, c := (k+1)%3, (k+2)%3
			p, z := t.p[k], t.z[k]
			for _, m := range append(slices.Clone(on[[2]int32{t.p[k], t.p[b]}]), mark{t.p[b], t.z[b]}) {
				work = append(work, risenTriangle{t.l, [3]int32{p, m.p, t.p[c]}, [3]float64{z, m.z, t.z[c]}})
				p, z = m.p, m.z
			}
		}
	}
	return out, cut, pts, heights
}

// cutAt splits every triangle the plane at height z passes through. Points it
// adds go after those of pts.
func cutAt(tris []risenTriangle, pts []complex128, z float64) ([]risenTriangle, []complex128) {
	out := make([]risenTriangle, 0, len(tris))
	new := map[[2]int32]int32{}
	for _, t := range tris {
		lo, hi := min(t.z[0], t.z[1], t.z[2]), max(t.z[0], t.z[1], t.z[2])
		if lo >= z || hi <= z {
			out = append(out, t)
			continue
		}
		// Walk its border, a point more where it crosses.
		type corner struct {
			p int32
			z float64
		}
		var under, over []corner
		for k := range 3 {
			p, q := corner{t.p[k], t.z[k]}, corner{t.p[(k+1)%3], t.z[(k+1)%3]}
			if p.z <= z {
				under = append(under, p)
			}
			if p.z >= z {
				over = append(over, p)
			}
			if p.z < z && q.z > z || p.z > z && q.z < z {
				key := sideKey(p.p, q.p)
				x, ok := new[key]
				if !ok {
					a, b := p, q
					if a.p > b.p {
						a, b = b, a
					}
					x = int32(len(pts))
					pts = append(pts, pts[a.p]+complex((z-a.z)/(b.z-a.z), 0)*(pts[b.p]-pts[a.p]))
					new[key] = x
				}
				under, over = append(under, corner{x, z}), append(over, corner{x, z})
			}
		}
		for _, poly := range [2][]corner{under, over} {
			if len(poly) == 4 && cmplx.Abs(pts[poly[0].p]-pts[poly[2].p]) > cmplx.Abs(pts[poly[1].p]-pts[poly[3].p]) {
				poly = append(poly[1:4:4], poly[0]) // by its shorter diagonal
			}
			for i := 2; i < len(poly); i++ {
				a, b, c := poly[0], poly[i-1], poly[i]
				out = append(out, risenTriangle{t.l, [3]int32{a.p, b.p, c.p}, [3]float64{a.z, b.z, c.z}})
			}
		}
	}
	return out, pts
}

// risenParts are the floor and a part for each run of the landings that
// print, as slabs are for upright steps.
func (c *climbField) risenParts(landings []ClimbLanding, runs []stepRun, rest float64, lim Limits) (*steppedParts, error) {
	b, t := c.borders, c.built
	c.borders = nil
	count := 0
	out := &steppedParts{stands: make([]bool, len(landings))}
	bound := make([][2]int32, len(b.edge))
	for k := range b.edge {
		bound[k] = [2]int32{b.edge[k], b.edge[(k+1)%len(b.edge)]}
	}
	var err error
	if out.floor, err = prism(b.pts, bound, 0, rest, &count, lim); err != nil {
		return nil, err
	}
	for i := range out.stands {
		out.stands[i] = true
	}
	planes := []float64{rest}
	for _, run := range runs {
		planes = append(planes, landings[run.hi].Top)
	}
	snap := func(z float64) float64 {
		for _, p := range planes {
			if math.Abs(z-p) <= riserSnap {
				return p
			}
		}
		return z
	}
	sides, tris := make([]risenSide, len(b.segs)), make([]risenTriangle, len(t.tris))
	for i, s := range b.segs {
		sides[i] = risenSide{s.a, s.b, [2]float64{snap(t.side(s.a, s.l)), snap(t.side(s.b, s.l))}, [2]float64{snap(t.side(s.a, s.r)), snap(t.side(s.b, s.r))}}
	}
	for i, t := range t.tris {
		for k := range t.z {
			t.z[k] = snap(t.z[k])
		}
		tris[i] = t
	}
	inner := planes[1 : len(planes)-1]
	sides, tris, pts, added := cutSides(sides, tris, slices.Clone(b.pts), inner)
	for _, z := range inner {
		tris, pts = cutAt(tris, pts, z)
	}
	for i := range runs {
		z0, z1 := planes[i], planes[i+1]
		held := func(z float64) float64 { return math.Max(z0, math.Min(z1, snap(z))) }
		type key struct {
			p int32
			z float64
		}
		m, ids := &Mesh{}, map[key]int32{}
		vid := func(p int32, z float64) int32 {
			k := key{p, z}
			v, ok := ids[k]
			if !ok {
				v = int32(len(m.V) / 3)
				ids[k] = v
				m.V = append(m.V, real(pts[p]), imag(pts[p]), z)
			}
			return v
		}
		tri := func(a, b, c int32) error {
			m.T = append(m.T, a, b, c)
			if count++; count > lim.Triangles {
				return partsLimit(lim)
			}
			return nil
		}
		// What stands above its bottom.
		var mine []risenTriangle
		for _, t := range tris {
			for k := range t.z {
				t.z[k] = held(t.z[k])
			}
			if max(t.z[0], t.z[1], t.z[2]) > z0 {
				mine = append(mine, t)
			}
		}
		var web map[int32]bool
		mine, pts, web = webbed(mine, pts, z0)
		// Its bottom, and its top where that is level at the plane above, are
		// filled afresh from their outlines.
		bottom, top := make([][3]int32, len(mine)), [][3]int32{}
		for i, t := range mine {
			bottom[i] = t.p
			if t.z == [3]float64{z1, z1, z1} {
				top = append(top, t.p)
				continue
			}
			for k, p := range t.p {
				if web[p] {
					t.z[k] = math.Max(t.z[k], z0+riserSnap)
				}
			}
			if err := tri(vid(t.p[0], t.z[0]), vid(t.p[1], t.z[1]), vid(t.p[2], t.z[2])); err != nil {
				return nil, err
			}
		}
		for _, p := range refill(pts, bottom) {
			if err := tri(vid(p[0], z0), vid(p[2], z0), vid(p[1], z0)); err != nil {
				return nil, err
			}
		}
		for _, p := range refill(pts, top) {
			if err := tri(vid(p[0], z1), vid(p[1], z1), vid(p[2], z1)); err != nil {
				return nil, err
			}
		}
		// The walls between two landings' heights along each border, through
		// every height another has at its ends.
		rungs := func(p int32, lo, hi float64) []float64 {
			out := []float64{lo}
			var all []float64
			if h, ok := added[p]; ok {
				all = h[:]
			} else {
				all = t.levels[p]
			}
			for _, z := range all {
				if z = held(z); z > out[len(out)-1] && z <= hi {
					out = append(out, z)
				}
			}
			return out
		}
		for _, s := range sides {
			p, q := s.a, s.b
			at := func(p int32, z float64) float64 {
				if z = held(z); web[p] {
					z = math.Max(z, z0+riserSnap)
				}
				return z
			}
			lp, lq, hp, hq := at(p, s.right[0]), at(q, s.right[1]), at(p, s.left[0]), at(q, s.left[1])
			if lp > hp || lq > hq {
				p, q, lp, lq, hp, hq = q, p, hq, hp, lq, lp
			}
			if lp > hp || lq > hq {
				return nil, fmt.Errorf("a step's two sides trade places at %.4g, %.4g mm", real(pts[p]), imag(pts[p]))
			}
			left, right := rungs(p, lp, hp), rungs(q, lq, hq)
			for i, j := 0, 0; i < len(left)-1 || j < len(right)-1; {
				a, b := vid(p, left[i]), vid(q, right[j])
				var err error
				if j == len(right)-1 || i < len(left)-1 && left[i+1] <= right[j+1] {
					i++
					err = tri(a, b, vid(p, left[i]))
				} else {
					j++
					err = tri(a, b, vid(q, right[j]))
				}
				if err != nil {
					return nil, err
				}
			}
		}
		out.slabs = append(out.slabs, m)
	}
	return out, nil
}

// webbed finds where a part's top would come down to its bottom, at z, inside
// its own ground, along a valley or at a point, and leaves a corner there to
// stand riserSnap above it: with no thickness the part would pass through
// itself. A side whose ends are both on the outline gets a corner between them.
func webbed(tris []risenTriangle, pts []complex128, z float64) ([]risenTriangle, []complex128, map[int32]bool) {
	other := make(map[[2]int32]bool, 3*len(tris))
	for _, t := range tris {
		for k := range 3 {
			other[[2]int32{t.p[k], t.p[(k+1)%3]}] = true
		}
	}
	edge, web := map[int32]bool{}, map[int32]bool{}
	for _, t := range tris {
		for k := range 3 {
			if a, b := t.p[k], t.p[(k+1)%3]; !other[[2]int32{b, a}] {
				edge[a], edge[b] = true, true
			}
		}
	}
	middle := map[[2]int32]int32{}
	var out, work []risenTriangle
	for _, t := range tris {
		for work = append(work, t); len(work) > 0; {
			t := work[len(work)-1]
			work = work[:len(work)-1]
			cut := -1
			for k := range 3 {
				a, b := t.p[k], t.p[(k+1)%3]
				if t.z[k] == z && !edge[a] {
					web[a] = true
				}
				if t.z[k] == z && t.z[(k+1)%3] == z && edge[a] && edge[b] && other[[2]int32{b, a}] {
					cut = k
				}
			}
			if cut < 0 {
				out = append(out, t)
				continue
			}
			b, c := (cut+1)%3, (cut+2)%3
			key := sideKey(t.p[cut], t.p[b])
			x, ok := middle[key]
			if !ok {
				x = int32(len(pts))
				pts = append(pts, (pts[t.p[cut]]+pts[t.p[b]])/2)
				middle[key] = x
			}
			work = append(work, risenTriangle{t.l, [3]int32{t.p[cut], x, t.p[c]}, [3]float64{t.z[cut], z, t.z[c]}},
				risenTriangle{t.l, [3]int32{x, t.p[b], t.p[c]}, [3]float64{z, t.z[b], t.z[c]}})
		}
	}
	return out, pts, web
}

// refill covers the ground of these triangles with as few as its outline
// needs, or gives them back where that cannot be filled.
func refill(pts []complex128, tris [][3]int32) [][3]int32 {
	sides := make(map[[2]int32]bool, 3*len(tris))
	for _, t := range tris {
		for k := range 3 {
			sides[[2]int32{t[k], t[(k+1)%3]}] = true
		}
	}
	var bound [][2]int32
	for _, t := range tris {
		for k := range 3 {
			if a, b := t[k], t[(k+1)%3]; !sides[[2]int32{b, a}] {
				bound = append(bound, [2]int32{a, b})
			}
		}
	}
	if out, ok := outlined(pts, bound); ok {
		return out
	}
	return tris
}

// outlined fills what these sides bound, and says whether it could.
func outlined(pts []complex128, bound [][2]int32) (out [][3]int32, ok bool) {
	loops, err := chainLoops(pts, bound)
	if err != nil {
		return nil, false
	}
	polys, orphans := Nest(pts, loops)
	if len(orphans) > 0 {
		return nil, false
	}
	for _, p := range polys {
		ts, err := Triangulate(pts, p)
		if err != nil {
			return nil, false
		}
		out = append(out, ts...)
	}
	return out, true
}
