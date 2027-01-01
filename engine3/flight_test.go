package engine3

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"os"
	"slices"
	"strings"
	"testing"
)

func lorenzFlight(seed Vec3, end float64) FlightRequest {
	return FlightRequest{Field: FieldRequest{X: lorenzX, Y: lorenzY, Z: lorenzZ, Seeds: []Vec3{seed}, Escape: 200, Min: 0, Max: end, A: 28}}
}

// The calibration: V = (−y, x, a) from (1, 0, 0) is the helix (cos t, sin t,
// at), of radius 1, rise 2πa a turn and arclength t√(1 + a²).
func TestFlightHelixIsAnalytic(t *testing.T) {
	for _, a := range []float64{0.25, 1} {
		q := FlightRequest{Field: FieldRequest{X: "-y", Y: "x", Z: "a", Seeds: []Vec3{{1, 0, 0}}, Escape: 50, Min: 0, Max: 4 * math.Pi, A: a}}
		fs, err := q.Flights(nil)
		if err != nil {
			t.Fatal(err)
		}
		f := fs[0]
		if !f.Final || f.Stop.Reason != "end" || f.Solver > 1e-8 {
			t.Fatalf("a = %g: %+v", a, f)
		}
		length, last := 0., Vec3{1, 0, 0}
		radius, rise := 0., 0.
		const n = 40000
		for i := 0; i <= n; i++ {
			u := 4 * math.Pi * float64(i) / n
			p, v, acc, ok := f.At(u)
			if !ok {
				t.Fatal(u)
			}
			radius = math.Max(radius, math.Abs(math.Hypot(p.X, p.Y)-1))
			rise = math.Max(rise, math.Abs(p.Z-a*u))
			length += p.sub(last).norm()
			last = p
			k := v.cross(acc).norm() / math.Pow(v.norm(), 3)
			if want := 1 / (1 + a*a); math.Abs(k-want) > 1e-6 {
				t.Fatalf("a = %g, t = %g: curvature %v, want %v", a, u, k, want)
			}
		}
		if want := 4 * math.Pi * math.Sqrt(1+a*a); radius > 1e-8 || rise > 1e-8 || math.Abs(length-want) > 1e-6 {
			t.Fatalf("a = %g: radius off %.2g, rise off %.2g, length off %.2g", a, radius, rise, length-want)
		}
	}
}

// lorenzReference is an independent solution: Lorenz's Taylor recurrence in
// 256-bit arithmetic, in steps of h with the given number of terms.
func lorenzReference(seed Vec3, h float64, terms, steps int) []Vec3 {
	const prec = 256
	num := func(x float64) *big.Float { return new(big.Float).SetPrec(prec).SetFloat64(x) }
	mul := func(a, b *big.Float) *big.Float { return new(big.Float).SetPrec(prec).Mul(a, b) }
	add := func(a, b *big.Float) *big.Float { return new(big.Float).SetPrec(prec).Add(a, b) }
	sub := func(a, b *big.Float) *big.Float { return new(big.Float).SetPrec(prec).Sub(a, b) }
	beta := new(big.Float).SetPrec(prec).Quo(num(8), num(3))
	x, y, z, hh := num(seed.X), num(seed.Y), num(seed.Z), num(h)
	val := func(b *big.Float) float64 { f, _ := b.Float64(); return f }
	out := []Vec3{seed}
	for range steps {
		X, Y, Z := []*big.Float{x}, []*big.Float{y}, []*big.Float{z}
		for k := range terms {
			xz, xy := num(0), num(0)
			for i := 0; i <= k; i++ {
				xz = add(xz, mul(X[i], Z[k-i]))
				xy = add(xy, mul(X[i], Y[k-i]))
			}
			d := num(float64(k + 1))
			quo := func(a *big.Float) *big.Float { return new(big.Float).SetPrec(prec).Quo(a, d) }
			X = append(X, quo(mul(num(10), sub(Y[k], X[k]))))
			Y = append(Y, quo(sub(sub(mul(num(28), X[k]), xz), Y[k])))
			Z = append(Z, quo(sub(xy, mul(beta, Z[k]))))
		}
		at := func(c []*big.Float) *big.Float {
			s := num(0)
			for i := len(c) - 1; i >= 0; i-- {
				s = add(mul(s, hh), c[i])
			}
			return s
		}
		x, y, z = at(X), at(Y), at(Z)
		out = append(out, Vec3{val(x), val(y), val(z)})
	}
	return out
}

