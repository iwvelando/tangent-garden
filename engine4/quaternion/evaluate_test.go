package quaternion

import (
	"math"
	"math/big"
	"math/rand/v2"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine/escape"
)

// complexCases are parameters c = x + yi with each kind of behavior: an
// attracting fixed point, a 2-cycle, the rabbit's 3-cycle, a 4-cycle, a
// set near the boundary with long escapes, a parabolic point, a dendrite,
// the interval [−2, 2], dust beyond the Mandelbrot set, and |c| > 2.
var complexCases = [][2]float64{
	{0, 0}, {-1, 0}, {-0.122561, 0.744862}, {0.3, 0.5}, {-0.8, 0.156}, {0.25, 0}, {0, 1}, {-2, 0}, {0.5, 0.5}, {-3, 0}, {-0.2, 0.6},
}

func grid(n int, half float64, f func(x, y float64)) {
	for j := 0; j <= n; j++ {
		for i := 0; i <= n; i++ {
			f(-half+2*half*float64(i)/float64(n), -half+2*half*float64(j)/float64(n))
		}
	}
}

// On the complex subalgebra span{1, i}, with c in it, the quaternion
// iteration is the complex one: every sample agrees with engine/escape,
// an independent implementation, in class, decision iterate, period and
// smoothing.
func TestComplexSubalgebraAgreesWithEscape(t *testing.T) {
	const cap = 256
	for _, c := range complexCases {
		q := NewEvaluator(Quat{c[0], c[1], 0, 0}, cap)
		z := escape.NewEvaluator(escape.Dynamical, engine.Vec{X: c[0], Y: c[1]}, cap)
		if (q.Trap() == nil) != (z.Trap() == nil) {
			t.Fatalf("c = %v: quaternion trap %+v, complex trap %+v", c, q.Trap(), z.Trap())
		}
		if q.Trap() != nil && (q.Trap().Cycle != z.Trap().Cycle || q.Trap().Radius != z.Trap().Radius) {
			t.Fatalf("c = %v: quaternion trap %+v, complex %+v", c, q.Trap(), z.Trap())
		}
		half := math.Max(2, math.Hypot(c[0], c[1])) * 1.05
		counts := map[escape.Class]int{}
		grid(60, half, func(x, y float64) {
			a := q.Sample(Quat{x, y, 0, 0}, cap)
			b := z.Sample(x, y, cap)
			counts[a.Class]++
			if a.Class != b.Class || a.Iterate != b.Iterate || a.Attempts != b.Attempts {
				t.Fatalf("c = %v, z = (%v, %v): quaternion %v at %d (%d attempts), complex %v at %d (%d)", c, x, y, a.Class, a.Iterate, a.Attempts, b.Class, b.Iterate, b.Attempts)
			}
			if a.Class == escape.Interior && a.Period != b.Period {
				t.Fatalf("c = %v, z = (%v, %v): period %d, complex %d", c, x, y, a.Period, b.Period)
			}
			if !same(a.Smooth, b.Smooth) {
				t.Fatalf("c = %v, z = (%v, %v): smooth %v, complex %v", c, x, y, a.Smooth, b.Smooth)
			}
		})
		if counts[escape.Escaped] == 0 {
			t.Fatalf("c = %v: no sample escaped: %v", c, counts)
		}
	}
}

// same is equality, with NaN equal to NaN.
func same(a, b float64) bool { return a == b || (math.IsNaN(a) && math.IsNaN(b)) }

// A unit imaginary direction u spans another complex subalgebra
// span{1, u}: with c = c₀ + c₁u, the samples x + yu iterate as the complex
// x + yi does at c₀ + c₁i. The components of u round differently, so
// decisions may move by one iterate at a threshold and smoothing agrees
// closely rather than exactly.
func TestEveryComplexSubalgebraAgreesWithEscape(t *testing.T) {
	const cap = 256
	for _, u := range []Quat{{0, 0, 1, 0}, {0, 0, 0, 1}, {0, 0.6, 0, 0.8}, {0, 2.0 / 3, -1.0 / 3, 2.0 / 3}} {
		for _, c := range complexCases {
			cq := Quat{c[0], c[1] * u[1], c[1] * u[2], c[1] * u[3]}
			q := NewEvaluator(cq, cap)
			z := escape.NewEvaluator(escape.Dynamical, engine.Vec{X: c[0], Y: c[1]}, cap)
			half := math.Max(2, math.Hypot(c[0], c[1])) * 1.05
			grid(40, half, func(x, y float64) {
				a := q.Sample(Quat{x, y * u[1], y * u[2], y * u[3]}, cap)
				b := z.Sample(x, y, cap)
				compare(t, "subalgebra", c, a, b)
			})
		}
	}
}

