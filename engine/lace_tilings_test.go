package engine

import (
	"math"
	"math/cmplx"
	"strconv"
	"strings"
	"testing"
)

// Issue #389's research: further regular tilings {p,q}. The checks here
// take p and q from the tiling's name, not from the generator, and compare
// the shipped generator with the exact one in lace_exact_test.go.

var researchTilings = []string{"7,3", "5,4", "4,5", "3,7"}

// deepest is the depth limit the tiling's patches admit: 8, or 11 for
// {3,7}, whose rings grow so slowly that only depth 11 lets the default tile
// limit, not the depth, end its patch. Written out here, independent of
// the generator's table.
var deepest = map[string]int{"7,3": 8, "5,4": 8, "4,5": 8, "3,7": 11}

// laceDefaultTiles is the page's default tile limit (web/lace/model.ts,
// defaultLace.maxTiles), half the ceiling; each tiling opens at its deepest
// ring complete within it.
const laceDefaultTiles = 1000

func tilingPQ(t testing.TB, id string) (int, int) {
	t.Helper()
	parts := strings.Split(id, ",")
	if len(parts) != 2 {
		t.Fatalf("tiling %q", id)
	}
	p, err1 := strconv.Atoi(parts[0])
	q, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil {
		t.Fatalf("tiling %q", id)
	}
	return p, q
}

func tiling(id string, depth, maxTiles int, starPoint float64) LaceRequest {
	return LaceRequest{Tiling: id, Depth: depth, MaxTiles: maxTiles, StarPoint: starPoint}
}

// The shipped generator and the exact one make the same patch: the same
// tiles in the same order with the same parents and sides crossed, the
// same corners and sides as identities, the same counts of tiles around
// each, and the same counters, at every cutoff. Every tile's distance from
// the center agrees with the exact one.
func TestLaceAgreesWithExactGenerator(t *testing.T) {
	for _, id := range researchTilings {
		p, q := tilingPQ(t, id)
		cuts := [][2]int{{0, 1}, {1, 1000}, {2, 3}, {3, 50}, {4, 1000}, {5, 400}, {6, 1000}, {8, 1000}, {8, 777}, {8, LaceMaxTiles}}
		if d := deepest[id]; d > 8 {
			cuts = append(cuts, [2]int{d - 1, 1000}, [2]int{d, 1000}, [2]int{d, 999}, [2]int{d, LaceMaxTiles})
		}
		for _, cut := range cuts {
			r := mustLace(t, tiling(id, cut[0], cut[1], 0.3))
			x := exactGenerate(p, q, cut[0], cut[1], LaceMaxCandidates)
			name := id + " depth " + strconv.Itoa(cut[0]) + " limit " + strconv.Itoa(cut[1])
			compareExact(t, name, p, r, x)
		}
	}
}

