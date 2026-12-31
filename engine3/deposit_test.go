package engine3

import (
	"errors"
	"math"
	"testing"
)

func deposited(t testing.TB, c Request, d DepositRequest) *Deposit {
	t.Helper()
	g, err := c.Deposit(d, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(g.Flux) != d.Side*d.Side {
		t.Fatalf("%d bins, want %d squared", len(g.Flux), d.Side)
	}
	sum := 0.0
	for k, f := range g.Flux {
		if f < 0 {
			t.Fatalf("bin %d holds %v", k, f)
		}
		sum += f
	}
	if math.Abs(sum-g.Received) > 1e-9*(1+g.Emitted) {
		t.Fatalf("received %v, bins hold %v", g.Received, sum)
	}
	if got := g.Received + g.Outside + g.Away + g.Total + g.Edge; math.Abs(got-g.Emitted) > 1e-9*g.Emitted || g.Outside < -1e-9*g.Emitted {
		t.Fatalf("emitted %v, accounted %v", g.Emitted, got)
	}
	return g
}

// whole asks for the study's own window in its own bins.
func whole(c Request) DepositRequest {
	r := c.Rays.Receiver
	return DepositRequest{C1: r.C1, C2: r.C2, Bin: r.Size / float64(r.Bins), Side: r.Bins, Levels: r.Refine, Apart: 1, Within: 1}
}

func dome(nu, nv int) Request {
	return glass(mirror("ellipsoid", 1.5, 1.5, 1.5, 0, 2*math.Pi, .6, math.Pi/2, nu, nv, parallel(0, -90)), 1, 1.5)
}

// saddle is the deltoid's own study, on a coarser grid.
func saddle(n int) Request {
	return receive(glass(mirror("monkey", 1.2, 0, 0, -.5, .5, -.5, .5, n, n, parallel(0, -90)), 1, 1.5), "z", -1.6, 0, 0, 1.2, 96)
}

// The study's receiver is the authority: over its own window and bins, split as it
// splits them, every bin holds the flux it holds and every loss is the loss it reports.
func TestDepositIsTheReceivers(t *testing.T) {
	lost := map[string]bool{}
	for name, c := range map[string]Request{
		"uniform":    receive(glass(flat(1.5, parallel(0, -60)), 1, 1.5), "z", -1, .1, 0, 1, 16),
		"lamp":       refined(receive(flat(1, lamp(Vec3{0, 0, 1})), "z", 2, .31, -.23, 1.2, 40), 2),
		"dome":       refined(receive(dome(60, 24), "z", -1.9, .05, 0, .3, 60), 2),
		"saddle":     refined(saddle(40), 3),
		"turned":     refined(tilted(receive(dome(60, 24), "z", -1.8, .1, -.05, 1, 50), 35), 1),
		"on x":       receive(mirror("ellipsoid", 1, 1, 1, 0, 2*math.Pi, -math.Pi/2, math.Pi/2, 48, 24, parallel(30, -50)), "x", 3, 0, 0, 20, 32),
		"on y":       refined(tilted(receive(mirror("torus", 2, .8, 0, 0, 2*math.Pi, 0, 2*math.Pi, 36, 24, parallel(10, -45)), "y", -4, 1, 0, 6, 32), -20), 1),
		"from glass": receive(glass(mirror("paraboloid", .5, .5, 0, -1.5, 1.5, -1.5, 1.5, 24, 24, parallel(0, -90)), 1.5, 1), "z", -2, 0, 0, 3, 32),
	} {
		want, got := received(t, c), deposited(t, c, whole(c))
		bin := c.Rays.Receiver.Size / float64(c.Rays.Receiver.Bins)
		for a, column := range want.Irradiance {
			for b, e := range column {
				if f := got.Flux[b*got.Side+a]; math.Abs(f-e*bin*bin) > 1e-12*(1+want.Peak)*bin*bin+1e-15 {
					t.Fatalf("%s: bin (%d, %d) holds %v, the receiver's %v", name, a, b, f, e*bin*bin)
				}
			}
		}
		for k, pair := range [][2]float64{{got.Emitted, want.Emitted}, {got.Received, want.Received}, {got.Outside, want.Outside}, {got.Away, want.Away}, {got.Total, want.Total}, {got.Edge, want.Edge}} {
			if math.Abs(pair[0]-pair[1]) > 1e-10*want.Emitted {
				t.Fatalf("%s: total %d is %v, the receiver's %v", name, k, pair[0], pair[1])
			}
			lost[[]string{"emitted", "received", "outside", "away", "total", "edge"}[k]] = lost[[]string{"emitted", "received", "outside", "away", "total", "edge"}[k]] || pair[1] > 1e-6
		}
		if got.Split != want.Split {
			t.Fatalf("%s: %d cells split, the receiver's %d", name, got.Split, want.Split)
		}
		if got.Bin != bin || got.Point != (c.Rays.Light == "point") {
			t.Fatalf("%s: %+v", name, got)
		}
	}
	// Every kind of loss occurs somewhere above, or the comparison says nothing of it.
	for _, k := range []string{"emitted", "received", "outside", "away", "total", "edge"} {
		if !lost[k] {
			t.Errorf("no case has any %s", k)
		}
	}
}

// Everything a paraboloid gathers lands in the one bin its focus lies in.
func TestDepositAtAFocus(t *testing.T) {
	c := receive(mirror("paraboloid", .5, .5, 0, -1, 1, -1, 1, 24, 24, parallel(0, -90)), "z", 1, 0, 0, 1, 9)
	// Bin 7 across and 3 up is centered on the focus, the plane's origin.
	d := DepositRequest{C1: .2, C2: .6, Bin: .1, Side: 21, Levels: 2, Apart: 1, Within: 1}
	g := deposited(t, c, d)
	at := func(a, b int) float64 { return g.Flux[b*21+a] }
	// Column 10 − 2 and row 10 − 6.
	if math.Abs(at(8, 4)-g.Emitted) > 1e-12*g.Emitted || math.Abs(g.Emitted-4) > 1e-9 {
		t.Fatalf("the focus holds %v of %v", at(8, 4), g.Emitted)
	}
}

// The frame says where each bin is in the study's space: a beam no wider than a patch
// set off to one side lands about where the ray through the patch's middle does, on every
// plane, however it is turned, and the frame is right handed.
func TestDepositFrame(t *testing.T) {
	light := parallel(20, -60)
	mark := Vec3{.65, .3, 0}
	// Between like media the light passes straight through.
	c := glass(mirror("paraboloid", 0, 0, 0, .5, .8, .25, .35, 12, 12, light), 1, 1)
	dir := light.direction()
	for _, tc := range []struct {
		axis     string
		at, tilt float64
	}{{"z", -1, 0}, {"z", -1, 25}, {"x", 1.2, 0}, {"x", 1.2, 30}, {"y", .8, 0}, {"y", .8, -20}} {
		s := tilted(receive(c, tc.axis, tc.at, 0, 0, 1, 8), tc.tilt)
		g := deposited(t, s, DepositRequest{Bin: .02, Side: 401, Levels: 4, Apart: 1, Within: 1})
		if d := g.Right.cross(g.Up).sub(g.Normal).norm(); d > 1e-12 || math.Abs(g.Right.dot(g.Up)) > 1e-12 {
			t.Fatalf("%s: right × up misses the normal by %v", tc.axis, d)
		}
		if math.Abs(g.Received-g.Emitted) > 1e-9 {
			t.Fatalf("%s turned %v°: the window holds %v of %v", tc.axis, tc.tilt, g.Received, g.Emitted)
		}
		var x, y float64
		for k, f := range g.Flux {
			x += f * (float64(k%g.Side) - 200) * g.Bin
			y += f * (float64(k/g.Side) - 200) * g.Bin
		}
		got := g.Center.add(g.Right.mul(x / g.Received)).add(g.Up.mul(y / g.Received))
		// The ray through the patch's middle, on the plane through Center.
		lambda := g.Center.sub(mark).dot(g.Normal) / dir.dot(g.Normal)
		want := mark.add(dir.mul(lambda))
		if got.sub(want).norm() > .003 || lambda <= 0 {
			t.Fatalf("%s turned %v°: the mark lands at %+v, want %+v (λ %v)", tc.axis, tc.tilt, got, want, lambda)
		}
	}
}

// A crop keeps the turned plane where it is, and its bins hold what the same bins of the
// whole window do.
func TestDepositCrop(t *testing.T) {
	c := tilted(receive(dome(150, 60), "z", -1.9, 0, 0, .5, 64), 15)
	all := deposited(t, c, DepositRequest{Bin: .005, Side: 101, Levels: 3, Apart: 1, Within: 1})
	part := deposited(t, c, DepositRequest{C1: .05, C2: -.075, Bin: .005, Side: 21, Levels: 3, Apart: 1, Within: 1})
	for j := range 21 {
		for i := range 21 {
			// Bin (10, 10) of the crop is (60, 35) of the whole.
			a, b := part.Flux[j*21+i], all.Flux[(j+25)*101+i+50]
			if math.Abs(a-b) > .02*b+1e-9 {
				t.Fatalf("bin (%d, %d) holds %v, the whole window's %v", i, j, a, b)
			}
		}
	}
	at := all.Center.add(all.Right.mul(.05)).add(all.Up.mul(-.075))
	if part.Center.sub(at).norm() > 1e-12 || part.Up != all.Up {
		t.Fatalf("the crop's center is %+v, want %+v", part.Center, at)
	}
	if part.Received >= all.Received || math.Abs(part.Emitted-all.Emitted) > 1e-3*all.Emitted {
		t.Fatalf("received %v of %v, whole %v of %v", part.Received, part.Emitted, all.Received, all.Emitted)
	}
}

// Bins and sampling refine apart: with the cells split to one same length, halving the
// bins only divides what each held, and with the bins kept, deeper cells converge.
func TestDepositRefinesApart(t *testing.T) {
	c := receive(dome(48, 20), "z", -1.9, 0, 0, .5, 64)
	coarse := deposited(t, c, DepositRequest{Bin: .01, Side: 60, Levels: 4, Apart: 2, Within: 2})
	fine := deposited(t, c, DepositRequest{Bin: .005, Side: 120, Levels: 4, Apart: 4, Within: 4})
	if coarse.Cells != fine.Cells {
		t.Fatalf("%d cells, then %d", coarse.Cells, fine.Cells)
	}
	for j := range 60 {
		for i := range 60 {
			k := 2*j*120 + 2*i
			four := fine.Flux[k] + fine.Flux[k+1] + fine.Flux[k+120] + fine.Flux[k+121]
			if math.Abs(four-coarse.Flux[j*60+i]) > 1e-12 {
				t.Fatalf("bin (%d, %d): %v in four, %v in one", i, j, four, coarse.Flux[j*60+i])
			}
		}
	}
	miss := func(levels int) float64 {
		at := func(l int) []float64 {
			return deposited(t, c, DepositRequest{Bin: .01, Side: 60, Levels: l, Apart: .25, Within: .25}).Flux
		}
		a, b, sum := at(levels), at(6), 0.0
		for k := range a {
			sum += math.Abs(a[k] - b[k])
		}
		return sum
	}
	one, two, three := miss(0), miss(1), miss(2)
	if !(two < .5*one && three < .5*two) {
		t.Fatalf("sampling misses %v, %v, %v", one, two, three)
	}
}

// Light from a cell still wider than asked at the last level is told apart, bin by bin,
// and is none of it once cells may split far enough. The cells about the dome's pole, whose
// corner has no normal, are lost instead, and hold next to nothing.
func TestDepositWide(t *testing.T) {
	c := receive(dome(24, 12), "z", -1.9, 0, 0, .5, 64)
	g := deposited(t, c, DepositRequest{Bin: .01, Side: 50, Levels: 0, Apart: 1, Within: 1})
	if len(g.Wide) == 0 || g.Widest <= 1 {
		t.Fatalf("nothing wide, %v at most", g.Widest)
	}
	// Told against the widest there is, none are.
	if h := deposited(t, c, DepositRequest{Bin: .01, Side: 50, Levels: 0, Apart: 1, Within: g.Widest}); h.Wide != nil || h.Cells != g.Cells {
		t.Fatalf("%v wide within %v", h.WideFlux, g.Widest)
	}
	sum := 0.0
	for k, f := range g.Wide {
		if f > g.Flux[k]+1e-15 {
			t.Fatalf("bin %d holds %v, %v of it wide", k, g.Flux[k], f)
		}
		sum += f
	}
	if !(sum > .5*g.Received) || math.Abs(sum-g.WideFlux) > 1e-12 {
		t.Fatalf("%v of %v wide, told %v", sum, g.Received, g.WideFlux)
	}
	if g = deposited(t, c, DepositRequest{Bin: .01, Side: 50, Levels: 8, Apart: 1, Within: 1}); g.Wide != nil || g.WideFlux != 0 || g.Edge > 1e-5*g.Emitted || g.Edge == 0 {
		t.Fatalf("%v still wide, %v lost at the pole", g.WideFlux, g.Edge)
	}
}

// Light that misses the plane, grazes it or is totally reflected lands nowhere and is
// told by cause.
func TestDepositLost(t *testing.T) {
	d := DepositRequest{Bin: .1, Side: 11, Levels: 1, Apart: 1, Within: 1}
	if g := deposited(t, receive(flat(1.5, parallel(0, -60)), "z", -1, 0, 0, 1, 16), d); g.Received != 0 || g.Away != g.Emitted {
		t.Fatalf("behind the mirror: %+v", g)
	}
	// Along the plane x = 3, light going straight up never crosses it.
	if g := deposited(t, receive(flat(1.5, parallel(0, -90)), "x", 3, 0, 0, 1, 16), d); g.Received != 0 || g.Away != g.Emitted {
		t.Fatalf("grazing: %+v", g)
	}
	if g := deposited(t, receive(glass(flat(1.5, parallel(0, -30)), 1.5, 1), "z", -1, 0, 0, 1, 16), d); g.Received != 0 || g.Total != g.Emitted || g.Emitted == 0 {
		t.Fatalf("past the critical angle: %+v", g)
	}
}

func TestDepositRefuses(t *testing.T) {
	good := receive(flat(1, parallel(0, -60)), "z", 1, 0, 0, 1, 8)
	d := DepositRequest{Bin: .1, Side: 8, Apart: 1, Within: 1}
	field := func(c Request, d DepositRequest) string {
		_, err := c.Deposit(d, nil)
		var fe *FieldError
		if !errors.As(err, &fe) {
			t.Fatalf("%v", err)
		}
		return fe.Field
	}
	none := good
	none.Rays.Receiver.Plane = "none"
	if f := field(none, d); f != "rays.receiver.plane" {
		t.Fatal(f)
	}
	bad := good
	bad.Rays.N1, bad.Rays.Interaction = -1, "refract"
	if f := field(bad, d); f != "rays.n1" {
		t.Fatal(f)
	}
	bad = good
	bad.Surface.USamples = 1
	if f := field(bad, d); f != "surface.uSamples" {
		t.Fatal(f)
	}
	curve := good
	curve.Format = "parametric"
	if f := field(curve, d); f != "format" {
		t.Fatal(f)
	}
}

// A long pass tells how far it is.
func TestDepositTells(t *testing.T) {
	last, calls := 0, 0
	if _, err := receive(dome(48, 20), "z", -1.9, 0, 0, .5, 64).Deposit(DepositRequest{Bin: .01, Side: 50, Levels: 3, Apart: 1, Within: 1}, func(done, of int) {
		if done <= last || of != 48 {
			t.Fatalf("%d of %d after %d", done, of, last)
		}
		last, calls = done, calls+1
	}); err != nil || last != 48 || calls != 48 {
		t.Fatalf("%v: %d calls, last %d", err, calls, last)
	}
}
