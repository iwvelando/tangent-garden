package newton

import (
	"math"
	"math/cmplx"
	"math/rand/v2"
	"slices"
	"testing"

	"tangentgarden/engine"
)

// rootsAt numbers the points 1, 2, … in order.
func rootsAt(pts ...complex128) []Root {
	out := make([]Root, len(pts))
	for k, p := range pts {
		out[k] = Root{ID: k + 1, At: engine.Vec{X: real(p), Y: imag(p)}}
	}
	return out
}

func points(rs []Root) []complex128 {
	out := make([]complex128, len(rs))
	for k, r := range rs {
		out[k] = complex(r.At.X, r.At.Y)
	}
	return out
}

func evaluator(t *testing.T, rs []Root, cap int) *Evaluator {
	t.Helper()
	if err := ValidateRoots(rs); err != nil {
		t.Fatalf("roots refused: %v", err)
	}
	return NewEvaluator(rs, cap)
}

func orbitOf(t *testing.T, rs []Root, z complex128, cap int) *Orbit {
	t.Helper()
	o, err := OrbitRequest{Roots: rs, Start: engine.Vec{X: real(z), Y: imag(z)}, Iterations: cap}.Orbit()
	if err != nil {
		t.Fatalf("orbit: %v", err)
	}
	return o
}

func unity(n int, scale float64) []complex128 {
	out := make([]complex128, n)
	for k := range out {
		out[k] = cmplx.Rect(scale, 2*math.Pi*float64(k)/float64(n))
	}
	return out
}

// The polynomials the tests sample: simple, repeated, near-colliding and
// scattered roots, of every admitted degree.
func corpus() map[string][]Root {
	return map[string][]Root{
		"cayley":    rootsAt(-1, 1),
		"cube":      rootsAt(unity(3, 1)...),
		"quartic":   rootsAt(unity(4, 1.3)...),
		"double":    rootsAt(1, 1, -1),
		"triple":    rootsAt(0.5i, 0.5i, 0.5i, -1, 1.2),
		"near":      rootsAt(1, 1+1e-6, -1),
		"tight":     rootsAt(1, 1+0x1p-50, -1),
		"cycle":     rootsAt(cycleRoots()...),
		"scattered": rootsAt(0.3+0.2i, -1.1+0.7i, 0.9-1.3i, -0.4-0.8i, 1.6+0.9i, -1.7-0.1i, 0.05+1.5i, 1.1-0.2i),
	}
}

// names lists a map's keys in sorted order. A test that draws from one
// seeded generator across several polynomials takes them in this order, so
// every run checks the same starts against the same polynomial (#907): Go's
// map order would pair them differently each time.
func names[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}

// cycleRoots are float64 approximations of the roots of z³ − 2z + 2, for
// which Newton's map has a superattracting 2-cycle {0, 1}. The roots given
// define a nearby polynomial, whose cycle is attracting and near {0, 1}.
func cycleRoots() []complex128 {
	rs := []complex128{-1.77, 0.88 + 0.59i, 0.88 - 0.59i}
	for k := range rs {
		z := rs[k]
		for range 60 {
			z -= (z*z*z - 2*z + 2) / (3*z*z - 2)
		}
		rs[k] = z
	}
	return rs
}

// One Newton step agrees with the product-rule reference within the bound
// the evaluator carries, and closely in ordinary cases.
func TestStepMatchesReference(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		pts := points(rs)
		checked := 0
		for range 200 {
			z := complex(rng.Float64()*6-3, rng.Float64()*6-3)
			o := orbitOf(t, rs, z, 8)
			if len(o.Points) < 2 || len(o.Bounds) < 2 {
				continue
			}
			ref, ok := refStep(pts, bigOf(z))
			if !ok {
				t.Fatalf("%s: p′ vanished at random start %v", name, z)
			}
			got := complex(o.Points[1].X, o.Points[1].Y)
			d := ref.dist(got)
			if d > o.Bounds[1] {
				t.Errorf("%s: step from %v is %v from the reference, beyond its bound %v", name, z, d, o.Bounds[1])
			}
			if d > 1e-12*(1+cmplx.Abs(got)) && o.Bounds[1] < 1e-12 {
				t.Errorf("%s: step from %v off by %v", name, z, d)
			}
			checked++
		}
		if checked < 50 {
			t.Errorf("%s: only %d steps checked", name, checked)
		}
	}
}

// The carried bound holds at every iterate up to the decision, against a
// reference orbit of the same float64 start.
func TestBoundsHoldAlongOrbits(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		pts := points(rs)
		for range 60 {
			z := complex(rng.Float64()*5-2.5, rng.Float64()*5-2.5)
			o := orbitOf(t, rs, z, 200)
			ref := refOrbit(pts, z, len(o.Bounds)-1)
			for n := range min(len(ref), len(o.Bounds)) {
				got := complex(o.Points[n].X, o.Points[n].Y)
				if d := ref[n].dist(got); d > o.Bounds[n] {
					t.Fatalf("%s: start %v iterate %d is %v from the reference, beyond its bound %v", name, z, n, d, o.Bounds[n])
				}
			}
		}
	}
}

