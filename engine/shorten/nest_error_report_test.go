package shorten

import (
	"fmt"
	"math"
	"os"
	"strings"
	"testing"
	"time"
)

// convexTerms is a convex seed's loop as Fourier terms: X = h n + h' T with
// h = R(1 + ε cos mθ) is a finite series in the normal angle.
func convexTerms(s Seed) Loop {
	m := float64(s.Mode)
	return Loop{Terms: terms(map[int]complex128{1: complex(s.Radius, 0),
		1 + s.Mode: complex(s.Radius*s.Epsilon/2*(1-m), 0), 1 - s.Mode: complex(s.Radius*s.Epsilon/2*(1+m), 0)})}
}

// apart is the Hausdorff distance between two closed polygons, each sampled
// at its vertices and three points of every edge.
func apart(a, b Contour) float64 {
	dense := func(c Contour) (x, y []float64) {
		n := len(c.X)
		for i := range n {
			j := (i + 1) % n
			for k := range 4 {
				w := float64(k) / 4
				x = append(x, c.X[i]+w*(c.X[j]-c.X[i]))
				y = append(y, c.Y[i]+w*(c.Y[j]-c.Y[i]))
			}
		}
		return
	}
	far := func(p, q Contour) float64 {
		t := newEdgeTree(q.X, q.Y)
		x, y := dense(p)
		worst := 0.0
		for i := range x {
			d, _ := t.nearest(x[i], y[i], x[i], y[i], math.Inf(1))
			worst = max(worst, d)
		}
		return worst
	}
	return max(far(a, b), far(b, a))
}