// Over a print's interval the replay agrees with the independent solution,
// its own estimate of the error covers most of the difference, and a run
// four times as long does not: the estimate says so.
func TestFlightPrefixesAgainstReference(t *testing.T) {
	const h, terms = 1. / 64, 24
	seed := Vec3{1, 1, 20}
	// Two references, of different steps, agree far below the solver.
	ref := lorenzReference(seed, h, terms, 40*64)
	other := lorenzReference(seed, 1./50, 30, 40*50)
	for u := 0; u <= 40; u++ {
		if d := ref[u*64].sub(other[u*50]).norm(); d > 1e-9 {
			t.Fatalf("the references differ by %g at t = %d", d, u)
		}
	}
	for _, end := range []float64{5, 10, 40} {
		fs, err := lorenzFlight(seed, end).Flights(nil)
		if err != nil {
			t.Fatal(err)
		}
		off := 0.
		for i := 0; float64(i)*h <= end; i++ {
			p, _, _, _ := fs[0].At(float64(i) * h)
			off = math.Max(off, p.sub(ref[i]).norm())
		}
		t.Logf("to t = %g: %.3g from the reference, estimated %.3g", end, off, fs[0].Solver)
		if end <= 10 {
			if off > 1e-4 || fs[0].Solver < 0.8*off || fs[0].Solver > 1.25*off {
				t.Fatalf("to t = %g: %g from the reference, estimated %g", end, off, fs[0].Solver)
			}
		} else if off < 1 || fs[0].Solver < 1 {
			t.Fatalf("to t = %g the paths should have parted: %g, estimated %g", end, off, fs[0].Solver)
		}
	}
}

// An interrupted run prints up to its stop and no further.
func TestFlightStopsWhereItsRunStopped(t *testing.T) {
	q := lorenzFlight(Vec3{1, 1, 20}, 20)
	q.Field.Escape = 45
	_, err := q.Flights(nil)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "end" || !strings.Contains(fe.Message, "escape radius") {
		t.Fatalf("past the stop: %v", err)
	}
	flow, err := q.Field.compile()
	if err != nil {
		t.Fatal(err)
	}
	stop := flow.flows[0].End
	q.End = stop
	fs, err := q.Flights(nil)
	if err != nil {
		t.Fatal(err)
	}
	f := fs[0]
	p, _, _, ok := f.At(stop)
	if !f.Final || f.Stop.Reason != "escape" || !ok || math.Abs(p.norm()-45) > 1e-9 {
		t.Fatalf("%+v ends at %v", f, p)
	}
	if _, _, _, ok := f.At(math.Nextafter(stop, 100)); ok {
		t.Fatal("a state past the stop")
	}
}

// Tilting is a rotation about x, then y: lengths and handedness survive.
func TestFlightTilt(t *testing.T) {
	tilt := flightTilt([2]float64{20, -35})
	x, y, z := tilt(Vec3{1, 0, 0}), tilt(Vec3{0, 1, 0}), tilt(Vec3{0, 0, 1})
	if x.cross(y).sub(z).norm() > 1e-15 || math.Abs(x.norm()-1) > 1e-15 {
		t.Fatal(x, y, z)
	}
	// About x first: y goes to z, which a quarter turn about y sends to x.
	if p := flightTilt([2]float64{90, 90})(Vec3{0, 1, 0}); p.sub(Vec3{1, 0, 0}).norm() > 1e-15 {
		t.Fatal(p)
	}
	// The derivatives turn with the path.
	q := lorenzFlight(Vec3{-1.32, -2.43, 13.43}, 4.5)
	q.Tilt = [2]float64{-24, -16}
	fs, err := q.Flights(nil)
	if err != nil {
		t.Fatal(err)
	}
	for u := 0.1; u < 4.4; u += 0.1 {
		const h = 1e-4
		a, va, _, _ := fs[0].At(u - h)
		_, v, acc, _ := fs[0].At(u)
		b, vb, _, _ := fs[0].At(u + h)
		if d := b.sub(a).mul(1 / (2 * h)).sub(v).norm(); d > 1e-4*(1+v.norm()) {
			t.Fatalf("velocity off by %g at t = %g", d, u)
		}
		if d := vb.sub(va).mul(1 / (2 * h)).sub(acc).norm(); d > 1e-3*(1+acc.norm()) {
			t.Fatalf("acceleration off by %g at t = %g", d, u)
		}
	}
}

