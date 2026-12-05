package escape

import (
	"math"
	"math/cmplx"
	"math/rand/v2"
	"testing"

	"tangentgarden/engine"
)

func dynamical(cx, cy float64, cap int) *Evaluator {
	return NewEvaluator(Dynamical, engine.Vec{X: cx, Y: cy}, cap)
}

func parameter(cap int) *Evaluator { return NewEvaluator(Parameter, engine.Vec{}, cap) }

// c = 0: the filled Julia set is the closed unit disk. Inside is certified
// interior by a trap disk; outside escapes with the exact smoothing and
// distance estimate; on the circle nothing is ever claimed.
func TestUnitCircleBenchmark(t *testing.T) {
	e := dynamical(0, 0, MaxIterations)
	if e.Trap() == nil || e.Trap().Cycle != 1 {
		t.Fatalf("c = 0 should have a period-1 trap, got %+v", e.Trap())
	}
	// Widened until f(D) ⊂ D fails: D(0, r) maps into D(0, r²), so every
	// r < 1 passes and doubling stops at ½.
	if r := e.Trap().Radius; r != 0.5 {
		t.Errorf("c = 0 trap radius %v, want it widened to ½", r)
	}
	for _, z := range []complex128{0, 0.5, -0.3 + 0.4i, 0.999, 0.7i} {
		s := e.Sample(real(z), imag(z), MaxIterations)
		if s.Class != Interior || s.Period != 1 {
			t.Errorf("z = %v: %v period %d, want interior period 1", z, s.Class, s.Period)
		}
	}
	lnRs := math.Log(SmoothRadius)
	for _, z := range []complex128{1.5, 2, -1.01, 3 + 4i, 0.2 - 1.3i, 1.000001} {
		s := e.Sample(real(z), imag(z), MaxIterations)
		if s.Class != Escaped {
			t.Fatalf("z = %v: %v, want escaped", z, s.Class)
		}
		ref := reference(real(z), imag(z), 0, 0, 2, SmoothRadius, MaxIterations)
		if int(s.Iterate) != ref.escape {
			t.Errorf("z = %v escapes at %d, reference %d", z, s.Iterate, ref.escape)
		}
		abs := cmplx.Abs(z)
		nu := math.Log2(lnRs) - math.Log2(math.Log(abs))
		if math.Abs(s.Smooth-nu) > 1e-9*math.Max(1, math.Abs(nu)) {
			t.Errorf("z = %v: smooth %v, exact %v", z, s.Smooth, nu)
		}
		de := abs * math.Log(abs)
		if math.Abs(s.Distance-de) > 1e-9*de {
			t.Errorf("z = %v: distance estimate %v, exact %v", z, s.Distance, de)
		}
		// The exact distance to the disk is |z| − 1; near the disk the
		// estimate is within a factor of two of it (at |z| = 5 it is 2.01).
		if d := abs - 1; d < 1 && !(s.Distance > d/2 && s.Distance < 2*d) {
			t.Errorf("z = %v: estimate %v is not within a factor 2 of %v", z, s.Distance, d)
		}
	}
	// On the circle: z = 1 is a repelling fixed point and ±i, −1 land on
	// it. The bound doubles each step, so a long run ends in precision and
	// a short one undecided; neither claims membership.
	for _, z := range []complex128{1, -1, 1i, -1i, cmplx.Rect(1, 0.3), cmplx.Rect(1, 2)} {
		long := e.Sample(real(z), imag(z), MaxIterations)
		if long.Class != Precision {
			t.Errorf("z = %v with 2,048 iterations: %v at %d, want precision", z, long.Class, long.Iterate)
		}
		short := dynamical(0, 0, 32).Sample(real(z), imag(z), 32)
		if short.Class != Undecided || short.Iterate != 32 {
			t.Errorf("z = %v with 32 iterations: %v at %d, want undecided at 32", z, short.Class, short.Iterate)
		}
	}
}