// compare asserts what survives a change of rounding: the class wherever
// the complex sample is decided, the decision iterate within one, and the
// smoothing within what the two certified error bounds allow: both
// computed orbits lie within their bounds of the exact one when they
// escape, and the few smoothing steps after stretch that difference by
// about 2|q| each while ν divides it by |qₘ| ln|qₘ| ln 2.
func compare(t *testing.T, what string, c [2]float64, a quaternionSample, b escape.Sample) {
	t.Helper()
	decided := b.Class == escape.Escaped || b.Class == escape.Interior
	if decided && a.Class != b.Class {
		t.Fatalf("%s, c = %v: quaternion %v at %d, complex %v at %d", what, c, a.Class, a.Iterate, b.Class, b.Iterate)
	}
	if a.Class == b.Class && decided && math.Abs(float64(a.Iterate-b.Iterate)) > 1 {
		t.Fatalf("%s, c = %v: decided at %d, complex at %d", what, c, a.Iterate, b.Iterate)
	}
	if !math.IsNaN(a.Smooth) && !math.IsNaN(b.Smooth) && math.Abs(a.Smooth-b.Smooth) > smoothTolerance(a.Smooth, a.Bound+b.Bound) {
		t.Fatalf("%s, c = %v: smooth %v, complex %v (bounds %v, %v)", what, c, a.Smooth, b.Smooth, a.Bound, b.Bound)
	}
}

type quaternionSample = Sample

func smoothTolerance(nu, bounds float64) float64 { return 1e-9*math.Max(1, nu) + 64*bounds }

// A real c commutes with every quaternion, so the whole set is the complex
// one turned about the real axis: q = a + v belongs exactly when a + |v|i
// does, and its smoothing is that point's.
func TestRealParameterTurnsTheComplexSet(t *testing.T) {
	const cap = 256
	r := rand.New(rand.NewPCG(1, 566))
	for _, c := range []float64{0, -1, -1.755, -2, 0.25, 0.3, -0.75, -1.3} {
		q := NewEvaluator(Quat{c, 0, 0, 0}, cap)
		z := escape.NewEvaluator(escape.Dynamical, engine.Vec{X: c}, cap)
		for n := 0; n < 3000; n++ {
			s := randomQuat(r, 2.1)
			v := math.Sqrt(s[1]*s[1] + s[2]*s[2] + s[3]*s[3])
			compare(t, "real c", [2]float64{c, 0}, q.Sample(s, cap), z.Sample(s[0], v, cap))
		}
	}
}

// Off its compatible plane the iteration is genuinely quaternion. With
// c = c₀ + c₁i and q = a + bi + rj, the orbit stays in span{1, i, j} under
// the real map (a, b, r) → (a² − b² − r² + c₀, 2ab + c₁, 2ar), written
// here independently of the package.
func TestOffThePlaneTheOrbitIsThreeDimensional(t *testing.T) {
	c := [2]float64{-0.2, 0.6}
	e := NewEvaluator(Quat{c[0], c[1], 0, 0}, 256)
	for _, start := range [][3]float64{{0.1, 0.2, 0.3}, {-0.5, 0.4, 0.25}, {0.3, -0.1, 0.6}, {0.05, 0.6, 0.05}} {
		a, b, rr := start[0], start[1], start[2]
		n := 0
		e.Orbit(Quat{a, b, rr, 0}, 40, func(q Quat, _ float64) {
			if q[3] != 0 {
				t.Fatalf("the k part left zero at iterate %d: %v", n, q)
			}
			if d := math.Abs(q[0]-a) + math.Abs(q[1]-b) + math.Abs(q[2]-rr); d > 1e-9*(1+math.Abs(a)+math.Abs(b)+math.Abs(rr)) {
				t.Fatalf("iterate %d: %v, the real recurrence gives (%v, %v, %v)", n, q, a, b, rr)
			}
			a, b, rr = a*a-b*b-rr*rr+c[0], 2*a*b+c[1], 2*a*rr
			n++
		})
		if n < 2 {
			t.Fatalf("start %v recorded only %d iterates", start, n)
		}
	}
	// The j part is genuinely there: these starts escape or are trapped
	// differently from their shadows a + bi on the complex plane.
	differ := 0
	z := escape.NewEvaluator(escape.Dynamical, engine.Vec{X: c[0], Y: c[1]}, 256)
	grid(30, 1.5, func(x, y float64) {
		if e.Sample(Quat{x, y, 0.4, 0}, 256).Class != z.Sample(x, y, 256).Class {
			differ++
		}
	})
	if differ == 0 {
		t.Fatal("a slice at j = 0.4 classifies exactly as the complex plane")
	}
}