func compareExact(t *testing.T, name string, p int, r LaceResult, x *exactLace) {
	t.Helper()
	n := len(r.Center)
	if n != len(x.center) {
		t.Fatalf("%s: %d tiles, exact %d", name, n, len(x.center))
	}
	for i := range n {
		if int(r.Depth[i]) != x.depth[i] || int(r.Parent[i]) != x.parent[i] || int(r.Via[i]) != x.via[i] {
			t.Fatalf("%s: tile %d depth %v parent %v via %v, exact %d %d %d", name, i, r.Depth[i], r.Parent[i], r.Via[i], x.depth[i], x.parent[i], x.via[i])
		}
		if r.Reversed[i] != (x.depth[i]%2 == 1) {
			t.Fatalf("%s: tile %d reversed %v at depth %d", name, i, r.Reversed[i], x.depth[i])
		}
	}
	// Vertex and edge indices name exact identities one to one.
	vertexOf, edgeOf := map[int]string{}, map[int]string{}
	byVertex, byEdge := map[string]int{}, map[string]int{}
	match := func(kind string, m map[int]string, back map[string]int, index int, key string) {
		if k, ok := m[index]; ok && k != key {
			t.Fatalf("%s: %s %d is two exact points", name, kind, index)
		}
		if j, ok := back[key]; ok && j != index {
			t.Fatalf("%s: exact %s is both %d and %d", name, kind, j, index)
		}
		m[index], back[key] = key, index
	}
	for i := range n {
		for k := range p {
			match("vertex", vertexOf, byVertex, int(r.Corners[p*i+k]), x.corners[i][k])
			match("edge", edgeOf, byEdge, int(r.Sides[p*i+k]), x.sides[i][k])
		}
	}
	if len(vertexOf) != len(r.Vertex) || len(edgeOf) != len(r.EdgeA) {
		t.Fatalf("%s: %d of %d vertices and %d of %d edges are corners and sides", name, len(vertexOf), len(r.Vertex), len(edgeOf), len(r.EdgeA))
	}
	for v, key := range vertexOf {
		if int(r.VertexTiles[v]) != x.vertexTiles[key] {
			t.Fatalf("%s: vertex %d has %v tiles, exact %d", name, v, r.VertexTiles[v], x.vertexTiles[key])
		}
	}
	for e, key := range edgeOf {
		if int(r.EdgeTiles[e]) != x.edgeTiles[key] {
			t.Fatalf("%s: edge %d has %v tiles, exact %d", name, e, r.EdgeTiles[e], x.edgeTiles[key])
		}
	}
	if r.Processed != x.processed || r.Duplicates != x.duplicate || r.Omitted.Depth != x.omitted ||
		r.Omitted.Precision != 0 || r.Stopped != x.stopped || r.Pending != x.pending {
		t.Fatalf("%s: processed %d, duplicates %d, omitted %+v, stopped %q with %d pending; exact %d, %d, %d, %q, %d",
			name, r.Processed, r.Duplicates, r.Omitted, r.Stopped, r.Pending, x.processed, x.duplicate, x.omitted, x.stopped, x.pending)
	}
	worst := 0.0
	for i := range n {
		c := cz(r.Center[i])
		got := 2 * math.Atanh(math.Hypot(real(c), imag(c)))
		want := math.Acosh(x.coshFromCenter(i))
		worst = math.Max(worst, math.Abs(got-want))
	}
	if worst > laceBudget {
		t.Errorf("%s: distances from the center within %v of exact, budget %v", name, worst, laceBudget)
	}
}

// Ring sizes: {7,3} and {5,4} hold p·F(2n) tiles at depth n ≥ 1, F the
// Fibonacci numbers; every tiling's rings are the exact generator's, and
// a depth's omissions are the next ring, each tile counted once.
func TestLaceTilingRings(t *testing.T) {
	fib := []int{0, 1}
	for len(fib) < 20 {
		fib = append(fib, fib[len(fib)-1]+fib[len(fib)-2])
	}
	for _, id := range researchTilings {
		p, q := tilingPQ(t, id)
		x := exactGenerate(p, q, deepest[id]+1, 1<<20, 1<<22)
		ring := make([]int, deepest[id]+2)
		for _, d := range x.depth {
			ring[d]++
		}
		if id == "7,3" || id == "5,4" {
			for n := 1; n < len(ring); n++ {
				if ring[n] != p*fib[2*n] {
					t.Errorf("%s: exact ring %d holds %d, want %d·F(%d) = %d", id, n, ring[n], p, 2*n, p*fib[2*n])
				}
			}
		}
		for d := 0; d <= deepest[id]; d++ {
			r := computeLace(tiling(id, d, 1<<20, 0.3), laceLimits{d, 1 << 22, lacePolicy})
			count := make([]int, d+1)
			for _, v := range r.Depth {
				count[int(v)]++
			}
			for n := range count {
				if count[n] != ring[n] {
					t.Fatalf("%s depth %d: ring %d holds %d, exact %d", id, d, n, count[n], ring[n])
				}
			}
			if r.Omitted.Depth != ring[d+1] || r.Omitted.Precision != 0 || r.Stopped != "" {
				t.Errorf("%s depth %d omits %+v, stopped %q; want %d beyond depth", id, d, r.Omitted, r.Stopped, ring[d+1])
			}
		}
		// The deepest supported depth is the first at which the default
		// tile limit ends the patch, or deeper. At the ceiling the limit
		// still ends the others' deepest patches, and {3,7}'s whole depth
		// 11 fits.
		total := 0
		for n := 0; n < deepest[id]; n++ {
			total += ring[n]
		}
		if total+ring[deepest[id]] <= laceDefaultTiles {
			t.Errorf("%s: depth %d holds every tile within the default %d-tile limit", id, deepest[id], laceDefaultTiles)
		}
		if id == "3,7" && total > laceDefaultTiles {
			t.Errorf("%s: depth %d already exceeds the default tile limit, so the bound is deeper than needed", id, deepest[id]-1)
		}
		if whole := total + ring[deepest[id]]; (id == "3,7") != (whole <= LaceMaxTiles) {
			t.Errorf("%s: depth %d holds %d tiles against the %d-tile ceiling", id, deepest[id], whole, LaceMaxTiles)
		}
		t.Logf("%s rings %v", id, ring)
	}
}