// c = −2: the filled Julia set is the interval [−2, 2], with no interior.
// Off it, z = w + 1/w with |w| > 1 gives zₙ = w^(2ⁿ) + w^(−2ⁿ) in closed
// form, which checks the escape iterate and the smoothing.
func TestRealIntervalBenchmark(t *testing.T) {
	e := dynamical(-2, 0, MaxIterations)
	if e.Trap() != nil {
		t.Fatalf("c = −2 has no attracting cycle, got trap %+v", e.Trap())
	}
	for _, x := range []float64{0, 0.3, -1.7, 2, -2, 1.999} {
		s := e.Sample(x, 0, MaxIterations)
		if s.Class == Escaped || s.Class == Interior {
			t.Errorf("x = %v on the interval: %v, want unresolved", x, s.Class)
		}
	}
	lnRs := math.Log(SmoothRadius)
	for _, z := range []complex128{0.5i, 2.1, -2.0001, 1 + 0.01i, -0.3 - 0.2i, 3i} {
		s := e.Sample(real(z), imag(z), MaxIterations)
		if s.Class != Escaped {
			t.Fatalf("z = %v off the interval: %v, want escaped", z, s.Class)
		}
		ref := reference(real(z), imag(z), -2, 0, 2, SmoothRadius, MaxIterations)
		if int(s.Iterate) != ref.escape {
			t.Errorf("z = %v escapes at %d, reference %d", z, s.Iterate, ref.escape)
		}
		w := (z + cmplx.Sqrt(z*z-4)) / 2
		if cmplx.Abs(w) < 1 {
			w = 1 / w
		}
		m := ref.smoothAt
		p := math.Ldexp(1, m)
		lnZm := p*math.Log(cmplx.Abs(w)) + math.Log(cmplx.Abs(1+cmplx.Pow(w, complex(-2*p, 0))))
		nu := float64(m) - math.Log2(lnZm/lnRs)
		if math.Abs(s.Smooth-nu) > 1e-8*math.Max(1, math.Abs(nu)) {
			t.Errorf("z = %v: smooth %v, closed form %v", z, s.Smooth, nu)
		}
		// The exact distance to [−2, 2].
		d := math.Abs(imag(z))
		if x := math.Abs(real(z)); x > 2 {
			d = math.Hypot(x-2, imag(z))
		}
		if !(s.Distance > d/4 && s.Distance < 4*d) {
			t.Errorf("z = %v: estimate %v is far from the distance %v", z, s.Distance, d)
		}
	}
}

// Radius 2 is not a valid bailout once |c| > 2. At c = −3 the repelling
// fixed point (1 + √13)/2 ≈ 2.30 lies in the Julia set; the evaluator's
// radius max(2, |c|) never calls it escaped.
func TestBailoutBeyondRadiusTwo(t *testing.T) {
	if r := EscapeRadius(-3, 0); r != 3 {
		t.Fatalf("escape radius at c = −3 is %v, want 3", r)
	}
	if r := EscapeRadius(0.5, 0.5); r != 2 {
		t.Fatalf("escape radius at c = ½ + ½i is %v, want 2", r)
	}
	fixed := (1 + math.Sqrt(13)) / 2
	if !(fixed > 2) {
		t.Fatal("the fixed point should lie beyond radius 2")
	}
	s := dynamical(-3, 0, MaxIterations).Sample(fixed, 0, MaxIterations)
	if s.Class == Escaped {
		t.Fatalf("the repelling fixed point at c = −3 was called escaped at %d", s.Iterate)
	}
	if s.Class != Precision {
		t.Errorf("fixed point at c = −3: %v, want precision", s.Class)
	}
	if s := dynamical(-3, 0, MaxIterations).Sample(3.01, 0, MaxIterations); s.Class != Escaped || s.Iterate != 0 {
		t.Errorf("z = 3.01 at c = −3: %v at %d, want escaped at 0", s.Class, s.Iterate)
	}
}

