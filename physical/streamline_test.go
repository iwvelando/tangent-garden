package physical

import (
	"encoding/json"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// flowing asks for a field's trajectories by time or by speed, 1 mm to 21 over a
// 1.6 mm floor.
func flowing(t *testing.T, reading, x, y string, seeds []engine.Seed, escape, lo, hi float64) PlanarSolidRequest {
	t.Helper()
	st := study("", "", lo, hi)
	st.Curve = engine.Curve{Format: "field", Field: engine.VectorField{X: x, Y: y, Seeds: seeds, Escape: escape}, Min: lo, Max: hi}
	q := planarRequest(t, PlanarFlow, st)
	q.Design.Relief = 1
	q.Diameter = 120
	q.Climb = &Climb{High: 21, Flow: reading}
	return q
}

func buildFlow(t *testing.T, q PlanarSolidRequest) (*PlanarSolid, *FlowReport) {
	t.Helper()
	s, err := BuildPlanarSolid(q, PlanarLimits(q))
	if err != nil {
		t.Fatal(err)
	}
	soundMesh(t, s.Solid)
	return s, s.ClimbReport.Flow
}

// at places a point of the study on the plaque.
func (s *PlanarSolid) at(z complex128) complex128 {
	return (z - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
}

// flowTruth are the lines an exact solution makes: where each is at n + 1 even times
// from lo to hi, not a number where it is not, and how high it stands there.
func flowTruth(s *PlanarSolid, lines int, lo, hi float64, n int, at func(i int, t float64) (complex128, float64)) *armTruth {
	truth := &armTruth{half: 1}
	for k := range n + 1 {
		t := lo + (hi-lo)*float64(k)/float64(n)
		row, own := make([]complex128, lines), make([]float64, lines)
		for i := range row {
			z, h := at(i, t)
			row[i], own[i] = s.at(z), h
		}
		truth.arms, truth.own = append(truth.arms, row), append(truth.own, own)
	}
	return truth
}

// A steady wind: height is in proportion to the distance from the seeds in time, and
// one plane in speed, with nothing between the lines.
func TestFlowTranslation(t *testing.T) {
	seeds := []engine.Seed{{X: 0, Y: 0}, {X: 1, Y: -2}, {X: -1, Y: 2}}
	place := func(i int, t float64) complex128 { return complex(seeds[i].X+2*t, seeds[i].Y+t) }
	for _, reading := range []string{FlowTime, FlowSpeed} {
		s, r := buildFlow(t, flowing(t, reading, "2", "1", seeds, 50, 0, 3))
		if r.Reading != reading || r.Seed != 0 || r.From != 0 || r.To != 3 || r.Timed {
			t.Errorf("%s: %+v", reading, r)
		}
		flowTruth(s, 3, 0, 3, 3000, func(i int, t float64) (complex128, float64) {
			if reading == FlowSpeed {
				return place(i, t), 22.6
			}
			return place(i, t), 2.6 + 20*t/3
		}).follows(t, s, 0.05)
		for i, l := range r.Lines {
			if l.Ahead != FlowDomain || l.Back != FlowSeed || l.None != "" || l.Post || math.Abs(l.Distance-3*math.Sqrt(5)) > 1e-9 || math.Abs(l.Length-l.Distance*s.Scale) > 1e-6 || l.Shown != 1 {
				t.Errorf("%s: line %d: %+v", reading, i, l)
			}
		}
		if reading == FlowSpeed && (math.Abs(r.Full-math.Sqrt(5)) > 1e-9 || !r.Automatic || r.Cut != 0) {
			t.Errorf("full speed: %+v", r)
		}
	}
}

// Rotation takes one time round whatever the radius: the lines climb alike in time,
// and stand by their radius in speed. A turn left open has no wall between its ends
// but the one height makes, and none joins one circle to the next.
func TestFlowCircles(t *testing.T) {
	seeds := []engine.Seed{{X: 1, Y: 0}, {X: 0, Y: 2}, {X: -.5, Y: 0}}
	const w = 1.7
	place := func(i int, t float64) complex128 {
		return complex(seeds[i].X, seeds[i].Y) * cmplx.Rect(1, w*(t-.5))
	}
	radius := []float64{1, 2, .5}
	turn := 2 * math.Pi / w
	for _, c := range []struct{ turns float64 }{{.8}, {1}, {1.6}} {
		hi := .5 + c.turns*turn
		s, r := buildFlow(t, flowing(t, FlowTime, "-1.7*y", "1.7*x", seeds, 10, .5, hi))
		flowTruth(s, 3, .5, hi, 9000, func(i int, t float64) (complex128, float64) {
			return place(i, t), 2.6 + 20*(t-.5)/(hi-.5)
		}).follows(t, s, 0.05)
		// What a later turn covers is not shown.
		if want := min(1, 1/c.turns); math.Abs(r.Lines[1].Shown-want) > .03 {
			t.Errorf("%g turns: %g of a circle shows, want %g", c.turns, r.Lines[1].Shown, want)
		}
		// In speed they agree, so all of it does, and a closed turn has no seam.
		s, r = buildFlow(t, flowing(t, FlowSpeed, "-1.7*y", "1.7*x", seeds, 10, .5, hi))
		if math.Abs(r.Full-2*w) > 1e-8 {
			t.Errorf("full speed %g, want %g", r.Full, 2*w)
		}
		flowTruth(s, 3, .5, hi, 9000, func(i int, t float64) (complex128, float64) {
			return place(i, t), 2.6 + 20*radius[i]/2
		}).follows(t, s, 0.05)
		if c.turns >= 1 {
			for k := range 2000 {
				x := s.at(cmplx.Rect(2, 2*math.Pi*float64(k)/2000))
				if z := heightOver(s.Solid, x); math.Abs(z-22.6) > 1e-6 {
					t.Fatalf("%g turns: the closed circle stands %g mm high at %v", c.turns, z, x)
				}
			}
		}
		for i, l := range r.Lines {
			if l.Shown != 1 || math.Abs(l.Fast.Speed-w*radius[i]) > 1e-8 || math.Abs(l.Slow.Speed-w*radius[i]) > 1e-8 {
				t.Errorf("%g turns: line %d: %+v", c.turns, i, l)
			}
		}
	}
}

// Two fields along the same lines at other speeds make the same plan. Only speed
// tells them apart where their times agree, and time where their speeds do.
func TestFlowSameLinesAtAnotherPace(t *testing.T) {
	seeds := []engine.Seed{{X: -1, Y: 0}, {X: -1, Y: .5}}
	disk := &PlanarDisk{X: 0, Y: .25, Radius: 1.4}
	even := func(reading string) (*PlanarSolid, *FlowReport) {
		q := flowing(t, reading, "1", "0", seeds, 50, 0, 2)
		q.Disk = disk
		return buildFlow(t, q)
	}
	// x = tan(t − π/4) from −1 to 1 in a time of π/2.
	quick := func(reading string) (*PlanarSolid, *FlowReport) {
		q := flowing(t, reading, "1+x^2", "0", seeds, 50, 0, math.Pi/2)
		q.Disk = disk
		return buildFlow(t, q)
	}
	a, _ := even(FlowTime)
	b, _ := quick(FlowTime)
	c, _ := even(FlowSpeed)
	d, r := quick(FlowSpeed)
	if math.Abs(r.Full-2) > 1e-9 {
		t.Errorf("full speed %g", r.Full)
	}
	for _, x := range []float64{-.95, -.5, 0, .3, .95} {
		for name, z := range map[string][2]float64{
			"steady, time":  {heightOver(a.Solid, a.at(complex(x, .5))), 2.6 + 10*(x+1)},
			"quick, time":   {heightOver(b.Solid, b.at(complex(x, .5))), 2.6 + 20*(math.Atan(x)+math.Pi/4)/(math.Pi/2)},
			"steady, speed": {heightOver(c.Solid, c.at(complex(x, .5))), 22.6},
			"quick, speed":  {heightOver(d.Solid, d.at(complex(x, .5))), 2.6 + 10*(1+x*x)},
		} {
			if math.Abs(z[0]-z[1]) > 0.03 {
				t.Errorf("%s: %g mm high at x = %g, want %g", name, z[0], x, z[1])
			}
		}
	}
}

// Speed that changes within a line's width is read at its own places. A gust so
// narrow that the solver steps over it leaves the line unsettled, and the plaque says
// so rather than print a guess.
func TestFlowSharpGust(t *testing.T) {
	gust := func(wide string, escape float64) (*PlanarSolid, CheckItem) {
		q := flowing(t, FlowSpeed, "1+20*exp(-(x/"+wide+")^2)", "0", []engine.Seed{{X: -2}}, escape, 0, 4)
		q.Climb.FullSpeed = 21
		s, _ := buildFlow(t, q)
		return s, planarCheck(t, s, "approximation")
	}
	s, c := gust("0.1", 3)
	if c.Status != StatusPass {
		t.Errorf("%+v", c)
	}
	for x := -.3; x <= .3; x += .03 {
		if z, want := heightOver(s.Solid, s.at(complex(x, 0))), 2.6+20*(1+20*math.Exp(-x*x/.01))/21; math.Abs(z-want) > .05 {
			t.Errorf("at x = %g it stands %g mm high, want %g", x, z, want)
		}
	}
	if s, c = gust("0.01", 1000); c.Status != StatusUnresolved || !strings.Contains(c.Detail, "steps over") || s.Validated {
		t.Errorf("a gust the solver misses: %+v", c)
	}
}

// A whirl that dies away: in time it climbs to a spire, however long it waits there,
// and in speed it sinks to nothing at rest.
func TestFlowTowardRest(t *testing.T) {
	seeds := []engine.Seed{{X: 1, Y: 0}, {X: -1, Y: 0}}
	place := func(i int, t float64) complex128 {
		return complex(seeds[i].X, 0) * cmplx.Rect(math.Exp(-.25*t), 2*t)
	}
	speed := math.Hypot(.25, 2)
	for _, hi := range []float64{8, 60} {
		s, r := buildFlow(t, flowing(t, FlowTime, "-0.25*x-2*y", "2*x-0.25*y", seeds, 10, 0, hi))
		// What is still a line, and not the last wait within a grid step.
		until := math.Min(hi, 16)
		truth := flowTruth(s, 2, 0, hi, 40000, func(i int, t float64) (complex128, float64) {
			return place(i, t), 2.6 + 20*t/hi
		})
		// Turns this near are drawn as the last.
		truth.edge = flowBeside * flowHold * s.Grid
		truth.follows(t, s, 0.05)
		if z := heightOver(s.Solid, s.at(place(0, hi))); math.Abs(z-22.6) > .05 {
			t.Errorf("to t = %g the spire is %g mm high", hi, z)
		}
		if r.Lines[0].Post || r.Lines[0].To != hi {
			t.Errorf("%+v", r.Lines[0])
		}
		if c := planarCheck(t, s, "approximation"); c.Status != StatusPass {
			t.Errorf("%+v", c)
		}
		s, r = buildFlow(t, flowing(t, FlowSpeed, "-0.25*x-2*y", "2*x-0.25*y", seeds, 10, 0, hi))
		if math.Abs(r.Full-speed) > 1e-6 {
			t.Errorf("full speed %g, want %g", r.Full, speed)
		}
		truth = flowTruth(s, 2, 0, until, 40000, func(i int, t float64) (complex128, float64) {
			return place(i, t), 2.6 + 20*math.Exp(-.25*t)
		})
		// And here as the higher.
		truth.edge = flowBeside * flowHold * s.Grid
		truth.follows(t, s, 0.06)
	}
}

// The last wait stands at the last moment's height, however many readings it takes.
func TestFlowLastWait(t *testing.T) {
	for _, hi := range []float64{45, 60, 71, 90} {
		s, _ := buildFlow(t, flowing(t, FlowTime, "-0.25*x-2*y", "2*x-0.25*y", []engine.Seed{{X: 1}}, 10, 0, hi))
		if z := heightOver(s.Solid, s.at(0)); math.Abs(z-22.6) > .05 {
			t.Errorf("to t = %g the spire is %g mm high", hi, z)
		}
	}
}

// Two seeds of one circle, half a turn apart, run over each other's lines at other
// times: the later shows, whichever line it is on.
func TestFlowTwoSeedsOfOneOrbit(t *testing.T) {
	const hi = 1.5 * math.Pi
	seeds := []engine.Seed{{X: 1}, {X: -1}}
	s, r := buildFlow(t, flowing(t, FlowTime, "-y", "x", seeds, 10, 0, hi))
	flowTruth(s, 2, 0, hi, 9000, func(i int, t float64) (complex128, float64) {
		return complex(seeds[i].X, 0) * cmplx.Rect(1, t), 2.6 + 20*t/hi
	}).follows(t, s, 0.05)
	// Each covers the other's first quarter turn of three, and half of its own is above.
	for i, l := range r.Lines {
		if math.Abs(l.Shown-2./3) > .03 {
			t.Errorf("%g of line %d shows", l.Shown, i)
		}
	}
}

// A line that all but stops at a saddle, then goes on, waits there upright.
func TestFlowWaitsAtASaddle(t *testing.T) {
	// x = −e^−t, y = 10⁻⁹ e^t: in along the x-axis, out along the y-axis.
	seeds := []engine.Seed{{X: -1, Y: 1e-9}}
	hi := 9 * math.Ln10
	s, r := buildFlow(t, flowing(t, FlowTime, "-x", "y", seeds, 10, 0, hi))
	for _, u := range []float64{.1, .5, .9} {
		in, out := -math.Log(u), hi+math.Log(u)
		if z, want := heightOver(s.Solid, s.at(complex(-u, 0))), 2.6+20*in/hi; math.Abs(z-want) > .03 {
			t.Errorf("coming in at %g: %g mm, want %g", u, z, want)
		}
		if z, want := heightOver(s.Solid, s.at(complex(0, u))), 2.6+20*out/hi; math.Abs(z-want) > .03 {
			t.Errorf("going out at %g: %g mm, want %g", u, z, want)
		}
	}
	if c := planarCheck(t, s, "approximation"); c.Status != StatusPass {
		t.Errorf("%+v", c)
	}
	if l := r.Lines[0]; l.Slow.Speed > 1e-4 || math.Abs(l.Slow.T-hi/2) > 1e-2 {
		t.Errorf("slowest %+v", l.Slow)
	}
}

// A seed at rest has every time at one place, and no speed.
func TestFlowSeedAtRest(t *testing.T) {
	seeds := []engine.Seed{{X: 1, Y: 0}, {X: 0, Y: 0}}
	for reading, want := range map[string]float64{FlowTime: 22.6, FlowSpeed: 2.6} {
		s, r := buildFlow(t, flowing(t, reading, "-y", "x", seeds, 10, 0, 5))
		if l := r.Lines[1]; !l.Post || l.None != "" || l.Length != 0 || r.Lines[0].Post {
			t.Errorf("%s: %+v", reading, r.Lines)
		}
		for _, d := range []complex128{0, .8, -.8, .8i} {
			if z := heightOver(s.Solid, s.at(0)+d); math.Abs(z-want) > 1e-9 {
				t.Errorf("%s: the post is %g mm high, want %g", reading, z, want)
			}
		}
		if c := planarCheck(t, s, "flow-rest"); c.Status != StatusWarn || !strings.Contains(c.Detail, "seed 2") {
			t.Errorf("%+v", c)
		}
	}
	// It stays for as long as the study does, and says nothing of when the rest end.
	_, r := buildFlow(t, flowing(t, FlowTime, "x*(1+0*y)", "y", []engine.Seed{{X: 1, Y: 0}, {X: 0, Y: 0}}, math.E, 0, 50))
	if math.Abs(r.To-1) > 1e-8 {
		t.Errorf("the climb ends at t = %g, want 1", r.To)
	}
}

// Before the seeds as after them, time climbs along the flow.
func TestFlowBothWaysFromTheSeeds(t *testing.T) {
	seeds := []engine.Seed{{X: 1, Y: .2}, {X: -.8, Y: -.6}}
	from, to := -1.5, 1.2
	q := flowing(t, FlowTime, "x", "-y", seeds, 10, 0, 1)
	q.Climb.From, q.Climb.To = &from, &to
	s, r := buildFlow(t, q)
	if r.Seed != 0 || r.From != from || r.To != to {
		t.Fatalf("%+v", r)
	}
	flowTruth(s, 2, from, to, 6000, func(i int, t float64) (complex128, float64) {
		return complex(seeds[i].X*math.Exp(t), seeds[i].Y*math.Exp(-t)), 2.6 + 20*(t-from)/(to-from)
	}).follows(t, s, 0.05)
	for _, l := range r.Lines {
		if l.From != from || l.To != to || l.Back != FlowCut || l.Ahead != FlowCut {
			t.Errorf("%+v", l)
		}
	}
	// The part before the seeds alone.
	to = -.5
	s, r = buildFlow(t, q)
	if z, want := heightOver(s.Solid, s.at(complex(math.Exp(-1), .2*math.E))), 12.6; math.Abs(z-want) > .05 {
		t.Errorf("halfway stands %g mm high, want %g: %+v", z, want, r)
	}
}

// Lines stop for their own reasons, each at its own time's height, and nothing is
// drawn after or between them.
func TestFlowEnds(t *testing.T) {
	// ẋ = 1, ẏ = 0 out of a circle of radius 2: at t = 2 + x₀-ish for each.
	seeds := []engine.Seed{{X: -1.5, Y: 0}, {X: 0, Y: 1}, {X: 3, Y: 0}, {X: -1.5, Y: -1}}
	s, r := buildFlow(t, flowing(t, FlowTime, "1", "0", seeds, 2, 0, 9))
	ends := []float64{3.5, math.Sqrt(3), 0, 1.5 + math.Sqrt(3)}
	if r.Lines[2].None != engine.FlowOutside {
		t.Errorf("a seed outside: %+v", r.Lines[2])
	}
	if math.Abs(r.To-3.5) > 1e-9 {
		t.Errorf("full height at t = %g", r.To)
	}
	for _, i := range []int{0, 1, 3} {
		l := r.Lines[i]
		if l.Ahead != "escape" || math.Abs(l.To-ends[i]) > 1e-9 || math.Abs(l.Top-(2.6+20*ends[i]/3.5)) > 1e-6 {
			t.Errorf("line %d: %+v", i, l)
		}
		x := s.at(complex(seeds[i].X+ends[i], seeds[i].Y))
		if z := heightOver(s.Solid, x-.05); math.Abs(z-l.Top) > .05 {
			t.Errorf("line %d ends %g mm high, want %g", i, z, l.Top)
		}
		if cmplx.Abs(x+1.3) < s.Clip-1 {
			if z := heightOver(s.Solid, x+1.3); z != 1.6 {
				t.Errorf("%g mm of material past line %d", z, i)
			}
		}
	}
	if c := planarCheck(t, s, "flow-seeds"); c.Status != StatusWarn || !strings.Contains(c.Detail, "seed 3") {
		t.Errorf("%+v", c)
	}
	if c := planarCheck(t, s, "flow-ends"); c.Status != StatusWarn || !strings.Contains(c.Detail, "3 leave the escape circle") {
		t.Errorf("%+v", c)
	}
	// Two lines that end beside each other's start stay apart.
	s, _ = buildFlow(t, flowing(t, FlowTime, "1", "0", []engine.Seed{{X: 0, Y: 0}, {X: 1.1, Y: 0}}, 9, 0, 1))
	if z := heightOver(s.Solid, s.at(1.05)); z != 1.6 {
		t.Errorf("%g mm of material between one line's end and the next one's start", z)
	}
}

// Beside a pole speed has no bound: what runs past the full speed is cut off level
// and counted, a full speed asked for is kept, and the solver's end is the line's.
func TestFlowTowardAPole(t *testing.T) {
	q := flowing(t, FlowSpeed, "-1/x", "0", []engine.Seed{{X: 1, Y: 0}, {X: 1, Y: .5}}, 10, 0, 1)
	s, r := buildFlow(t, q)
	// ∫v ds / ∫ ds over 1–x₁ is −ln x₁/(1 − x₁), x₁ where the solver stops.
	x1 := math.Sqrt(1 - 2*r.Lines[0].To)
	want := 4 * -math.Log(x1) / (1 - x1)
	if math.Abs(r.Full-want) > .02*want || !r.Automatic || r.Lines[0].Ahead != "singular" {
		t.Errorf("full speed %g, want %g: %+v", r.Full, want, r.Lines[0])
	}
	if cut := 1 / want; math.Abs(r.Cut-cut) > .02 {
		t.Errorf("%g of the lines is cut off, want %g", r.Cut, cut)
	}
	if c := planarCheck(t, s, "flow-cut"); c.Status != StatusWarn {
		t.Errorf("%+v", c)
	}
	for k := range len(r.Moments) / (1 + 2*FlowValues) {
		if top := r.Moments[k*(1+2*FlowValues)+4]; top > 22.6+1e-9 {
			t.Fatalf("past the full speed a place is told as %g mm high", top)
		}
	}
	q.Climb.FullSpeed = 5
	s, r = buildFlow(t, q)
	if r.Full != 5 || r.Automatic {
		t.Errorf("%+v", r)
	}
	for x, z := range map[float64]float64{.9: 1 / .9, .5: 2, .25: 4, .1: 5} {
		if got := heightOver(s.Solid, s.at(complex(x, 0))); math.Abs(got-2.6-4*z) > .06 {
			t.Errorf("at x = %g it stands %g mm high, want %g", x, got, 2.6+4*z)
		}
	}
}

// A whirl that quickens as it narrows: every turn stands higher than the one outside it,
// however near they come, up to a core as high as the fastest place.
func TestFlowQuickensInward(t *testing.T) {
	seeds := []engine.Seed{{X: 1.2, Y: .3}, {X: -.9, Y: .5}}
	for _, c := range []struct {
		pull, hi float64
		seeds    []engine.Seed
	}{{.114, 24, seeds[:1]}, {.114, 20, seeds[:1]}, {.3, 10, seeds}} {
		// ṙ = −kr and θ̇ = 1/r².
		at := func(i int, t float64) (complex128, float64) {
			z := complex(c.seeds[i].X, c.seeds[i].Y)
			far := cmplx.Abs(z)
			r := far * math.Exp(-c.pull*t)
			return z * cmplx.Rect(r/far, (math.Exp(2*c.pull*t)-1)/(2*c.pull*far*far)), math.Hypot(1/r, c.pull*r)
		}
		q := flowing(t, FlowSpeed, fmt.Sprintf("-y/(x^2+y^2)-%g*x", c.pull), fmt.Sprintf("x/(x^2+y^2)-%g*y", c.pull), c.seeds, 8, 0, c.hi)
		q.Design.Simplify = true
		s, r := buildFlow(t, q)
		if !s.Validated {
			t.Errorf("%+v: not validated", c)
		}
		for k := range 4001 {
			i := k % len(c.seeds)
			z, v := at(i, c.hi*float64(k)/4000)
			// A higher turn may cover it, and nothing may stand lower.
			if x := s.at(z); cmplx.Abs(x) < s.Clip-2 {
				if got, want := heightOver(s.Solid, x), 2.6+20*math.Min(1, v/r.Full); got < want-.35 {
					t.Fatalf("%+v: line %d is %g mm high at t = %g, want %g", c, i, got, c.hi*float64(k)/4000, want)
				}
			}
		}
	}
}

// A pass hidden by one that then gives way to a higher is drawn after all where the
// higher runs too far off, so no place of a line is left with nothing drawn near it.
func TestFlowHiddenPassesStayNear(t *testing.T) {
	seeds := []engine.Seed{{X: 1.224600774387532, Y: .04977942760675669}, {X: .5089019283754421, Y: -.015179126591018832}, {X: -.6459831787737098, Y: .11332058104994491}}
	q := flowing(t, FlowSpeed, "y", "1.034*(1-x^2)*y-x+0.53*cos(2.211*t)", seeds, 10, 0, 30)
	st, err := flowStudy(q.Source.Studies)
	if err != nil {
		t.Fatal(err)
	}
	q.Tolerance, q.Grid = .05, .2
	c, err := newFlowed(&q, st, 58, 3.4)
	if err != nil {
		t.Fatal(err)
	}
	near := map[[2]int][][2]complex128{}
	in := func(x complex128) [2]int { return [2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))} }
	hidden := 0.0
	for i := range c.lines {
		hidden += c.lines[i].under
		for _, leg := range c.lines[i].piece.legs {
			for k := 1; k < len(leg.points); k++ {
				a, b := leg.points[k-1].x, leg.points[k].x
				near[in((a+b)/2)] = append(near[in((a+b)/2)], [2]complex128{a, b})
			}
		}
	}
	if hidden < .1 {
		t.Errorf("only %g of the lines gives way to higher ones", hidden)
	}
	for i := range c.lines {
		for k := range 3001 {
			p, _, _ := c.lines[i].At(30 * float64(k) / 3000)
			x, least := c.mm(p), math.Inf(1)
			for n := range 25 {
				for _, o := range near[[2]int{in(x)[0] + n%5 - 2, in(x)[1] + n/5 - 2}] {
					least = math.Min(least, segmentDistance(x, o[0], o[1]))
				}
			}
			if least > .75 {
				t.Fatalf("line %d at t = %g lies %g mm from what is drawn", i, 30*float64(k)/3000, least)
			}
		}
	}
}

