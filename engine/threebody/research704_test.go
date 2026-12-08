package threebody

import (
	"math"
	"testing"
)

// A run taken in slices is the integration itself, bit for bit.
func TestResearch704RunInSlices(t *testing.T) {
	for _, c := range Corpus() {
		q := Request{Bodies: c.Bodies, Duration: 40, Samples: 2}
		want, err := q.Integrate()
		if err != nil {
			t.Fatal(err)
		}
		h := &History{}
		r := begin(h, newSystem(q.masses()), 0, q.initial(), q.Duration, DefaultSettings(), nil)
		for !r.advance(137) {
		}
		if h.Terminal != want.Terminal || h.Attempts != want.Attempts || h.End != want.End || len(h.ys) != len(want.ys) {
			t.Fatalf("%s: %+v after %d, want %+v after %d", c.Name, h.Terminal, h.Attempts, want.Terminal, want.Attempts)
		}
		for k := range h.ys {
			for j := range h.ys[k] {
				if h.ts[k] != want.ts[k] || h.ys[k][j] != want.ys[k][j] {
					t.Fatalf("%s: step %d differs", c.Name, k)
				}
			}
		}
	}
}

// The steps a long history keeps draw every body within the tolerance of
// the dense solution, and end where it ends.
func TestResearch704KeptStepsStayWithinTheTolerance(t *testing.T) {
	for _, name := range []string{"figure-eight", "hierarchical", "pythagorean", "broken-triangle", "head-on"} {
		for _, tol := range []float64{1e-4, 1e-6} {
			q := Request{Bodies: caseNamed(name).Bodies, Duration: 60, Samples: 2}
			l := NewLong(2, q.masses(), q.initial(), q.Duration, tol, 1_000_000)
			for !l.Advance(5000) {
			}
			h, _ := q.Integrate()
			if len(l.nodes)*3 > len(h.ts) {
				t.Fatalf("%s at %g: kept %d of %d steps", name, tol, len(l.nodes), len(h.ts))
			}
			last := l.nodes[len(l.nodes)-1]
			if last.t != h.End || l.Terminal() != h.Terminal {
				t.Fatalf("%s: ends %+v at %v, want %+v at %v", name, l.Terminal(), last.t, h.Terminal, h.End)
			}
			// Off the checked steps too: every step's middle, from the
			// dense solution.
			worst, k := 0.0, 0
			for j := 1; j < len(h.ts); j++ {
				at := (h.ts[j-1] + h.ts[j]) / 2
				for l.nodes[k+1].t < at {
					k++
				}
				y, _ := h.State(at)
				worst = math.Max(worst, cubicMiss(6, l.nodes[k], l.nodes[k+1], at, y))
			}
			if worst > 1.5*tol {
				t.Fatalf("%s: the cubics stray %.2e, tolerance %g", name, worst, tol)
			}
		}
	}
}

// A print's interval of a long history is the whole history's, and a twin's
// separation is the integration's.
func TestResearch704PathsAndPair(t *testing.T) {
	q := Request{Bodies: caseNamed("figure-eight").Bodies, Duration: 150, Samples: 2000}
	p, err := LongPaths(LongRequest{Request: &q}, q.Samples, PathPlan{Start: 120, End: 131, Lift: .4, Tolerance: 1e-3})
	if err != nil {
		t.Fatal(err)
	}
	set := DefaultSettings()
	h := integrate(newSystem(q.masses()), 0, q.initial(), q.Duration, set)
	for _, b := range p.Bodies {
		for k, at := range b.Times {
			y, _ := h.State(at)
			if d := math.Hypot(b.Points[k][0]-y[2*b.Body], b.Points[k][1]-y[2*b.Body+1]); d > 1e-12 {
				t.Fatalf("body %d at %v is %g off", b.Body, at, d)
			}
		}
	}
	w := Twin{Body: 0, Kind: "velocity", Axis: "x", Size: 1e-9, Conserve: true}
	r, err := LongRequest{Request: &q, Twin: &w}.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for !r.Advance(1000) {
	}
	out, err := r.Finish()
	if err != nil {
		t.Fatal(err)
	}
	c := out.(*LongPair).Comparison
	if c.Common < 500 || c.End != 150 || !(c.Largest > 1e-9 && c.Largest < 1e-6) {
		t.Fatalf("common %d to %v, largest %g", c.Common, c.End, c.Largest)
	}
	if _, err := (LongRequest{Request: &Request{Bodies: q.Bodies, Duration: 2e5}}).Begin(); err == nil {
		t.Fatal("a duration past the research limit was admitted")
	}
}
