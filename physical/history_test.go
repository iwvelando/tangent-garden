package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine/shorten"
)

func flowerLoop(petals int, depth float64) *shorten.FrameRequest {
	return &shorten.FrameRequest{Bloom: &shorten.BloomRequest{Seed: shorten.Bloom{Radius: 1, Petals: petals, Depth: depth}, Nodes: 512, Tau: 0.0025, Horizon: 0.999}}
}

func drawnLoop(p [][2]float64) *shorten.FrameRequest {
	pts := make([]engine.Vec, len(p))
	for i, v := range p {
		pts[i] = engine.Vec{X: v[0], Y: v[1]}
	}
	return &shorten.FrameRequest{Loop: &shorten.LoopRequest{Loop: shorten.Loop{Points: pts}, Horizon: 0.999}}
}

// drawnLeaf is Draw a loop's example leaf (web/example-leaf.ts), and cleftLeaf a
// drawn leaf cleft two thirds of the way down.
var drawnLeaf = [][2]float64{{-1.9, -1.35}, {-1.65, -0.65}, {-1.7, -0.3}, {-1.35, -0.18}, {-1.4, 0.2}, {-0.98, 0.27}, {-1.02, 0.65}, {-0.57, 0.66}, {-0.55, 1.02}, {-0.12, 0.97}, {0.05, 1.34}, {0.4, 1.19}, {0.74, 1.49}, {1, 1.3}, {1.8, 1.55}, {1.55, 0.8}, {1.69, 0.5}, {1.37, 0.26}, {1.5, -0.05}, {1.12, -0.18}, {1.16, -0.53}, {0.74, -0.53}, {0.65, -0.87}, {0.22, -0.71}, {0.03, -1.03}, {-0.4, -0.81}, {-0.62, -1.07}, {-1.1, -0.85}, {-1.64, -1.48}}
var cleftLeaf = [][2]float64{{0, -0.42}, {0.09, -0.38}, {0.13, -0.28}, {0.13, 0.3}, {0.16, 0.85}, {0.28, 1.3}, {0.65, 1.5}, {1.15, 1.3}, {1.6, 0.85}, {1.85, 0.3}, {1.7, -0.1}, {1.2, -0.25}, {0.75, -0.55}, {0.35, -1}, {0.1, -1.55}, {-0.15, -1.5}, {-0.45, -0.95}, {-0.8, -0.5}, {-1.2, -0.2}, {-1.65, -0.1}, {-1.8, 0.25}, {-1.6, 0.8}, {-1.2, 1.25}, {-0.7, 1.5}, {-0.3, 1.35}, {-0.17, 0.9}, {-0.13, 0.3}, {-0.13, -0.28}, {-0.09, -0.38}}

// thickC is a C whose last outlines lie wholly outside the first.
func thickC() [][2]float64 {
	var out [][2]float64
	for _, r := range []float64{1, 0.6} {
		for i := range 60 {
			a := 0.5 + (2*math.Pi-1)*float64(i)/59
			if r < 1 {
				a = 2*math.Pi - a
			}
			out = append(out, [2]float64{r * math.Cos(a), r * math.Sin(a)})
		}
	}
	return out
}

// notchedDisk is a unit disk with a radial slot 0.02 wide and 0.25 deep. At
// half its usual step the solver's work cap stops it at once.
func notchedDisk() [][2]float64 {
	var out [][2]float64
	a := math.Asin(0.01)
	for i := range 80 {
		sn, cs := math.Sincos(a + (2*math.Pi-2*a)*float64(i)/79)
		out = append(out, [2]float64{cs, sn})
	}
	return append(out, [2]float64{0.75, -0.01}, [2]float64{0.75, 0.01})
}

func historyRequest(loop *shorten.FrameRequest, form string) PlanarSolidRequest {
	return PlanarSolidRequest{Version: 1, Source: PlanarSource{Kind: PlanarLoop, Loop: loop}, Diameter: 120, Grid: 0.3, Rim: RimFrame,
		Design:  Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2, Simplify: form == HistoryRidges},
		History: &History{Form: form, Count: 6, Start: HistoryFromLoop, Order: OrderUp, Heights: HistorySteps, High: 9.2}, Profile: DefaultProfiles()[0]}
}