// The seeds a request leaves out are not solved, and neither their stops nor
// their resting refuse the interval; the ones it keeps are.
func TestFlightKeepsItsSeeds(t *testing.T) {
	// From (3, 0, 0) the run leaves the sphere at t = ln(10/3); from the
	// origin it never moves.
	q := FlightRequest{Field: FieldRequest{X: "x", Y: "y", Z: "z", Seeds: []Vec3{{1, 0, 0}, {3, 0, 0}, {}}, Escape: 10, Max: 2}, Start: 0, End: 2}
	keep := func(ks ...int) func(int) bool {
		return func(k int) bool { return slices.Contains(ks, k) }
	}
	for _, c := range []struct {
		keep  []int
		field string
		says  string
	}{
		{[]int{0}, "", ""},
		{[]int{0, 1}, "end", "Seed 2 stopped at t = 1.2039728, where it leaves the escape radius."},
		{[]int{0, 2}, "seeds", "Seed 3 rests where it starts"},
	} {
		fs, err := q.Flights(keep(c.keep...))
		var fe *FieldError
		if c.field == "" {
			if err != nil || len(fs) != 1 || fs[0].Seed != 0 || !fs[0].Final {
				t.Fatalf("%v: %v, %+v", c.keep, err, fs)
			}
			continue
		}
		if !errors.As(err, &fe) || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Fatalf("%v: %v", c.keep, err)
		}
	}
}

// Two Wings of Chaos is replayed, never stored: its path is pinned here, so
// that a change of solver, tolerance or field arithmetic that moves a saved
// flight says so. The states are the 256-bit reference's, not the solver's.
func TestTheRecipeStaysWhereItWas(t *testing.T) {
	seed := Vec3{-1.32, -2.43, 13.43}
	fs, err := lorenzFlight(seed, 4.5).Flights(nil)
	if err != nil {
		t.Fatal(err)
	}
	pinned := map[float64]Vec3{
		1.5: {1.36837869561628, 2.00237883725104, 14.9725032837384},
		3:   {-0.403858289422141, -0.242880598673858, 16.5592741548567},
		4.5: {3.71428492733303, 3.14128912521074, 22.5451173672189},
	}
	ref := lorenzReference(seed, 1./64, 24, 288)
	for u, want := range pinned {
		if d := ref[int(u*64)].sub(want).norm(); d > 1e-9 {
			t.Fatalf("the pin at t = %g is %g off the reference: %#v", u, d, ref[int(u*64)])
		}
		// A micrometer of the printed piece is 2.5e-4 here.
		p, _, _, ok := fs[0].At(u)
		if !ok || p.sub(want).norm() > 2e-6 {
			t.Fatalf("at t = %g the flight is at %v, %g from its pin", u, p, p.sub(want).norm())
		}
	}
	if n := fs[0].Stop.Steps; n < 300 || n > 2000 {
		t.Fatalf("%d steps", n)
	}
}

// Past what the finer solve can reach, the solver's error is not known, and
// the flight says from when.
func TestAnUncheckedStretchIsNamed(t *testing.T) {
	old := maxFieldSteps
	defer func() { maxFieldSteps = old }()
	maxFieldSteps = 1500
	fs, err := lorenzFlight(Vec3{1, 1, 20}, 6).Flights(nil)
	if err != nil {
		t.Fatal(err)
	}
	if f := fs[0]; f.Known >= 6 || f.Known < 1 {
		t.Fatalf("known to t = %g", f.Known)
	}
	maxFieldSteps = old
	if fs, err = lorenzFlight(Vec3{1, 1, 20}, 6).Flights(nil); err != nil || fs[0].Known != 6 {
		t.Fatalf("%v: known to t = %g", err, fs[0].Known)
	}
}

