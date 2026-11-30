package physical

import (
	"fmt"
	"strings"
	"testing"

	"tangentgarden/engine/threebody"
)

// Orbital sculptures (#557): a three-body history's paths, sampled by
// engine/threebody and sent as a polyline source, print through the path
// solid unchanged. These check the solids that real histories make.

func historyCase(name string) threebody.Case {
	for _, c := range threebody.Corpus() {
		if c.Name == name {
			return c
		}
	}
	panic(name)
}

func spatialHistoryCase(name string) threebody.SpatialCase {
	for _, c := range threebody.SpatialCorpus() {
		if c.Name == name {
			return c
		}
	}
	panic(name)
}

// orbitSource is the bodies' paths as a polyline source, each body its own
// member with the path's declared error.
func orbitSource(p *threebody.HistoryPaths, omit ...string) PathSource {
	src := PathSource{Kind: "polyline", Omit: omit}
	for _, b := range p.Bodies {
		src.Polylines = append(src.Polylines, PathPolyline{ID: fmt.Sprintf("body/%d", b.Body+1), Label: fmt.Sprintf("Body %d", b.Body+1), Points: b.Points, Error: b.Error})
	}
	return src
}

// orbitSolid samples the paths to the tolerance the solid's path error
// gives, ε/(size − D) of the kept bodies' extent, and builds the solid.
func orbitSolid(t *testing.T, paths func(threebody.PathPlan) (*threebody.HistoryPaths, error), plan threebody.PathPlan, size, diameter float64, base bool, omit ...string) *PathSolid {
	t.Helper()
	q := pathRequest(PolicyAuto, size, diameter)
	q.Clearance = q.Profile.Gap
	plan.Tolerance = q.Tolerance / (size - diameter)
	for i := range 3 {
		if !strings.Contains(strings.Join(omit, " "), fmt.Sprintf("body/%d", i+1)) {
			plan.Bodies = append(plan.Bodies, i)
		}
	}
	p, err := paths(plan)
	if err != nil {
		t.Fatal(err)
	}
	q.Sources = []PathSource{orbitSource(p, omit...)}
	if base {
		q.Base = &PathBase{Thickness: 3, Sink: diameter / 4, Margin: 4}
	}
	return build(t, q)
}

func planarPaths(c threebody.Case) func(threebody.PathPlan) (*threebody.HistoryPaths, error) {
	return threebody.Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}.Paths
}

func spatialPaths(c threebody.SpatialCase) func(threebody.PathPlan) (*threebody.HistoryPaths, error) {
	return threebody.SpatialRequest{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}.Paths
}

// The figure-eight raised along time over one period is a braid of three
// open strands standing on a base: validated, each strand its own member
// within the path error, every strand reaching the base, the strands'
// tops capped and nothing joined.
func TestFigureEightBraidValidates(t *testing.T) {
	c := historyCase("figure-eight")
	s := orbitSolid(t, planarPaths(c), threebody.PathPlan{Start: 0, End: c.Period, Lift: 0.4}, 120, 4, true)
	if !s.Validated {
		t.Fatalf("not validated: %v", failing(s))
	}
	if len(s.Members) != 3 {
		t.Fatalf("%d members", len(s.Members))
	}
	for i, m := range s.Members {
		if m.ID != fmt.Sprintf("body/%d", i+1) || m.Closed || !m.Base || m.Error > s.Settings.Tolerance {
			t.Fatalf("member %+v", m)
		}
	}
	if len(s.Settings.Joints) != 0 {
		t.Fatal("joints declared")
	}
}

// A profile whose tube is too thick for the braid's spacing makes formerly
// separate strands collide: the clearance between curves fails and is
// marked, and the strands are not moved apart. The same history at the
// workshop's tube validates.
func TestThickStrandsCollideAndAreReported(t *testing.T) {
	c := historyCase("figure-eight")
	plan := threebody.PathPlan{Start: 0, End: c.Period, Lift: 0.4}
	if s := orbitSolid(t, planarPaths(c), plan, 120, 4, false); !s.Validated {
		t.Fatalf("the 4 mm braid is not validated: %v", failing(s))
	}
	s := orbitSolid(t, planarPaths(c), plan, 120, 16, false)
	if s.Validated || check(s, "clearance").Status != "fail" {
		t.Fatalf("16 mm strands: %v", failing(s))
	}
	marked := false
	for _, m := range s.Markers {
		marked = marked || m.Kind == "clearance"
	}
	if !marked {
		t.Fatalf("no clearance marker among %v", s.Markers)
	}
}

// A time axis far steeper than the dance is wide shrinks the plane figure
// below the tube: admitted, and reported by the clearance checks.
func TestSteepTimeAxisCrowdsTheStrands(t *testing.T) {
	c := historyCase("figure-eight")
	s := orbitSolid(t, planarPaths(c), threebody.PathPlan{Start: 0, End: c.Period, Lift: 100}, 120, 4, false)
	if s.Validated || check(s, "clearance").Status != "fail" {
		t.Fatalf("a steep axis: %v", failing(s))
	}
}

// The planar figure-eight placed in space is a choreography: the three
// bodies trace one curve, which crosses itself. Printed as it is, every
// pair of bodies overlaps and each strand meets itself; printed alone, a
// body still crosses itself. Nothing separates them.
func TestChoreographyTracesOverlap(t *testing.T) {
	c := spatialHistoryCase("figure-eight-in-plane")
	period := historyCase("figure-eight").Period
	plan := threebody.PathPlan{Start: 0, End: period}
	s := orbitSolid(t, spatialPaths(c), plan, 120, 4, false)
	if s.Validated || check(s, "clearance").Status != "fail" || check(s, "self").Status != "fail" {
		t.Fatalf("the choreography: %v", failing(s))
	}
	one := orbitSolid(t, spatialPaths(c), plan, 120, 4, false, "body/2", "body/3")
	if one.Validated || check(one, "self").Status != "fail" || len(one.Members) != 1 {
		t.Fatalf("one body of the choreography: %v", failing(one))
	}
}

// A spatial history prints its actual paths: the inclined triple over its
// first seven time units validates as three separate open pieces, each
// within the path error of its sampled history.
func TestInclinedTriplePrintsItsPaths(t *testing.T) {
	c := spatialHistoryCase("inclined-triple")
	s := orbitSolid(t, spatialPaths(c), threebody.PathPlan{Start: 0, End: 7}, 150, 2, false)
	if !s.Validated {
		t.Fatalf("not validated: %v", failing(s))
	}
	if len(s.Components) != 3 {
		t.Fatalf("%d pieces", len(s.Components))
	}
	for _, m := range s.Members {
		if m.Closed || m.Error > s.Settings.Tolerance {
			t.Fatalf("member %+v", m)
		}
	}
	// Leaving two bodies out samples the third to its own extent, still
	// within the path error.
	one := orbitSolid(t, spatialPaths(c), threebody.PathPlan{Start: 0, End: 20}, 150, 2, false, "body/1", "body/2")
	if check(one, "path").Status != "pass" || len(one.Members) != 1 {
		t.Fatalf("body 3 alone: %v", failing(one))
	}
}
