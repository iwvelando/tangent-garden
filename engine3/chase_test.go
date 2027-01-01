package engine3

import (
	"errors"
	"math"
	"math/rand"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// ringChase is n equal pursuers on a circle of radius 1, each alpha on from the
// one before and alternately h above and below: a turn by alpha with a
// reflection carries each to the next, and the chase keeps that symmetry. So
// ρ′ = −vρ(1−cos α)/d, θ′ = v sin α/d and z′ = −2vz/d, which give
// z = h ρ^(1/sin²(α/2)) and θ = θ₀ + cot(α/2) ln(1/ρ).
func ringChase(n int, alpha, h, capture float64) PursuitRequest {
	p := PursuitRequest{Capture: capture, Min: 0, Max: 50}
	for i := range n {
		s, c := math.Sincos(alpha * float64(i))
		p.Pursuers = append(p.Pursuers, SpatialPursuer{X: c, Y: s, Z: h * float64(1-2*(i%2)), Speed: 1})
	}
	return p
}

// The replayed paths lie on the closed form, in chase order, each for the
// whole chase to its capture.
func TestChaseFollowsItsClosedForm(t *testing.T) {
	for _, c := range []struct {
		n     int
		alpha float64
		h     float64
	}{{4, math.Pi / 2, math.Sqrt2 / 2}, {6, math.Pi / 3, 0.6}, {6, 2 * math.Pi / 3, 1.5}} {
		p := ringChase(c.n, c.alpha, c.h, 0.005)
		got, err := ChaseRequest{Pursuit: p}.Chase(nil)
		if err != nil {
			t.Fatal(err)
		}
		if len(got.Paths) != c.n || got.Reason != "capture" || got.Capture == nil {
			t.Fatalf("n = %d: %d paths, %q, %+v", c.n, len(got.Paths), got.Reason, got.Capture)
		}
		half := c.alpha / 2
		power, twist := 1/(math.Sin(half)*math.Sin(half)), 1/math.Tan(half)
		for k, f := range got.Paths {
			if f.Seed != k || f.Lo != 0 || f.Hi != got.End || !f.Final || f.Solver > 1e-9 || f.Known != f.Hi {
				t.Fatalf("n = %d, pursuer %d: %+v", c.n, k+1, f)
			}
			for i := range 200 {
				at := f.Hi * float64(i) / 200
				r, v, _, ok := f.At(at)
				rho := math.Hypot(r.X, r.Y)
				if !ok || math.Abs(v.norm()-1) > 1e-9 {
					t.Fatalf("t = %g: %v, speed %g", at, ok, v.norm())
				}
				z := c.h * math.Pow(rho, power) * float64(1-2*(k%2))
				s, co := math.Sincos(c.alpha*float64(k) - twist*math.Log(rho))
				if off := r.sub(Vec3{rho * co, rho * s, z}).norm(); off > 1e-7 {
					t.Fatalf("n = %d, pursuer %d, t = %g lies %g off its spiral", c.n, k+1, at, off)
				}
			}
		}
	}
}

// Leaving a pursuer out of a print leaves the chase as it was: everyone is
// still chased, and the paths kept are the same to the last bit.
func TestChaseIsSolvedWhole(t *testing.T) {
	q := ChaseRequest{Pursuit: ringChase(6, math.Pi/3, 0.6, 0.005), Tilt: [2]float64{20, -35}}
	all, err := q.Chase(nil)
	if err != nil {
		t.Fatal(err)
	}
	some, err := q.Chase(func(k int) bool { return k == 1 || k == 4 })
	if err != nil {
		t.Fatal(err)
	}
	if len(some.Paths) != 2 || some.Paths[0].Seed != 1 || some.Paths[1].Seed != 4 || some.End != all.End {
		t.Fatalf("%+v", some)
	}
	for _, f := range some.Paths {
		for i := range 50 {
			at := f.Hi * float64(i) / 49
			a, _, _, _ := f.At(at)
			if b, _, _, _ := all.Paths[f.Seed].At(at); a != b {
				t.Fatalf("pursuer %d moved at t = %g", f.Seed+1, at)
			}
		}
	}
}

// A chase ends where it ends: an interval past that is refused with the last
// time it has, which is itself accepted, and nobody is carried on.
// All four close in at once, so which pair it names is for rounding to say.
func TestChaseStopsWhereItStopped(t *testing.T) {
	q := ChaseRequest{Pursuit: ringChase(4, math.Pi/2, math.Sqrt2/2, 0.005), End: 2}
	_, err := q.Chase(nil)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "end" || !regexp.MustCompile(`where pursuer \d comes within the capture distance of pursuer \d`).MatchString(fe.Message) {
		t.Fatalf("%v", err)
	}
	at := strings.Fields(strings.SplitAfter(fe.Message, "t = ")[1])[0]
	last, err := strconv.ParseFloat(strings.TrimRight(at, ",."), 64)
	if err != nil {
		t.Fatal(err)
	}
	q.End = last
	got, err := q.Chase(nil)
	if err != nil {
		t.Fatal(err)
	}
	if !got.Paths[0].Final || got.Reason != "capture" {
		t.Fatalf("short of the capture by a rounding only, but %+v", got)
	}
	early := q
	early.End = last * (1 - 1e-4)
	if got, err := early.Chase(nil); err != nil || got.Paths[0].Final {
		t.Fatalf("short of the capture: %+v, %v", got, err)
	}
	if _, _, _, ok := got.Paths[0].At(got.End + 1e-6); ok {
		t.Fatal("the chase goes on past its end")
	}
	// A run that ends first says so, and so does one out of steps.
	q.Pursuit.Max, q.End = 1, 0
	if got, err = q.Chase(nil); err != nil || got.Reason != "end" || got.End != 1 || !got.Paths[0].Final {
		t.Fatalf("%+v, %v", got, err)
	}
	was := maxChaseSteps
	maxChaseSteps = 20
	defer func() { maxChaseSteps = was }()
	if got, err = q.Chase(nil); err == nil || !strings.Contains(err.Error(), "step budget") {
		t.Fatalf("%+v, %v", got, err)
	}
}

// A pursuer that never moves has no path to print, and one left out may stand
// still: it is chased all the same.
func TestChaseNeedsAMovingPath(t *testing.T) {
	q := ChaseRequest{Pursuit: ringChase(4, math.Pi/2, math.Sqrt2/2, 0.005)}
	q.Pursuit.Pursuers[2].Speed = 0
	_, err := q.Chase(nil)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "pursuers" || !strings.Contains(fe.Message, "Pursuer 3") {
		t.Fatalf("%v", err)
	}
	got, err := q.Chase(func(k int) bool { return k != 2 })
	if err != nil || len(got.Paths) != 3 {
		t.Fatalf("%+v, %v", got, err)
	}
	// One that starts within the capture distance ends the chase at once.
	q.Pursuit.Capture = 5
	if _, err = q.Chase(func(k int) bool { return k != 2 }); !errors.As(err, &fe) || !strings.Contains(fe.Message, "starts within the capture distance") {
		t.Fatalf("%v", err)
	}
}

// No chase comes round: with every speed constant the perimeter falls at
// Σ vᵢ(1 − cos θᵢ), θᵢ the turn to pursuer i's heading from that of the one
// chasing it, and the turns of a closed polygon add to at least a full circle. As 1 − cos θ is
// at least 2θ²/π² up to a half turn, it falls at least at 8v/n while everyone
// moves, v the least speed: every chase ends in a capture before its perimeter
// would run out.
func TestNoChaseIsPeriodic(t *testing.T) {
	rng := rand.New(rand.NewSource(795))
	for range 60 {
		n := 2 + rng.Intn(8)
		p := PursuitRequest{Capture: 1e-3, Min: 0, Max: 1e5}
		slow := math.Inf(1)
		for range n {
			s := 0.3 + rng.Float64()
			slow = math.Min(slow, s)
			p.Pursuers = append(p.Pursuers, SpatialPursuer{X: rng.Float64(), Y: rng.Float64(), Z: rng.Float64(), Speed: s})
		}
		got, err := ChaseRequest{Pursuit: p}.Chase(nil)
		if err != nil {
			t.Fatal(err)
		}
		perimeter := func(at float64) float64 {
			sum := 0.
			for i := range got.Paths {
				a, _, _, _ := got.Paths[i].At(at)
				b, _, _, _ := got.Paths[(i+1)%n].At(at)
				sum += b.sub(a).norm()
			}
			return sum
		}
		rate := 8 * slow / float64(n)
		if got.Reason != "capture" || got.End > perimeter(0)/rate*(1+1e-9) {
			t.Fatalf("%d pursuers: %q at %g, against a bound of %g", n, got.Reason, got.End, perimeter(0)/rate)
		}
		last := perimeter(0)
		for i := 1; i <= 100; i++ {
			now := perimeter(got.End * float64(i) / 100)
			if now > last-rate*got.End/100*(1-1e-6)+1e-9 {
				t.Fatalf("%d pursuers: the perimeter fell only from %g to %g", n, last, now)
			}
			last = now
		}
	}
}

// Knots never crowd where the solver's steps shrink into the capture, and
// still follow every path's turns.
func TestChaseKnots(t *testing.T) {
	got, err := ChaseRequest{Pursuit: ringChase(6, math.Pi/3, 0.6, 1e-6)}.Chase(nil)
	if err != nil {
		t.Fatal(err)
	}
	f := got.Paths[0]
	if f.Knots[0] != 0 || f.Knots[len(f.Knots)-1] != got.End || len(f.Knots) < 8 {
		t.Fatalf("%d knots", len(f.Knots))
	}
	for i := 1; i < len(f.Knots); i++ {
		if f.Knots[i]-f.Knots[i-1] < got.End/5000 {
			t.Fatalf("knots %g apart", f.Knots[i]-f.Knots[i-1])
		}
	}
}