// Every certified decision holds for the reference orbit: a converged
// orbit is inside its root's disk at the decision and contracts toward the
// root by q = (3m − 2)/(3m − 1) every step after; a cycle's orbit returns
// into its trap every period.
func TestDecisionsAgreeWithReference(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		pts := points(rs)
		e := evaluator(t, rs, 512)
		disks := map[int]Disk{}
		for _, d := range e.Disks() {
			disks[d.ID] = d
		}
		seen := map[Class]int{}
		for range 400 {
			z := complex(rng.Float64()*5-2.5, rng.Float64()*5-2.5)
			s := e.Sample(real(z), imag(z), 512)
			seen[s.Class]++
			switch s.Class {
			case Converged:
				d, ok := disks[int(s.Root)]
				if !ok {
					t.Fatalf("%s: root %d is not a disk's ID", name, s.Root)
				}
				r := complex(d.Center.X, d.Center.Y)
				ref := refOrbit(pts, z, int(s.Iterate)+60)
				n := int(s.Iterate)
				if len(ref) <= n {
					t.Fatalf("%s: reference orbit of %v ended before %d", name, z, n)
				}
				if dist := ref[n].dist(r); !(dist < d.Radius) {
					t.Fatalf("%s: %v certified for root %d at %d, but the reference is %v from it (radius %v)", name, z, s.Root, n, dist, d.Radius)
				}
				m := float64(d.Multiplicity)
				q := (3*m - 2) / (3*m - 1)
				prev := ref[n].dist(r)
				for k := n + 1; k < len(ref); k++ {
					dist := ref[k].dist(r)
					if dist > q*prev*(1+1e-12) {
						t.Fatalf("%s: %v toward root %d: step %d moved from %v to %v, beyond q = %v", name, z, s.Root, k, prev, dist, q)
					}
					prev = dist
				}
			case Cycle:
				var trap *Trap
				for k := range e.Traps() {
					tr := e.Traps()[k]
					c := complex(tr.Center.X, tr.Center.Y)
					ref := refOrbit(pts, z, int(s.Iterate))
					if ref[len(ref)-1].dist(c) < tr.Radius {
						trap = &tr
					}
				}
				if trap == nil {
					t.Fatalf("%s: %v called a cycle but its reference iterate %d is in no trap", name, z, s.Iterate)
				}
				ref := refOrbit(pts, z, int(s.Iterate)+20*trap.Period)
				c := complex(trap.Center.X, trap.Center.Y)
				for k := int(s.Iterate); k < len(ref); k += trap.Period {
					if ref[k].dist(c) >= trap.Radius {
						t.Fatalf("%s: %v left its trap at %d", name, z, k)
					}
				}
				for _, p := range pts {
					if ref[len(ref)-1].dist(p) < 1e-3 {
						t.Fatalf("%s: %v called a cycle but approaches the root %v", name, z, p)
					}
				}
			}
		}
		if seen[Converged] == 0 {
			t.Errorf("%s: no sample converged: %v", name, seen)
		}
	}
}

// Two roots: Newton's map is conjugate to squaring by φ(z) = (z − 1)/(z + 1),
// so z_n = (1 + w^(2ⁿ))/(1 − w^(2ⁿ)) with w = φ(z₀) (Cayley). The basins
// are the half-planes, and the step of certification follows from the
// closed form: the first n with |z_n − 1| < ½, the disk's radius
// 2/(3·1 + 1).
func TestCayleyQuadratic(t *testing.T) {
	rs := rootsAt(-1, 1)
	e := evaluator(t, rs, MaxIterations)
	for _, d := range e.Disks() {
		if !(d.Radius <= 0.5 && d.Radius > 0.5*(1-1e-13)) {
			t.Errorf("disk %d radius %v, want ½ rounded down", d.ID, d.Radius)
		}
	}
	if len(e.Traps()) != 0 {
		t.Errorf("a quadratic has no free critical point, so no trap; got %v", e.Traps())
	}
	rng := rand.New(rand.NewPCG(7, 8))
	checked := 0
	for range 2000 {
		z := complex(rng.Float64()*8-4, rng.Float64()*8-4)
		s := e.Sample(real(z), imag(z), MaxIterations)
		want := int32(2)
		if real(z) < 0 {
			want = 1
		}
		if s.Class != Converged || s.Root != want {
			t.Fatalf("%v: %v root %d, want converged to root %d", z, s.Class, s.Root, want)
		}
		// The closed form, folded onto the right half-plane.
		w := (z - 1) / (z + 1)
		r := complex128(1)
		if real(z) < 0 {
			w, r = (z+1)/(z-1), -1
		}
		borderline := false
		n := 0
		for ; ; n++ {
			zn := (1 + w) / (1 - w) * r
			d := cmplx.Abs(zn - r)
			if math.Abs(d-0.5) < 1e-9 {
				borderline = true
			}
			if d < 0.5 {
				break
			}
			w *= w
		}
		if !borderline {
			checked++
			if int(s.Iterate) != n {
				t.Fatalf("%v certified at %d, closed form %d", z, s.Iterate, n)
			}
		}
	}
	if checked < 1900 {
		t.Errorf("only %d starts checked", checked)
	}
	// The imaginary axis is the basins' common boundary, where the orbit
	// stays forever (N(iy) = i(y² − 1)/(2y)): never converged.
	for _, y := range []float64{0.3, 1.7, -2.2, 1e-3, 3.9} {
		s := e.Sample(0, y, MaxIterations)
		if s.Class == Converged || s.Class == Cycle || s.Class == Pending {
			t.Errorf("i·%v: %v, want it left undecided, unresolved or critical", y, s.Class)
		}
	}
}