// with is the request with its history changed.
func with(q PlanarSolidRequest, change func(o *History)) PlanarSolidRequest {
	o := *q.History
	change(&o)
	q.History = &o
	return q
}

func buildHistory(t *testing.T, q PlanarSolidRequest) (*PlanarSolid, *HistoryReport) {
	t.Helper()
	s := buildPlanar(t, q)
	validMesh(t, s)
	if s.ClimbReport == nil || s.ClimbReport.History == nil {
		t.Fatal("no history is reported")
	}
	return s, s.ClimbReport.History
}

// Every terrace's section encloses the area the flow leaves then, A₀ − 2πt at
// the plaque's scale, in the first outline's one frame.
func TestFilledHistoriesKeepTheAreaLaw(t *testing.T) {
	for _, c := range []struct {
		name  string
		loop  *shorten.FrameRequest
		start string
	}{
		{"circle", flowerLoop(0, 0), HistoryFromLoop},
		{"flower and the times inside it", flowerLoop(5, 0.3), HistoryFromInside},
		{"cleft leaf, once it only moves inward", drawnLoop(cleftLeaf), HistoryFromInward},
	} {
		q := with(historyRequest(c.loop, HistoryFilled), func(o *History) { o.Start = c.start })
		q.Rim = RimOpen
		s, h := buildHistory(t, q)
		validated(t, s)
		a0 := h.Extinction * 2 * math.Pi * s.Scale * s.Scale
		below := s.Levels.Rest
		for k, v := range h.Outlines {
			want := a0 * (1 - v.Share)
			if got := sectionArea(s.Solid, (below+v.Top)/2); math.Abs(got-want) > 0.01*2*math.Pi*v.Radius+1e-3*want {
				t.Errorf("%s: terrace %d encloses %.1f mm², want %.1f", c.name, k, got, want)
			}
			if t0 := v.Share * h.Extinction; math.Abs(v.T-t0) > 1e-12*h.Extinction || math.Abs(v.Square-t0*s.Scale*s.Scale) > 1e-9*v.Square {
				t.Errorf("%s: outline %d is at t = %g, %g mm², want %g", c.name, k, v.T, v.Square, t0)
			}
			below = v.Top
		}
		if past := sectionArea(s.Solid, s.Top+0.01); past != 0 {
			t.Errorf("%s: something stands over the last terrace", c.name)
		}
		// The landings' own areas are what each leaves of the one below.
		whole := 0.0
		for _, l := range s.ClimbReport.Landings {
			whole += l.Area
		}
		if want := a0 * (1 - h.Outlines[0].Share); math.Abs(whole-want) > 5e-3*want {
			t.Errorf("%s: the landings show %.1f mm² in all, want %.1f", c.name, whole, want)
		}
	}
}

// Whichever end stands low, the solid's top just inside each outline is that
// outline's own: later ones rise in steps, or sink into a bowl.
func TestFilledHistoriesShowEveryOutlineBothWays(t *testing.T) {
	for _, order := range []string{OrderUp, OrderDown} {
		for _, loop := range []*shorten.FrameRequest{flowerLoop(5, 0.3), drawnLoop(drawnLeaf)} {
			q := with(historyRequest(loop, HistoryFilled), func(o *History) { o.Start, o.Order, o.Count = HistoryFromInside, order, 4 })
			s, h := buildHistory(t, q)
			x, err := shorten.NewTracer(*loop, nil)
			if err != nil {
				t.Fatal(err)
			}
			var shares []float64
			for _, v := range h.Outlines {
				shares = append(shares, v.Share)
			}
			tr, err := x.Trace(shares)
			if err != nil {
				t.Fatal(err)
			}
			for k, o := range tr.Outlines {
				for i := 0; i < len(o.X); i += len(o.X) / 12 {
					// Half a millimeter in from the outline, along its normal.
					j := (i + 1) % len(o.X)
					e := complex(o.X[j]-o.X[i], o.Y[j]-o.Y[i])
					mid := complex((o.X[i]+o.X[j])/2, (o.Y[i]+o.Y[j])/2)
					z := (mid-complex(s.Disk.X, s.Disk.Y))*complex(s.Scale, 0) + e*complex(0, 0.5/cmplx.Abs(e))
					if got := topAt(s.Solid, z); math.Abs(got-h.Outlines[k].Top) > 1e-6 {
						t.Errorf("%s: %g stands just inside outline %d, want %g", order, got, k, h.Outlines[k].Top)
					}
				}
			}
			if first, last := h.Outlines[0].Top, h.Outlines[3].Top; (first < last) != (order == OrderUp) {
				t.Errorf("%s: the first outline stands at %g and the last at %g", order, first, last)
			}
		}
	}
}