// Conjugation by a unit quaternion is an automorphism: φ(q² + c) =
// φ(q)² + φ(c). It turns the imaginary part by the rotation M(u), written
// here from the standard formula rather than from Mul, so φ(q) under φ(c)
// iterates as q under c.
func TestConjugationIsAnAutomorphism(t *testing.T) {
	r := rand.New(rand.NewPCG(3, 566))
	for trial := 0; trial < 12; trial++ {
		u := randomQuat(r, 1)
		l := Norm(u)
		u = Quat{u[0] / l, u[1] / l, u[2] / l, u[3] / l}
		w, x, y, z := u[0], u[1], u[2], u[3]
		m := [3][3]float64{
			{1 - 2*(y*y+z*z), 2 * (x*y - w*z), 2 * (x*z + w*y)},
			{2 * (x*y + w*z), 1 - 2*(x*x+z*z), 2 * (y*z - w*x)},
			{2 * (x*z - w*y), 2 * (y*z + w*x), 1 - 2*(x*x+y*y)},
		}
		phi := func(q Quat) Quat {
			out := Quat{q[0]}
			for i := range 3 {
				for j := range 3 {
					out[i+1] += m[i][j] * q[j+1]
				}
			}
			return out
		}
		// φ agrees with u q ū from the product.
		probe := randomQuat(r, 2)
		if got, want := phi(probe), Mul(Mul(u, probe), Quat{w, -x, -y, -z}); !near(got, want, 1e-13) {
			t.Fatalf("M(u)q = %v, u q ū = %v", got, want)
		}
		cc := complexCases[trial%len(complexCases)]
		c := Quat{cc[0], cc[1] * 0.6, cc[1] * 0.8, 0}
		a, b := NewEvaluator(c, 256), NewEvaluator(phi(c), 256)
		for n := 0; n < 1500; n++ {
			s := randomQuat(r, 2)
			sa, sb := a.Sample(s, 256), b.Sample(phi(s), 256)
			decided := sa.Class == escape.Escaped || sa.Class == escape.Interior
			if decided && sa.Class != sb.Class {
				t.Fatalf("c = %v, q = %v: %v, turned %v", c, s, sa.Class, sb.Class)
			}
			if !math.IsNaN(sa.Smooth) && !math.IsNaN(sb.Smooth) && math.Abs(sa.Smooth-sb.Smooth) > smoothTolerance(sa.Smooth, sa.Bound+sb.Bound) {
				t.Fatalf("c = %v, q = %v: smooth %v, turned %v", c, s, sa.Smooth, sb.Smooth)
			}
		}
	}
}

// With c in span{1, i}, turning the (j, k) plane fixes 1, i and c, so
// the set is symmetric about the complex plane: a start turned by θ in
// (j, k) classifies as the unturned one.
func TestSymmetryAboutTheParameterAxis(t *testing.T) {
	e := NewEvaluator(Quat{-0.2, 0.6, 0, 0}, 256)
	r := rand.New(rand.NewPCG(9, 566))
	for n := 0; n < 4000; n++ {
		s := randomQuat(r, 1.8)
		rad := math.Hypot(s[2], s[3])
		a, b := e.Sample(s, 256), e.Sample(Quat{s[0], s[1], rad, 0}, 256)
		decided := b.Class == escape.Escaped || b.Class == escape.Interior
		if decided && a.Class != b.Class {
			t.Fatalf("q = %v: %v, on the meridian %v", s, a.Class, b.Class)
		}
		if !math.IsNaN(a.Smooth) && !math.IsNaN(b.Smooth) && math.Abs(a.Smooth-b.Smooth) > smoothTolerance(b.Smooth, a.Bound+b.Bound) {
			t.Fatalf("q = %v: smooth %v, on the meridian %v", s, a.Smooth, b.Smooth)
		}
	}
}