// Known short cases: a start on a root is certified at once; 2 is one step
// from 1 (N(2) = 5/4, inside the disk of radius ½); 3 takes two.
func TestOneStepCases(t *testing.T) {
	rs := rootsAt(-1, 1)
	e := evaluator(t, rs, 64)
	for _, c := range []struct {
		z    complex128
		root int32
		at   int32
	}{{1, 2, 0}, {-1, 1, 0}, {1.4, 2, 0}, {2, 2, 1}, {3, 2, 2}, {-2, 1, 1}} {
		s := e.Sample(real(c.z), imag(c.z), 64)
		if s.Class != Converged || s.Root != c.root || s.Iterate != c.at {
			t.Errorf("%v: %v root %d at %d, want root %d at %d", c.z, s.Class, s.Root, s.Iterate, c.root, c.at)
		}
	}
	o := orbitOf(t, rs, 2, 64)
	if got := o.Points[1]; got.X != 1.25 || got.Y != 0 {
		t.Errorf("N(2) = %v, want 5/4 exactly", got)
	}
}

// Where p′ vanishes away from the roots, the step is undefined: z = 0 for
// roots ±1 and for the fourth roots of unity, at once; ±i for roots ±1,
// after one exact step onto 0.
func TestExactZeroDerivative(t *testing.T) {
	for _, c := range []struct {
		roots []Root
		z     complex128
		at    int32
	}{
		{rootsAt(-1, 1), 0, 0},
		{rootsAt(1, -1, 1i, -1i), 0, 0},
		{rootsAt(-1, 1), 1i, 1},
		{rootsAt(-1, 1), -1i, 1},
	} {
		s := evaluator(t, c.roots, 64).Sample(real(c.z), imag(c.z), 64)
		if s.Class != Critical || s.Iterate != c.at {
			t.Errorf("%v at %v: %v at %d, want critical at %d", points(c.roots), c.z, s.Class, s.Iterate, c.at)
		}
	}
	// The reference agrees that p′ is exactly zero there.
	if _, ok := refStep([]complex128{1, -1, 1i, -1i}, bigOf(0)); ok {
		t.Error("the reference found p′(0) ≠ 0 for z⁴ − 1")
	}
}

// Coincident roots form one root of multiplicity m, identified by the
// lowest ID among them, whatever order they are given in: no sample ever
// claims the other ID, and the disk lists both.
func TestCoincidentRootsShareOneIdentity(t *testing.T) {
	for _, rs := range [][]Root{
		{{ID: 1, At: engine.Vec{X: 1}}, {ID: 2, At: engine.Vec{X: 1}}, {ID: 3, At: engine.Vec{X: -1}}},
		{{ID: 3, At: engine.Vec{X: -1}}, {ID: 2, At: engine.Vec{X: 1}}, {ID: 1, At: engine.Vec{X: 1}}},
	} {
		e := evaluator(t, rs, 1024)
		var double *Disk
		for k := range e.Disks() {
			if e.Disks()[k].Multiplicity == 2 {
				double = &e.Disks()[k]
			}
		}
		if double == nil || double.ID != 1 || len(double.Members) != 2 || double.Members[0] != 1 || double.Members[1] != 2 {
			t.Fatalf("disks %+v: want root 1 of multiplicity 2 with members 1 and 2", e.Disks())
		}
		// δ = 2, n − m = 1: radius 2/4.
		if !(double.Radius <= 0.5 && double.Radius > 0.5*(1-1e-13)) {
			t.Errorf("double root radius %v, want ½ rounded down", double.Radius)
		}
		counts := map[int32]int{}
		for j := range 40 {
			for i := range 40 {
				s := e.Sample(-3+0.15*float64(i), -3+0.15*float64(j), 1024)
				if s.Class == Converged {
					counts[s.Root]++
				}
			}
		}
		if counts[2] != 0 || counts[1] == 0 || counts[3] == 0 {
			t.Errorf("converged counts by root %v: want roots 1 and 3 only", counts)
		}
	}
	// Every root coincident: N(z) − r = (1 − 1/n)(z − r) everywhere, so
	// every start is certified at once.
	all := []Root{{ID: 4, At: engine.Vec{X: 0.5, Y: 0.25}}, {ID: 2, At: engine.Vec{X: 0.5, Y: 0.25}}, {ID: 7, At: engine.Vec{X: 0.5, Y: 0.25}}}
	e := evaluator(t, all, 64)
	if len(e.Disks()) != 1 || !math.IsInf(e.Disks()[0].Radius, 1) || e.Disks()[0].ID != 2 {
		t.Fatalf("disks %+v: want one disk of root 2 with infinite radius", e.Disks())
	}
	for _, z := range []complex128{0, 3 - 2i, 0.5 + 0.25i} {
		if s := e.Sample(real(z), imag(z), 64); s.Class != Converged || s.Root != 2 || s.Iterate != 0 {
			t.Errorf("%v: %+v, want root 2 at once", z, s)
		}
	}
}