// What does not nest is refused with the pair, how far it reaches out, and the
// starts that would nest for that loop; "never" is said only of a loop followed
// to its end.
func TestHistoriesRefuseToFillWhatDoesNotNest(t *testing.T) {
	for _, c := range []struct {
		name   string
		loop   *shorten.FrameRequest
		start  string
		field  string
		says   string
		pair   [2]int
		offers []string
	}{
		{"flower", flowerLoop(5, 0.3), HistoryFromLoop, "history.form", "cross", [2]int{1, 2}, []string{HistoryFromInside, HistoryFromInward}},
		{"cleft leaf", drawnLoop(cleftLeaf), HistoryFromLoop, "history.form", "cross", [2]int{1, 2}, []string{HistoryFromInward}},
		{"a C, followed to its end", drawnLoop(thickC()), HistoryFromInside, "history.start", "ever lies inside", [2]int{}, nil},
	} {
		_, err := BuildPlanarSolid(with(historyRequest(c.loop, HistoryFilled), func(o *History) { o.Start = c.start }), DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("%s: %v, want %s saying %q", c.name, err, c.field, c.says)
			continue
		}
		var no *HistoryRefusal
		if errors.As(err, &no) != (c.offers != nil) {
			t.Errorf("%s: %T", c.name, err)
			continue
		}
		if no == nil {
			continue
		}
		var offers []string
		for _, o := range no.Offers {
			offers = append(offers, o.Start)
			// What is offered works.
			if s, err := BuildPlanarSolid(with(historyRequest(c.loop, HistoryFilled), func(h *History) { h.Start = o.Start }), DefaultLimits); err != nil || !s.ClimbReport.History.Nested {
				t.Errorf("%s: offered %s, and %v", c.name, o.Start, err)
			}
		}
		if no.Pair != c.pair || !(no.Step.Beyond > 0) || !(no.Step.Outside > 0) || !slices.Equal(offers, c.offers) {
			t.Errorf("%s: pair %v, %+v, offers %v", c.name, no.Pair, no.Step, offers)
		}
	}
}

// Ridges take crossing times, each at its own height on a whole layer, stepped
// evenly or in proportion to time, whichever way they climb.
func TestRidgesStandAtTheirTimes(t *testing.T) {
	var first *PlanarSolid
	for _, order := range []string{OrderUp, OrderDown} {
		for _, heights := range []string{HistorySteps, HistoryTime} {
			q := with(historyRequest(flowerLoop(5, 0.3), HistoryRidges), func(o *History) { o.Order, o.Heights, o.Count = order, heights, 4 })
			s, h := buildHistory(t, q)
			if first == nil {
				first = s
			} else if s.Disk != first.Disk || s.Scale != first.Scale {
				t.Errorf("%s, %s: the frame moved", order, heights)
			}
			lo, hi := h.Outlines[0], h.Outlines[3]
			if order == OrderDown {
				lo, hi = hi, lo
			}
			if lo.Top != s.ClimbReport.Low || hi.Top != s.Top || math.Abs(hi.Top-10.8) > 1e-9 || math.Abs(lo.Top-2.8) > 1e-9 {
				t.Errorf("%s, %s: from %g to %g", order, heights, lo.Top, hi.Top)
			}
			for k, v := range h.Outlines {
				up := float64(k) / 3
				if heights == HistoryTime {
					up = v.Share / h.Outlines[3].Share
				}
				if order == OrderDown {
					up = 1 - up
				}
				if want := lo.Top + up*(hi.Top-lo.Top); math.Abs(v.Top-want) > 0.11 {
					t.Errorf("%s, %s: outline %d tops at %g, want %g within half a layer", order, heights, k, v.Top, want)
				}
				if layer := (v.Top - 0.2) / 0.2; math.Abs(layer-math.Round(layer)) > 1e-9 || int(math.Round(layer))+1 != v.Layer {
					t.Errorf("outline %d ends inside a layer, at %g", k, v.Top)
				}
				// On the axis through a petal's tip only this outline stands.
				far := s.Centerlines[k][0]
				for _, z := range s.Centerlines[k] {
					if real(z) > real(far) {
						far = z
					}
				}
				if got := topAt(s.Solid, far); math.Abs(got-v.Top) > 1e-6 {
					t.Errorf("%s, %s: the solid stands %g over outline %d, want %g", order, heights, got, k, v.Top)
				}
			}
		}
	}
}