// A smaller tile limit gives the breadth-first prefix of a larger one, so
// tile numbers and addresses survive changed cutoffs; and the candidate
// ceiling never binds before the tile limit.
func TestLaceTilingLimitPrefix(t *testing.T) {
	for _, id := range researchTilings {
		p, _ := tilingPQ(t, id)
		full := mustLace(t, tiling(id, deepest[id], LaceMaxTiles, 0.3))
		for _, n := range []int{1, 2, 9, 100, 333, 1000} {
			if n > len(full.Center) {
				continue
			}
			r := mustLace(t, tiling(id, deepest[id], n, 0.3))
			if len(r.Center) != n || !reflectEqual(r.Center, full.Center[:n]) || !reflectEqual(r.Parent, full.Parent[:n]) ||
				!reflectEqual(r.Via, full.Via[:n]) || !reflectEqual(r.ArcStart, full.ArcStart[:2*p*n]) {
				t.Errorf("%s: limit %d is not the breadth-first prefix", id, n)
			}
		}
		if full.Processed > p*LaceMaxTiles || full.Processed >= LaceMaxCandidates {
			t.Errorf("%s: %d tiles examined %d candidates", id, len(full.Center), full.Processed)
		}
	}
}

// With the production policy, an unlimited patch to the deepest supported
// depth is resolved without any omission for precision, and is the exact
// generator's patch.
func TestLaceTilingPrecisionAtDeepest(t *testing.T) {
	for _, id := range researchTilings {
		p, q := tilingPQ(t, id)
		d := deepest[id]
		r := computeLace(tiling(id, d, 1<<20, 0.3), laceLimits{d, 1 << 22, lacePolicy})
		x := exactGenerate(p, q, d, 1<<20, 1<<22)
		if r.Omitted.Precision != 0 || len(r.Center) != len(x.center) {
			t.Errorf("%s depth %d unlimited: %d tiles (exact %d), %d left out for precision", id, d, len(r.Center), len(x.center), r.Omitted.Precision)
		}
	}
}

// Duality: bringing a corner of a {p,q} patch to the disk's center and
// turning it half a turn lays its tile centers on the {q,p} tiling's
// vertices and its vertices on that tiling's tile centers, wherever both
// finite patches are complete. Both are measured from the returned
// geometry, within the budget in hyperbolic distance.
func TestLaceDuals(t *testing.T) {
	for _, pair := range [][2]string{{"5,4", "4,5"}, {"4,5", "5,4"}, {"7,3", "3,7"}} {
		src := mustLace(t, tiling(pair[0], 8, 1000, 0.3))
		iso := LaceIsometry{Offset: src.VertexRadius, Direction: math.Pi / 2, Rotation: math.Pi}
		a := mustLace(t, LaceRequest{Tiling: pair[0], Depth: 8, MaxTiles: 1000, StarPoint: 0.3, Isometry: &iso})
		b := mustLace(t, tiling(pair[1], 8, 1000, 0.3))
		// Points well inside both patches' complete disks.
		reach := 0.98 * math.Min(a.Coverage.Radius, b.Coverage.Radius)
		if reach < 0.5 {
			t.Fatalf("%v: complete only to radius %v", pair, reach)
		}
		match := func(what string, from, to []Vec) int {
			n := 0
			for _, z := range from {
				if math.Hypot(z.X, z.Y) > reach {
					continue
				}
				n++
				best := math.Inf(1)
				for _, w := range to {
					best = math.Min(best, dist(cz(z), cz(w)))
				}
				if best > laceBudget {
					t.Errorf("%v: %s at %v is %v from the nearest", pair, what, z, best)
					return n
				}
			}
			return n
		}
		n1 := match("a moved vertex", a.Vertex, b.Center)
		n2 := match("a dual tile center", b.Center, a.Vertex)
		n3 := match("a moved tile center", a.Center, b.Vertex)
		n4 := match("a dual vertex", b.Vertex, a.Center)
		if n1 != n2 || n3 != n4 || n1 < 20 || n3 < 20 {
			t.Errorf("%v: within radius %.3f, %d vertices against %d centers and %d centers against %d vertices", pair, reach, n1, n2, n3, n4)
		}
		t.Logf("%v: within radius %.3f, %d vertex–center and %d center–vertex pairs", pair, reach, n1, n3)
	}
}