// The bailout max(2, |c|): at c = −3 the repelling fixed point
// (1 + √13)/2 ≈ 2.30 lies in the Julia set and must never escape.
func TestBailoutBeyondRadiusTwo(t *testing.T) {
	c := Quat{-3, 0, 0, 0}
	if r := EscapeRadius(c); r != 3 {
		t.Fatalf("escape radius %v, want 3", r)
	}
	if r := EscapeRadius(Quat{0.1, 0, 0.2, 0}); r != 2 {
		t.Fatalf("escape radius %v, want 2", r)
	}
	fixed := (1 + math.Sqrt(13)) / 2
	for _, q := range []Quat{{fixed, 0, 0, 0}, {-fixed, 0, 0, 0}} {
		if s := NewEvaluator(c, 256).Sample(q, 256); s.Class == escape.Escaped || s.Class == escape.Interior {
			t.Fatalf("q = %v: %v at %d, a point of the Julia set", q, s.Class, s.Iterate)
		}
	}
}

// c = 0: |q| < 1 is interior through the trap ball about 0, |q| > 1
// escapes with ν = log₂ ln 1024 − log₂ ln |q| exactly, in every direction.
func TestUnitSphere(t *testing.T) {
	e := NewEvaluator(Quat{}, 256)
	if e.Trap() == nil || e.Trap().Cycle != 1 {
		t.Fatalf("c = 0 trap %+v, want period 1", e.Trap())
	}
	r := rand.New(rand.NewPCG(11, 566))
	for n := 0; n < 500; n++ {
		d := randomQuat(r, 1)
		l := Norm(d)
		for _, radius := range []float64{0.3, 0.9, 1.01, 1.5, 3} {
			q := Quat{d[0] / l * radius, d[1] / l * radius, d[2] / l * radius, d[3] / l * radius}
			s := e.Sample(q, 256)
			if radius < 1 {
				if s.Class != escape.Interior {
					t.Fatalf("|q| = %v: %v", radius, s.Class)
				}
				continue
			}
			nu := math.Log2(math.Log(SmoothRadius)) - math.Log2(math.Log(Norm(q)))
			if s.Class != escape.Escaped || math.Abs(s.Smooth-nu) > 1e-9*math.Max(1, math.Abs(nu)) {
				t.Fatalf("|q| = %v: %v smooth %v, want escaped with %v", radius, s.Class, s.Smooth, nu)
			}
		}
	}
}

// The trap is a 4D ball, verified here by ball arithmetic written in the
// test: f(B(m, ρ)) lies in B(m² + c, 2|m|ρ + ρ²), with the computed
// center's rounding covered by 8u(|m|² + |c|).
func TestTrapBallsAreVerified(t *testing.T) {
	for _, tc := range []struct {
		c      Quat
		period int
	}{{Quat{0, 0, 0, 0}, 1}, {Quat{-1, 0, 0, 0}, 2}, {Quat{-0.122561, 0.744862, 0, 0}, 3}, {Quat{-0.122561, 0, 0.744862, 0}, 3}, {Quat{0.3, 0.5, 0, 0}, 4}, {Quat{-0.2, 0.36, 0.48, 0}, 1}} {
		e := NewEvaluator(tc.c, 256)
		trap := e.Trap()
		if trap == nil || trap.Cycle != tc.period {
			t.Fatalf("c = %v: trap %+v, want cycle %d", tc.c, trap, tc.period)
		}
		m, rho := trap.Center, trap.Radius
		absC := Norm(tc.c)
		for k := 0; k < trap.Period; k++ {
			a2 := m[0]*m[0] + m[1]*m[1] + m[2]*m[2] + m[3]*m[3]
			rho = (2*math.Sqrt(a2)*rho + rho*rho + 8*0x1p-53*(a2+absC)) * (1 + 0x1p-48)
			s := Mul(m, m)
			m = Quat{s[0] + tc.c[0], s[1] + tc.c[1], s[2] + tc.c[2], s[3] + tc.c[3]}
		}
		d := Quat{m[0] - trap.Center[0], m[1] - trap.Center[1], m[2] - trap.Center[2], m[3] - trap.Center[3]}
		if !(Norm(d)+rho < trap.Radius) {
			t.Fatalf("c = %v: f^%d(B) reaches %v + %v, beyond the radius %v", tc.c, trap.Period, Norm(d), rho, trap.Radius)
		}
		// Every direction off the complex plane near the cycle is interior.
		for _, dir := range []Quat{{0, 0, 1, 0}, {0, 0, 0, 1}, {0, 0.6, 0, 0.8}, {0.5, 0.5, 0.5, 0.5}} {
			q := Quat{trap.Center[0] + 0.5*trap.Radius*dir[0], trap.Center[1] + 0.5*trap.Radius*dir[1], trap.Center[2] + 0.5*trap.Radius*dir[2], trap.Center[3] + 0.5*trap.Radius*dir[3]}
			if s := e.Sample(q, 256); s.Class != escape.Interior || int(s.Period) != tc.period {
				t.Fatalf("c = %v, q = %v: %v period %d", tc.c, q, s.Class, s.Period)
			}
		}
	}
	for _, c := range []Quat{{0.25, 0, 0, 0}, {0, 1, 0, 0}, {0.5, 0.5, 0, 0}, {0, 0, 0, 1}} {
		if trap := NewEvaluator(c, 256).Trap(); trap != nil {
			t.Fatalf("c = %v has no attracting cycle, but a trap %+v", c, trap)
		}
	}
}

