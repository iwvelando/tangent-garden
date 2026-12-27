package physical

import (
	"math"
	"slices"
)

// The borders of a packing that climbs by generation (#777), traced a landing
// at a time.
//
// Where two circles touch, the taller one's edge touches the lower one's own
// edge, and beside that place what shows of the lower tapers to a strip thinner
// than any grid. partition (climb.go) puts one border point on a grid edge, on
// the taller region's side, so such a strip would leave with the nodes that miss
// it, and the lower wall would step in to the taller's.
//
// Here U_t is all of the plan that stands on landing t or higher, U_0 the plan
// itself. Each is traced by marching squares on the same grid, and an edge holds
// a point for every wall that crosses it, in their order from its higher end. In
// a cell each U_t is then a convex piece, or two, and holds the next, since the
// points are in order and the corners nested. So no border crosses another
// however close they run, and the outline is the plan's own, whatever stands on
// it. A segment that bounds several of them is one border, from the highest on
// its left to the first below them on its right.

// nestedApart is how close two walls crossing one grid edge may stand, in
// millimeters, before they are one, at the lower one's place: a tenth of a 0.2 mm
// layer, and far less than a printed line follows.
const nestedApart = 0.02

// nestedWall is a border point on a grid edge, and the landings, from lo to hi,
// whose regions end there.
type nestedWall struct{ lo, hi, id int32 }

// nested traces a terraced field whose strokes are all level: the plan's points
// and borders, as partition gives them.
func (c *climbField) nested(g *Grid, lim Limits) ([]complex128, []climbSeg, error) {
	n, m := g.NX, g.NY
	c.stand(g)
	// A label's landing, −1 the floor.
	landing := make([]int32, len(c.planes))
	for l := range landing {
		landing[l] = -1
	}
	for k, l := range c.tread {
		landing[l] = int32(k)
	}
	rank := make([]int32, n*m)
	for k, l := range c.lab {
		rank[k] = landing[l]
	}
	settle()

	var pts []complex128
	add := func(x complex128) int32 {
		pts = append(pts, x)
		return int32(len(pts) - 1)
	}
	apart := math.Min(nestedApart, g.H/10) / g.H
	first := make([]int32, 2*n*m) // each edge's place in walls, from 1
	walls := [][]nestedWall{nil}
	// cross lists the walls on the edge from node k to l, k the lower.
	cross := func(k, l, e int) []nestedWall {
		if first[e] > 0 {
			return walls[first[e]]
		}
		s := &climbCell{c: c, x0: g.At(k%n, k/n), step: g.H, f: [4]float64{g.F[k], g.F[l], g.F[l], g.F[k]}, drawn: c.drawn[k] && c.drawn[l], low: c.lowerings(k, l)}
		if l == k+n {
			s.f = [4]float64{g.F[k], g.F[k], g.F[l], g.F[l]}
		}
		if rank[k] < rank[l] {
			k, l = l, k
		}
		p, d := g.At(k%n, k/n), g.At(l%n, l/n)-g.At(k%n, k/n)
		at := func(t float64) int32 { return landing[s.label(p+complex(t, 0)*d)] }
		// From the higher end down: where the regions at cur and above end, and
		// how far down they do at once.
		type wall struct {
			t      float64
			lo, hi int32
		}
		var found []wall
		from := 0.0
		for cur := rank[k]; cur > rank[l]; {
			lo, hi := from, 1.0
			below := rank[l]
			for range climbHalvings {
				mid := (lo + hi) / 2
				if r := at(mid); r >= cur {
					lo = mid
				} else {
					hi, below = mid, max(r, rank[l])
				}
			}
			from = (lo + hi) / 2
			found = append(found, wall{from, below + 1, cur})
			cur = below
		}
		if c.foot != nil && len(found) > 0 && found[len(found)-1].lo == 0 {
			// The slope's foot is clear of the field's own contour (Contour).
			out := g.F[k] / (g.F[k] - g.F[l])
			for i := range found {
				found[i].t = math.Min(found[i].t, out)
			}
			found[len(found)-1].t = out
		}
		// Walls too close to tell apart are one, where the lowest stands.
		var out []nestedWall
		for i := len(found) - 1; i >= 0; {
			w := found[i]
			for i--; i >= 0 && w.t-found[i].t < apart; i-- {
				w.hi = found[i].hi
			}
			t := math.Max(climbClear, math.Min(1-climbClear, w.t))
			out = append(out, nestedWall{w.lo, w.hi, add(p + complex(t, 0)*d)})
		}
		walls = append(walls, out)
		first[e] = int32(len(walls) - 1)
		return out
	}
	// on is the point where landing t's region ends among an edge's walls.
	on := func(ws []nestedWall, t int32) int32 {
		for _, w := range ws {
			if w.lo <= t && t <= w.hi {
				return w.id
			}
		}
		return -1
	}

	var segs []climbSeg
	for j := 0; j < m-1; j++ {
		for i := 0; i < n-1; i++ {
			k := [4]int{j*n + i, j*n + i + 1, (j+1)*n + i + 1, (j+1)*n + i}
			R := [4]int32{rank[k[0]], rank[k[1]], rank[k[2]], rank[k[3]]}
			if R[0] == R[1] && R[1] == R[2] && R[2] == R[3] {
				continue
			}
			var ws [4][]nestedWall
			for q := range 4 {
				if R[q] == R[(q+1)%4] {
					continue
				}
				switch q {
				case 0:
					ws[q] = cross(k[0], k[1], 2*k[0])
				case 1:
					ws[q] = cross(k[1], k[2], 2*k[1]+1)
				case 2:
					ws[q] = cross(k[3], k[2], 2*k[3])
				case 3:
					ws[q] = cross(k[0], k[3], 2*k[0]+1)
				}
			}
			if len(pts) > lim.Vertices {
				return nil, nil, limitError{"number of contour vertices"}
			}
			// The segments bounding landing t's region, that region on their
			// left, and those of the landings below still open to it.
			var open []climbSeg
			var lows []int32
			shut := func(seg climbSeg, lo, hi int32) {
				seg.l = c.tread[hi]
				if lo > 0 {
					seg.r = c.tread[lo-1]
				}
				segs = append(segs, seg)
			}
			joined := true // whether opposite corners of the regions below meet
			top := max(R[0], R[1], R[2], R[3])
			for t := max(0, min(R[0], R[1], R[2], R[3])+1); t <= top; t++ {
				var ends [4]int32
				var exits []int
				count := 0
				for q := range 4 {
					ends[q] = -1
					if a, b := R[q] >= t, R[(q+1)%4] >= t; a != b {
						ends[q] = on(ws[q], t)
						count++
						if a {
							exits = append(exits, q)
						}
					}
				}
				var here []climbSeg
				if count == 4 {
					if t == 0 {
						joined = g.F[k[0]]+g.F[k[1]]+g.F[k[2]]+g.F[k[3]] < 0
					} else if joined {
						joined = landing[c.box(g, k).label((g.At(i, j)+g.At(i+1, j+1))/2)] >= t
					}
					way := 3
					if joined {
						way = 1
					}
					for _, q := range exits {
						here = append(here, climbSeg{a: ends[q], b: ends[(q+way)%4]})
					}
				} else {
					for q := range 4 {
						if q != exits[0] && ends[q] >= 0 {
							here = append(here, climbSeg{a: ends[exits[0]], b: ends[q]})
						}
					}
				}
				var still []climbSeg
				var from []int32
				for _, seg := range here {
					lo := t
					for x, o := range open {
						if o.a == seg.a && o.b == seg.b {
							lo = lows[x]
							open[x].a = -1
						}
					}
					still, from = append(still, seg), append(from, lo)
				}
				for x, o := range open {
					if o.a >= 0 {
						shut(o, lows[x], t-1)
					}
				}
				open, lows = still, from
			}
			for x, o := range open {
				shut(o, lows[x], top)
			}
		}
	}
	return pts, segs, nil
}