// Near-colliding roots stay distinct: their disks shrink with their
// separation. At 10⁻⁶ apart both basins are still certified; at a few
// units in the last place float64 cannot certify most samples near the
// pair, and they stay unresolved rather than being assigned. The reference
// check in TestDecisionsAgreeWithReference covers the soundness of every
// claim made.
func TestNearCollidingRoots(t *testing.T) {
	sep := rootsAt(1, 1+1e-6, -1)
	e := evaluator(t, sep, MaxIterations)
	for _, d := range e.Disks() {
		if d.ID != 3 && !(d.Radius < 1e-6/7 && d.Radius > 1e-6/7*(1-1e-9)) {
			t.Errorf("disk %d radius %v, want 10⁻⁶/7", d.ID, d.Radius)
		}
	}
	counts := map[int32]int{}
	for k := range 400 {
		th := 2 * math.Pi * float64(k) / 400
		z := 1 + cmplx.Rect(3e-6, th)
		s := e.Sample(real(z), imag(z), MaxIterations)
		if s.Class == Converged {
			counts[s.Root]++
		}
	}
	if counts[1] == 0 || counts[2] == 0 {
		t.Errorf("around a pair 10⁻⁶ apart, converged counts %v: want both roots", counts)
	}

	tight := rootsAt(1, 1+0x1p-50, -1)
	e = evaluator(t, tight, MaxIterations)
	unresolved, pair, far := 0, 0, 0
	rng := rand.New(rand.NewPCG(9, 10))
	for range 400 {
		z := 1 + complex(rng.Float64()-0.5, rng.Float64()-0.5)*0.2
		s := e.Sample(real(z), imag(z), MaxIterations)
		switch {
		case s.Class == Undecided || s.Class == Precision:
			unresolved++
		case s.Class == Converged && s.Root != 3:
			pair++
		case s.Class == Converged:
			far++
		}
	}
	if unresolved < 200 {
		t.Errorf("roots 2⁻⁵⁰ apart: %d of 400 nearby samples unresolved (%d to the pair, %d to −1); want most", unresolved, pair, far)
	}
	if s := e.Sample(-1.2, 0.1, MaxIterations); s.Class != Converged || s.Root != 3 {
		t.Errorf("the far root's basin: %+v", s)
	}
}

// Newton's map for roots of z³ − 2z + 2 has an attracting 2-cycle near
// {0, 1}: its trap is found from the free critical point (the roots' mean)
// and holds no root, and starts near 0 are certified as a cycle, not a
// root. The reference orbit from 0 keeps alternating near 0 and 1.
func TestNonRootCycle(t *testing.T) {
	rs := rootsAt(cycleRoots()...)
	e := evaluator(t, rs, MaxIterations)
	if len(e.Traps()) != 1 || e.Traps()[0].Cycle != 2 {
		t.Fatalf("traps %+v: want one of period 2", e.Traps())
	}
	tr := e.Traps()[0]
	for _, r := range points(rs) {
		if cmplx.Abs(complex(tr.Center.X, tr.Center.Y)-r) <= tr.Radius {
			t.Errorf("the trap %+v holds the root %v", tr, r)
		}
	}
	for _, z := range []complex128{0, 0.01, -0.02i, 1, 1.001 + 0.001i} {
		s := e.Sample(real(z), imag(z), MaxIterations)
		if s.Class != Cycle || s.Period != 2 {
			t.Errorf("%v: %v period %d, want a cycle of 2", z, s.Class, s.Period)
		}
	}
	ref := refOrbit(points(rs), 0, 400)
	for k := 300; k < len(ref); k++ {
		target := complex(float64(k%2), 0)
		if d := ref[k].dist(target); d > 0.05 {
			t.Fatalf("reference iterate %d is %v from %v", k, d, target)
		}
	}
	// The cube roots of unity have no such cycle: their free critical
	// point 0 is a pole of N.
	if tr := evaluator(t, rootsAt(unity(3, 1)...), 64).Traps(); len(tr) != 0 {
		t.Errorf("cube roots of unity: traps %+v, want none", tr)
	}
}