// A field that changes with t is read at the line's own times, and where two lines
// of it cross, the higher stands over its whole width.
func TestFlowTimedCrossing(t *testing.T) {
	for _, reading := range []string{FlowTime, FlowSpeed} {
		s, r := buildFlow(t, flowing(t, reading, "1.2*cos(t)", "1", []engine.Seed{{X: -1, Y: -1}}, 20, 0, 2.5))
		if !r.Timed {
			t.Error("the field reads t")
		}
		flowTruth(s, 1, 0, 2.5, 6000, func(_ int, t float64) (complex128, float64) {
			at := complex(-1+1.2*math.Sin(t), -1+t)
			if reading == FlowSpeed {
				return at, 2.6 + 20*math.Hypot(1.2*math.Cos(t), 1)/math.Hypot(1.2, 1)
			}
			return at, 2.6 + 8*t
		}).follows(t, s, 0.05)
	}
	// The same arc from two seeds, met at unlike times.
	seeds := []engine.Seed{{X: 0, Y: 0}, {X: .8, Y: .1}}
	s, r := buildFlow(t, flowing(t, FlowTime, "cos(t)", "sin(t)", seeds, 20, 0, 5))
	flowTruth(s, 2, 0, 5, 12000, func(i int, t float64) (complex128, float64) {
		return complex(seeds[i].X+math.Sin(t), seeds[i].Y+1-math.Cos(t)), 2.6 + 4*t
	}).follows(t, s, 0.05)
	if a := r.Lines[0].Shown + r.Lines[1].Shown; a > 1.995 {
		t.Errorf("the lines cross, and %g of the two shows", a)
	}
}