// Every form saves with filaments, a part a band in its layers alone, over a
// portable file they never change, with a seat behind it and heights in
// proportion to time.
func TestHistoriesTakeFilaments(t *testing.T) {
	flower := flowerLoop(5, 0.3)
	inside := func(o *History) { o.Start = HistoryFromInside }
	for _, c := range []struct {
		name string
		q    PlanarSolidRequest
		time bool
	}{
		{"ridges", historyRequest(flower, HistoryRidges), false},
		{"ridges by time", with(historyRequest(flower, HistoryRidges), func(o *History) { o.Heights = HistoryTime }), true},
		{"terraces", with(historyRequest(flower, HistoryFilled), inside), false},
		{"terraces by time", with(historyRequest(flower, HistoryFilled), func(o *History) { o.Start, o.Heights = HistoryFromInside, HistoryTime }), true},
		{"a bowl", with(historyRequest(flower, HistoryFilled), func(o *History) { o.Start, o.Order = HistoryFromInside, OrderDown }), false},
		{"a drawn leaf", historyRequest(drawnLoop(drawnLeaf), HistoryRidges), false},
	} {
		plain, h := buildHistory(t, c.q)
		q := c.q
		q.Colors = &StepColors{Bands: []ColorBand{{1, 2}, {4, 3}, {6, 4}}, Floor: 1, Frame: FrameLayer}
		s, _ := buildHistory(t, q)
		if plain.Project != nil || !bytes.Equal(plain.Package, s.Package) {
			t.Errorf("%s: filaments changed the portable file", c.name)
		}
		parts, info, _ := readColored(t, s.Project)
		if len(parts) != 4 {
			t.Fatalf("%s: %d parts", c.name, len(parts))
		}
		r := s.Colors
		var tops []float64
		for _, l := range s.ClimbReport.Landings {
			tops = append(tops, l.Top)
		}
		// Three changes, each where a band starts, and none within a layer.
		if r.Changes != 3 || r.Within != 0 || len(r.At) != 3 || math.Abs(r.At[0].Z-s.Levels.Rest) > 1e-9 || math.Abs(r.At[1].Z-tops[2]) > 1e-9 || math.Abs(r.At[2].Z-tops[4]) > 1e-9 {
			t.Errorf("%s: %d changes, %d within, at %+v over tops %v", c.name, r.Changes, r.Within, r.At, tops)
		}
		if check, ok := checkByID(s, "color-layers"); !ok || check.Status != StatusPass {
			t.Errorf("%s: %+v", c.name, check)
		}
		partsStack(t, s, parts)
		if up := h.Outlines[3].Top - h.Outlines[2].Top; c.time == (math.Abs(math.Abs(up)-1.6) < 0.11) && !c.time {
			t.Errorf("%s: steps of %g", c.name, up)
		}
		if !strings.Contains(info.Source, `"extinction"`) || !strings.Contains(info.Source, `"filaments"`) {
			t.Errorf("%s: the project records %.80s", c.name, info.Source)
		}
	}
}