// Infinity repels Newton's map of a polynomial, N(z) ≈ (1 − 1/n)z far out,
// so no orbit diverges: a start next to a critical point is thrown far and
// followed back to a root within the cap.
func TestFarThrownOrbitReturns(t *testing.T) {
	rs := rootsAt(unity(3, 1)...)
	o := orbitOf(t, rs, 1e-6, MaxIterations)
	if a := math.Hypot(o.Points[1].X, o.Points[1].Y); a < 1e10 {
		t.Fatalf("|z₁| = %v, want the start thrown beyond 10¹⁰", a)
	}
	if o.Sample.Class != Converged || o.Sample.Iterate < 50 {
		t.Fatalf("%+v: want converged after a long return", o.Sample)
	}
	ref := refOrbit(points(rs), 1e-6, int(o.Sample.Iterate))
	d := o.Disk
	if d == nil || ref[len(ref)-1].dist(complex(d.Center.X, d.Center.Y)) >= d.Radius {
		t.Errorf("the reference does not reach the certifying disk %+v", d)
	}
}

// Scaling every root and start by 2 is exact in float64 and leaves Newton's
// map conjugate (N(2z; 2r) = 2N(z; r)), so every decision is the same:
// classification depends on the polynomial's shape, never its scale.
func TestScaleInvariance(t *testing.T) {
	rng := rand.New(rand.NewPCG(11, 12))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		big := make([]Root, len(rs))
		for k, r := range rs {
			big[k] = Root{ID: r.ID, At: engine.Vec{X: r.At.X / 2, Y: r.At.Y / 2}}
		}
		a, b := evaluator(t, rs, 512), evaluator(t, big, 512)
		for range 300 {
			x, y := rng.Float64()*6-3, rng.Float64()*6-3
			s, h := a.Sample(x, y, 512), b.Sample(x/2, y/2, 512)
			if s.Class != h.Class || s.Iterate != h.Iterate || s.Root != h.Root || s.Period != h.Period || s.Attempts != h.Attempts {
				t.Fatalf("%s: (%v, %v) %+v, halved %+v", name, x, y, s, h)
			}
			if s.Bound != 2*h.Bound && !(math.IsInf(s.Bound, 0) && math.IsInf(h.Bound, 0)) {
				t.Fatalf("%s: bound %v, halved %v", name, s.Bound, h.Bound)
			}
			if !(s.Smooth == h.Smooth || math.Abs(s.Smooth-h.Smooth) < 1e-12 || math.IsNaN(s.Smooth) && math.IsNaN(h.Smooth)) {
				t.Fatalf("%s: smooth %v, halved %v", name, s.Smooth, h.Smooth)
			}
		}
	}
}

// A root's identity is its ID, not its place in the list: permuting the
// roots changes nothing, and renumbering them renumbers only the converged
// roots.
func TestRootIdentity(t *testing.T) {
	rs := corpus()["scattered"]
	shuffled := append([]Root(nil), rs...)
	rand.New(rand.NewPCG(13, 14)).Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })
	renamed := make([]Root, len(rs))
	for k, r := range rs {
		renamed[k] = Root{ID: len(rs) - k, At: r.At}
	}
	a, b, c := evaluator(t, rs, 256), evaluator(t, shuffled, 256), evaluator(t, renamed, 256)
	rng := rand.New(rand.NewPCG(15, 16))
	for range 400 {
		x, y := rng.Float64()*6-3, rng.Float64()*6-3
		s, p, r := a.Sample(x, y, 256), b.Sample(x, y, 256), c.Sample(x, y, 256)
		if !sameSample(s, p) {
			t.Fatalf("(%v, %v): %+v, permuted %+v", x, y, s, p)
		}
		want := s
		if s.Class == Converged {
			want.Root = int32(len(rs)+1) - s.Root
		}
		if !sameSample(want, r) {
			t.Fatalf("(%v, %v): %+v, renumbered %+v", x, y, s, r)
		}
	}
}

// The trap search depends on the roots' positions, not their order either:
// these seven roots have a 7-cycle, and listing them in any order finds the
// same trap, bit for bit, with the same setup, so the samples around it
// agree.
func TestTrapsIndependentOfRootOrder(t *testing.T) {
	rs := rootsAt(-0.500059+0.37832i, -0.878409+1.815148i, -0.203097-1.199522i,
		0.962591-1.184225i, 1.823373-1.780334i, -1.104889+1.366756i, 1.661175+0.722879i)
	a := evaluator(t, rs, 256)
	if len(a.Traps()) != 1 || a.Traps()[0].Cycle != 7 {
		t.Fatalf("traps %+v: want one of period 7", a.Traps())
	}
	tr := a.Traps()[0]
	rng := rand.New(rand.NewPCG(21, 22))
	for range 40 {
		shuffled := append([]Root(nil), rs...)
		rng.Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })
		b := evaluator(t, shuffled, 256)
		if len(b.Traps()) != 1 || b.Traps()[0] != tr || b.Setup() != a.Setup() {
			t.Fatalf("order %v: traps %+v setup %d, want %+v setup %d", shuffled, b.Traps(), b.Setup(), tr, a.Setup())
		}
		for range 50 {
			x := tr.Center.X + (rng.Float64()*2-1)*tr.Radius*3
			y := tr.Center.Y + (rng.Float64()*2-1)*tr.Radius*3
			if s, p := a.Sample(x, y, 256), b.Sample(x, y, 256); !sameSample(s, p) {
				t.Fatalf("(%v, %v): %+v, reordered %+v", x, y, s, p)
			}
		}
	}
}