// Two lines along one path at unlike speeds: the faster shows, though it is read last.
func TestFlowFasterShowsOnOnePath(t *testing.T) {
	seeds := []engine.Seed{{X: 1}, {X: 0}}
	s, r := buildFlow(t, flowing(t, FlowSpeed, "1+t", "0", seeds, 20, 0, 2))
	// At x the second has run x, so (1 + t)² = 1 + 2x, and the first x − 1.
	for _, x := range []float64{1.5, 2.5, 3.5} {
		if z, want := heightOver(s.Solid, s.at(complex(x, 0))), 2.6+20*math.Sqrt(1+2*x)/r.Full; math.Abs(z-want) > .05 {
			t.Errorf("at x = %g it stands %g mm high, want %g", x, z, want)
		}
	}
}

// A line that turns straight back keeps its later pass on top.
func TestFlowTurnsBack(t *testing.T) {
	s, _ := buildFlow(t, flowing(t, FlowTime, "cos(t)", "0", []engine.Seed{{X: 0, Y: 0}}, 20, 0, 3))
	for _, x := range []float64{.2, .5, .9} {
		at := math.Pi - math.Asin(x) // on its way back
		if z, want := heightOver(s.Solid, s.at(complex(x, 0))), 2.6+20*at/3; math.Abs(z-want) > .05 {
			t.Errorf("at %g it stands %g mm high, want %g", x, z, want)
		}
	}
}