// Parameter plane: analytic interior points, by the cardioid and bulb
// shortcuts or by a trap disk, and boundary points that stay unresolved.
func TestParameterPlaneCases(t *testing.T) {
	e := parameter(MaxIterations)
	cases := []struct {
		c        complex128
		class    Class
		period   int32
		shortcut bool
	}{
		{0, Interior, 1, true},
		{-0.1 + 0.1i, Interior, 1, true},
		{-1, Interior, 2, true},
		{-1.755, Interior, 3, false},
		{-0.12 + 0.75i, Interior, 3, false},
		{0.25, Undecided, 0, false},
		{1i, Precision, 0, false},
		{-2, Precision, 0, false},
	}
	for _, c := range cases {
		s := e.Sample(real(c.c), imag(c.c), MaxIterations)
		if s.Class != c.class || s.Period != c.period {
			t.Errorf("c = %v: %v period %d at %d, want %v period %d", c.c, s.Class, s.Period, s.Iterate, c.class, c.period)
			continue
		}
		if c.class == Interior && (s.Iterate == 0) != c.shortcut {
			t.Errorf("c = %v: established at iterate %d, shortcut %v", c.c, s.Iterate, c.shortcut)
		}
		if c.class == Interior && c.shortcut && s.Attempts != 0 {
			t.Errorf("c = %v: shortcut spent %d attempts", c.c, s.Attempts)
		}
	}
	for _, c := range []complex128{2 + 2i, 0.26, 0.2501, -2.01, 0.5 + 0.5i, -0.75 + 0.1i} {
		s := e.Sample(real(c), imag(c), MaxIterations)
		if s.Class != Escaped {
			t.Fatalf("c = %v: %v, want escaped", c, s.Class)
		}
		ref := reference(0, 0, real(c), imag(c), EscapeRadius(real(c), imag(c)), SmoothRadius, MaxIterations)
		if int(s.Iterate) != ref.escape {
			t.Errorf("c = %v escapes at %d, reference %d", c, s.Iterate, ref.escape)
		}
		nu := float64(ref.smoothAt) - math.Log2(ref.smoothLogAb/math.Log(SmoothRadius))
		if math.Abs(s.Smooth-nu) > 1e-9*math.Max(1, math.Abs(nu)) {
			t.Errorf("c = %v: smooth %v, reference %v", c, s.Smooth, nu)
		}
	}
	// Beyond the cusp the nearest points of M are on the main cardioid,
	// c(θ) = e^{iθ}/2 − e^{2iθ}/4, which curls to the right of ¼: the
	// distance from ¼ + ε is about 2ε^{3/2}, not ε.
	for _, eps := range []float64{1e-2, 1e-4} {
		s := e.Sample(0.25+eps, 0, MaxIterations)
		d := math.Inf(1)
		for k := 1; k <= 200000; k++ {
			th := 0.5 * float64(k) / 200000
			c := cmplx.Rect(0.5, th) - cmplx.Rect(0.25, 2*th)
			d = math.Min(d, cmplx.Abs(c-complex(0.25+eps, 0)))
		}
		if !(s.Distance > d/4 && s.Distance < 4*d) {
			t.Errorf("c = ¼ + %v: distance estimate %v, distance %v", eps, s.Distance, d)
		}
	}
}