func sameSample(a, b Sample) bool {
	same := func(x, y float64) bool { return x == y || math.IsNaN(x) && math.IsNaN(y) }
	return a.Class == b.Class && a.Iterate == b.Iterate && a.Root == b.Root && a.Period == b.Period &&
		a.Attempts == b.Attempts && same(a.Smooth, b.Smooth) && same(a.Bound, b.Bound)
}

// Roots symmetric about the real axis give conjugate decisions, with each
// root's ID exchanged for its conjugate's. The sums run in another order
// for the conjugate start, so bounds and smoothing agree to rounding.
func TestConjugation(t *testing.T) {
	rs := rootsAt(1.2, -0.4+0.9i, -0.4-0.9i, 0.3+0.2i, 0.3-0.2i)
	conj := map[int32]int32{1: 1, 2: 3, 3: 2, 4: 5, 5: 4}
	e := evaluator(t, rs, 512)
	rng := rand.New(rand.NewPCG(17, 18))
	for range 500 {
		x, y := rng.Float64()*6-3, rng.Float64()*6-3
		s, m := e.Sample(x, y, 512), e.Sample(x, -y, 512)
		want := s
		if s.Class == Converged {
			want.Root = conj[s.Root]
		}
		near := func(a, b float64) bool {
			return a == b || math.Abs(a-b) <= 1e-12*math.Max(1, math.Abs(a)) || math.IsNaN(a) && math.IsNaN(b)
		}
		if want.Class != m.Class || want.Iterate != m.Iterate || want.Root != m.Root || want.Period != m.Period ||
			want.Attempts != m.Attempts || !near(s.Smooth, m.Smooth) || !near(s.Bound, m.Bound) {
			t.Fatalf("(%v, ±%v): %+v and %+v", x, y, s, m)
		}
	}
}

// Raising the cap only extends a run: a decision made under a smaller cap
// stands under a larger one. A limit below the cap that cuts a sample
// short leaves it pending.
func TestCapsOnlyExtend(t *testing.T) {
	rng := rand.New(rand.NewPCG(19, 20))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		short, long := evaluator(t, rs, 64), evaluator(t, rs, MaxIterations)
		for range 300 {
			x, y := rng.Float64()*6-3, rng.Float64()*6-3
			s, l := short.Sample(x, y, 64), long.Sample(x, y, MaxIterations)
			if s.Class == Undecided {
				if s.Iterate != 64 || s.Attempts != 64 {
					t.Fatalf("%s: undecided at %d after %d attempts, want 64", name, s.Iterate, s.Attempts)
				}
				continue
			}
			if s.Class != l.Class || s.Iterate != l.Iterate || s.Root != l.Root || s.Period != l.Period {
				t.Fatalf("%s: (%v, %v) cap 64 %+v, cap 2,048 %+v", name, x, y, s, l)
			}
			if s.Attempts > 64 {
				t.Fatalf("%s: %d attempts past the cap", name, s.Attempts)
			}
			if p := long.Sample(x, y, int(l.Attempts)-1); l.Attempts > 0 && p.Class != Pending {
				t.Fatalf("%s: a limit one short of %d attempts gave %v, want pending", name, l.Attempts, p.Class)
			}
		}
	}
}

// The smoothed count varies continuously within a basin while the step of
// certification jumps, and every field is finite where it is defined.
func TestSmoothing(t *testing.T) {
	rs := rootsAt(unity(3, 1)...)
	e := evaluator(t, rs, 256)
	prev := math.NaN()
	jumps := 0
	var last int32 = -1
	for k := range 2000 {
		x := 1.05 + 1.5*float64(k)/2000
		s := e.Sample(x, 0.3, 256)
		if s.Class != Converged || s.Root != 1 {
			t.Fatalf("x = %v: %+v, want root 1", x, s)
		}
		if math.IsNaN(s.Smooth) || s.Smooth < 0 {
			t.Fatalf("x = %v: smooth %v", x, s.Smooth)
		}
		if !math.IsNaN(prev) && math.Abs(s.Smooth-prev) > 0.05 {
			t.Fatalf("x = %v: smooth jumps from %v to %v", x, prev, s.Smooth)
		}
		if last >= 0 && s.Iterate != last {
			jumps++
		}
		prev, last = s.Smooth, s.Iterate
	}
	if jumps == 0 {
		t.Error("the step of certification never changed along the line; the test does not exercise smoothing")
	}
}