// A small disk holds every line that passes through it, however far it runs outside
// between two even steps of time; and turns hidden under the last cost nothing.
func TestFlowSmallDiskAndManyTurns(t *testing.T) {
	const turns = 40.3
	hi := 2 * math.Pi * turns
	q := flowing(t, FlowTime, "-y", "x", []engine.Seed{{X: 1}}, 10, 0, hi)
	whole, r := buildFlow(t, q)
	if l := r.Lines[0]; math.Abs(l.Shown-1/turns) > .01 || whole.Source.Points > 1000 {
		t.Errorf("%g of %g turns shows, from %d readings", l.Shown, turns, whole.Source.Points)
	}
	q.Disk = &PlanarDisk{X: math.Cos(1), Y: math.Sin(1), Radius: .1}
	s, _ := buildFlow(t, q)
	want := 2.6 + 20*(1+80*math.Pi)/hi // its last pass
	if z := heightOver(s.Solid, 0); math.Abs(z-want) > .05 {
		t.Errorf("the disk's middle stands %g mm high, want %g", z, want)
	}
}

// Neither a cut disk nor the study's samples change a height, or the full speed.
func TestFlowHeightsAreTheFields(t *testing.T) {
	seeds := []engine.Seed{{X: .1, Y: 0}, {X: 3, Y: 3}}
	for _, reading := range []string{FlowTime, FlowSpeed} {
		q := flowing(t, reading, "y", "(1-x^2)*y-x", seeds, 10, 0, 12)
		whole, r := buildFlow(t, q)
		cut := q
		cut.Disk = &PlanarDisk{X: 1, Y: .5, Radius: 1.5}
		part, p := buildFlow(t, cut)
		if r.Full != p.Full || r.To != p.To {
			t.Errorf("%s: cut, the scale is %g to t = %g, and %g to %g whole", reading, p.Full, p.To, r.Full, r.To)
		}
		if planarCheck(t, part, "clipped").Value == 0 {
			t.Errorf("%s: no line is cut", reading)
		}
		run, err := engine.RunFlow(engine.Curve{Format: "field", Field: engine.VectorField{X: "y", Y: "(1-x^2)*y-x", Seeds: seeds, Escape: 10}, Max: 12}, 0, 12)
		if err != nil {
			t.Fatal(err)
		}
		truth := flowTruth(part, 2, 0, 12, 40000, func(i int, t float64) (complex128, float64) {
			p, v, _ := run.Lines[i].At(t)
			if reading == FlowSpeed {
				return complex(p.X, p.Y), 2.6 + 20*math.Min(1, v.Norm()/r.Full)
			}
			return complex(p.X, p.Y), 2.6 + 20*t/12
		})
		truth.follows(t, part, 0.06)
		var st engine.Request
		if err := json.Unmarshal(q.Source.Studies[0], &st); err != nil {
			t.Fatal(err)
		}
		st.Samples, st.Lines = 101, 3
		coarse := q
		coarse.Source.Studies = []json.RawMessage{raw(t, st)}
		if again, _ := buildFlow(t, coarse); !slices.Equal(again.Solid.V, whole.Solid.V) {
			t.Errorf("%s: fewer samples make another solid", reading)
		}
	}
}

// Lines that settle onto one orbit share it: where speed is all the height there
// is, what repeats is drawn once, and the solid stands as high as either says.
func TestFlowLinesThatMeet(t *testing.T) {
	for name, f := range map[string]struct {
		x, y  string
		seeds []engine.Seed
		hi    float64
	}{
		"van der Pol": {"y", "(1-x^2)*y-x", []engine.Seed{{X: .1, Y: 0}, {X: 3, Y: 3}}, 30},
		"a circle":    {"x-y-x*(x^2+y^2)", "x+y-y*(x^2+y^2)", []engine.Seed{{X: .1, Y: 0}, {X: 2, Y: 0}}, 20},
	} {
		for _, levels := range []int{0, 7} {
			q := flowing(t, FlowSpeed, f.x, f.y, f.seeds, 10, 0, f.hi)
			q.Climb.Levels = levels
			s, r := buildFlow(t, q)
			if c := planarCheck(t, s, "approximation"); c.Status != StatusPass {
				t.Errorf("%s: %+v", name, c)
			}
			for i, l := range r.Lines {
				if l.Repeats < .3 || l.Repeats >= 1 || l.Shown < .8 {
					t.Errorf("%s: line %d: %+v", name, i, l)
				}
			}
			if levels > 0 {
				continue
			}
			// On the orbit, long settled, by the field's own speed.
			run, err := engine.RunFlow(engine.Curve{Format: "field", Field: engine.VectorField{X: f.x, Y: f.y, Seeds: f.seeds, Escape: 10}, Max: f.hi}, 0, f.hi)
			if err != nil {
				t.Fatal(err)
			}
			for k := range 400 {
				p, v, _ := run.Lines[k%2].At(f.hi * (1 - float64(k)/1200))
				want := 2.6 + 20*math.Min(1, v.Norm()/r.Full)
				if z := heightOver(s.Solid, s.at(complex(p.X, p.Y))); z < want-flowSlack || z > want+.35 {
					t.Errorf("%s: %g mm high at %v, want %g", name, z, p, want)
				}
			}
		}
	}
	// Two seeds in one place are one line, by either reading.
	for _, reading := range []string{FlowTime, FlowSpeed} {
		_, r := buildFlow(t, flowing(t, reading, "1", "x", []engine.Seed{{X: 0, Y: 0}, {X: 0, Y: 0}}, 10, 0, 3))
		if a, b := r.Lines[0], r.Lines[1]; a.Repeats != 0 || b.Repeats < 1-1e-12 || b.Shown != 1 || b.Top != a.Top {
			t.Errorf("%s: %+v, and again %+v", reading, a, b)
		}
	}
}

// Many turns that settle onto one orbit leave its walls as even as a single turn's:
// no pass combs in and out along another. Even is what faces a wall as its own
// neighborhood does.
func TestFlowWallsStayEven(t *testing.T) {
	uneven := func(reading string, seeds []engine.Seed, hi float64) float64 {
		q := flowing(t, reading, "y", "(1-x^2)*y-x", seeds, 10, 0, hi)
		q.Climb.High, q.Design.Simplify = 25, true
		s, _ := buildFlow(t, q)
		type face struct {
			at, n complex128
			area  float64
		}
		in := func(x complex128) [2]int { return [2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))} }
		near := map[[2]int][]face{}
		m := s.Solid
		for i := 0; i < len(m.T); i += 3 {
			a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
			u, v := [3]float64{b[0] - a[0], b[1] - a[1], b[2] - a[2]}, [3]float64{c[0] - a[0], c[1] - a[1], c[2] - a[2]}
			n := complex(u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2])
			area, at := cmplx.Abs(n), complex((a[0]+b[0]+c[0])/3, (a[1]+b[1]+c[1])/3)
			if area < 1e-9 || math.Abs(u[0]*v[1]-u[1]*v[0]) > 1e-6*area || cmplx.Abs(at) > s.Clip-1 {
				continue // level, or the frame's
			}
			near[in(at)] = append(near[in(at)], face{at, n / complex(area, 0), area / 2})
		}
		all, turned := 0.0, 0.0
		for cell, faces := range near {
			for _, f := range faces {
				var way complex128
				for k := range 9 {
					for _, g := range near[[2]int{cell[0] + k%3 - 1, cell[1] + k/3 - 1}] {
						if cmplx.Abs(g.at-f.at) < 0.6 && dot(g.n, f.n) > 0 {
							way += g.n * complex(g.area, 0)
						}
					}
				}
				if all += f.area; math.Abs(cmplx.Phase(f.n/way)) > math.Pi/18 {
					turned += f.area
				}
			}
		}
		return turned / all
	}
	near, far := []engine.Seed{{X: .1}}, []engine.Seed{{X: .1}, {X: 3, Y: 3}}
	if once := uneven(FlowTime, near, 14); once > .01 {
		t.Errorf("one turn: %.2g of its walls turn away", once)
	}
	for _, reading := range []string{FlowTime, FlowSpeed} {
		for _, seeds := range [][]engine.Seed{near, far} {
			if many := uneven(reading, seeds, 30); many > .014 {
				t.Errorf("%s from %d seeds: %.2g of the walls turn away", reading, len(seeds), many)
			}
		}
	}
}

