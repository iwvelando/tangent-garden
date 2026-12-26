package engine

import (
	"math"
	"math/cmplx"
	"math/rand/v2"
	"testing"
)

// metricLength integrates the disk's metric 2|dz|/(1 − |z|²) along the
// geodesic from z to w, found as the image of a diameter: the definition of
// distance, with neither artanh nor asinh in it.
func metricLength(z, w complex128) float64 {
	// Bring z to the center; the geodesic is then a straight radius.
	to := (w - z) / (1 - cmplx.Conj(z)*w)
	back := func(v complex128) complex128 { return (v + z) / (1 + cmplx.Conj(z)*v) }
	const n = 4000
	length := 0.0
	at := func(k float64) complex128 { return back(to * complex(k/n, 0)) }
	for k := range n {
		a, b := at(float64(k)), at(float64(k)+1)
		m := at(float64(k) + 0.5)
		length += 2 * cmplx.Abs(b-a) / (1 - real(m*cmplx.Conj(m)))
	}
	return length
}

// The distance is the metric's own, 2 artanh r from the center, the same
// after any isometry moves both points, and infinite at the ideal boundary.
func TestDiskDistance(t *testing.T) {
	for _, r := range []float64{0, 1e-9, 0.1, 0.5, 0.9, 0.99} {
		if got, want := DiskDistance(cmplx.Rect(r, 1.1), 0), 2*math.Atanh(r); math.Abs(got-want) > 1e-12*(1+want) {
			t.Errorf("%g from the center: %g, want %g", r, got, want)
		}
	}
	rng := rand.New(rand.NewPCG(7, 79))
	point := func(most float64) complex128 {
		return cmplx.Rect(most*math.Sqrt(rng.Float64()), 2*math.Pi*rng.Float64())
	}
	for range 200 {
		z, w := point(0.95), point(0.95)
		d := DiskDistance(z, w)
		if got := metricLength(z, w); math.Abs(got-d) > 1e-5*(1+d) {
			t.Fatalf("%.3f to %.3f: %g, integrated %g", z, w, d, got)
		}
		iso := LaceIsometry{Offset: 0.8 * rng.Float64(), Direction: 6 * rng.Float64(), Rotation: 6 * rng.Float64()}
		if got := DiskDistance(iso.Apply(z), iso.Apply(w)); math.Abs(got-d) > 1e-9*(1+d) {
			t.Fatalf("moved by %+v, %g becomes %g", iso, d, got)
		}
		// Reflections are isometries too.
		if got := DiskDistance(cmplx.Conj(z), cmplx.Conj(w)); math.Abs(got-d) > 1e-12*(1+d) {
			t.Fatalf("mirrored, %g becomes %g", d, got)
		}
	}
	for _, z := range []complex128{1, 1i, -1, 1.5} {
		if d := DiskDistance(z, 0.3); !math.IsInf(d, 1) {
			t.Errorf("the ideal point %v is %g away", z, d)
		}
	}
}

// Apply is the isometry that places the patch: it takes the first tile's
// center where the result has it.
func TestLaceIsometryApplies(t *testing.T) {
	iso := LaceIsometry{Offset: 0.4, Direction: 0.7, Rotation: 2}
	still, err := ComputeLace(LaceRequest{Tiling: "7,3", Depth: 2, MaxTiles: 200, StarPoint: 0.5})
	if err != nil {
		t.Fatal(err)
	}
	moved, err := ComputeLace(LaceRequest{Tiling: "7,3", Depth: 2, MaxTiles: 200, StarPoint: 0.5, Isometry: &iso})
	if err != nil {
		t.Fatal(err)
	}
	for i, c := range still.Center {
		if got, want := iso.Apply(complex(c.X, c.Y)), moved.Center[i]; cmplx.Abs(got-complex(want.X, want.Y)) > 1e-12 {
			t.Fatalf("tile %d goes to %v, the patch has it at %v", i, got, want)
		}
	}
}

// walked is each tile's steps from the first across declared sides, and its
// neighbors, from Sides alone.
func walked(r *LaceResult) (steps []int, beside [][]int) {
	n := len(r.Center)
	p := len(r.Sides) / n
	by := map[int][]int{}
	for i := range n {
		for _, e := range r.Sides[p*i : p*(i+1)] {
			by[int(e)] = append(by[int(e)], i)
		}
	}
	beside = make([][]int, n)
	for _, of := range by {
		if len(of) == 2 {
			beside[of[0]], beside[of[1]] = append(beside[of[0]], of[1]), append(beside[of[1]], of[0])
		}
	}
	steps = make([]int, n)
	for i := range steps {
		steps[i] = -1
	}
	steps[0] = 0
	for queue := []int{0}; len(queue) > 0; queue = queue[1:] {
		for _, j := range beside[queue[0]] {
			if steps[j] < 0 {
				steps[j] = steps[queue[0]] + 1
				queue = append(queue, j)
			}
		}
	}
	return steps, beside
}

