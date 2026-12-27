package physical

import "errors"

// The sloped sides of a bowl raised by tile (#780). The outline of a lace whose
// lines stand at different heights passes from one height to another where a line
// ends beside a lower one. The band from it down to the slope's foot
// (solidifySloped) is one planar face, whose corners on the outline take the
// height of the line beside them; where that changes, the band steps up an
// upright sliver that ends at a point of the foot, against the wall between the
// two lines.

// bandCorner is a corner of the band: a point, and the label of the line whose
// top it stands at, −1 at the foot.
type bandCorner struct{ p, l int32 }

// bandStep is where an outline's point p stands at two heights: the band runs
// from label from's to label to's, about to.
type bandStep struct {
	p, from, to int32
	about       bandCorner
}

// slopeBand triangulates the band between the plan's loops and its foot's, both
// with the material on their left. Side is the label beside an edge of the
// outline.
func slopeBand(pts []complex128, plan, foot [][]int32, side map[uint64]int32) ([][3]bandCorner, []bandStep, error) {
	top := map[int32]bool{}
	loops := append([][]int32(nil), foot...)
	type ends struct{ before, after int32 }
	beside := map[int32]ends{} // the outline's points either way, the band on the left
	var order []int32          // the outline's points, so that one plan makes one file
	for _, l := range plan {
		r := make([]int32, len(l))
		for k, v := range l {
			top[v] = true
			r[len(l)-1-k] = v
		}
		order = append(order, r...)
		for k, v := range r {
			beside[v] = ends{r[(k+len(r)-1)%len(r)], r[(k+1)%len(r)]}
		}
		loops = append(loops, r)
	}
	polys, orphans := Nest(pts, loops)
	if len(orphans) > 0 {
		return nil, nil, errors.New("a loop of the sloped relief lies in no piece of it")
	}
	onTop := func(v int32) bool { return top[v] }
	var out [][3]bandCorner
	var steps []bandStep
	for _, p := range polys {
		ts, err := Triangulate(pts, p)
		if err != nil {
			return nil, nil, err
		}
		for range bandFlipRounds {
			if flipWithin(pts, ts, 50*len(ts)) {
				break
			}
		}
		spanSlope(pts, ts, onTop)
		// The triangle on the left of each edge that leaves an outline's point.
		left := map[[2]int32]int{}
		for i, t := range ts {
			for k := range 3 {
				if top[t[k]] {
					left[[2]int32{t[k], t[(k+1)%3]}] = i
				}
			}
		}
		base := len(out)
		for _, t := range ts {
			var c [3]bandCorner
			for k, v := range t {
				if c[k] = (bandCorner{v, -1}); top[v] {
					c[k].l = side[edgeKey(v, beside[v].after)]
				}
			}
			out = append(out, c)
		}
		for _, v := range order {
			b := beside[v]
			from, to := side[edgeKey(v, b.after)], side[edgeKey(b.before, v)]
			if _, ok := left[[2]int32{v, b.after}]; !ok || from == to {
				continue
			}
			// The triangles about v, from the outline after it round to before
			// it: the step goes along the shortest edge there to the foot, or,
			// where none runs to it, along the outline itself.
			var fan []int
			var rim []int32
			for x := b.after; x != b.before; {
				i, ok := left[[2]int32{v, x}]
				if !ok || len(fan) > len(ts) {
					return nil, nil, errors.New("the sloped relief's band is broken at a step")
				}
				t := ts[i]
				for k := range 3 {
					if t[k] == v {
						x = t[(k+2)%3]
					}
				}
				fan, rim = append(fan, i), append(rim, x)
			}
			at := len(fan) - 1
			least := -1.0
			for k, x := range rim {
				d := pts[x] - pts[v]
				if r := dot(d, d); !top[x] && (least < 0 || r < least) {
					at, least = k, r
				}
			}
			for _, i := range fan[at+1:] {
				c := &out[base+i]
				for k := range c {
					if c[k].p == v {
						c[k].l = to
					}
				}
			}
			about := bandCorner{rim[at], -1}
			if top[rim[at]] {
				about.l = to
			}
			steps = append(steps, bandStep{v, from, to, about})
		}
	}
	return out, steps, nil
}