// The file's settings rebuild the relief, from the loop and the choices alone;
// the times they led to stand in its record of the source.
func TestAHistorysPackageRebuildsIt(t *testing.T) {
	for _, form := range []string{HistoryRidges, HistoryFilled} {
		q := with(historyRequest(drawnLoop(drawnLeaf), form), func(o *History) { o.Start, o.Count = HistoryFromInward, 4 })
		s, h := buildHistory(t, q)
		_, info, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		again, err := ParsePlanarSolidRequest([]byte(info.Settings))
		if err != nil {
			t.Fatal(err)
		}
		if r := buildPlanar(t, again); !bytes.Equal(r.Package, s.Package) {
			t.Errorf("%s: the settings rebuild another solid", form)
		}
		var rec struct{ History HistoryReport }
		if err := json.Unmarshal([]byte(info.Source), &rec); err != nil || len(rec.History.Outlines) != 4 || rec.History.Outlines[2] != h.Outlines[2] {
			t.Errorf("%s: %v, %.200s", form, err, info.Source)
		}
		if len(again.Source.Loop.Loop.Loop.Points) != len(drawnLeaf) || strings.Contains(info.Settings, `"polylines"`) {
			t.Errorf("%s: the settings hold more than the loop as drawn", form)
		}
	}
}

// A loop followed once is not followed again for another form of it, and what it
// gives is the same either way.
func TestALoopIsFollowedOnceForItsReliefs(t *testing.T) {
	leaf := drawnLoop(drawnLeaf)
	stages := func(q PlanarSolidRequest) (names []string, s *PlanarSolid) {
		s, err := BuildPlanarSolidTelling(q, DefaultLimits, func(g Stage) { names = append(names, g.Name) })
		if err != nil {
			t.Fatal(err)
		}
		return names, s
	}
	forget := func() { traced.Lock(); traced.key, traced.tracer = "", nil; traced.Unlock() }
	ridges := with(historyRequest(leaf, HistoryRidges), func(o *History) { o.Start = HistoryFromInward })
	filled := with(historyRequest(leaf, HistoryFilled), func(o *History) { o.Start = HistoryFromInward })
	forget()
	names, _ := stages(ridges)
	if !slices.Equal(names, []string{"follow", "follow", "follow", "nesting", "solid"}) {
		t.Errorf("the first relief: %v", names)
	}
	names, warm := stages(filled)
	if slices.Contains(names, "follow") {
		t.Errorf("the second follows the loop again: %v", names)
	}
	forget()
	if _, cold := stages(filled); !bytes.Equal(warm.Package, cold.Package) {
		t.Error("a loop kept from another relief gives another solid")
	}
}

