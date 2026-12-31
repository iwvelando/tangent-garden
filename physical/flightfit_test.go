package physical

import (
	"errors"
	"math"
	"testing"

	"tangentgarden/engine3"
)

// keepsClearance is the build's own verdict on the strands alone.
func keepsClearance(t *testing.T, q PathSolidRequest) bool {
	t.Helper()
	s, err := BuildPathSolid(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	return check(s, "self").Status == StatusPass && check(s, "clearance").Status == StatusPass
}

func fitted(t *testing.T, q PathSolidRequest) *FlightFit {
	t.Helper()
	f, err := FitFlight(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// longRun is the recipe inside a longer run: the interval ends at end.
func longRun(end, run float64) PathSolidRequest {
	q := sixTurns(run)
	q.Sources[0].Flight.End = end
	return q
}

// The recipe keeps its clearance and could run only a little further: the
// build agrees at the time given, and not a hundredth past it.
func TestFlightRunsAsFarAsItFits(t *testing.T) {
	q := longRun(4.5, 7.25)
	f := fitted(t, q)
	if !f.Clear || len(f.Remedies) != 0 || f.Run <= 4.5 || f.Run > 4.6 || f.Whole {
		t.Fatalf("%+v", f)
	}
	if !keepsClearance(t, longRun(f.Run, 7.25)) || keepsClearance(t, longRun(f.Run+0.01, 7.25)) {
		t.Fatalf("the clearance does not end at t = %g", f.Run)
	}
	// Where nothing is in the way, the run's own stop is.
	if f := fitted(t, flightRequest(160, 7, vortexSource(1, 2*math.Pi))); !f.Clear || !f.Whole || f.Run != 2*math.Pi {
		t.Fatalf("the vortex: %+v", f)
	}
}

// Which strands count as another's is the build's own rule: a bend tighter
// than its tube is one strand, and the next turn of a coil hardly wider than
// its tube is another.
func TestFitAgreesWithTheBuildOnTightTurns(t *testing.T) {
	coil := func(a float64) PathSolidRequest {
		src := vortexSource(a, 20*math.Pi)
		src.Flight.Field.Seeds, src.Flight.Field.Escape = src.Flight.Field.Seeds[:1], 1e3
		// Ten turns of radius 2 mm.
		return flightRequest(2*20*math.Pi*a+4, 4, src)
	}
	cusp := flightRequest(60, 4, fieldSource("2*t", "3*t*t", "0.3", engine3.Vec3{X: 1, Y: -1, Z: -0.3}, -1, 1))
	for i, c := range []struct {
		q    PathSolidRequest
		want bool
	}{{cusp, true}, {coil(2.25 / 2 / math.Pi), false}, {coil(3.4 / 2 / math.Pi), true}} {
		if built := keepsClearance(t, c.q); built != c.want || fitted(t, c.q).Clear != c.want {
			t.Fatalf("case %d: built %v, fitted %v, want %v", i, built, fitted(t, c.q).Clear, c.want)
		}
	}
}

// A larger size is offered only as far as the printer's own volume.
func TestLargerSizeFitsTheBed(t *testing.T) {
	q := longRun(4.54, 7.25)
	var size float64
	for _, r := range fitted(t, q).Remedies {
		if r.Kind == "size" {
			size = r.Size
		}
	}
	if size <= 180 {
		t.Fatalf("no larger size: %+v", fitted(t, q))
	}
	q.Profile.Envelope = [3]float64{size - 5, size - 5, 250}
	for _, r := range fitted(t, q).Remedies {
		if r.Kind == "size" {
			t.Fatalf("offered %g mm on a %g mm bed", r.Size, size-5)
		}
	}
}

// Past it, each change offered is enough by itself, and no larger than it
// need be: a step less and the clearance is still broken.
func TestFlightRemediesWork(t *testing.T) {
	q := longRun(5, 7.25)
	f := fitted(t, q)
	if f.Clear {
		t.Fatal("five time units fit")
	}
	got := map[string]FlightRemedy{}
	for _, r := range f.Remedies {
		got[r.Kind] = r
		if !keepsClearance(t, r.apply(q)) {
			t.Fatalf("%s does not work: %+v", r.Kind, r)
		}
		less := r
		switch r.Kind {
		case "end":
			less.End += 0.01
		case "start":
			less.Start -= 0.01
		case "diameter":
			less.Diameter += 0.1
		case "size":
			less.Size -= 1
		}
		if keepsClearance(t, less.apply(q)) {
			t.Fatalf("%s asks for more than it need: %+v", r.Kind, r)
		}
	}
	if len(got) < 3 || got["end"].End != f.Run || got["diameter"].Diameter < 2.6 {
		t.Fatalf("%+v", f)
	}
	// By t = 7.25 no tube or size the workshop allows is enough: neither is
	// offered.
	for _, r := range fitted(t, longRun(7.25, 7.25)).Remedies {
		if r.Kind == "diameter" || r.Kind == "size" {
			t.Fatalf("offered %+v", r)
		}
	}
}

// Two seeds a thousandth apart never print together, however short: one is
// left out, and the other stopped where it must be.
func TestTwinsAreSeparated(t *testing.T) {
	src := lorenzSource(engine3.Vec3{X: 1, Y: 1, Z: 20}, 30, [2]float64{})
	src.Flight.Field.Seeds = append(src.Flight.Field.Seeds, engine3.Vec3{X: 1.001, Y: 1, Z: 20})
	q := flightRequest(180, 4, src)
	f := fitted(t, q)
	// No stop keeps both from their start; only where they have parted, late
	// in the run, does a piece of both fit.
	if f.Clear || f.Run != 0 || len(f.Remedies) != 2 || f.Remedies[0].Kind != "start" || f.Remedies[1].Kind != "omit" || len(f.Remedies[1].Omit) != 1 {
		t.Fatalf("%+v", f)
	}
	r := f.Remedies[1]
	if r.Start != 0 || r.End < 3 || r.End > 3.5 || !keepsClearance(t, r.apply(q)) || !keepsClearance(t, f.Remedies[0].apply(q)) {
		t.Fatalf("%+v", f.Remedies)
	}
}

// The stretches of a long run that fit: each keeps the clearance, none
// repeats another, the longest comes first, and #793's fixture is found.
func TestFlightStretches(t *testing.T) {
	q := flightRequest(180, 4, lorenzSource(engine3.Vec3{X: 1, Y: 1, Z: 20}, 30, [2]float64{}))
	found, err := FlightStretches(q, DefaultPathLimits)
	if err != nil || len(found) < 3 || len(found) > 5 {
		t.Fatalf("%v: %+v", err, found)
	}
	for i, s := range found {
		at := q
		one := *q.Sources[0].Flight
		one.Start, one.End = s.Start, s.End
		at.Sources = []PathSource{{Kind: "flight", Flight: &one}}
		b := build(t, at)
		if check(b, "self").Status != StatusPass {
			t.Fatalf("%+v: %+v", s, check(b, "self"))
		}
		if math.Abs(b.Members[0].Length/s.Length-1) > 0.01 {
			t.Fatalf("%+v is %g mm long", s, b.Members[0].Length)
		}
		if i > 0 && s.Length > found[i-1].Length {
			t.Fatalf("out of order: %+v", found)
		}
		for _, o := range found[:i] {
			if shared := math.Min(s.End, o.End) - math.Max(s.Start, o.Start); shared > 0.51*math.Min(s.End-s.Start, o.End-o.Start) {
				t.Fatalf("%+v repeats %+v", s, o)
			}
		}
	}
}

// A run that stopped is searched to its stop and never past it, though the
// request's own interval is refused.
func TestStretchesEndAtTheStop(t *testing.T) {
	q := flightRequest(180, 4, lorenzSource(engine3.Vec3{X: 1, Y: 1, Z: 20}, 30, [2]float64{}))
	q.Sources[0].Flight.Field.Escape = 45
	if _, err := FitFlight(q, DefaultPathLimits); err == nil {
		t.Fatal("an interval past the stop was fitted")
	} else if fe := (*FieldError)(nil); !errors.As(err, &fe) || fe.Field != "sources.0.flight.end" {
		t.Fatal(err)
	}
	stop, err := q.Sources[0].Flight.Reach(nil)
	if err != nil || stop >= 30 {
		t.Fatal(stop, err)
	}
	found, err := FlightStretches(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range found {
		if s.End > stop {
			t.Fatalf("%+v passes the stop at t = %g", s, stop)
		}
	}
}