// Every certified class agrees with the 1,024-bit reference orbit: an
// escape certified at n means the exact orbit is beyond the radius by n,
// and an interior sample's exact orbit stays bounded.
func TestClassesAgreeWithReference(t *testing.T) {
	if testing.Short() {
		t.Skip("reference orbits are slow")
	}
	r := rand.New(rand.NewPCG(558, 1))
	counts := map[Class]int{}
	for k := 0; k < 300; k++ {
		var e *Evaluator
		var zx, zy, cx, cy float64
		if k%2 == 0 {
			e = parameter(512)
			cx, cy = -2.2+2.8*r.Float64(), -1.4+2.8*r.Float64()
		} else {
			cs := []complex128{-0.8 + 0.156i, -0.123 + 0.745i, 0.285 + 0.01i, -1.755, -0.4 + 0.6i, 0.3 - 0.5i}
			c := cs[r.IntN(len(cs))]
			cx, cy = real(c), imag(c)
			e = dynamical(cx, cy, 512)
			zx, zy = -1.8+3.6*r.Float64(), -1.4+2.8*r.Float64()
		}
		x, y := zx, zy
		if k%2 == 0 {
			x, y = cx, cy
		}
		s := e.Sample(x, y, 512)
		counts[s.Class]++
		ref := reference(zx, zy, cx, cy, EscapeRadius(cx, cy), SmoothRadius, 512)
		switch s.Class {
		case Escaped:
			if ref.escape < 0 || ref.escape > int(s.Iterate) {
				t.Errorf("(%v,%v) c=(%v,%v): certified escape at %d, reference escape at %d", zx, zy, cx, cy, s.Iterate, ref.escape)
			}
			if ref.escape != int(s.Iterate) {
				t.Errorf("(%v,%v) c=(%v,%v): certified at %d, reference first beyond the radius at %d", zx, zy, cx, cy, s.Iterate, ref.escape)
			}
		case Interior:
			if ref.escape >= 0 {
				t.Errorf("(%v,%v) c=(%v,%v): certified interior, reference escapes at %d", zx, zy, cx, cy, ref.escape)
			}
		}
	}
	// Boundary-sensitive sweeps: through the seahorse valley's neck in the
	// parameter plane, and across the rabbit's Julia set.
	rabbit := dynamical(-0.123, 0.745, MaxIterations)
	for k := 0; k < 120; k++ {
		f := float64(k) / 119
		cx, cy := -0.75, 0.002*f
		zx, zy := 0.0, 0.0
		s := parameter(MaxIterations).Sample(cx, cy, MaxIterations)
		if k%2 == 1 {
			cx, cy = -0.123, 0.745
			zx, zy = 0.2+0.5*f, 0.1+0.3*f
			s = rabbit.Sample(zx, zy, MaxIterations)
		}
		counts[s.Class]++
		ref := reference(zx, zy, cx, cy, EscapeRadius(cx, cy), SmoothRadius, MaxIterations)
		switch s.Class {
		case Escaped:
			if ref.escape != int(s.Iterate) {
				t.Errorf("boundary (%v,%v) c=(%v,%v): certified escape at %d, reference %d", zx, zy, cx, cy, s.Iterate, ref.escape)
			}
		case Interior:
			if ref.escape >= 0 {
				t.Errorf("boundary (%v,%v) c=(%v,%v): certified interior, reference escapes at %d", zx, zy, cx, cy, ref.escape)
			}
		}
	}
	t.Logf("classes: %v", counts)
	if counts[Escaped] < 50 || counts[Interior] < 30 {
		t.Errorf("corpus too thin: %v", counts)
	}
}

// Conjugate samples have conjugate orbits, bit for bit, and z → −z has
// the same orbit after one step in the dynamical plane.
func TestConjugationAndNegation(t *testing.T) {
	r := rand.New(rand.NewPCG(558, 2))
	for k := 0; k < 400; k++ {
		cx, cy := -2+2.5*r.Float64(), -1.2+2.4*r.Float64()
		zx, zy := -1.6+3.2*r.Float64(), -1.6+3.2*r.Float64()
		a := parameter(400).Sample(cx, cy, 400)
		b := parameter(400).Sample(cx, -cy, 400)
		if !sameSample(a, b) {
			t.Fatalf("c = (%v, ±%v): %+v against %+v", cx, cy, a, b)
		}
		ea, eb := dynamical(cx, cy, 400), dynamical(cx, -cy, 400)
		a = ea.Sample(zx, zy, 400)
		b = eb.Sample(zx, -zy, 400)
		if !sameSample(a, b) {
			t.Fatalf("c = (%v, %v), z = (%v, ±%v): %+v against %+v", cx, cy, zx, zy, a, b)
		}
		n := ea.Sample(-zx, -zy, 400)
		if n.Class != a.Class || n.Smooth != a.Smooth && !(math.IsNaN(n.Smooth) && math.IsNaN(a.Smooth)) {
			t.Fatalf("c = (%v, %v), z = ±(%v, %v): %+v against %+v", cx, cy, zx, zy, a, n)
		}
		if a.Class == Escaped && n.Iterate != a.Iterate {
			t.Fatalf("±z escape at %d and %d", a.Iterate, n.Iterate)
		}
	}
}

func sameSample(a, b Sample) bool {
	same := func(x, y float64) bool { return x == y || math.IsNaN(x) && math.IsNaN(y) }
	return a.Class == b.Class && a.Iterate == b.Iterate && a.Period == b.Period && a.Attempts == b.Attempts &&
		same(a.Smooth, b.Smooth) && same(a.Distance, b.Distance)
}