// stand labels the grid's nodes by what stands there.
func (c *climbField) stand(g *Grid) {
	c.lab, c.drawn = make([]int32, len(g.F)), make([]bool, len(g.F))
	for k, f := range g.F {
		x := g.At(k%g.NX, k/g.NX)
		if f < 0 {
			c.lab[k], _ = c.winner(x)
		}
		c.drawn[k] = c.covered(x) == (f < 0)
	}
	c.clear(g)
}

// clear lowers every raised piece too thin to print to the highest landing it
// leans on (#779). A rim or crop that cuts a tall tile's line just past its edge
// leaves one, and so does the side of a line beside a taller one. A piece that
// leans on nothing stays, for the check to report, unless it is a speck.
func (c *climbField) clear(g *Grid) {
	if c.clears == 0 {
		return
	}
	c.lowered = map[int][2]int32{}
	n := g.NX
	for range len(c.tread) {
		changed := false
		for _, f := range c.thin(g, c.clears) {
			foot := c.planes[c.tread[f.level-1]].z0
			to := int32(0)
			for _, k := range f.nodes {
				for _, d := range [4]int{1, n, -1, -n} {
					if l := c.lab[k+d]; l != 0 && c.planes[l].z0 < foot && (to == 0 || c.planes[l].z0 > c.planes[to].z0) {
						to = l
					}
				}
			}
			if to == 0 {
				// A speck of filling that meets the lace only across a node's
				// corner, as Clean's do, goes.
				if len(f.nodes) <= 3 && !slices.ContainsFunc(f.nodes, func(k int) bool { return c.covered(g.At(k%n, k/n)) }) {
					for _, k := range f.nodes {
						g.F[k], c.lab[k], c.drawn[k] = snap*g.H, 0, true
					}
					changed = true
				}
				continue
			}
			for _, k := range f.nodes {
				from := c.lab[k]
				if was, ok := c.lowered[k]; ok {
					from = was[0]
				}
				c.lowered[k] = [2]int32{from, to}
				c.lab[k] = to
			}
			changed = true
		}
		if !changed {
			return
		}
	}
}