// Every moment tells each seed's place, speed and height, on the solid itself.
func TestFlowMoments(t *testing.T) {
	seeds := []engine.Seed{{X: 0, Y: 1.2}, {X: 0, Y: 2.8}, {X: 9, Y: 0}}
	for _, reading := range []string{FlowTime, FlowSpeed} {
		for _, levels := range []int{0, 5} {
			q := flowing(t, reading, "y", "-sin(x)", seeds, 7, 0, 9.2)
			q.Climb.Levels = levels
			s, r := buildFlow(t, q)
			wide := 1 + FlowValues*len(seeds)
			if len(r.Moments) != (chaseMoments+1)*wide {
				t.Fatalf("%d numbers", len(r.Moments))
			}
			for k := 0; k <= chaseMoments; k += 25 {
				row := r.Moments[k*wide : (k+1)*wide]
				if want := r.To * float64(k) / chaseMoments; math.Abs(row[0]-want) > 1e-9 {
					t.Errorf("moment %d is t = %g, want %g", k, row[0], want)
				}
				for i := range seeds {
					v := row[1+FlowValues*i : 1+FlowValues*(i+1)]
					l := r.Lines[i]
					if l.None != "" || row[0] > l.To {
						if !math.IsNaN(v[0]) || !math.IsNaN(v[2]) || !math.IsNaN(v[3]) {
							t.Errorf("seed %d at t = %g is past its end, t = %g: %v", i, row[0], l.To, v)
						}
						continue
					}
					x := complex(v[0], v[1])
					// The pendulum keeps y²/2 − cos x, and runs at |(y, −sin x)|.
					at := x/complex(s.Scale, 0) + complex(s.Disk.X, s.Disk.Y)
					if e := imag(at)*imag(at)/2 - math.Cos(real(at)); math.Abs(e-seeds[i].Y*seeds[i].Y/2+1) > 1e-7 {
						t.Errorf("seed %d at t = %g is off its orbit by %g", i, row[0], e)
					}
					if want := math.Hypot(imag(at), math.Sin(real(at))); math.Abs(v[2]-want) > 1e-7 {
						t.Errorf("seed %d at t = %g runs at %g, want %g", i, row[0], v[2], want)
					}
					share := row[0] / r.To
					if reading == FlowSpeed {
						share = math.Min(1, v[2]/r.Full)
					}
					want := 2.6 + 20*share
					if levels > 0 {
						k := float64(levels-1)*share + .5
						if math.Abs(k-math.Round(k)) < 1e-3 {
							continue // where one landing gives way to the next
						}
						want = s.ClimbReport.Landings[int(math.Floor(k))].Top
					}
					if math.Abs(v[3]-want) > 1e-6 || v[4] < v[3]-.03 {
						t.Errorf("seed %d at t = %g stands %g mm high under %g, want %g", i, row[0], v[3], v[4], want)
					}
					if cmplx.Abs(x) < s.Clip-1 && math.Abs(heightOver(s.Solid, x)-v[5]) > .05 {
						t.Errorf("seed %d at t = %g: the solid is %g mm high, told as %g", i, row[0], heightOver(s.Solid, x), v[5])
					}
				}
			}
		}
	}
}

// The looser solution bounds how far the lines lie from the truth, and counts in
// the plaque's own error.
func TestFlowSolverIsRefined(t *testing.T) {
	q := flowing(t, FlowTime, "-y*(1+x^2+y^2)", "x*(1+x^2+y^2)", []engine.Seed{{X: 1.2, Y: -.3}}, 10, 0, 20)
	s, r := buildFlow(t, q)
	if !(r.Solver > 0) || r.Solver > .001 || !(s.Approximation.Source >= r.Solver) {
		t.Errorf("the solutions are %g mm apart, the source %g", r.Solver, s.Approximation.Source)
	}
	// Both count, on top of each other: here a wait's length and their distance.
	if w, r := buildFlow(t, flowing(t, FlowTime, "y", "x", []engine.Seed{{X: 1, Y: -1}}, 10, 0, 16)); r.Solver < 1e-8 || math.Abs(w.Approximation.Source-r.Solver-flowGap) > 1e-12 {
		t.Errorf("the solutions are %g mm apart, the source %g", r.Solver, w.Approximation.Source)
	}
	rad, a := math.Hypot(1.2, .3), math.Atan2(-.3, 1.2)
	for k := 0; k <= chaseMoments; k += 20 {
		row := r.Moments[k*(1+FlowValues):]
		want := s.at(cmplx.Rect(rad, a+(1+rad*rad)*row[0]))
		if d := cmplx.Abs(complex(row[1], row[2]) - want); d > r.Solver+1e-6 {
			t.Errorf("at t = %g it is %g mm off, told as %g", row[0], d, r.Solver)
		}
	}
}

func TestFlowLandingsFilamentsAndSeat(t *testing.T) {
	for _, reading := range []string{FlowTime, FlowSpeed} {
		q := flowing(t, reading, "y", "-sin(x)", []engine.Seed{{X: 0, Y: 1.2}, {X: 0, Y: 2.2}, {X: 0, Y: -2.2}}, 7, 0, 9.2)
		q.Design.Simplify = true
		q.Diameter = 200
		q.Climb.Levels, q.Climb.Riser, q.Climb.Chamfer = 5, RiserFoot, 2
		q.Colors = &StepColors{Floor: 1, Bands: []ColorBand{{From: 1, Filament: 2}, {From: 4, Filament: 3}}}
		q.Mount = issueSeat(panHead)
		s, _ := buildFlow(t, q)
		if _, ok := s.sourceRecord["flow"]; !ok {
			t.Error("the file does not say what the heights tell")
		}
		// The slowest place here runs at 0.92, more than the second landing's 0.55.
		want := map[string]int{FlowTime: 5, FlowSpeed: 4}[reading]
		if len(s.ClimbReport.Landings) != want || len(s.Project) == 0 || s.Keyhole == nil {
			t.Errorf("%d landings, a %d byte project", len(s.ClimbReport.Landings), len(s.Project))
		}
		again, err := ParsePlanarSolidRequest(s.Settings)
		if err != nil {
			t.Fatal(err)
		}
		if b, _ := buildFlow(t, again); !slices.Equal(b.Package, s.Package) {
			t.Error("the package's settings build another file")
		}
	}
}

func TestFlowRefusals(t *testing.T) {
	ptr := func(v float64) *float64 { return &v }
	good := []engine.Seed{{X: 1, Y: 0}}
	for name, c := range map[string]struct {
		change func(q *PlanarSolidRequest)
		field  string
		says   string
	}{
		"no climb":     {func(q *PlanarSolidRequest) { q.Climb = nil }, "climb", "time or"},
		"no reading":   {func(q *PlanarSolidRequest) { q.Climb.Flow = "" }, "climb.flow", "time or"},
		"other":        {func(q *PlanarSolidRequest) { q.Climb.Flow = "length" }, "climb.flow", ""},
		"backward":     {func(q *PlanarSolidRequest) { q.Climb.From, q.Climb.To = ptr(1), ptr(.5) }, "climb.to", "after the start"},
		"at the end":   {func(q *PlanarSolidRequest) { q.Climb.From = ptr(1) }, "climb.from", "ends at t = 1"},
		"infinite":     {func(q *PlanarSolidRequest) { q.Climb.To = ptr(math.Inf(1)) }, "climb.to", "finite"},
		"far":          {func(q *PlanarSolidRequest) { q.Climb.To = ptr(2e6) }, "climb.to", "1,000,000"},
		"far back":     {func(q *PlanarSolidRequest) { q.Climb.From = ptr(-2e6) }, "climb.from", "1,000,000"},
		"long":         {func(q *PlanarSolidRequest) { q.Climb.From, q.Climb.To = ptr(-6e4), ptr(6e4) }, "climb.to", "100,000"},
		"full in time": {func(q *PlanarSolidRequest) { q.Climb.FullSpeed = 1 }, "climb.fullSpeed", ""},
		"negative":     {func(q *PlanarSolidRequest) { q.Climb.Flow, q.Climb.FullSpeed = FlowSpeed, -1 }, "climb.fullSpeed", "above 0"},
		"in order":     {func(q *PlanarSolidRequest) { q.Climb.Order = OrderUp }, "climb.order", ""},
		"turning":      {func(q *PlanarSolidRequest) { q.Climb.Turns = TurnsMagnitude }, "climb.turns", ""},
		"curve":        {func(q *PlanarSolidRequest) { q.Source.Studies[0] = raw(t, study("t", "t", 0, 1)) }, "source.studies.0.curve.format", "vector field"},
		"other role":   {func(q *PlanarSolidRequest) { q.Roles = []string{RoleCurve} }, "roles", ""},
		"grooves":      {func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }, "design.treatment", ""},
		"at rest":      {func(q *PlanarSolidRequest) { *q = flowing(t, FlowTime, "0", "0", good, 9, 0, 1) }, "source.studies.0.curve.field.seeds", "rest"},
		"no line":      {func(q *PlanarSolidRequest) { *q = flowing(t, FlowSpeed, "1", "0", good, .5, 0, 1) }, "source.studies.0.curve.field.seeds", "outside"},
		"bad field":    {func(q *PlanarSolidRequest) { *q = flowing(t, FlowSpeed, "x+", "0", good, 9, 0, 1) }, "source.studies.0.curve.field.x", ""},
	} {
		q := flowing(t, FlowTime, "-y", "x", good, 9, 0, 1)
		c.change(&q)
		t.Run(name, func(t *testing.T) { refused(t, q, c.field, c.says) })
	}
	// Readings and their speeds belong to a flow.
	q := chasing(t, regularStart(3, 0, 1, 0, 1), 1e-3, 0, 10)
	q.Climb.Flow = FlowTime
	refused(t, q, "climb.flow", "vector field")
	q.Climb.Flow, q.Climb.FullSpeed = "", 2
	refused(t, q, "climb.fullSpeed", "")
}