// NEST_ERROR=1 prints how far the returned outlines lie from finer ones, in
// the seed's equal-area radius, and what cheaper estimates would have said.
func TestNestErrorReport(t *testing.T) {
	if os.Getenv("NEST_ERROR") == "" {
		t.Skip("set NEST_ERROR=1")
	}
	wideLimits(t)
	fr := []float64{0, 0.01, 0.05, 0.1, 0.2, 0.35, 0.5, 0.7, 0.85, 0.95, 0.99}
	show := func(w *strings.Builder, name string, v []float64) {
		fmt.Fprintf(w, "%-44s", name)
		for _, x := range v {
			fmt.Fprintf(w, " %8.1e", x)
		}
		fmt.Fprintln(w)
	}
	head := fmt.Sprintf("%-44s", "distance / R0 at t/T =")
	for _, f := range fr {
		head += fmt.Sprintf(" %8.2f", f)
	}
	fmt.Println(head)
	at := func(e Evolution, T float64) []Contour {
		r, _ := e.Frames(nil)
		var out []Contour
		for _, f := range fr {
			if f*T > r.End {
				break
			}
			out = append(out, sampleAll(t, e, []float64{f * T})...)
		}
		return out
	}
	compare := func(a, b []Contour, R, by float64) []float64 {
		var out []float64
		for i := range min(len(a), len(b)) {
			out = append(out, apart(a[i], b[i])/R/by)
		}
		return out
	}
	areas := func(a []Contour, A0, R float64) []float64 {
		var out []float64
		for _, c := range a {
			out = append(out, math.Abs(c.Area-(A0-2*math.Pi*c.T))/c.Length/R)
		}
		return out
	}
	must := func(e Evolution, err error) Evolution {
		if err != nil {
			t.Fatal(err)
		}
		return e
	}
	for _, c := range shippedStudies(t) {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			var w strings.Builder
			defer func() { fmt.Print(w.String()) }()
			start := time.Now()
			e := must(c.q.Evolve())
			r, _ := e.Frames(nil)
			solve := time.Since(start)
			T, R := r.Extinction, math.Sqrt(r.Area0/math.Pi)
			got := at(e, T)
			fmt.Fprintf(&w, "-- %s: End %.5fT, solved in %v\n", c.name, r.End/T, solve.Round(time.Millisecond))
			if c.q.Loop != nil && len(c.q.Loop.Loop.Points) > 0 {
				q := *c.q.Loop
				coarse, fine, dense := q, q, q
				coarse.Tau, fine.Tau = 0.005, 0.0025/16
				f := at(must(SolveLoop(fine)), T)
				show(&w, "polygon against tau/16", compare(got, f, R, 1))
				dense.Nodes = 2048
				if d, err := SolveLoop(dense); err != nil {
					fmt.Fprintln(&w, "   2048 nodes refused:", err)
				} else {
					show(&w, "polygon against 2048 nodes, same tau", compare(got, at(d, T), R, 1))
				}
				show(&w, "estimate: against 2 tau", compare(got, at(must(SolveLoop(coarse)), T), R, 1))
				show(&w, "estimate: area deficit / length", areas(got, r.Area0, R))
				return
			}
			seed := c.seedLoop
			if c.q.Convex != nil {
				seed = convexTerms(c.q.Convex.Seed)
			}
			ref := at(must(SolveLoop(LoopRequest{Loop: seed, Solver: "arc", Nodes: 4096, Tau: 0.005, Horizon: 0.999})), T)
			show(&w, "against arclength, 4096 nodes", compare(got, ref, R, 1))
			var half Evolution
			switch {
			case c.q.Bloom != nil:
				q := *c.q.Bloom
				q.Nodes, q.Tau = 256, 0.005
				if h, err := SolveBloom(q); err == nil {
					half = h
				} else {
					fmt.Fprintln(&w, "   half resolution refused:", err)
				}
			case c.q.Convex != nil:
				q := *c.q.Convex
				q.Nodes, q.Tau = 128, 0.01
				half = must(Solve(q))
			}
			if half != nil {
				show(&w, "estimate: against N/2, 2 tau, over 3", compare(got, at(half, T), R, 3))
			}
			show(&w, "estimate: area deficit / length", areas(got, r.Area0, R))
			if c.q.Loop != nil {
				b := at(must(SolveLoop(LoopRequest{Loop: seed, Solver: "bgn", Horizon: 0.999})), T)
				show(&w, "polygon solver on the same loop", compare(b, ref, R, 1))
				c2 := at(must(SolveLoop(LoopRequest{Loop: seed, Solver: "bgn", Tau: 0.005, Horizon: 0.999})), T)
				show(&w, "  its estimate: against 2 tau", compare(b, c2, R, 1))
			}
		})
	}
	t.Run("circle", func(t *testing.T) {
		t.Parallel()
		var w strings.Builder
		defer func() { fmt.Print(w.String()) }()
		fmt.Fprintln(&w, "\ncircle, closed form R² = R0² − 2t, and End/T")
		circle := Loop{Terms: circleTerms(1, 0)}
		run := func(name string, e Evolution, err error) {
			e = must(e, err)
			r, _ := e.Frames(nil)
			var v, a []float64
			for _, c := range at(e, r.Extinction) {
				R := math.Sqrt(1 - 2*c.T)
				far := 0.0
				for i := range c.X {
					far = max(far, math.Abs(math.Hypot(c.X[i], c.Y[i])-R))
				}
				v = append(v, far)
				a = append(a, math.Abs((r.Area0-c.Area)/(2*math.Pi)-c.T)/r.Extinction)
			}
			show(&w, fmt.Sprintf("%s radius error (End %.6fT)", name, r.End/r.Extinction), v)
			show(&w, "  area-law error, in T", a)
		}
		for _, n := range []int{64, 128, 256, 512} {
			for _, tau := range []float64{0.01, 0.005, 0.0025} {
				if n != 512 && tau != 0.0025 {
					continue
				}
				e, err := SolveBloom(BloomRequest{Seed: Bloom{Radius: 1}, Nodes: n, Tau: tau, Horizon: 0.999})
				run(fmt.Sprintf("radial N=%d tau=%g", n, tau), e, err)
			}
		}
		e1, err := Solve(Request{Seed: Seed{Radius: 1}, Nodes: 256, Tau: 0.005, Horizon: 0.999})
		run("support N=256", e1, err)
		e2, err := SolveLoop(LoopRequest{Loop: circle, Horizon: 0.999})
		run("arclength auto", e2, err)
		for _, tau := range []float64{0.005, 0.0025, 0.00125} {
			e3, err := SolveLoop(LoopRequest{Loop: circle, Solver: "bgn", Tau: tau, Horizon: 0.999})
			run(fmt.Sprintf("polygon tau=%g", tau), e3, err)
		}
		fmt.Fprintln(&w, "\nEnd/T of the 5-petal flower by resolution (the film's end is not a physical constant)")
		for _, n := range []int{128, 256, 512, 1024} {
			for _, tau := range []float64{0.01, 0.0025, 0.000625} {
				f, err := SolveBloom(BloomRequest{Seed: Bloom{Radius: 1, Petals: 5, Depth: 0.3}, Nodes: n, Tau: tau, Horizon: 0.999})
				if err != nil {
					fmt.Fprintf(&w, "N=%d tau=%g refused: %v\n", n, tau, err)
					continue
				}
				fmt.Fprintf(&w, "N=%d tau=%g End=%.6fT stop=%s\n", n, tau, f.End/f.Extinction, f.Stop)
			}
		}
	})
}