// A decision taken within a smaller cap is the same decision with a larger
// one: the larger run only goes further. Agreement between caps is not a
// proof of membership; undecided samples may go either way.
func TestCapsOnlyExtend(t *testing.T) {
	v := View{Center: engine.Vec{X: -0.75}, Span: 2.8, Width: 48, Height: 32}
	for _, plane := range []Plane{Parameter, Dynamical} {
		c := engine.Vec{X: -0.12, Y: 0.75}
		lo, hi := NewEvaluator(plane, c, 64), NewEvaluator(plane, c, 1024)
		for j := 0; j < v.Height; j++ {
			for i := 0; i < v.Width; i++ {
				x, y := v.Point(i, j)
				a, b := lo.Sample(x, y, 64), hi.Sample(x, y, 1024)
				if a.Class == Undecided {
					continue
				}
				// A trap found with a larger cap can certify earlier in the
				// dynamical plane, so compare classes and, for escapes,
				// iterates and smoothing.
				if a.Class != b.Class {
					t.Fatalf("%s (%v,%v): %v with 64, %v with 1024", plane, x, y, a.Class, b.Class)
				}
				if a.Class == Escaped && (a.Iterate != b.Iterate || a.Smooth != b.Smooth && !math.IsNaN(a.Smooth)) {
					t.Fatalf("%s (%v,%v): escape %d/%v with 64, %d/%v with 1024", plane, x, y, a.Iterate, a.Smooth, b.Iterate, b.Smooth)
				}
			}
		}
	}
}

// Every sample's attempts stay within its limit, and a limit below the cap
// leaves it pending rather than undecided.
func TestLimitsAndAttempts(t *testing.T) {
	e := dynamical(-0.8, 0.156, 300)
	full := e.Sample(0.01, 0.2, 300)
	if full.Attempts > 300 {
		t.Fatalf("spent %d attempts with a cap of 300", full.Attempts)
	}
	cut := e.Sample(0.01, 0.2, int(full.Attempts)-1)
	if cut.Class != Pending || int(cut.Attempts) > int(full.Attempts)-1 {
		t.Fatalf("a sample cut short by its limit: %v after %d", cut.Class, cut.Attempts)
	}
	again := e.Sample(0.01, 0.2, int(full.Attempts))
	if !sameSample(full, again) {
		t.Fatalf("a limit that just suffices changed the sample: %+v against %+v", full, again)
	}
	// Failed trap tests at the parabolic cusp cost few attempts: the
	// sample still runs nearly the whole cap as iterations.
	if s := parameter(MaxIterations).Sample(0.25, 0, MaxIterations); s.Class != Undecided || s.Iterate < 2000 {
		t.Errorf("cusp: %v at iterate %d of %d attempts", s.Class, s.Iterate, s.Attempts)
	}
	// The parameter plane's trap tests count as attempts.
	p := parameter(MaxIterations).Sample(-1.755, 0, MaxIterations)
	if p.Attempts <= p.Iterate {
		t.Errorf("trap at c = −1.755 found at %d with only %d attempts", p.Iterate, p.Attempts)
	}
}

// Nothing nonfinite escapes the evaluator: classes and iterates are always
// set, and smoothing and distance are finite or absent (NaN) only where
// documented, even on long orbits near the Julia set.
func TestNoNonfiniteFields(t *testing.T) {
	for _, c := range []complex128{-2, 1i, 0.25, -0.75, -1.401155, -0.1011 + 0.9563i} {
		e := dynamical(real(c), imag(c), MaxIterations)
		v := View{Span: 4, Width: 40, Height: 30}
		for j := 0; j < v.Height; j++ {
			for i := 0; i < v.Width; i++ {
				x, y := v.Point(i, j)
				s := e.Sample(x, y, MaxIterations)
				if s.Class < Escaped || s.Class > Precision {
					t.Fatalf("c=%v (%v,%v): class %d", c, x, y, s.Class)
				}
				if s.Class == Escaped {
					if math.IsInf(s.Smooth, 0) || math.IsInf(s.Distance, 0) || s.Distance < 0 {
						t.Fatalf("c=%v (%v,%v): smooth %v distance %v", c, x, y, s.Smooth, s.Distance)
					}
				} else if !math.IsNaN(s.Smooth) || !math.IsNaN(s.Distance) {
					t.Fatalf("c=%v (%v,%v) %v: smooth %v distance %v, want absent", c, x, y, s.Class, s.Smooth, s.Distance)
				}
			}
		}
	}
}