// {5,4} colors tile about tile, and only it does: every side parts a high
// tile from a low one. The other three return the ring of tiles about one
// corner, each beside the next, odd in number.
func TestLaceAlternation(t *testing.T) {
	for id, tl := range laceTilings {
		for _, iso := range []*LaceIsometry{nil, {Offset: 0.5, Direction: 1, Rotation: 0.4}} {
			r, err := ComputeLace(LaceRequest{Tiling: id, Depth: 5, MaxTiles: 1000, StarPoint: 0.5, Isometry: iso})
			if err != nil {
				t.Fatal(err)
			}
			steps, beside := walked(&r)
			for i, s := range steps {
				if float64(s) != r.Depth[i] {
					t.Fatalf("{%s} tile %d: %d steps across sides, generation %v", id, i, s, r.Depth[i])
				}
			}
			odd, ring := r.Alternation()
			if id == "5,4" {
				if ring != nil || len(odd) != len(r.Center) || odd[0] {
					t.Fatalf("{%s} does not alternate: %v", id, ring)
				}
				for i, of := range beside {
					for _, j := range of {
						if odd[i] == odd[j] {
							t.Fatalf("{%s} neighbors %d and %d match", id, i, j)
						}
					}
				}
				continue
			}
			if odd != nil || len(ring) != tl.q || len(ring)%2 == 0 {
				t.Fatalf("{%s}: colors %v, ring %v", id, odd != nil, ring)
			}
			for k, i := range ring {
				next, found := ring[(k+1)%len(ring)], false
				for _, j := range beside[i] {
					found = found || j == next
				}
				if !found {
					t.Fatalf("{%s} ring %v: %d is not beside %d", id, ring, i, next)
				}
			}
		}
	}
}

// A patch too small to hold a whole corner has no odd ring of its own, and
// still does not alternate: the tiling decides, not where the patch ends.
func TestLaceAlternationIsTheTilings(t *testing.T) {
	for id, most := range map[string]int{"7,3": 0, "3,7": 2, "4,5": 1, "5,4": 8} {
		for depth := 0; depth <= most; depth++ {
			r, err := ComputeLace(LaceRequest{Tiling: id, Depth: depth, MaxTiles: 1000, StarPoint: 0.5})
			if err != nil {
				t.Fatal(err)
			}
			odd, ring := r.Alternation()
			if can := id == "5,4"; (odd != nil) != can || ring != nil {
				t.Errorf("{%s} to depth %d: alternates %v, ring %v", id, depth, odd != nil, ring)
			}
		}
	}
}

// A side's generation is the earlier of its two tiles', and a deeper patch
// changes neither it nor any tile's.
func TestLaceSideGenerations(t *testing.T) {
	for id := range laceTilings {
		shallow, err := ComputeLace(LaceRequest{Tiling: id, Depth: 3, MaxTiles: 2000, StarPoint: 0.5})
		if err != nil {
			t.Fatal(err)
		}
		deep, err := ComputeLace(LaceRequest{Tiling: id, Depth: 5, MaxTiles: 2000, StarPoint: 0.5})
		if err != nil {
			t.Fatal(err)
		}
		a, b := shallow.SideGenerations(), deep.SideGenerations()
		if len(a) != len(shallow.EdgeA) || len(b) != len(deep.EdgeA) {
			t.Fatalf("{%s}: %d and %d sides", id, len(a), len(b))
		}
		p := len(shallow.Sides) / len(shallow.Center)
		for i := range shallow.Center {
			if shallow.Depth[i] != deep.Depth[i] {
				t.Fatalf("{%s} tile %d changes generation", id, i)
			}
			for k := range p {
				e, f := int(shallow.Sides[p*i+k]), int(deep.Sides[p*i+k])
				if a[e] != b[f] || float64(a[e]) > shallow.Depth[i] {
					t.Fatalf("{%s} tile %d side %d: generation %d, deeper %d, its tile's %v", id, i, k, a[e], b[f], shallow.Depth[i])
				}
			}
		}
	}
}