// No sample carries a nonfinite iterate or bound, and only converged
// samples carry a smoothed count.
func TestFieldsAreFinite(t *testing.T) {
	rng := rand.New(rand.NewPCG(21, 22))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		e := evaluator(t, rs, 256)
		for range 500 {
			s := e.Sample(rng.Float64()*16-8, rng.Float64()*16-8, 256)
			if s.Class == Pending {
				t.Fatalf("%s: pending under the cap", name)
			}
			if !finite(s.Bound) && s.Class != Precision {
				t.Fatalf("%s: %v with bound %v", name, s.Class, s.Bound)
			}
			if !math.IsNaN(s.Smooth) && s.Class != Converged {
				t.Fatalf("%s: %v carries smooth %v", name, s.Class, s.Smooth)
			}
			if (s.Root != 0) != (s.Class == Converged) || (s.Period != 0) != (s.Class == Cycle) {
				t.Fatalf("%s: %+v", name, s)
			}
		}
	}
}

// Refusals name their field; coincident roots are admitted.
func TestRootAdmission(t *testing.T) {
	ok := rootsAt(1, -1)
	cases := []struct {
		roots []Root
		field string
	}{
		{rootsAt(1), "roots"},
		{rootsAt(1, 2, 3, 0.5, -1, -2, -3, 0.25i, 0.5i), "roots"},
		{[]Root{{ID: 0, At: engine.Vec{X: 1}}, ok[1]}, "roots.0.id"},
		{[]Root{ok[0], {ID: 9, At: engine.Vec{X: 1}}}, "roots.1.id"},
		{[]Root{ok[0], {ID: 1, At: engine.Vec{X: 2}}}, "roots.1.id"},
		{[]Root{ok[0], {ID: 2, At: engine.Vec{X: 4.5}}}, "roots.1.at.x"},
		{[]Root{ok[0], {ID: 2, At: engine.Vec{X: math.NaN()}}}, "roots.1.at.x"},
		{[]Root{{ID: 1, At: engine.Vec{Y: -4.01}}, ok[1]}, "roots.0.at.y"},
	}
	for _, c := range cases {
		err := ValidateRoots(c.roots)
		fe, isField := err.(*engine.FieldError)
		if !isField || fe.Field != c.field {
			t.Errorf("%+v: %v, want a refusal of %s", c.roots, err, c.field)
		}
	}
	if err := ValidateRoots(rootsAt(1, 1, 4i, -4)); err != nil {
		t.Errorf("coincident roots and roots on the bound were refused: %v", err)
	}
}

// The trap search never spends more than every step reserves for it:
// reducing and widening a trap share one allowance. A verified period-2 trap
// relabeled with period 2,048 costs 3 disk steps to reduce and 2,048 for a
// widening that passes, more than the allowance if each had its own.
func TestSetupWithinItsReserve(t *testing.T) {
	e := evaluator(t, rootsAt(cycleRoots()...), 64)
	if e.Setup() > MaxSetup {
		t.Fatalf("setup %d past the reserve %d", e.Setup(), MaxSetup)
	}
	// A quarter of the widened radius, so the next widening passes and runs
	// its whole period.
	trap := e.Traps()[0]
	trap.Period, trap.Cycle, trap.Radius = trapGrowth, trapGrowth, trap.Radius/4
	if spent := e.settle(&trap); spent > trapGrowth {
		t.Errorf("reducing and widening spent %d of %d", spent, trapGrowth)
	}
	if trap.Cycle != 2 {
		t.Errorf("reduced to %d, want 2", trap.Cycle)
	}
	rng := rand.New(rand.NewPCG(25, 26))
	for k := range 200 {
		pts := make([]complex128, 3+k%6)
		for i := range pts {
			pts[i] = complex(rng.Float64()*4-2, rng.Float64()*4-2)
		}
		if s := evaluator(t, rootsAt(pts...), 64).Setup(); s > MaxSetup {
			t.Fatalf("%v: setup %d past the reserve %d", pts, s, MaxSetup)
		}
	}
}

// Derivative failure is claimed only where p′ vanishes to within rounding
// at the computed iterate. Near the fourth roots of unity's pole at 0,
// orbits come back to it again and again and their error disks grow until
// one may hold the zero of p′: those starts are unresolved, never called a
// derivative failure, on a grid that never lands on a critical point.
func TestLargeErrorIsNotDerivativeFailure(t *testing.T) {
	e := evaluator(t, rootsAt(unity(4, 1.3)...), 256)
	counts := map[Class]int{}
	for j := range 200 {
		for i := range 200 {
			s := e.Sample(-3+6*(float64(i)+0.5)/200, 3-6*(float64(j)+0.5)/200, 256)
			counts[s.Class]++
		}
	}
	if counts[Critical] != 0 || counts[Precision] == 0 {
		t.Errorf("classes %v: want unresolved samples and no derivative failure", counts)
	}
}

