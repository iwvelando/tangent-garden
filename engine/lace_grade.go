package engine

import (
	"math"
	"math/cmplx"
	"slices"
)

// What a lace's heights can be read from (docs/mathematics.md, Graded lace):
// distance in the disk's metric, the generation each tile and side was made
// in, and whether its tiles can alternate. None of it depends on how the
// patch is drawn.

// DiskDistance is the hyperbolic distance between two points of the disk, for
// curvature −1: 2 artanh |(z − w)/(1 − w̄z)|, which is 2 artanh |z| from the
// center. The rim and all beyond it are infinitely far.
func DiskDistance(z, w complex128) float64 {
	if !(rimGap(z) > 0) || !(rimGap(w) > 0) {
		return math.Inf(1)
	}
	return hyperbolic(z, w)
}

// Apply is where the isometry takes a point of the disk.
func (iso LaceIsometry) Apply(z complex128) complex128 { return isometry(iso).apply(z) }

// Farthest is the greatest distance from w to a point of the disk of
// Euclidean radius r about the center: it is reached straight across the
// center from w.
func Farthest(w complex128, r float64) float64 {
	across := complex(-r, 0)
	if a := cmplx.Abs(w); a > 0 {
		across *= w / complex(a, 0)
	}
	return DiskDistance(across, w)
}

// SideGenerations is each side's generation: the earlier of its tiles', in
// EdgeA's order. A tile the patch stops short of is never earlier than the
// one inside, so a deeper patch changes none.
func (r *LaceResult) SideGenerations() []int {
	out := make([]int, len(r.EdgeA))
	for e := range out {
		out[e] = -1
	}
	if len(r.Center) == 0 {
		return out
	}
	p := len(r.Sides) / len(r.Center)
	for k, e := range r.Sides {
		if g := int(r.Depth[k/p]); out[int(e)] < 0 || g < out[int(e)] {
			out[int(e)] = g
		}
	}
	return out
}

// Alternation colors the tiles so that neighbors across every side differ:
// odd says which stand an odd number of steps from the first. That is
// possible exactly when an even number of tiles meets at each corner, since
// the tiles around a corner are a ring, each beside the next, and those rings
// make every other. Otherwise odd is nil and ring the tiles about the first
// corner the patch completes, in order, nil when it completes none: the
// tiling decides, so a patch too small for a whole corner does not alternate
// either.
func (r *LaceResult) Alternation() (odd []bool, ring []int) {
	n := len(r.Center)
	tl, ok := laceTilings[r.Tiling]
	if !ok || n == 0 {
		return nil, nil
	}
	p := len(r.Sides) / n
	sides := make([][2]int, len(r.EdgeA)) // each side's tiles, from 1
	for k, e := range r.Sides {
		s := &sides[int(e)]
		if s[0] == 0 {
			s[0] = k/p + 1
		} else {
			s[1] = k/p + 1
		}
	}
	// beside is the tile across the k-th side listed, −1 for none.
	beside := func(k int) int {
		s := sides[int(r.Sides[k])]
		if s[0] == k/p+1 {
			return s[1] - 1
		}
		return s[0] - 1
	}
	if tl.q%2 != 0 {
		corner := slices.IndexFunc(r.VertexTiles, func(v float64) bool { return int(v) == tl.q })
		if corner < 0 {
			return nil, nil
		}
		first := slices.Index(r.Corners, float64(corner))
		// Each tile has two sides at its corner k, k and k − 1: in by one, out
		// by the other.
		at, from := first/p, -1
		for {
			ring = append(ring, at)
			k := slices.Index(r.Corners[p*at:p*(at+1)], float64(corner))
			next := beside(p*at + k)
			if next == from {
				next = beside(p*at + (k+p-1)%p)
			}
			at, from = next, at
			if at == ring[0] {
				return nil, ring
			}
		}
	}
	odd = make([]bool, n)
	for i := range n {
		odd[i] = int(r.Depth[i])%2 != 0
	}
	for _, s := range sides {
		if s[1] > 0 && odd[s[0]-1] == odd[s[1]-1] {
			return nil, []int{s[0] - 1, s[1] - 1} // never, for these tilings
		}
	}
	return odd, nil
}

// Around is how many tiles meet at each corner of the tiling, 0 for one not in
// the catalog.
func (r *LaceResult) Around() int { return laceTilings[r.Tiling].q }