// FLIGHT_HORIZON=1 go test ./engine3 -run TestFlightHorizon -v
//
// How long a replay is one path rather than one of many: the distance from
// the reference, by tolerance and time.
func TestFlightHorizon(t *testing.T) {
	if os.Getenv("FLIGHT_HORIZON") == "" {
		t.Skip("set FLIGHT_HORIZON=1 to measure the solver's horizon")
	}
	old := fieldTolerance
	defer func() { fieldTolerance = old }()
	seeds := []Vec3{{1, 1, 20}, {9.73, 15.32, 22.45}, {-8.98, -16, 29.2}, {-8.96, -16.01, 29.04}, {2.45, -0.13, 19.93}}
	for _, seed := range seeds {
		ref := lorenzReference(seed, 1./64, 24, 32*64)
		for _, tol := range []float64{1e-6, 1e-8, 1e-10, 1e-12, 1e-13} {
			fieldTolerance = tol
			q := lorenzFlight(seed, 32)
			flow, err := q.Field.compile()
			if err != nil {
				t.Fatal(err)
			}
			off, line, row := 0., fmt.Sprintf("seed %v tol %.0e steps %d:", seed, tol, flow.flows[0].Steps()), 4
			for i := range ref {
				p, _ := flow.flows[0].at(float64(i) / 64)
				off = math.Max(off, p.sub(ref[i]).norm())
				if i == row*64 {
					line += fmt.Sprintf("  t≤%d %.1e", row, off)
					row += 4
				}
			}
			fmt.Println(line)
		}
	}
}

// FLIGHT_POINTS=<dir> writes the hero's replay at even times: the same
// command under another GOARCH, or in WebAssembly, shows whether builds
// agree.
func TestFlightPoints(t *testing.T) {
	dir := os.Getenv("FLIGHT_POINTS")
	if dir == "" {
		t.Skip("set FLIGHT_POINTS to write a replay's states")
	}
	out := map[string][][3]float64{}
	for _, seed := range []Vec3{{9.73, 15.32, 22.45}, {-8.98, -16, 29.2}} {
		fs, err := lorenzFlight(seed, 32).Flights(nil)
		if err != nil {
			t.Fatal(err)
		}
		var ps [][3]float64
		for i := 0; i <= 3200; i++ {
			p, _, _, _ := fs[0].At(float64(i) / 100)
			ps = append(ps, [3]float64{p.X, p.Y, p.Z})
		}
		out[fmt.Sprint(seed)] = ps
	}
	data, _ := json.Marshal(out)
	if err := os.WriteFile(dir, data, 0o644); err != nil {
		t.Fatal(err)
	}
}

// A refusal names times that are themselves accepted: rounded inward, never
// past the run.
func TestFlightRefusalNamesATimeThatWorks(t *testing.T) {
	for k := range 20 {
		q := FlightRequest{Field: FieldRequest{X: "1", Y: "0.3*x", Z: "0.1", Seeds: []Vec3{{X: float64(k) * 0.0137}}, Escape: 7, Min: -1.0 / 3, Max: 30}, Start: -1, End: 30}
		for _, c := range []struct {
			format string
			at     *float64
		}{{"Start must be at least the run's own start, t = %g,", &q.Start}, {"Seed 1 stopped at t = %g,", &q.End}} {
			_, err := q.Flights(nil)
			if err == nil {
				t.Fatalf("start %d: %g to %g was accepted", k, q.Start, q.End)
			}
			if _, e := fmt.Sscanf(err.Error(), c.format, c.at); e != nil {
				t.Fatal(e, err)
			}
		}
		if _, err := q.Flights(nil); err != nil {
			t.Fatalf("start %d, %g to %g: %v", k, q.Start, q.End, err)
		}
	}
	// The run's own end, 20/3, is named the same way.
	q := FlightRequest{Field: FieldRequest{X: "1", Y: "0", Z: "0", Seeds: []Vec3{{}}, Escape: 100, Max: 20.0 / 3}, End: 8}
	_, err := q.Flights(nil)
	if err == nil {
		t.Fatal("an end past the run was accepted")
	}
	if _, e := fmt.Sscanf(err.Error(), "End must be at most the run's own end, t = %g.", &q.End); e != nil {
		t.Fatal(e, err)
	}
	if _, err := q.Flights(nil); err != nil {
		t.Fatal(err)
	}
}