// roughWalls finds what stands out of the solid's walls, or is sunk in them, from top
// to bottom: stripes, faces under 0.4 mm wide that turn this many degrees from both
// neighbors while those agree, and teeth, two faces under 0.8 mm wide together that
// go out by 0.05 mm or more and come back. Only walls this tall count. It says how many faces it read.
func roughWalls(s *PlanarSolid, tall, sharp float64) (stripes, teeth []string, faces int) {
	// Each wall face by the ends of its level edge.
	type face struct {
		to  complex128
		way complex128
	}
	key := func(x complex128) [2]int {
		return [2]int{int(math.Round(real(x) * 1e4)), int(math.Round(imag(x) * 1e4))}
	}
	from, into := map[[2]int][]face{}, map[[2]int][]face{}
	m := s.Solid
	for i := 0; i < len(m.T); i += 3 {
		for k := range 3 {
			a, b, o := m.vertex(m.T[i+k]), m.vertex(m.T[i+(k+1)%3]), m.vertex(m.T[i+(k+2)%3])
			x, y := complex(a[0], a[1]), complex(b[0], b[1])
			// The edge below the face, which its outside keeps to one side.
			if o[2]-math.Max(a[2], b[2]) < tall || cmplx.Abs(y-x) < 1e-3 || cmplx.Abs(x) > s.Clip-1 ||
				math.Abs(cross(y-x, complex(o[0], o[1])-x)) > 1e-6 {
				continue
			}
			way := (y - x) / complex(cmplx.Abs(y-x), 0)
			from[key(x)] = append(from[key(x)], face{y, way})
			into[key(y)] = append(into[key(y)], face{x, way})
		}
	}
	turn := func(a, b complex128) float64 { return math.Abs(cmplx.Phase(a/b)) * 180 / math.Pi }
	for at, outs := range from {
		x := complex(float64(at[0])/1e4, float64(at[1])/1e4)
		for _, f := range outs {
			faces++
			wide := cmplx.Abs(f.to - x)
			for _, before := range into[at] {
				if turn(f.way, before.way) <= sharp {
					continue
				}
				for _, after := range from[key(f.to)] {
					if wide < .4 && turn(f.way, after.way) > sharp && turn(before.way, after.way) < sharp {
						stripes = append(stripes, fmt.Sprintf("at %.3f, %.3f mm wide, turned %.0f° and %.0f°", x, wide, turn(f.way, before.way), turn(f.way, after.way)))
					}
					if back := cmplx.Abs(after.to - f.to); wide+back < .8 && segmentDistance(f.to, x, after.to) > .05 && turn(f.way, after.way) > sharp {
						for _, on := range from[key(after.to)] {
							if turn(after.way, on.way) > sharp && turn(before.way, on.way) < sharp {
								teeth = append(teeth, fmt.Sprintf("at %.3f, %.3f mm wide", x, wide+back))
							}
						}
					}
				}
			}
		}
	}
	return stripes, teeth, faces
}

// A line cut short beside another runs over onto it, so no narrow stripe stands or is
// sunk down a wall where one ends: no face more than 2 mm high and under 0.4 mm wide is
// turned from both of its neighbors while those two agree.
func TestFlowWallsHaveNoStripes(t *testing.T) {
	vdp, two := [2]string{"y", "(1-x^2)*y-x"}, []engine.Seed{{X: .1}, {X: 3, Y: 3}}
	for _, c := range []struct {
		name, reading string
		field         [2]string
		seeds         []engine.Seed
		hi            float64
		levels        int
	}{
		{"by time", FlowTime, vdp, two, 30, 0},
		{"by speed", FlowSpeed, vdp, two, 30, 0},
		{"in landings", FlowTime, vdp, two, 30, 7},
		{"from one seed", FlowTime, vdp, two[:1], 30, 0},
		{"a circle", FlowTime, [2]string{"x-y-x*(x^2+y^2)", "x+y-y*(x^2+y^2)"}, []engine.Seed{{X: .1}, {X: 2}}, 20, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			q := flowing(t, c.reading, c.field[0], c.field[1], c.seeds, 10, 0, c.hi)
			q.Design.Relief, q.Climb.High, q.Climb.Levels, q.Design.Simplify = 1.2, 25.2, c.levels, true
			s, r := buildFlow(t, q)
			if most := flowBeside * flowHold * s.Grid * 2; r.Eased <= 0 || r.Eased > most {
				t.Errorf("eased by %g mm, at most %g", r.Eased, most)
			}
			stripes, _, faces := roughWalls(s, 2, 15)
			for _, f := range stripes {
				t.Error("a stripe", f)
			}
			if faces < 300 {
				t.Errorf("only %d wall faces", faces)
			}
		})
	}
}

// Removal leaves the slits between a field's lines open to where the lines meet: it
// fills an opening whole, and only one too small to print, or leaves it as it was.
func TestFlowSlitsStayOpen(t *testing.T) {
	vdp, two := [2]string{"y", "(1-x^2)*y-x"}, []engine.Seed{{X: .1}, {X: 3, Y: 3}}
	for _, c := range []struct {
		name, reading string
		field         [2]string
		seeds         []engine.Seed
		hi            float64
		levels        int
		small         bool // its lines close off an opening too small to print
	}{
		{"by time", FlowTime, vdp, two, 30, 0, true},
		{"by speed", FlowSpeed, vdp, two, 30, 0, true},
		{"in landings", FlowTime, vdp, two, 30, 7, true},
		// Side by side into a point at rest, with a wedge between each pair.
		{"into a node", FlowSpeed, [2]string{"-x", "-2*y"}, []engine.Seed{{X: 2, Y: 2}, {X: 2, Y: 1}, {X: 2, Y: -1}, {X: -2, Y: 1.5}, {X: -2, Y: -.6}}, 5, 0, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			q := flowing(t, c.reading, c.field[0], c.field[1], c.seeds, 10, 0, c.hi)
			q.Profile = DefaultProfiles()[0]
			q.Design.Relief, q.Climb.High, q.Climb.Levels = 1.2, 25.2, c.levels
			as, _ := buildFlow(t, q)
			if cells := planarCheck(t, as, "cells"); (cells.Status == StatusFail) != c.small {
				t.Errorf("without removal, %+v", cells)
			}
			q.Design.Simplify = true
			s, _ := buildFlow(t, q)
			validated(t, s)
			// Each opening as the lines leave it, by the places in it a step apart.
			const h, n = 0.1, 1201
			before, after := surface(as.Solid, h, n), surface(s.Solid, h, n)
			low := func(k int) bool {
				return before[k] < s.Levels.Rest+.01 && math.Hypot(float64(k%n-n/2), float64(k/n-n/2))*h < s.Clip
			}
			seen := make([]bool, n*n)
			filled, kept := 0, 0
			for from := range seen {
				if seen[from] || !low(from) {
					continue
				}
				opening, raised, room := []int{from}, 0, false
				seen[from] = true
				for i := 0; i < len(opening); i++ {
					k := opening[i]
					if after[k] > s.Levels.Rest+.01 {
						raised++
					}
					for _, d := range [4]int{1, -1, n, -n} {
						if l := k + d; !seen[l] && low(l) {
							seen[l] = true
							opening = append(opening, l)
						}
					}
					// Whether a disk as wide as the least gap fits about some place.
					fits := !room
					for a := 0; fits && a < 72; a++ {
						r := GapNeed(q.Profile) / 2 * float64(1+a%3) / 3
						d := cmplx.Rect(r/h, float64(a)*math.Pi/36)
						fits = low(k + int(math.Round(real(d))) + n*int(math.Round(imag(d))))
					}
					room = room || fits
				}
				switch {
				case raised == 0:
					kept++
				case raised < len(opening):
					t.Errorf("%d of an opening's %d places are raised", raised, len(opening))
				case room:
					t.Errorf("an opening of %d places with room for the least gap is filled", len(opening))
				default:
					filled += len(opening)
				}
			}
			if a := float64(filled) * h * h; (a > .1) != c.small || math.Abs(a-s.Simplified.FilledArea) > .1*a+.05 {
				t.Errorf("%.2f mm² of openings filled, reported as %.2f", a, s.Simplified.FilledArea)
			}
			if kept == 0 {
				t.Error("no opening is kept")
			}
			for id, says := range map[string]string{"simplified": "closed openings", "narrow": "no disk of the minimum reaches"} {
				if k := planarCheck(t, s, id); !strings.Contains(k.Detail, says) {
					t.Errorf("%+v", k)
				}
			}
		})
	}
}

