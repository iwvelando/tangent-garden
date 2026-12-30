package engine

import (
	"math"
	"testing"
)

// A tracing holds every chord to a distance in each plane's own units, inside the
// disk each plane shows, however wide the image runs outside it (#784).
func TestLoomTraceHoldsBothPlanes(t *testing.T) {
	q := loomExample("concentric")
	q.Map, q.Degree = "power", 3
	q.Source.Count, q.Source.Radius = 5, 2
	how := LoomTracing{Source: LoomPlane{Tolerance: 1e-3, Radius: 2.1}, Image: LoomPlane{Tolerance: 4e-3, Radius: 3}}
	r, err := TraceLoom(q, how)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := ComputeLoom(q)
	if err != nil {
		t.Fatal(err)
	}
	worst := [2]float64{}
	for id, m := range r.Members {
		if len(m.Intervals) > 0 {
			t.Errorf("member %d has gaps: %v", id, m.Intervals)
		}
		radius := 2 * float64(id+1) / 5
		for k := 1; k < len(m.At); k++ {
			for _, u := range []float64{.2, .5, .8} {
				s, c := math.Sincos(m.At[k-1] + u*(m.At[k]-m.At[k-1]))
				z := Vec{radius * c, radius * s}
				w := complex(z.X, z.Y)
				w = w * w * w
				at := Vec{real(w), imag(w)}
				worst[0] = math.Max(worst[0], plane.Distance(z, *m.Source[k-1], *m.Source[k]))
				if at.Norm() < 3 {
					worst[1] = math.Max(worst[1], plane.Distance(at, *m.Image[k-1], *m.Image[k]))
				}
			}
		}
	}
	if worst[0] > 1.05e-3 || worst[1] > 4.2e-3 {
		t.Errorf("chords lie %.2g and %.2g off", worst[0], worst[1])
	}
	// The outer circles' images lie outside the disk, and cost little.
	if n, all := len(r.Members[4].At), len(plain.Members[4].At); n > all {
		t.Errorf("a circle whose image lies outside takes %d points, %d on screen", n, all)
	}
}

// Along a chord the source parameter runs evenly, where that is asked for: a line
// near a pole runs far in little of it.
func TestLoomTraceKeepsTheParameterEven(t *testing.T) {
	q := loomExample("grid")
	q.Map, q.MapParameter, q.ExclusionRadius = "joukowski", 1, .05
	q.Source.XCount, q.Source.YCount, q.Source.XMin, q.Source.XMax, q.Source.YMin, q.Source.YMax = 1, 1, -2, 2, -2, 2
	how := LoomTracing{Source: LoomPlane{Tolerance: 1e-3}, Image: LoomPlane{Tolerance: 1e-3}, Steady: 1e-3}
	r, err := TraceLoom(q, how)
	if err != nil {
		t.Fatal(err)
	}
	// The horizontal line runs through the pole: x + 1/x on both sides of the hole.
	m := r.Members[1]
	if len(m.Intervals) != 1 || m.Intervals[0].Reason != "excluded" || math.Abs(m.Intervals[0].From+.05) > 1e-6 || math.Abs(m.Intervals[0].To-.05) > 1e-6 {
		t.Fatalf("gaps %v", m.Intervals)
	}
	worst := 0.0
	for k := 1; k < len(m.At); k++ {
		a, b := m.Image[k-1], m.Image[k]
		if a == nil || b == nil {
			continue
		}
		for _, u := range []float64{.25, .5, .75} {
			x := m.At[k-1] + u*(m.At[k]-m.At[k-1])
			f := (x + 1/x - a.X) / (b.X - a.X)
			worst = math.Max(worst, math.Abs(f-u)*(m.At[k]-m.At[k-1])/4)
		}
	}
	if worst > 1e-3 {
		t.Errorf("the parameter strays by %.2g of the line", worst)
	}
}

func TestLoomFollow(t *testing.T) {
	q := loomExample("concentric")
	f, err := FollowLoom(q)
	if err != nil {
		t.Fatal(err)
	}
	q.Selected, q.Parameter = 2, 1.25
	want, err := LoomPoint(q)
	if err != nil {
		t.Fatal(err)
	}
	got := f.At(2, 1.25)
	if *got.Source != *want.Source || *got.Image != *want.Image || got.Member != 2 {
		t.Errorf("follows to %v, the loom to %v", got, want)
	}
	if name, lo, hi := f.Member(2); name != "Circle 3" || lo != 0 || hi != 2*math.Pi {
		t.Errorf("%s from %v to %v", name, lo, hi)
	}
}

func TestLoomTraceRefusals(t *testing.T) {
	q := loomExample("concentric")
	for _, how := range []LoomTracing{{}, {Source: LoomPlane{Tolerance: 1}, Image: LoomPlane{Tolerance: math.NaN()}}} {
		if _, err := TraceLoom(q, how); err == nil {
			t.Errorf("%v is accepted", how)
		}
	}
}