// The dynamical plane's trap comes from 2,048 iterations of the critical
// orbit whatever the cap, so a small cap only truncates a larger one's
// runs.
func TestTrapDoesNotDependOnTheCap(t *testing.T) {
	for _, c := range []engine.Vec{{X: 0.24}, {X: -0.5, Y: 0.5}, {X: -0.1226, Y: 0.7449}} {
		big := NewEvaluator(Dynamical, c, MaxIterations).Trap()
		small := NewEvaluator(Dynamical, c, 16).Trap()
		if big == nil || small == nil || *big != *small {
			t.Errorf("c = %v: trap %+v with cap 2048, %+v with cap 16", c, big, small)
		}
	}
}

// A trap is entered only when the whole error disk about the computed
// iterate lies inside it. Here the orbit of ½ at c = 0 lands exactly on
// the given center at iterate 3, but with a bound larger than the radius.
func TestTrapEntryCountsTheBound(t *testing.T) {
	trap := &Trap{Center: engine.Vec{X: 0x1p-8}, Radius: 1e-17, Period: 1, Cycle: 1}
	k := kernel{trap: trap}
	k.prepare()
	var bounds []float64
	s, _, _ := k.run([2]float64{0.5, 0}, 64, func(x, y, e float64) { bounds = append(bounds, e) })
	if !(bounds[3] > trap.Radius) {
		t.Fatalf("the bound at iterate 3 is %v; the case needs it above the radius", bounds[3])
	}
	if s.Class == Interior {
		t.Fatalf("entered a trap of radius %v with an error bound of %v", trap.Radius, bounds[3])
	}
	// With a radius beyond the bound, it is entered there.
	trap.Radius = 1e-15
	if s, _, _ := k.run([2]float64{0.5, 0}, 64, nil); s.Class != Interior || s.Iterate != 3 {
		t.Fatalf("radius 1e-15: %v at %d, want interior at 3", s.Class, s.Iterate)
	}
}

// A trap found at a multiple of the cycle's period is reduced: the cycle
// label is the smallest verified period. Inside the rabbit's period-3
// component every sample is labeled 3, and the trap Brent finds after 15
// returns at c = −0.7 + 0.2i (an attracting fixed point turning slowly)
// is labeled 1.
func TestPeriodIsReduced(t *testing.T) {
	trap := dynamical(-0.7, 0.2, MaxIterations).Trap()
	if trap == nil || trap.Cycle != 1 || trap.Period%trap.Cycle != 0 {
		t.Fatalf("c = −0.7 + 0.2i: trap %+v, want cycle 1", trap)
	}
	// Samples in its basin carry the cycle's label, not the disk's period.
	if s := dynamical(-0.7, 0.2, MaxIterations).Sample(trap.Center.X, trap.Center.Y, MaxIterations); s.Class != Interior || s.Period != 1 {
		t.Errorf("c = −0.7 + 0.2i at the trap: %v period %d, want interior period 1", s.Class, s.Period)
	}
	e := parameter(MaxIterations)
	for k := 0; k < 16; k++ {
		c := complex(-0.1226, 0.7449) + cmplx.Rect(0.06, float64(k)*math.Pi/8)
		s := e.Sample(real(c), imag(c), MaxIterations)
		if s.Class != Interior || s.Period != 3 {
			t.Errorf("c = %v in the rabbit's component: %v period %d", c, s.Class, s.Period)
		}
	}
}

// The disk enclosure carries the rounding of each computed center: at
// c = 3/16 the point ¼ is a fixed point exactly in float64 (multiplier ½),
// yet a disk far below the rounding scale is refused, while one well
// above it passes.
func TestTrapEnclosureCountsRounding(t *testing.T) {
	if 0.25*0.25+0.1875 != 0.25 {
		t.Fatal("¼ should be an exact fixed point at c = 3/16")
	}
	if ok, _ := trapped(0.25, 0, 1e-300, 1, 0.1875, 0, 10); ok {
		t.Error("a disk of radius 1e-300 passed: the rounding of the center was ignored")
	}
	if ok, _ := trapped(0.25, 0, 1e-6, 1, 0.1875, 0, 10); !ok {
		t.Error("a disk of radius 1e-6 about the attracting fixed point failed")
	}
}