// A small opening that the check keeps stands open. A line that ends beside a whirl's
// eye, less than 6 mm round, was drawn out along the wall all the way about it.
func TestFlowKeepsAWhirlsEye(t *testing.T) {
	for _, on := range []bool{false, true} {
		q := flowing(t, FlowSpeed, "y", "x-x^3-0.239*y", []engine.Seed{{X: 1.238, Y: 1.853}}, 10, 0, 22.2265)
		q.Profile = DefaultProfiles()[0]
		q.Design.Line, q.Design.Relief, q.Climb.High, q.Design.Simplify = 2.6803, 1.2, 8.7, on
		q.Diameter = 80
		s, _ := buildFlow(t, q)
		small := 0
		for _, c := range s.Cells.Cells {
			if c.Status != CellPass {
				continue
			}
			if c.Radius < 1 {
				small++
			}
			if z := heightOver(s.Solid, c.Center); z != s.Levels.Rest {
				t.Errorf("removal %t: an opening %.2f mm across at %.1f stands %g mm high", on, 2*c.Radius, c.Center, z)
			}
		}
		if small == 0 {
			t.Errorf("removal %t: no small opening is kept", on)
		}
	}
}

// Where one pass of an orbit stops beside another its round end stays under that one's
// top, on a slope too. It stood out as a bump where the orbit falls away past the end.
func TestFlowLeavesNoBumpWhereAPassStops(t *testing.T) {
	const hi, high = 30, 25.2
	seeds := []engine.Seed{{X: .1}, {X: 3, Y: 3}}
	field := engine.VectorField{X: "y", Y: "(1-x^2)*y-x", Seeds: seeds, Escape: 10}
	q := flowing(t, FlowSpeed, field.X, field.Y, seeds, 10, 0, hi)
	q.Profile = DefaultProfiles()[0]
	q.Design.Relief, q.Climb.High, q.Design.Simplify = 1.2, high, true
	s, r := buildFlow(t, q)
	run, err := engine.RunFlow(engine.Curve{Format: "field", Field: field, Max: hi}, 0, hi)
	if err != nil {
		t.Fatal(err)
	}
	// Places on the lines, close together, with the height each one's speed gives it.
	type place struct {
		x       complex128
		z       float64
		settled bool // long on the orbit
	}
	near := map[[2]int][]place{}
	key := func(x complex128) [2]int { return [2]int{int(math.Floor(real(x) / 2)), int(math.Floor(imag(x) / 2))} }
	about := func(x complex128, within float64, visit func(place)) {
		c := key(x)
		for n := range 9 {
			for _, o := range near[[2]int{c[0] + n%3 - 1, c[1] + n/3 - 1}] {
				if cmplx.Abs(o.x-x) < within {
					visit(o)
				}
			}
		}
	}
	const n = 15000
	for _, l := range run.Lines {
		for k := range n + 1 {
			at, v, _ := l.At(hi * float64(k) / n)
			p := place{s.at(complex(at.X, at.Y)), s.Levels.Rest + 1.2 + (high-1.2)*math.Min(1, v.Norm()/r.Full), k > n*2/3}
			near[key(p.x)] = append(near[key(p.x)], p)
		}
	}
	worst, where, seen := 0.0, complex128(0), 0
	for k := n * 3 / 4; k <= n; k += 2 {
		at, _, _ := run.Lines[0].At(hi * float64(k) / n)
		x := s.at(complex(at.X, at.Y))
		// The orbit alone is here, and no line still on its way to it.
		top, alone := 0.0, true
		about(x, 2, func(o place) {
			if alone && !o.settled {
				off := 1.0
				about(o.x, .3, func(p place) {
					if p.settled {
						off = math.Min(off, cmplx.Abs(p.x-o.x))
					}
				})
				alone = off < .25
			}
			if cmplx.Abs(o.x-x) < .15 {
				top = math.Max(top, o.z)
			}
		})
		if !alone {
			continue
		}
		if seen++; heightOver(s.Solid, x)-top > worst {
			worst, where = heightOver(s.Solid, x)-top, x
		}
	}
	if worst > .05 || seen < 500 {
		t.Errorf("of %d places one stands %.2f mm over the lines, at %.1f", seen, worst, where)
	}
}

// What smooths the wall two lines share takes nothing from either's top: along every
// line's middle, and beside it, the solid stands as high as the line does. Where lines close in on a
// point at rest, one drawn out along another's wall was cut into that one's slope, and
// a round end sank under a lower pass than the one it runs on beneath.
func TestFlowTopsAreNotCutInto(t *testing.T) {
	for _, c := range []struct {
		name, reading, x, y           string
		seeds                         []engine.Seed
		lo, hi, wide, line, low, high float64
	}{
		{"seven to nodes", FlowSpeed, "sin(2.567*x)", "cos(2.090*y)-0.2*x", []engine.Seed{{X: .7485209626114275, Y: .4583596174015061}, {X: .2709236274593647, Y: -.18744027618346926}, {X: .9591039707455535, Y: 1.1063900391727728}, {X: 1.0348129673311126, Y: -1.7397235380127145}, {X: 1.07492669623457, Y: 1.5265125868229452}, {X: -.40261464463986907, Y: .2832874662700937}, {X: -1.303304123643533, Y: .005774733862691228}}, 0, 22.180547131681113, 114.21747990809583, 2.9894663968380057, 1.8920028505752389, 21.766839359736007},
		{"five to a node", FlowSpeed, "-1.115*x+0.248*y", "-1.085*y", []engine.Seed{{X: -.7118743958270353, Y: -1.7555759791916143}, {X: .5328757979000605, Y: 1.4867131920003307}, {X: .8198044414300454, Y: .23093058226663965}, {X: 1.6886723824459815, Y: 1.4972594234063616}, {X: -1.6335829919546156, Y: .6122386210177768}}, -.6664167167891436, 19.010609356912216, 66.6795154228958, 2.807332351357436, 1.3305117542850204, 35.04404982222173},
		{"into a whirl", FlowTime, "sin(y)-0.214*x", "-sin(2*x)-0.159*y", []engine.Seed{{X: 1.0248059017048643, Y: -1.2614064893895058}, {X: -1.629896066366705, Y: 1.6586550391138521}, {X: 1.6577064357241418, Y: -.8060570941512843}, {X: .7467563670783921, Y: .6075631392853778}}, 0, 23.168752938952213, 76.68001362596742, 3.0371507234000377, 1.500715012670951, 29.089122885235728},
	} {
		t.Run(c.name, func(t *testing.T) {
			q := flowing(t, c.reading, c.x, c.y, c.seeds, 10, 0, c.hi)
			q.Profile = DefaultProfiles()[0]
			q.Diameter, q.Design.Line, q.Design.Relief, q.Climb.High, q.Design.Simplify = c.wide, c.line, c.low, c.high, true
			q.Climb.From = &c.lo
			s, r := buildFlow(t, q)
			run, err := engine.RunFlow(engine.Curve{Format: "field", Field: engine.VectorField{X: c.x, Y: c.y, Seeds: c.seeds, Escape: 10}, Max: c.hi}, c.lo, c.hi)
			if err != nil {
				t.Fatal(err)
			}
			worst, where, seen := 0.0, complex128(0), 0
			for _, l := range run.Lines {
				last := complex(math.Inf(1), 0)
				for k := range 20001 {
					at, v, ok := l.At(r.From + (r.To-r.From)*float64(k)/20000)
					x := s.at(complex(at.X, at.Y))
					if !ok || cmplx.Abs(x-last) < .1 || cmplx.Abs(x) > s.Clip-c.line {
						continue
					}
					last = x
					up := float64(k) / 20000
					if c.reading == FlowSpeed {
						up = math.Min(1, v.Norm()/r.Full)
					}
					seen++
					for n := range 3 {
						x := x + complex(0, .3*float64(n-1))*complex(v.X, v.Y)/complex(v.Norm(), 0)
						if d := s.Levels.Rest + c.low + (c.high-c.low)*up - heightOver(s.Solid, x); d > worst {
							worst, where = d, x
						}
					}
				}
			}
			if worst > .6 || seen < 300 {
				t.Errorf("at one of %d places the solid stands %.2f mm under the line, at %.2f", seen, worst, where)
			}
		})
	}
}