func TestHistoriesRefuseByField(t *testing.T) {
	flower := flowerLoop(5, 0.3)
	base := historyRequest(flower, HistoryRidges)
	for _, c := range []struct {
		field string
		q     PlanarSolidRequest
	}{
		{"history.form", with(base, func(o *History) { o.Form = "lace" })},
		{"history.count", with(base, func(o *History) { o.Count = 1 })},
		{"history.count", with(base, func(o *History) { o.Count = maxHistory + 1 })},
		{"history.count", with(base, func(o *History) { o.Count, o.Start = 2, HistoryFromInside })},
		{"history.start", with(base, func(o *History) { o.Start = "" })},
		{"history.from", with(base, func(o *History) { o.Start, o.From = HistoryFromShare, 1 })},
		{"history.from", with(base, func(o *History) { o.From = 0.1 })},
		{"history.until", with(base, func(o *History) { o.Until = math.NaN() })},
		{"history.until", with(base, func(o *History) { o.Until = 0.9999 })},
		{"history.until", with(base, func(o *History) { o.Start, o.From, o.Until = HistoryFromShare, 0.5, 0.4 })},
		{"history.order", with(base, func(o *History) { o.Order = "" })},
		{"history.heights", with(base, func(o *History) { o.Heights = "log" })},
		{"history.high", with(base, func(o *History) { o.High = 1 })},
		{"history.high", with(base, func(o *History) { o.High = 1.8 })},
		{"history.high", with(base, func(o *History) { o.Heights, o.Count = HistoryTime, 24 })},
		{"history.riser", with(with(base, func(o *History) { o.Riser = RiserFoot; o.Chamfer = 2 }), func(o *History) { o.Form = HistoryFilled })},
		{"history", func() PlanarSolidRequest { q := base; q.History = nil; return q }()},
		{"history", func() PlanarSolidRequest { q := base; q.Climb = &Climb{High: 5}; return q }()},
		{"design.floor", func() PlanarSolidRequest { q := base; q.Design.Floor = 0; return q }()},
		{"design.treatment", func() PlanarSolidRequest { q := base; q.Design.Treatment = Recessed; return q }()},
		{"design.faceDown", func() PlanarSolidRequest { q := base; q.Design.FaceDown = true; return q }()},
		{"disk", func() PlanarSolidRequest { q := base; q.Disk = &PlanarDisk{Radius: 1}; return q }()},
		{"source.loop", func() PlanarSolidRequest { q := base; q.Source.Loop = nil; return q }()},
		{"source.loop.times", func() PlanarSolidRequest {
			q := base
			l := *flower
			l.Times = []float64{0}
			q.Source.Loop = &l
			return q
		}()},
		{"source.loop.seed.depth", historyRequest(flowerLoop(5, 2), HistoryRidges)},
		{"colors.filaments", func() PlanarSolidRequest { q := base; q.Colors = &StepColors{Filaments: 7}; return q }()},
	} {
		_, err := BuildPlanarSolid(c.q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%v, want %s", err, c.field)
		}
	}
}

// Each form prints as the workshop opens it, down to the profile's widths, its
// lines within the tolerance of the flow's own, and a bowl's rim is as wide a
// wall as a line.
func TestHistoriesValidate(t *testing.T) {
	for _, c := range []struct {
		name string
		q    PlanarSolidRequest
		size float64
	}{
		{"flower ridges", historyRequest(flowerLoop(5, 0.3), HistoryRidges), 120},
		{"flower bowl", with(historyRequest(flowerLoop(5, 0.3), HistoryFilled), func(o *History) { o.Start, o.Order = HistoryFromInside, OrderDown }), 120},
		{"leaf ridges", historyRequest(drawnLoop(drawnLeaf), HistoryRidges), 120},
		// Deeply cut, and large: the solver leaves the simplifier little.
		{"cleft leaf ridges", historyRequest(drawnLoop(cleftLeaf), HistoryRidges), 200},
	} {
		q := c.q
		q.Diameter = c.size
		s, _ := buildHistory(t, q)
		validated(t, s)
		if a := s.Approximation; !(a.Bound > 0) || a.Bound > DefaultTolerance || math.Abs(a.Bound-a.Source-a.Simplify) > 1e-12 {
			t.Errorf("%s: %+v", c.name, a)
		}
	}
	// A bowl's rim crowded thin fails at its own landing, the highest, however
	// broad what it stands on.
	crowded := with(historyRequest(flowerLoop(5, 0.3), HistoryFilled), func(o *History) { o.Start, o.Order, o.Count = HistoryFromInward, OrderDown, 16 })
	thin, _ := buildHistory(t, crowded)
	if rim := planarCheck(t, thin, "terrace-widths"); rim.Status != StatusFail || !(rim.Value < 2) || !strings.Contains(rim.Detail, "terrace 16") || len(thin.Problems) == 0 {
		t.Errorf("a crowded rim: %+v, %d places marked", rim, len(thin.Problems))
	}
	// A slot narrower than a gap may be closes up, though each outline nests.
	q := with(historyRequest(drawnLoop(notchedDisk()), HistoryFilled), func(o *History) { o.Start, o.Count = HistoryFromInside, 4 })
	q.Diameter, q.Grid = 80, 0.2
	s, h := buildHistory(t, q)
	if gaps := planarCheck(t, s, "terrace-gaps"); !h.Nested || gaps.Status != StatusFail || s.Validated || !(gaps.Value < 1) {
		t.Errorf("the slotted disk: %+v", gaps)
	}
}

