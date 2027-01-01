package physical

import (
	"cmp"
	"math"
	"slices"
)

// segmentDistance is the least distance between segments p1q1 and p2q2
// and the closest points on each (Ericson, Real-Time Collision Detection,
// 5.1.9).
func segmentDistance3(p1, q1, p2, q2 vec3) (float64, vec3, vec3) {
	d1, d2, r := q1.sub(p1), q2.sub(p2), p1.sub(p2)
	a, e, f := d1.dot(d1), d2.dot(d2), d2.dot(r)
	var s, t float64
	clamp := func(x float64) float64 { return math.Max(0, math.Min(1, x)) }
	switch {
	case a == 0 && e == 0:
	case a == 0:
		t = clamp(f / e)
	default:
		c := d1.dot(r)
		if e == 0 {
			s = clamp(-c / a)
		} else {
			b := d1.dot(d2)
			denom := float64(a*e) - float64(b*b)
			if denom > 0 {
				s = clamp((float64(b*f) - float64(c*e)) / denom)
			}
			t = (b*s + f) / e
			if t < 0 {
				t, s = 0, clamp(-c/a)
			} else if t > 1 {
				t, s = 1, clamp((b-c)/a)
			}
		}
	}
	c1, c2 := p1.add(d1.mul(s)), p2.add(d2.mul(t))
	return c1.sub(c2).norm(), c1, c2
}

// nearPair is the closest approach found between two members, or within
// one member between strands far apart along it.
type nearPair struct {
	d      float64
	at     vec3
	found  bool
	a, b   int
	ai, bi int
}

// pairScan is what the centerline pair scan finds. Distances are between
// centerlines; within reach every pair nearer than reach is seen.
type pairScan struct {
	reach   float64
	self    []nearPair           // per member, strands apart by at least sep
	between map[[2]int]*nearPair // per member pair, a < b
	// close are the pairs nearer than reach: places to mark.
	close []nearPair
	tests int
	// cells counts the grid cells the scan filled and looked in.
	cells int
}

// scanPairs finds, among all chords of all members, the pairs nearer than
// reach, bucketed on a grid of that cell size. Chords of one member count
// only where they lie at least sep apart along it (the shorter way round a
// closed member, less their half lengths). A chord longer than 2·reach is
// scanned as equal pieces no longer than that, each keeping its chord's
// index, so that the cells a chord touches grow with its length rather
// than with its bounding box. It stops at lim.Candidates tests, counting
// the pieces first.
func scanPairs(ms []*member, reach, sep float64, lim PathLimits) (*pairScan, error) {
	return scanPairsUntil(ms, reach, sep, lim, nil)
}

// scanPairsUntil is scanPairs, ended early at the first pair stop accepts;
// what it then returns is unfinished.
func scanPairsUntil(ms []*member, reach, sep float64, lim PathLimits, stop func(nearPair) bool) (*pairScan, error) {
	type chord struct {
		a, b   vec3
		lo, hi vec3
		m, i   int
		mid    float64
		half   float64
	}
	var chords []chord
	pieces := 0
	for mi, m := range ms {
		for i := range m.segments() {
			a, b := m.segment(i)
			l := b.sub(a).norm()
			n := 1
			if l > 2*reach {
				n = int(math.Ceil(l / (2 * reach)))
			}
			pieces += n
			if pieces > lim.Candidates {
				return nil, limitError{"centerline pair tests"}
			}
			for j := range n {
				pa, pb := a, b
				if n > 1 {
					pa = a.add(b.sub(a).mul(float64(j) / float64(n)))
					if j+1 < n {
						pb = a.add(b.sub(a).mul(float64(j+1) / float64(n)))
					}
				}
				c := chord{a: pa, b: pb, m: mi, i: i}
				c.mid, c.half = m.s[i]+l*(float64(j)+0.5)/float64(n), l/float64(2*n)
				for k := range 3 {
					c.lo[k], c.hi[k] = math.Min(pa[k], pb[k]), math.Max(pa[k], pb[k])
				}
				chords = append(chords, c)
			}
		}
	}
	cell := reach
	key := func(x float64) int64 { return int64(math.Floor(x / cell)) }
	grid := map[[3]int64][]int32{}
	cells := 0
	for i, c := range chords {
		for x := key(c.lo[0]); x <= key(c.hi[0]); x++ {
			for y := key(c.lo[1]); y <= key(c.hi[1]); y++ {
				for z := key(c.lo[2]); z <= key(c.hi[2]); z++ {
					grid[[3]int64{x, y, z}] = append(grid[[3]int64{x, y, z}], int32(i))
					cells++
				}
			}
		}
	}
	out := &pairScan{reach: reach, self: make([]nearPair, len(ms)), between: map[[2]int]*nearPair{}, cells: cells}
	stamp := make([]int32, len(chords))
	for i := range stamp {
		stamp[i] = -1
	}
	for i, c := range chords {
		for x := key(c.lo[0] - reach); x <= key(c.hi[0]+reach); x++ {
			for y := key(c.lo[1] - reach); y <= key(c.hi[1]+reach); y++ {
				for z := key(c.lo[2] - reach); z <= key(c.hi[2]+reach); z++ {
					out.cells++
					for _, j := range grid[[3]int64{x, y, z}] {
						if int(j) <= i || stamp[j] == int32(i) {
							continue
						}
						stamp[j] = int32(i)
						o := chords[j]
						gap := 0.
						for k := range 3 {
							gap = math.Max(gap, math.Max(o.lo[k]-c.hi[k], c.lo[k]-o.hi[k]))
						}
						if gap >= reach {
							continue
						}
						out.tests++
						if out.tests > lim.Candidates {
							return nil, limitError{"centerline pair tests"}
						}
						if c.m == o.m {
							m := ms[c.m]
							along := math.Abs(c.mid - o.mid)
							if m.closed {
								along = math.Min(along, m.length-along)
							}
							if along-c.half-o.half < sep {
								continue
							}
						}
						d, p, q := segmentDistance3(c.a, c.b, o.a, o.b)
						np := nearPair{d: d, at: p.add(q).mul(0.5), found: true, a: c.m, b: o.m, ai: c.i, bi: o.i}
						var best *nearPair
						if c.m == o.m {
							best = &out.self[c.m]
						} else {
							k := [2]int{min(c.m, o.m), max(c.m, o.m)}
							if out.between[k] == nil {
								out.between[k] = &nearPair{}
							}
							best = out.between[k]
						}
						if !best.found || d < best.d {
							*best = np
						}
						if d < reach {
							out.close = append(out.close, np)
							if stop != nil && stop(np) {
								return out, nil
							}
						}
					}
				}
			}
		}
	}
	return out, nil
}

// nearestFirst puts the nearest pairs first.
func nearestFirst(pairs []nearPair) {
	slices.SortFunc(pairs, func(a, b nearPair) int { return cmp.Compare(a.d, b.d) })
}

// markers keeps up to 64 of the pairs that fail a bound, at least spread
// apart from each other among the same members.
func markers(kind string, pairs []nearPair, fails func(nearPair) bool, spread float64, detail func(nearPair) string, out []PathMarker) []PathMarker {
	for _, p := range pairs {
		if len(out) >= 64 {
			break
		}
		if !fails(p) {
			continue
		}
		near := false
		for _, m := range out {
			if m.Kind == kind && m.Members[0] == p.a && m.Members[1] == p.b && vec3(m.At).sub(p.at).norm() < spread {
				near = true
				break
			}
		}
		if !near {
			out = append(out, PathMarker{Kind: kind, At: p.at, Members: []int{p.a, p.b}, Detail: detail(p)})
		}
	}
	return out
}