func reflectEqual[T comparable](a, b []T) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// Identity: a tile reached by two paths of reflections is placed by two
// transformations that differ by a symmetry of the seed, relabeling its
// corners. Reflecting each tile's corners across each of its sides gives
// the corners its neighbor there would have through that path, and
// comparing them with the neighbor's stored corners reads off the
// relabeling. Each is a symmetry of the p-gon, and together they generate
// the seed symmetries the side reflections contain, the kernel of setting
// the side reflection to 1 in the (p, q, 2) triangle group. For odd q,
// (corner mirror · side reflection)^q = 1 then forces the corner mirror
// to 1, so the kernel holds the corner mirrors and the rotations they
// generate: all 2p when p is odd too ({7,3}, {3,7}), and for {4,5} the
// identity, the half turn and the two diagonals. For even q nothing is
// forced: {5,4}'s holds the identity alone.
func TestLaceTileRelabelings(t *testing.T) {
	want := map[string]int{"7,3": 14, "5,4": 1, "4,5": 4, "3,7": 6}
	for _, id := range researchTilings {
		p, _ := tilingPQ(t, id)
		r := mustLace(t, tiling(id, deepest[id], 1000, 0.3))
		byEdge := map[int][]int{}
		for i := range r.Center {
			for k := range p {
				e := int(r.Sides[p*i+k])
				byEdge[e] = append(byEdge[e], i)
			}
		}
		seen := map[[8]int]bool{}
		for i := range r.Center {
			for j := range p {
				e := int(r.Sides[p*i+j])
				n := -1
				for _, x := range byEdge[e] {
					if x != i {
						n = x
					}
				}
				if n < 0 {
					continue
				}
				var perm [8]int
				for k := range p {
					w := reflectAcross(r, e, corner(r, i, k))
					perm[k] = -1
					for m := range p {
						if dist(w, corner(r, n, m)) < 1e-9 {
							perm[k] = m
						}
					}
				}
				// A symmetry of the p-gon: k ↦ a + k or a − k, mod p.
				shift, flip := true, true
				for k := range p {
					shift = shift && perm[k] == (perm[0]+k)%p
					flip = flip && perm[k] == ((perm[0]-k)%p+p)%p
				}
				if !shift && !flip {
					t.Fatalf("%s: tile %d's side %d relabels its neighbor's corners by %v", id, i, j, perm[:p])
				}
				seen[perm] = true
			}
		}
		// The group the relabelings generate.
		group := map[[8]int]bool{}
		for g := range seen {
			group[g] = true
		}
		for grown := true; grown; {
			grown = false
			for a := range group {
				for b := range seen {
					var c [8]int
					for k := range p {
						c[k] = b[a[k]]
					}
					if !group[c] {
						group[c], grown = true, true
					}
				}
			}
		}
		if len(group) != want[id] {
			t.Errorf("%s: the relabelings generate %d symmetries, want %d", id, len(group), want[id])
		}
	}
}

// reflectAcross reflects z in edge e's geodesic: inversion in its circle,
// or reflection in its diameter.
func reflectAcross(r LaceResult, e int, z complex128) complex128 {
	if r.EdgeStraight[e] {
		a := cz(r.Vertex[int(r.EdgeA[e])])
		if cmplx.Abs(a) < 1e-9 {
			a = cz(r.Vertex[int(r.EdgeB[e])])
		}
		u := a / complex(cmplx.Abs(a), 0)
		return u * u * cmplx.Conj(z)
	}
	c, rho := cz(r.EdgeCenter[e]), r.EdgeRadius[e]
	return c + complex(rho*rho, 0)/cmplx.Conj(z-c)
}