// A hidden seat grows the floor beneath a history as beneath any relief, and
// steps between ridges take a profile.
func TestHistoriesTakeASeatAndRisers(t *testing.T) {
	colors := &StepColors{Bands: []ColorBand{{1, 2}, {4, 3}}, Floor: 1, Frame: FrameLayer}
	for _, form := range []string{HistoryRidges, HistoryFilled} {
		q := with(historyRequest(flowerLoop(5, 0.3), form), func(o *History) { o.Start = HistoryFromInside })
		k := issueSeat(panHead)
		k.Seat = nil
		q.Mount, q.Colors = k, colors
		s, _ := buildHistory(t, q)
		if s.Keyhole == nil || !(s.Levels.Rest > 1.6) || !(s.ClimbReport.Low > s.Levels.Rest) {
			t.Errorf("%s: seat %v over a floor of %g", form, s.Keyhole != nil, s.Levels.Rest)
		}
		validated(t, s)
		parts, _, _ := readColored(t, s.Project)
		partsStack(t, s, parts)
	}
	q := with(historyRequest(flowerLoop(5, 0.3), HistoryRidges), func(o *History) { o.Riser, o.Chamfer = RiserFoot, 2 })
	q.Colors = colors
	s, _ := buildHistory(t, q)
	if s.ClimbReport.Riser == nil || !(s.ClimbReport.Riser.Length > 0) {
		t.Errorf("the ridges' steps took no profile: %+v", s.ClimbReport.Riser)
	}
	validated(t, s)
}

// Where a cell's corners alternate, its middle decides whether the terrace runs
// through it: by the last outline that holds it, as at the corners.
func TestAFilledHistorysCellsFollowTheLastOutline(t *testing.T) {
	for _, order := range []string{OrderUp, OrderDown} {
		q := with(historyRequest(flowerLoop(5, 0.3), HistoryFilled), func(o *History) { o.Start, o.Order = HistoryFromInside, order })
		past, err := newHistory(&q, 1.6, 58, 2.4, nil)
		if err != nil {
			t.Fatal(err)
		}
		g, tier, err := past.grid(Plan{Clip: 58, Frame: 2, Outer: 60, Plaque: 60}, 0.5, 3, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		// Off the nodes, every tier holds what its nearest node does, unless an
		// outline runs between them.
		held := map[int16]int{}
		for k := range g.F {
			x := g.At(k%g.NX, k/g.NX)
			if cmplx.Abs(x) > 57 {
				continue
			}
			same := true
			for _, d := range []int{1, -1, g.NX, -g.NX} {
				same = same && (g.F[k] < 0) == (g.F[k+d] < 0) && tier[k] == tier[k+d]
			}
			if !same {
				continue
			}
			for l := range int16(6) {
				if want := g.F[k] < 0 && tier[k] >= l; g.terrace.inside(x+complex(0.1, 0.1), l) != want {
					t.Fatalf("%s: tier %d at %v: want %v", order, l, x, want)
				} else if want {
					held[l]++
				}
			}
		}
		if len(held) != 6 {
			t.Errorf("%s: tiers seen %v", order, held)
		}
	}
}

// The widest plaques, and as many outlines as one takes, are built and checked to
// the end rather than stopped at a flat relief's ceilings.
func TestWideHistoriesAreCheckedToTheEnd(t *testing.T) {
	for name, change := range map[string]func(*History){
		"filled":    func(o *History) { o.Form, o.Start = HistoryFilled, HistoryFromInward },
		"64 ridges": func(o *History) { o.Count, o.High = maxHistory, 40 },
	} {
		t.Run(name, func(t *testing.T) {
			q := with(historyRequest(flowerLoop(5, 0.3), HistoryRidges), change)
			q.Diameter, q.Grid = 300, 0
			q.Design.Simplify = q.History.Form == HistoryRidges
			s, err := BuildPlanarSolid(q, PlanarLimits(q))
			if err != nil {
				t.Fatal(err)
			}
			if c := planarCheck(t, s, "intersections"); c.Status != StatusPass {
				t.Errorf("%+v", c)
			}
		})
	}
}