// A disk about a root maps into itself under N, but it is never a trap of a
// cycle that is not a root.
func TestRootIsNeverATrap(t *testing.T) {
	e := evaluator(t, rootsAt(cycleRoots()...), 64)
	for _, d := range e.Disks() {
		c := complex(d.Center.X, d.Center.Y)
		for _, p := range []int{1, 2} {
			if ok, _ := e.trapped(c, d.Radius/2, p, 64); ok {
				t.Errorf("the disk about root %d passed as a trap of period %d", d.ID, p)
			}
			if ok, _ := e.trapped(c+complex(d.Radius/8, 0), d.Radius/2, p, 64); ok {
				t.Errorf("a disk holding root %d passed as a trap of period %d", d.ID, p)
			}
		}
	}
}

// The smoothed count against Cayley's closed form: the step at which the
// distance to the root crosses 2⁻⁴ of the disk's radius, interpolated in
// log distance, from the exact orbit's distances.
func TestSmoothingMatchesClosedForm(t *testing.T) {
	e := evaluator(t, rootsAt(-1, 1), MaxIterations)
	tau := e.Disks()[1].Radius * smoothTarget
	rng := rand.New(rand.NewPCG(27, 28))
	for range 300 {
		z := complex(0.05+rng.Float64()*3, rng.Float64()*6-3)
		s := e.Sample(real(z), imag(z), MaxIterations)
		w := (z - 1) / (z + 1)
		dist := func(w complex128) float64 { return cmplx.Abs((1+w)/(1-w) - 1) }
		prev := dist(w)
		want := 0.0
		if prev >= tau {
			for m := 1; ; m++ {
				w *= w
				d := dist(w)
				if d < tau {
					want = float64(m-1) + (math.Log(prev)-math.Log(tau))/(math.Log(prev)-math.Log(d))
					break
				}
				prev = d
			}
		}
		if math.Abs(s.Smooth-want) > 1e-6 {
			t.Fatalf("%v: smooth %v, closed form %v", z, s.Smooth, want)
		}
	}
}

// A run the cap ends is undecided at the cap; the same run cut short by a
// smaller limit is pending.
func TestCapAndLimit(t *testing.T) {
	rs := rootsAt(unity(3, 1)...)
	e := evaluator(t, rs, 16)
	if s := e.Sample(1e-6, 0, 16); s.Class != Undecided || s.Iterate != 16 || s.Attempts != 16 {
		t.Errorf("thrown far with a cap of 16: %+v, want undecided at 16", s)
	}
	if s := e.Sample(1e-6, 0, 10); s.Class != Pending {
		t.Errorf("a limit of 10 under the cap: %+v, want pending", s)
	}
}

// The enclosure of one step holds over the whole error disk, not just its
// center: N at points on the disk's rim lies within the bound of the
// computed N at its center, for disks up to a third of the way to the
// nearest root.
func TestStepEnclosesTheDisk(t *testing.T) {
	rng := rand.New(rand.NewPCG(29, 30))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		e := evaluator(t, rs, 64)
		pts := points(rs)
		checked := 0
		for range 120 {
			z := complex(rng.Float64()*5-2.5, rng.Float64()*5-2.5)
			near := math.Inf(1)
			for _, r := range pts {
				near = math.Min(near, cmplx.Abs(z-r))
			}
			err := near / 3 * rng.Float64()
			next, bound, st := e.step(z, err)
			if st != stepped {
				continue
			}
			for k := range 24 {
				w := z + cmplx.Rect(err, 2*math.Pi*float64(k)/24)
				ref, ok := refStep(pts, bigOf(w))
				if !ok {
					continue
				}
				// The rim point itself is rounded; allow its own rounding.
				if d := ref.dist(next); d > bound*(1+1e-9) {
					t.Fatalf("%s: disk (%v, %v): N at the rim is %v from the center's, beyond the bound %v", name, z, err, d, bound)
				}
			}
			checked++
		}
		if checked < 40 {
			t.Errorf("%s: only %d disks checked", name, checked)
		}
	}
}

// A start is certified for a root only when its whole error disk lies in the
// root's contraction disk: the distance plus the bound, not the distance
// alone.
func TestCertificationCountsTheBound(t *testing.T) {
	e := evaluator(t, rootsAt(-1, 1), 64)
	var d Disk
	for _, x := range e.Disks() {
		if x.ID == 2 {
			d = x
		}
	}
	r := complex(d.Center.X, d.Center.Y)
	if k := e.root(r+complex(d.Radius/2, 0), d.Radius/4); k < 0 || e.disks[k].ID != 2 {
		t.Errorf("a disk well inside root 2's was not certified")
	}
	if k := e.root(r+complex(d.Radius/2, 0), d.Radius*0.51); k >= 0 {
		t.Errorf("a disk reaching past root 2's was certified for root %d", e.disks[k].ID)
	}
}