// A line goes over onto another square to its own way, however tightly it turns, and
// by no more than the report says; elsewhere it is drawn where it runs.
func TestFlowEasesSquareToTheLine(t *testing.T) {
	for _, f := range [][2]string{{"y", "(1-x^2)*y-x"}, {"-0.25*x-2*y", "2*x-0.25*y"}} {
		q := flowing(t, FlowTime, f[0], f[1], []engine.Seed{{X: 1}, {X: -1.5, Y: 1}}, 10, 0, 30)
		st, err := flowStudy(q.Source.Studies)
		if err != nil {
			t.Fatal(err)
		}
		q.Tolerance, q.Grid = .05, .2
		c, err := newFlowed(&q, st, 58, 3.4)
		if err != nil {
			t.Fatal(err)
		}
		moved, still := 0, 0
		for i := range c.lines {
			a := &c.lines[i]
			for _, leg := range a.piece.legs {
				for k, p := range leg.points {
					if k > 0 && leg.points[k-1].T == p.T || k+1 < len(leg.points) && leg.points[k+1].T == p.T {
						continue // it runs on beneath the other
					}
					at, v, _ := a.At(p.T)
					off := p.x - c.mm(at)
					if d := cmplx.Abs(off); d > c.report.Eased+1e-6 {
						t.Errorf("%s: moved %g mm, more than %g", f[0], d, c.report.Eased)
					} else if d < 1e-3 {
						still++
					} else if moved++; math.Abs(dot(off, complex(v.X, v.Y)))/v.Norm() > .25*d+.01 {
						t.Errorf("%s: at t = %g it moves %.3f, along itself", f[0], p.T, off)
					}
				}
			}
		}
		if moved < 10 || still < 100 {
			t.Errorf("%s: %d places moved, %d not", f[0], moved, still)
		}
	}
}

// Borders are moved where lines run into each other, and must never cross, touch, take
// in what lies between them or meet four at a place: each of these builds did.
func TestFlowMergingLinesStaySound(t *testing.T) {
	for _, c := range []struct {
		reading, x, y string
		seeds         []engine.Seed
		hi, high      float64
		levels        int
	}{
		{FlowSpeed, "y", "x-x^3-0.175*y", []engine.Seed{{X: 1.9930952440339782, Y: .5967536663936945}}, 37.56396735899744, 22.69611520438425, 0},
		{FlowSpeed, "y", "-sin(x)-0.229*y", []engine.Seed{{X: -1.52054761512907, Y: 1.2269951588687973}, {X: -1.4946406795709453, Y: 1.062103626858275}, {X: -1.9711300373817693, Y: .7931553597975634}, {X: -1.024983416741439, Y: -.19240731327316807}}, 32.58419079237602, 9.135225767395216, 0},
		{FlowTime, "x-1.539*y-x*(x^2+y^2)", "1.539*x+y-y*(x^2+y^2)", []engine.Seed{{X: -1.6214970287216044, Y: -1.6043222152869205}}, 15.904186244364375, 23.114412508774034, 0},
		{FlowSpeed, "y", "0.829*(1-x^2)*y-x+0.5*cos(2.151*t)", []engine.Seed{{X: -1.8490278141664256, Y: -1.1331188395411629}, {X: -.9074247420776476, Y: .25497430860991965}, {X: -.5959313223005827, Y: -.24035060107192407}, {X: 1.9568623361746629, Y: 1.5327897636860754}}, 27.091482085056025, 20.019105322683853, 0},
		{FlowTime, "-0.277*x-2*y", "2*x-0.277*y", []engine.Seed{{X: -1.307, Y: .164}, {X: .177, Y: -.886}, {X: -.307, Y: .122}}, 24, 18, 6},
	} {
		q := flowing(t, c.reading, c.x, c.y, c.seeds, 10, 0, c.hi)
		q.Climb.High, q.Climb.Levels, q.Design.Simplify = c.high, c.levels, true
		s, err := BuildPlanarSolid(q, DefaultLimits)
		if err != nil {
			t.Errorf("%s, %s: %v", c.x, c.y, err)
			continue
		}
		soundMesh(t, s.Solid)
	}
}

// Where removal fills the gap between two lines on a slope, the filling runs on along
// the lower of them (#968). It took the lowest stretch within its reach instead, and
// each stretch that came into reach left a nick across the filling, up to a layer deep.
func TestFlowFillingRunsAlongTheLowerLine(t *testing.T) {
	const hi, high = 30, 25.2
	seeds := []engine.Seed{{X: .1}, {X: 3, Y: 3}}
	field := engine.VectorField{X: "y", Y: "(1-x^2)*y-x", Seeds: seeds, Escape: 10}
	run, err := engine.RunFlow(engine.Curve{Format: "field", Field: field, Max: hi}, 0, hi)
	if err != nil {
		t.Fatal(err)
	}
	q := flowing(t, FlowSpeed, field.X, field.Y, seeds, 10, 0, hi)
	q.Design.Relief, q.Climb.High, q.Design.Simplify = 1.2, high, true
	s, r := buildFlow(t, q)
	if len(s.Simplified.Filled) < 100 {
		t.Fatalf("%d places are filled", len(s.Simplified.Filled))
	}
	// Each pass by a filled place: how near it comes, and how high it stands there.
	type pass struct{ off, z float64 }
	passes := func(x complex128) (out []pass) {
		const n = 15000
		for _, l := range run.Lines {
			near := pass{off: math.Inf(1)}
			for k := range n + 2 {
				off, z := math.Inf(1), 0.0
				if k <= n {
					p, v, _ := l.At(hi * float64(k) / n)
					off = cmplx.Abs(s.at(complex(p.X, p.Y)) - x)
					z = s.Levels.Rest + 1.2 + (high-1.2)*math.Min(1, v.Norm()/r.Full)
				}
				if off > 2 {
					if near.off < 2 {
						out = append(out, near)
					}
					near = pass{off: math.Inf(1)}
				} else if off < near.off {
					near = pass{off, z}
				}
			}
		}
		return out
	}
	worst, where, seen := 0.0, complex128(0), 0
	for i, x := range s.Simplified.Filled {
		if i%4 != 0 {
			continue
		}
		// One that runs on beneath another moves aside there (ease).
		by, low := passes(x), math.Inf(1)
		if slices.ContainsFunc(by, func(p pass) bool { return p.off <= 1 }) {
			continue
		}
		for _, p := range by {
			low = math.Min(low, p.z)
		}
		if off := math.Abs(heightOver(s.Solid, x) - low); off > worst {
			worst, where = off, x
		}
		seen++
	}
	if worst > .05 || seen < 25 {
		t.Errorf("of %d filled places one stands %.2f mm off the lower line, at %.2f", seen, worst, where)
	}
	// What walls stand in the filling run along a line's side.
	m, nicks := s.Solid, 0
	for i := 0; i < len(m.T); i += 3 {
		a, b, o := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		x, y, z := complex(a[0], a[1]), complex(b[0], b[1]), complex(o[0], o[1])
		tall := max(a[2], b[2], o[2]) - min(a[2], b[2], o[2])
		if math.Abs(cross(y-x, z-x)) > 1e-7 || tall < .03 || tall > .5 || min(a[2], b[2], o[2]) < s.Levels.Rest+1 {
			continue
		}
		mid := (x + y + z) / 3
		if !slices.ContainsFunc(s.Simplified.Filled, func(p complex128) bool { return cmplx.Abs(p-mid) < s.Grid }) {
			continue
		}
		side := math.Inf(1)
		for _, p := range passes(mid) {
			side = math.Min(side, math.Abs(p.off-1))
		}
		if side > .1 {
			nicks++
		}
	}
	if nicks > 0 {
		t.Errorf("%d low walls cross the filling", nicks)
	}
}

// Inside a line's own tight turn a filled place stands as high as the side it is nearest,
// though the far side lies lower and within reach.
func TestFillingTakesTheNearestOfOnePass(t *testing.T) {
	const r, n = 1.6, 64
	var turn turnPiece
	var leg turnLeg
	for k := range n + 1 {
		leg.points = append(leg.points, turnPoint{x: cmplx.Rect(r, 1.9*math.Pi*float64(k)/n), s: float64(k) / n, known: true})
	}
	turn.legs = []turnLeg{leg}
	_, up, _, _ := turn.strokes(20, 1e-3, 10)
	c := newClimbField(up[0], 1, 20, 24, 1, true, 22, 1.6, 1, 11, 0, nil)
	for _, u := range []float64{.3, .5, .7} {
		x := cmplx.Rect(.35, 1.9*math.Pi*u)
		l, z := c.winner(x)
		if want := 2.6 + 10*u; l == 0 || math.Abs(z-want) > .1 {
			t.Errorf("beside %.1f of the turn it stands %.2f mm high, not %.2f", u, z, want)
		}
	}
}