// An independent reference: the quaternion orbit in binary floating point
// of refBits bits from the same float64 start, sharing no code with the
// evaluator. Evidence only.
const refBits = 512

type bigQuat [4]*big.Float

func newBig(x float64) *big.Float { return new(big.Float).SetPrec(refBits).SetFloat64(x) }

func bigOf(q Quat) bigQuat { return bigQuat{newBig(q[0]), newBig(q[1]), newBig(q[2]), newBig(q[3])} }

func (q bigQuat) step(c bigQuat) bigQuat {
	mul := func(a, b *big.Float) *big.Float { return new(big.Float).SetPrec(refBits).Mul(a, b) }
	re := mul(q[0], q[0])
	for k := 1; k < 4; k++ {
		re.Sub(re, mul(q[k], q[k]))
	}
	re.Add(re, c[0])
	out := bigQuat{re}
	for k := 1; k < 4; k++ {
		v := mul(q[0], q[k])
		v.Add(v, v)
		out[k] = v.Add(v, c[k])
	}
	return out
}

func (q bigQuat) distance(p Quat) float64 {
	s := new(big.Float).SetPrec(refBits)
	for k := range 4 {
		d := new(big.Float).SetPrec(refBits).Sub(q[k], newBig(p[k]))
		s.Add(s, d.Mul(d, d))
	}
	f, _ := s.Float64()
	return math.Sqrt(f)
}

func (q bigQuat) norm() float64 {
	s := new(big.Float).SetPrec(refBits)
	for k := range 4 {
		s.Add(s, new(big.Float).SetPrec(refBits).Mul(q[k], q[k]))
	}
	f, _ := s.Float64()
	return math.Sqrt(f)
}

// The forward error bound holds at every iterate the evaluator computes,
// escapes are real escapes and certified interior orbits stay bounded,
// for starts spread over each case's ball, including near the boundary.
func TestDecisionsAgainstReference(t *testing.T) {
	r := rand.New(rand.NewPCG(13, 566))
	for _, c := range []Quat{{-0.2, 0.6, 0, 0}, {-0.291, -0.399, 0.339, 0.437}, {-1, 0, 0, 0}, {0, 1, 0, 0}, {-0.122561, 0.744862, 0, 0}, {0.3, 0.1, -0.2, 0.25}} {
		e := NewEvaluator(c, 256)
		radius := EscapeRadius(c)
		bc := bigOf(c)
		decided := map[escape.Class]int{}
		for n := 0; n < 120; n++ {
			s := randomQuat(r, 1.3)
			sample := e.Sample(s, 256)
			decided[sample.Class]++
			ref := bigOf(s)
			k := 0
			e.Orbit(s, int(sample.Iterate), func(q Quat, bound float64) {
				if d := ref.distance(q); d > bound {
					t.Fatalf("c = %v, q = %v, iterate %d: error %v exceeds the bound %v", c, s, k, d, bound)
				}
				ref = ref.step(bc)
				k++
			})
			switch sample.Class {
			case escape.Escaped:
				exact := bigOf(s)
				for range sample.Iterate {
					exact = exact.step(bc)
				}
				if !(exact.norm() > radius) {
					t.Fatalf("c = %v, q = %v: escaped at %d, but the exact |q| is %v ≤ %v", c, s, sample.Iterate, exact.norm(), radius)
				}
			case escape.Interior:
				exact := bigOf(s)
				for k := 0; k < 2000; k++ {
					if exact.norm() > radius {
						t.Fatalf("c = %v, q = %v: interior, but the exact orbit leaves at %d", c, s, k)
					}
					exact = exact.step(bc)
				}
			}
		}
		if decided[escape.Escaped] == 0 {
			t.Fatalf("c = %v: the reference saw no escape: %v", c, decided)
		}
	}
}

