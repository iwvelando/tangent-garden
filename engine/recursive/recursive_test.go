package recursive

import (
	"errors"
	"math"
	"math/cmplx"
	"runtime"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// The checks below build their expectations from the definitions in
// docs/mathematics.md (Recursive geometry), independently of the
// generator's child-from-parent construction: the seed triangle's vertices,
// the maps as complex affine z ↦ az + b, and their composition along a
// node's address.

// The seed triangle: circumradius 1 about the origin, counterclockwise.
var seedZ = [3]complex128{complex(0, 1), complex(-s3/2, -0.5), complex(s3/2, -0.5)}

type affine struct{ a, b complex128 }

func (f affine) at(z complex128) complex128 { return f.a*z + f.b }

// then is f ∘ g.
func (f affine) then(g affine) affine { return affine{f.a * g.a, f.a*g.b + f.b} }

var identity = affine{1, 0}

// sierpinskiMap is fᵢ(z) = vᵢ + r(z − vᵢ).
func sierpinskiMap(i int, r float64) affine {
	return affine{complex(r, 0), complex(1-r, 0) * seedZ[i]}
}

// kochMap is φⱼ on the unit segment [0, 1]: thirds, the second turned by
// −60° and the third by +60°, so the bump lies to the right of travel.
func kochMap(j int) affine {
	w := cmplx.Exp(complex(0, -math.Pi/3))
	switch j {
	case 0:
		return affine{1.0 / 3, 0}
	case 1:
		return affine{w / 3, 1.0 / 3}
	case 2:
		return affine{cmplx.Conj(w) / 3, 1.0/3 + w/3}
	default:
		return affine{1.0 / 3, 2.0 / 3}
	}
}

// kochSeed is Sₑ, the unit segment onto the seed triangle's edge e,
// traversed counterclockwise.
func kochSeed(e int) affine {
	p, q := seedZ[e], seedZ[(e+1)%3]
	return affine{q - p, p}
}

func mustCompute(t *testing.T, q Request) Result {
	t.Helper()
	r, err := Compute(q)
	if err != nil {
		t.Fatalf("%+v: %v", q, err)
	}
	return r
}

// address follows parents back to the seed: for Sierpiński the map
// indices, for Koch the seed edge first, then the map indices.
func address(r Result, i int) []int {
	var out []int
	for i >= 0 {
		out = append([]int{int(r.Map[i])}, out...)
		i = int(r.Parent[i])
	}
	if r.Family == Sierpinski {
		out = out[1:]
	}
	return out
}

// composite is the address's map: f_{a₁} ∘ … ∘ f_{aₖ}, or for Koch
// S_e ∘ φ_{j₁} ∘ … ∘ φ_{jₖ}.
func composite(r Result, a []int) affine {
	f := identity
	if r.Family == Koch {
		f = kochSeed(a[0])
		a = a[1:]
	}
	for _, s := range a {
		if r.Family == Koch {
			f = f.then(kochMap(s))
		} else {
			f = f.then(sierpinskiMap(s, r.Ratio))
		}
	}
	return f
}

func point(r Result, i, k int) complex128 {
	n := 2 * r.Arity
	return complex(r.Points[i*n+2*k], r.Points[i*n+2*k+1])
}

func near(a, b complex128, tol float64) bool { return cmplx.Abs(a-b) <= tol }

func TestSierpinskiSeed(t *testing.T) {
	r := mustCompute(t, Request{Family: Sierpinski, Generation: 0, Ratio: 0.5})
	if r.Primitives != 1 || r.Nodes != 1 || len(r.Points) != 6 {
		t.Fatalf("primitives %d nodes %d points %d", r.Primitives, r.Nodes, len(r.Points))
	}
	for k := range 3 {
		if point(r, 0, k) != seedZ[k] {
			t.Errorf("vertex %d = %v, want %v", k, point(r, 0, k), seedZ[k])
		}
	}
	if r.Parent[0] != -1 || r.Version != Version {
		t.Errorf("parent %d version %q", r.Parent[0], r.Version)
	}
}

// Generation 1 at both ratio endpoints, against coordinates worked by hand.
func TestSierpinskiFirstGenerationExact(t *testing.T) {
	h := s3 / 2
	cases := []struct {
		ratio float64
		piece int
		want  [3]complex128
	}{
		// r = 1/2: the corner triangle at the top vertex, its other
		// vertices the midpoints of the two sides meeting there.
		{0.5, 0, [3]complex128{complex(0, 1), complex(-h/2, 0.25), complex(h/2, 0.25)}},
		{0.5, 2, [3]complex128{complex(h/2, 0.25), complex(0, -0.5), complex(h, -0.5)}},
		// r = 1/4 toward the lower-left vertex.
		{0.25, 1, [3]complex128{complex(-3*s3/8, -1.0/8), complex(-h, -0.5), complex(-s3/4, -0.5)}},
	}
	for _, c := range cases {
		r := mustCompute(t, Request{Family: Sierpinski, Generation: 1, Ratio: c.ratio})
		i := r.Levels[1] + c.piece
		for k := range 3 {
			if !near(point(r, i, k), c.want[k], 1e-15) {
				t.Errorf("r=%v piece %d vertex %d = %v, want %v", c.ratio, c.piece, k, point(r, i, k), c.want[k])
			}
		}
	}
}

func TestKochFirstGenerationExact(t *testing.T) {
	r := mustCompute(t, Request{Family: Koch, Generation: 1})
	// The hexagram: twelve vertices, all at distance 1/√3 or 1 from the
	// center, alternating, starting at the top vertex.
	if r.Primitives != 12 {
		t.Fatalf("primitives %d", r.Primitives)
	}
	for i := range 12 {
		p := point(r, r.Levels[1]+i, 0)
		want := 1.0
		if i%2 == 1 {
			want = 1 / s3
		}
		if math.Abs(cmplx.Abs(p)-want) > 1e-15 {
			t.Errorf("vertex %d at distance %v, want %v", i, cmplx.Abs(p), want)
		}
	}
	// The first bump, on the edge from the top vertex to the lower left,
	// points outward to (−√3/2, 1/2).
	if b := point(r, r.Levels[1]+1, 1); !near(b, complex(-s3/2, 0.5), 1e-15) {
		t.Errorf("first bump at %v", b)
	}
}

func TestCountsAndTree(t *testing.T) {
	for _, fam := range []struct {
		family             string
		max, seeds, branch int
	}{{Sierpinski, MaxSierpinski, 1, 3}, {Koch, MaxKoch, 3, 4}} {
		for n := 0; n <= fam.max; n++ {
			r := mustCompute(t, Request{Family: fam.family, Generation: n, Ratio: 0.5})
			want, nodes := fam.seeds, 0
			for k := 0; k <= n; k++ {
				if r.Levels[k] != nodes {
					t.Fatalf("%s %d: level %d starts at %d, want %d", fam.family, n, k, r.Levels[k], nodes)
				}
				nodes += want
				if k < n {
					want *= fam.branch
				}
			}
			if r.Primitives != want || r.Nodes != nodes || r.Levels[n+1] != nodes {
				t.Fatalf("%s %d: primitives %d nodes %d, want %d %d", fam.family, n, r.Primitives, r.Nodes, want, nodes)
			}
			if len(r.Parent) != nodes || len(r.Map) != nodes || len(r.Generation) != nodes || len(r.Points) != 2*r.Arity*nodes {
				t.Fatalf("%s %d: array lengths", fam.family, n)
			}
			for i := range nodes {
				g := int(r.Generation[i])
				if i < r.Levels[g] || i >= r.Levels[g+1] {
					t.Fatalf("%s %d: node %d generation %d", fam.family, n, i, g)
				}
				if g == 0 {
					if r.Parent[i] != -1 || int(r.Map[i]) != i {
						t.Fatalf("%s seed %d: parent %d map %d", fam.family, i, r.Parent[i], r.Map[i])
					}
					continue
				}
				// Children are consecutive, in map order, after their
				// parent's earlier siblings' children.
				p := int(r.Parent[i])
				if int(r.Generation[p]) != g-1 || (p-r.Levels[g-1])*fam.branch+int(r.Map[i]) != i-r.Levels[g] {
					t.Fatalf("%s %d: node %d parent %d map %d", fam.family, n, i, p, r.Map[i])
				}
			}
		}
	}
}

// Every node is its address's composite map applied to the seed: the
// seed triangle, or the unit segment.
func TestAddressComposition(t *testing.T) {
	check := func(q Request, every int) {
		r := mustCompute(t, q)
		for i := 0; i < r.Nodes; i++ {
			if r.Generation[i] > 3 && i%every != 0 {
				continue
			}
			f := composite(r, address(r, i))
			for k := range r.Arity {
				var want complex128
				if r.Family == Koch {
					want = f.at(complex(float64(k), 0))
				} else {
					want = f.at(seedZ[k])
				}
				if !near(point(r, i, k), want, 1e-14) {
					t.Fatalf("%+v node %d %v point %d = %v, want %v", q, i, address(r, i), k, point(r, i, k), want)
				}
			}
		}
	}
	for _, ratio := range []float64{0.25, 1.0 / 3, 0.4, 0.5} {
		check(Request{Family: Sierpinski, Generation: MaxSierpinski, Ratio: ratio}, 37)
	}
	check(Request{Family: Koch, Generation: MaxKoch}, 41)
}

// Each map contracts by the ratio (Sierpiński) or a third (Koch), so a
// generation-k node is the seed scaled by rᵏ or 3⁻ᵏ.
func TestContraction(t *testing.T) {
	for _, ratio := range []float64{0.25, 0.5} {
		r := mustCompute(t, Request{Family: Sierpinski, Generation: MaxSierpinski, Ratio: ratio})
		for i := 0; i < r.Nodes; i++ {
			want := s3 * math.Pow(ratio, float64(r.Generation[i]))
			for k := range 3 {
				side := cmplx.Abs(point(r, i, (k+1)%3) - point(r, i, k))
				if math.Abs(side-want) > 1e-14 {
					t.Fatalf("r=%v node %d side %v, want %v", ratio, i, side, want)
				}
			}
		}
		for i, m := range r.Maps {
			if a := cmplx.Abs(complex(m.A[0], m.A[1])); a != ratio {
				t.Errorf("map %d contracts by %v", i, a)
			}
		}
	}
	r := mustCompute(t, Request{Family: Koch, Generation: MaxKoch})
	for i := 0; i < r.Nodes; i++ {
		want := s3 * math.Pow(3, -float64(r.Generation[i]))
		if l := cmplx.Abs(point(r, i, 1) - point(r, i, 0)); math.Abs(l-want) > 1e-14 {
			t.Fatalf("koch node %d length %v, want %v", i, l, want)
		}
	}
	for j, m := range r.Maps {
		if a := cmplx.Abs(complex(m.A[0], m.A[1])); math.Abs(a-1.0/3) > 1e-16 {
			t.Errorf("koch map %d contracts by %v", j, a)
		}
	}
}

// The reported maps are the definitions.
func TestReportedMaps(t *testing.T) {
	r := mustCompute(t, Request{Family: Sierpinski, Generation: 1, Ratio: 0.3})
	for i, m := range r.Maps {
		f := sierpinskiMap(i, 0.3)
		if !near(complex(m.A[0], m.A[1]), f.a, 1e-16) || !near(complex(m.B[0], m.B[1]), f.b, 1e-15) {
			t.Errorf("sierpinski map %d = %+v", i, m)
		}
	}
	k := mustCompute(t, Request{Family: Koch, Generation: 1})
	if len(k.Maps) != 4 || len(k.SeedMaps) != 3 {
		t.Fatalf("koch maps %d seed maps %d", len(k.Maps), len(k.SeedMaps))
	}
	for j, m := range k.Maps {
		f := kochMap(j)
		if !near(complex(m.A[0], m.A[1]), f.a, 1e-16) || !near(complex(m.B[0], m.B[1]), f.b, 1e-16) {
			t.Errorf("koch map %d = %+v", j, m)
		}
	}
	for e, m := range k.SeedMaps {
		f := kochSeed(e)
		if !near(complex(m.A[0], m.A[1]), f.a, 1e-15) || !near(complex(m.B[0], m.B[1]), f.b, 1e-15) {
			t.Errorf("koch seed map %d = %+v", e, m)
		}
	}
}

// barycentric is p's coordinates in triangle (a, b, c).
func barycentric(p, a, b, c complex128) [3]float64 {
	cross := func(u, v complex128) float64 { return real(u)*imag(v) - imag(u)*real(v) }
	area := cross(b-a, c-a)
	return [3]float64{cross(b-p, c-p) / area, cross(c-p, a-p) / area, cross(a-p, b-p) / area}
}

// Each piece lies in its parent; below a ratio of 1/2 siblings are apart,
// and at 1/2 they meet only at shared vertices.
func TestNestedRegions(t *testing.T) {
	for _, ratio := range []float64{0.25, 0.4, 0.5} {
		r := mustCompute(t, Request{Family: Sierpinski, Generation: 6, Ratio: ratio})
		for i := 1; i < r.Nodes; i++ {
			p := int(r.Parent[i])
			for k := range 3 {
				for _, w := range barycentric(point(r, i, k), point(r, p, 0), point(r, p, 1), point(r, p, 2)) {
					if w < -1e-12 {
						t.Fatalf("r=%v node %d vertex %d outside its parent (%v)", ratio, i, k, w)
					}
				}
			}
		}
		// The gap between the first two pieces of generation 1, along the
		// seed's side: (1 − 2r)√3.
		a, b := point(r, 1, 1), point(r, 2, 0)
		if gap := cmplx.Abs(a - b); math.Abs(gap-(1-2*ratio)*s3) > 1e-15 {
			t.Errorf("r=%v gap %v", ratio, gap)
		}
	}
}

// neumaier is a compensated running sum, so that millions of small terms
// add without the sum's own rounding.
type neumaier struct{ sum, c float64 }

func (n *neumaier) add(v float64) {
	t := n.sum + v
	if math.Abs(n.sum) >= math.Abs(v) {
		n.c += (n.sum - t) + v
	} else {
		n.c += (v - t) + n.sum
	}
	n.sum = t
}

// shoelace is the area and perimeter of a closed run of segments: each
// area term is p × (q − p), small and exact to its rounding, so the sums
// carry only the positions' own error.
func shoelace(r Result, from, to int) (area, perimeter float64) {
	var a, l neumaier
	for i := from; i < to; i++ {
		p, q := point(r, i, 0), point(r, i, 1)
		d := q - p
		a.add((real(p)*imag(d) - imag(p)*real(d)) / 2)
		l.add(cmplx.Abs(d))
	}
	return a.sum + a.c, l.sum + l.c
}

// Sierpiński regions keep the seed's orientation, and generation n's total
// area is (3r²)ⁿ of the seed's.
func TestSierpinskiArea(t *testing.T) {
	a0 := 3 * s3 / 4
	for _, ratio := range []float64{0.25, 0.5} {
		for n := 0; n <= MaxSierpinski; n++ {
			r := mustCompute(t, Request{Family: Sierpinski, Generation: n, Ratio: ratio})
			sum := 0.0
			for i := r.Levels[n]; i < r.Levels[n+1]; i++ {
				u, v := point(r, i, 1)-point(r, i, 0), point(r, i, 2)-point(r, i, 0)
				signed := (real(u)*imag(v) - imag(u)*real(v)) / 2
				if signed <= 0 {
					t.Fatalf("r=%v n=%d piece %d is clockwise", ratio, n, i)
				}
				sum += signed
			}
			// A position error δ moves an area by at most δ times the
			// perimeter: δ = 1e-14 over every piece's perimeter.
			want := a0 * math.Pow(3*ratio*ratio, float64(n))
			edge := 3 * s3 * math.Pow(ratio, float64(n)) * math.Pow(3, float64(n))
			if math.Abs(sum-want) > 1e-14*edge {
				t.Errorf("r=%v n=%d area %v, want %v", ratio, n, sum, want)
			}
		}
	}
}

// The Koch boundary is one closed polyline, counterclockwise, with every
// bump outward: its area is A₀(8/5 − (3/5)(4/9)ⁿ) and perimeter 3√3(4/3)ⁿ.
func TestKochBoundary(t *testing.T) {
	a0 := 3 * s3 / 4
	for n := 0; n <= MaxKoch; n++ {
		r := mustCompute(t, Request{Family: Koch, Generation: n})
		from, to := r.Levels[n], r.Levels[n+1]
		for i := from; i < to; i++ {
			next := i + 1
			if next == to {
				next = from
			}
			// Shared endpoints are the same float64 values.
			if point(r, i, 1) != point(r, next, 0) {
				t.Fatalf("n=%d: segment %d ends at %v, the next starts at %v", n, i, point(r, i, 1), point(r, next, 0))
			}
		}
		// Positions are accurate to δ = 1e-14 in the plane: each length to
		// 2δ, and the area to δ times the perimeter.
		area, perimeter := shoelace(r, from, to)
		wp := 3 * s3 * math.Pow(4.0/3, float64(n))
		want := a0 * (8.0/5 - 3.0/5*math.Pow(4.0/9, float64(n)))
		if math.Abs(area-want) > 1e-14*wp {
			t.Errorf("n=%d area %v, want %v", n, area, want)
		}
		if math.Abs(perimeter-wp) > 2e-14*float64(to-from) {
			t.Errorf("n=%d perimeter %v, want %v", n, perimeter, wp)
		}
	}
	// Each bump's apex lies to the right of its parent segment, at height
	// √3/6 of the parent's length, and every descendant stays within that
	// height of it: successive generations are within 3⁻ⁿ/2 of each other.
	r := mustCompute(t, Request{Family: Koch, Generation: MaxKoch})
	for i := r.Levels[1]; i < r.Nodes; i++ {
		p := int(r.Parent[i])
		a, b := point(r, p, 0), point(r, p, 1)
		d := b - a
		l := cmplx.Abs(d)
		for k := range 2 {
			// Along and across the parent, in plane units.
			z := (point(r, i, k) - a) / d * complex(l, 0)
			if imag(z) > 1e-14 || -imag(z) > s3/6*l+1e-14 || real(z) < -1e-14 || real(z) > l+1e-14 {
				t.Fatalf("node %d point %d at %v of its parent", i, k, z)
			}
		}
		if r.Map[i] == 1 {
			apex := a + d*complex(0.5, -s3/6)
			if !near(point(r, i, 1), apex, 1e-14) {
				t.Fatalf("node %d apex at %v, want %v", i, point(r, i, 1), apex)
			}
		}
	}
}

// Rotating by 120° about the center carries the vertices v₀ → v₁ → v₂, so
// it carries the piece with address a₁…aₙ to σ(a₁)…σ(aₙ), σ(i) = i + 1
// mod 3, and the Koch segment on edge e to the same one on edge e + 1.
func TestThreeFoldSymmetry(t *testing.T) {
	turn := cmplx.Exp(complex(0, 2*math.Pi/3))
	index := func(r Result, a []int) int {
		i := r.Levels[len(a)-1]
		if r.Family == Sierpinski {
			i = r.Levels[len(a)]
		}
		branch := 3
		if r.Family == Koch {
			branch = 4
		}
		at := 0
		for k, s := range a {
			if k == 0 && r.Family == Koch {
				at = s
				continue
			}
			at = at*branch + s
		}
		return i + at
	}
	for _, q := range []Request{{Family: Sierpinski, Generation: 7, Ratio: 0.37}, {Family: Koch, Generation: 6}} {
		r := mustCompute(t, q)
		n := q.Generation
		for i := r.Levels[n]; i < r.Levels[n+1]; i++ {
			a := address(r, i)
			b := make([]int, len(a))
			for k, s := range a {
				b[k] = s
				if k == 0 || r.Family == Sierpinski {
					b[k] = (s + 1) % 3
				}
			}
			j := index(r, b)
			for k := range r.Arity {
				// The turn carries vertex vₖ to vₖ₊₁ too; a segment keeps
				// its start and end.
				m := k
				if r.Family == Sierpinski {
					m = (k + 1) % 3
				}
				if !near(turn*point(r, i, k), point(r, j, m), 1e-14) {
					t.Fatalf("%s: %v turned is not %v", q.Family, a, b)
				}
			}
		}
	}
}

func TestDeterministic(t *testing.T) {
	q := Request{Family: Sierpinski, Generation: 8, Ratio: 0.45}
	a, b := mustCompute(t, q), mustCompute(t, q)
	for i := range a.Points {
		if math.Float64bits(a.Points[i]) != math.Float64bits(b.Points[i]) {
			t.Fatalf("point %d differs", i)
		}
	}
}

// The largest admitted generations are the last whose buffers fit
// MaxBytes: the next would not.
func TestLargestWithinCeilings(t *testing.T) {
	for _, c := range []struct {
		q                 Request
		primitives, nodes int
	}{
		{Request{Family: Sierpinski, Generation: MaxSierpinski, Ratio: 0.5}, 1594323, 2391484},
		{Request{Family: Koch, Generation: MaxKoch}, 3145728, 4194303},
	} {
		r := mustCompute(t, c.q)
		if r.Primitives != c.primitives || r.Nodes != c.nodes {
			t.Errorf("%s: %d primitives, %d nodes", c.q.Family, r.Primitives, r.Nodes)
		}
		if r.Bytes > MaxBytes {
			t.Errorf("%s: %d bytes past the ceiling", c.q.Family, r.Bytes)
		}
		if want := 8*len(r.Points) + 4*(len(r.Parent)+len(r.Map)+len(r.Generation)); r.Bytes != want {
			t.Errorf("%s: bytes %d, want %d", c.q.Family, r.Bytes, want)
		}
		// The next generation's buffers: the branching times as many
		// nodes again, plus the seeds.
		next := c.q
		next.Generation++
		if _, err := Compute(next); field(err) != "generation" {
			t.Errorf("%s %d: %v", next.Family, next.Generation, err)
		}
	}
}

func field(err error) string {
	var f *engine.FieldError
	if errors.As(err, &f) {
		return f.Field
	}
	return ""
}

func TestRefusals(t *testing.T) {
	for _, c := range []struct {
		q     Request
		field string
	}{
		{Request{Family: "fern", Generation: 1}, "family"},
		{Request{Family: "", Generation: 1}, "family"},
		{Request{Family: Sierpinski, Generation: -1, Ratio: 0.5}, "generation"},
		{Request{Family: Sierpinski, Generation: MaxSierpinski + 1, Ratio: 0.5}, "generation"},
		{Request{Family: Koch, Generation: MaxKoch + 1}, "generation"},
		{Request{Family: Koch, Generation: -1}, "generation"},
		{Request{Family: Sierpinski, Generation: 2, Ratio: 0.2499}, "ratio"},
		{Request{Family: Sierpinski, Generation: 2, Ratio: math.Nextafter(0.5, 1)}, "ratio"},
		{Request{Family: Sierpinski, Generation: 2, Ratio: math.NaN()}, "ratio"},
		{Request{Family: Sierpinski, Generation: 2, Ratio: math.Inf(1)}, "ratio"},
		{Request{Family: Sierpinski, Generation: 2}, "ratio"},
	} {
		if _, err := Compute(c.q); field(err) != c.field {
			t.Errorf("%+v: %v (field %q), want field %q", c.q, err, field(err), c.field)
		}
	}
	// Koch takes no ratio, and ignores one.
	if _, err := Compute(Request{Family: Koch, Generation: 2, Ratio: 7}); err != nil {
		t.Errorf("koch with a ratio: %v", err)
	}
}

// The ceiling is checked from the counts before anything is built: a
// refusal allocates nothing beyond its message, which names the largest
// generation that fits.
func TestCeilingRefusesBeforeAllocating(t *testing.T) {
	q := Request{Family: Sierpinski, Generation: 6, Ratio: 0.5}
	// Generation 6 holds 1,093 nodes: 65,580 bytes of buffers.
	tight := limits{bytes: 1093*(8*6+12) - 1}
	_, err := build(q, tight)
	if field(err) != "generation" || !strings.Contains(err.Error(), "0 to 5") {
		t.Fatalf("%v", err)
	}
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for range 10 {
		_, _ = build(q, tight)
	}
	runtime.ReadMemStats(&after)
	if per := (after.TotalAlloc - before.TotalAlloc) / 10; per > 1024 {
		t.Errorf("refusal allocated %d bytes", per)
	}
	// At the count itself it is admitted.
	if _, err := build(q, limits{bytes: 1093 * (8*6 + 12)}); err != nil {
		t.Errorf("at the ceiling: %v", err)
	}
	// A generation far past it is refused without overflowing its counts.
	for _, g := range []int{40, 1 << 40} {
		if _, err := Compute(Request{Family: Koch, Generation: g}); field(err) != "generation" {
			t.Errorf("generation %d: %v", g, err)
		}
	}
}
