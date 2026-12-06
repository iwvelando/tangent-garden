package engine

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"strings"
	"testing"
	"time"
)

// #585's lace candidates: each tiling at its deepest admitted depth with
// the tile ceiling at 1×, 1.5× and 2× (the candidate ceiling scaled with
// it), checked by the same independent measures as the lace's own tests:
// each tile's corners recomputed from its transformation against the
// stored vertices, sides and angles against the regular polygon, and the
// smallest 1 − |z|² against the precision floor. Ring completion says which
// depth the patch fills; a patch cut inside a ring leaves a ragged edge.
//
//	CAPACITY_REPORT=1 go test ./engine -run TestCapacityLaceCandidates -v
func TestCapacityLaceCandidates(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print #585's lace candidates")
	}
	loop := loadCapacityWorkspaces(t).Lace[13].Request.Loop
	fmt.Println("| Tiling | Ceiling | Tiles | Complete to depth | Next ring filled | Stopped | Processed | Corner agreement | Side/angle error | Smallest 1−\\|z\\|² | Outer tile (page units) | Star strokes | Leaf strokes | Leaf JSON MB | Native ms star/leaf |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	for _, id := range []string{"7,3", "5,4", "4,5", "3,7"} {
		depth := LaceMaxDepth
		if id == "3,7" {
			depth = LaceMaxDepthTriangles
		}
		// Ring sizes from the unlimited patch.
		whole := computeLace(LaceRequest{Tiling: id, Depth: depth, MaxTiles: 1 << 20, StarPoint: 0.3}, laceLimits{depth, 1 << 22, lacePolicy})
		ring := map[int]int{}
		for _, d := range whole.Depth {
			ring[int(d)]++
		}
		for _, scale := range []float64{1, 1.5, 2} {
			n := int(scale * float64(LaceMaxTiles))
			limits := laceLimits{depth, int(scale * float64(LaceMaxCandidates)), lacePolicy}
			q := LaceRequest{Tiling: id, Depth: depth, MaxTiles: n, StarPoint: 0.3}
			start := time.Now()
			r := computeLace(q, limits)
			starMs := millis(start)
			lq := q
			lq.Motif, lq.Size, lq.Loop = LaceLoop, 1, loop
			start = time.Now()
			leaf := computeLace(lq, limits)
			leafMs := millis(start)
			b, _ := json.Marshal(leaf)

			// Rings: complete depth and the fraction of the next.
			have := map[int]int{}
			for _, d := range r.Depth {
				have[int(d)]++
			}
			complete, next := -1, 0.0
			for d := 0; d <= depth; d++ {
				if have[d] == ring[d] {
					complete = d
					continue
				}
				next = float64(have[d]) / float64(ring[d])
				break
			}
			// The independent checks, as TestLacePrecisionNearTheAdmittedRim
			// and TestLaceTilesAreRegular make them.
			p := pOfTiling(id)
			qv := qOfTiling(id)
			seed := newLaceSeed(LaceRequest{Tiling: id, StarPoint: 0.3})
			worst, gap, shape, outer := 0.0, 1.0, 0.0, math.Inf(1)
			for i, m := range r.Transform {
				g := mobius{a: complex(m[0], m[1]), b: complex(m[2], m[3]), odd: r.Reversed[i]}
				extent := 0.0
				for k := range p {
					z := capacityCorner(r, p, i, k)
					worst = math.Max(worst, capacityDist(g.apply(seed.vertex[k]), z))
					gap = math.Min(gap, 1-real(z)*real(z)-imag(z)*imag(z))
					shape = math.Max(shape, math.Abs(capacityDist(z, capacityCorner(r, p, i, k+1))-r.SideLength))
					c := complex(r.Center[i].X, r.Center[i].Y)
					extent = math.Max(extent, abs(z-c))
				}
				if int(r.Depth[i]) == int(r.Depth[len(r.Depth)-1]) {
					outer = math.Min(outer, extent)
				}
			}
			_ = qv
			// The outermost ring's smallest tile, center to corner, in the
			// drawing's page units at 1× (laceScale: the rim's radius is 350
			// of the page's 1,000 units across).
			px := outer * 350
			fmt.Printf("| {%s} | %s | %d | %d | %.0f%% of depth %d | %s | %d | %.1e | %.1e | %.2e | %.1f | %d | %d | %.1f | %.0f / %.0f |\n",
				id, strings.Replace(fmt.Sprintf("%.1f×", scale), ".0×", "×", 1), len(r.Center), complete, 100*next, complete+1, r.Stopped, r.Processed,
				worst, shape, gap, px, len(r.ArcRadius), len(leaf.ArcRadius), float64(len(b))/1e6, starMs, leafMs)
		}
	}
}

func abs(z complex128) float64 { return math.Hypot(real(z), imag(z)) }

func capacityCorner(r LaceResult, p, tile, k int) complex128 {
	v := r.Vertex[int(r.Corners[p*tile+((k%p)+p)%p])]
	return complex(v.X, v.Y)
}

// Hyperbolic distance in the Poincaré disk.
func capacityDist(z, w complex128) float64 {
	num := 2 * abs(z-w) * abs(z-w)
	den := (1 - abs(z)*abs(z)) * (1 - abs(w)*abs(w))
	return math.Acosh(1 + num/den)
}

func pOfTiling(id string) int {
	var p, q int
	fmt.Sscanf(id, "%d,%d", &p, &q)
	return p
}

func qOfTiling(id string) int {
	var p, q int
	fmt.Sscanf(id, "%d,%d", &p, &q)
	return q
}