// A limit below the cap that cuts a sample short leaves it pending, with
// its attempts counted.
func TestLimitLeavesPending(t *testing.T) {
	e := NewEvaluator(Quat{0.25, 0, 0, 0}, 256)
	s := e.Sample(Quat{0.1, 0, 0, 0}, 10)
	if s.Class != escape.Pending || s.Attempts != 10 {
		t.Fatalf("cut short: %v with %d attempts, want pending with 10", s.Class, s.Attempts)
	}
	if full := e.Sample(Quat{0.1, 0, 0, 0}, 256); full.Class != escape.Undecided || full.Attempts != 256 {
		t.Fatalf("at the cap: %v with %d attempts, want undecided with 256", full.Class, full.Attempts)
	}
}

// Starts on the escape sphere itself: the computed |q| can round above R
// while the exact one is not, so only the bound keeps a decision honest.
// Every certified escape is an escape of the exact orbit at that iterate.
func TestEscapeOnTheSphereIsCertified(t *testing.T) {
	r := rand.New(rand.NewPCG(17, 566))
	for _, c := range []Quat{{}, {-0.2, 0.6, 0, 0}, {-1, 0, 0, 0}} {
		e := NewEvaluator(c, 64)
		radius := EscapeRadius(c)
		bc := bigOf(c)
		early := 0
		for n := 0; n < 4000; n++ {
			d := randomQuat(r, 1)
			l := Norm(d)
			q := Quat{radius * d[0] / l, radius * d[1] / l, radius * d[2] / l, radius * d[3] / l}
			s := e.Sample(q, 64)
			if s.Class != escape.Escaped {
				continue
			}
			exact := bigOf(q)
			for range s.Iterate {
				exact = exact.step(bc)
			}
			if !(exact.norm() > radius) {
				t.Fatalf("c = %v, q = %v: escaped at %d, but the exact |q| is %v", c, q, s.Iterate, exact.norm())
			}
			if s.Iterate > 0 {
				early++
			}
		}
		if early == 0 {
			t.Fatalf("c = %v: no start on the sphere waited a step", c)
		}
	}
}

// The ball arithmetic itself, by hand for c = −1 and its 2-cycle {0, −1}:
// B(−1, r) maps into B(0, 2r + r²), then into B(−1, (2r + r²)²), so the
// ball is a period-2 trap exactly when (2r + r²)² < r: at r = 0.1, not at
// r = 0.3.
func TestTrapArithmetic(t *testing.T) {
	c := Quat{-1, 0, 0, 0}
	for _, tc := range []struct {
		r    float64
		want bool
	}{{0.1, true}, {0.3, false}, {0.38, false}} {
		if got, _ := trapped(Quat{-1, 0, 0, 0}, tc.r, 2, c, 1); got != tc.want {
			t.Errorf("B(−1, %v): trap %v, want %v", tc.r, got, tc.want)
		}
	}
}

// A start just inside the trap ball's edge, nearer than the cushions on
// the comparison allow, is not yet certified: membership waits for an
// iterate the bound places strictly inside. c = 0 has the trap B(0, ½).
func TestTrapEntryIsCertified(t *testing.T) {
	e := NewEvaluator(Quat{}, 64)
	if e.Trap() == nil || e.Trap().Radius != 0.5 {
		t.Fatalf("trap %+v", e.Trap())
	}
	edge := 0.5 * (1 - 0x1p-50)
	s := e.Sample(Quat{0, 0, edge, 0}, 64)
	if s.Class != escape.Interior || s.Iterate != 1 {
		t.Fatalf("a start %v below the trap's radius: %v at %d, want interior at 1", 0.5-edge, s.Class, s.Iterate)
	}
	if s := e.Sample(Quat{0, 0, 0.25, 0}, 64); s.Class != escape.Interior || s.Iterate != 0 {
		t.Fatalf("a start well inside: %v at %d, want interior at 0", s.Class, s.Iterate)
	}
}
