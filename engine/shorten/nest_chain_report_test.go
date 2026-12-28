package shorten

import (
	"fmt"
	"math"
	"os"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// ginkgo is a drawn leaf with a cleft two thirds of its height deep: the
// cleft's end is concave, so it climbs outward as the leaf shrinks.
var ginkgo = []engine.Vec{
	{X: 0, Y: -0.42}, {X: 0.09, Y: -0.38}, {X: 0.13, Y: -0.28}, {X: 0.13, Y: 0.3}, {X: 0.16, Y: 0.85}, {X: 0.28, Y: 1.3}, {X: 0.65, Y: 1.5},
	{X: 1.15, Y: 1.3}, {X: 1.6, Y: 0.85}, {X: 1.85, Y: 0.3}, {X: 1.7, Y: -0.1}, {X: 1.2, Y: -0.25},
	{X: 0.75, Y: -0.55}, {X: 0.35, Y: -1}, {X: 0.1, Y: -1.55}, {X: -0.15, Y: -1.5}, {X: -0.45, Y: -0.95},
	{X: -0.8, Y: -0.5}, {X: -1.2, Y: -0.2}, {X: -1.65, Y: -0.1}, {X: -1.8, Y: 0.25}, {X: -1.6, Y: 0.8},
	{X: -1.2, Y: 1.25}, {X: -0.7, Y: 1.5}, {X: -0.3, Y: 1.35}, {X: -0.17, Y: 0.9}, {X: -0.13, Y: 0.3}, {X: -0.13, Y: -0.28}, {X: -0.09, Y: -0.38},
}

func fitTerms(t testing.TB, p []engine.Vec, count int) []engine.Term {
	t.Helper()
	fit, err := engine.FitFourier(p, true)
	if err != nil {
		t.Fatal(err)
	}
	r, err := fit.Select(count)
	if err != nil {
		t.Fatal(err)
	}
	return r.Terms
}

func bloomCase(name string, b Bloom) nestCase {
	b.Radius = 1
	return nestCase{name: name, q: FrameRequest{Bloom: &BloomRequest{Seed: b, Nodes: 512, Tau: 0.0025, Horizon: 0.999}}, seedLoop: Loop{Terms: flowerTerms(b)}}
}

func loopCase(name string, l Loop) nestCase {
	return nestCase{name: name, q: FrameRequest{Loop: &LoopRequest{Loop: l, Horizon: 0.999}}, seedLoop: l}
}

func hardStudies(t testing.TB) []nestCase {
	return []nestCase{
		loopCase("ginkgo outline", Loop{Points: ginkgo}),
		loopCase("ginkgo 16 terms", Loop{Terms: fitTerms(t, ginkgo, 16)}),
		bloomCase("12 petals 0.08", Bloom{Petals: 12, Depth: 0.08}),
		bloomCase("2 petals 0.8", Bloom{Petals: 2, Depth: 0.8}),
		bloomCase("5 petals 0.45", Bloom{Petals: 5, Depth: 0.45}),
		bloomCase("64 ruffles 0.004", Bloom{Ruffles: 64, Ruffle: 0.004}),
		loopCase("horseshoe 0.05", Loop{Points: cShape(0.05, 0.3, 0.02)}),
		loopCase("drawn stroke 600 px", Loop{Points: drawnOutline(600, 0.01, 0)}),
		loopCase("drawn stroke 1800 tremor", Loop{Points: drawnOutline(1800, 0, 0.004)}),
		loopCase("near cusp 0.45", Loop{Terms: nearCusp(0.45)}),
	}
}

// NEST_CHAIN=1 prints, for each study, the uncertainty rule against measured
// error, and how long after a time its outline first lies inside it.
func TestNestChainReport(t *testing.T) {
	if os.Getenv("NEST_CHAIN") == "" {
		t.Skip("set NEST_CHAIN=1")
	}
	wideLimits(t)
	for _, c := range append(shippedStudies(t), hardStudies(t)...) {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			var w strings.Builder
			defer func() { fmt.Print(w.String()) }()
			e, err := c.q.Evolve()
			if err != nil {
				fmt.Fprintf(&w, "== %s: refused: %v\n", c.name, err)
				return
			}
			r, _ := e.Frames(nil)
			T, R := r.Extinction, math.Sqrt(r.Area0/math.Pi)
			solver := "radial"
			if r.Admission != nil {
				solver = fmt.Sprintf("%s N=%d", r.Admission.Solver, r.Admission.Nodes)
			}
			fmt.Fprintf(&w, "== %s (%s): End %.4fT %s\n", c.name, solver, r.End/T, r.Stop)
			// Error against the reference, over the rule.
			var ref Evolution
			if len(c.seedLoop.Points) > 0 {
				ref, err = SolveLoop(LoopRequest{Loop: c.seedLoop, Tau: 0.0025 / 8, Nodes: 3400, Horizon: 0.999})
				if err != nil {
					ref, err = SolveLoop(LoopRequest{Loop: c.seedLoop, Tau: 0.0025 / 8, Nodes: 2600, Horizon: 0.999})
				}
				if err == nil {
					h, _ := ref.Frames(nil)
					fmt.Fprintf(&w, "   reference: polygon, %d nodes\n", h.Admission.Nodes)
				}
			} else {
				seed := c.seedLoop
				if c.q.Convex != nil {
					seed = convexTerms(c.q.Convex.Seed)
				}
				ref, err = SolveLoop(LoopRequest{Loop: seed, Solver: "arc", Nodes: 4096, Tau: 0.01, Horizon: 0.999})
			}
			if err != nil && c.q.Bloom != nil {
				// Past the arclength solver: the same scheme, four times finer.
				b := *c.q.Bloom
				b.Nodes, b.Tau = 2048, b.Tau/4
				fmt.Fprintln(&w, "   reference: the radial solver on 2,048 nodes")
				ref, err = SolveBloom(b)
			} else if err != nil {
				fmt.Fprintln(&w, "   reference: the polygon solver, steps 16 times finer")
				ref, err = SolveLoop(LoopRequest{Loop: c.seedLoop, Solver: "bgn", Tau: bgnTau / 8, Nodes: 3400, Horizon: 0.999})
			}
			if err != nil {
				fmt.Fprintf(&w, "   no reference: %v\n", err)
			} else {
				rr, _ := ref.Frames(nil)
				worst, line := 0.0, ""
				var shares []float64
				for _, f := range []float64{0, 0.002, 0.01, 0.05, 0.1, 0.2, 0.35, 0.5, 0.7, 0.85, 0.95, 0.99} {
					if f*T < min(r.End, rr.End) {
						shares = append(shares, f)
					}
				}
				fmt.Fprintf(&w, "   reference ends %.4fT\n", rr.End/T)
				tr, err := c.q.TraceTimes(shares)
				if err != nil {
					t.Fatal(err)
				}
				for i, f := range shares {
					k, err := timed(ref, rr, []float64{f * T})
					if err != nil {
						t.Fatal(err)
					}
					d := apart(tr.Outlines[i], k.Contours[0]) / R
					rule := tr.Errors[i] / R
					if d > 1e-12 {
						worst = max(worst, d/rule)
					}
					line += fmt.Sprintf(" %.2g:%.1e/%.1e", f, d, rule)
				}
				fmt.Fprintf(&w, "   error/rule%s\n   worst ratio %.2f\n", line, worst)
			}
			if os.Getenv("NEST_CHAIN") == "error" {
				return
			}
			// The film once at 400 even places, then the first of them inside each start.
			const m = 400
			ts := make([]float64, m)
			for i := range ts {
				ts[i] = spacedAt(float64(i)/m, r.End, "radius")
			}
			cs := sampleAll(t, e, ts)
			after := func(i int, need float64) int {
				for j := i + 1; j < m; j++ {
					if Nest(cs[i], cs[j], need).Relation == NestInside {
						return j
					}
				}
				return -1
			}
			line := ""
			for _, f := range []float64{0, 0.01, 0.02, 0.04, 0.06, 0.08, 0.1, 0.13, 0.16, 0.2, 0.25, 0.3} {
				i := 0
				for i+1 < m && ts[i] < f*T {
					i++
				}
				j := after(i, 0)
				if j < 0 {
					line += fmt.Sprintf(" %.2f→none", ts[i]/T)
					continue
				}
				line += fmt.Sprintf(" %.2f→%.2f", ts[i]/T, ts[j]/T)
			}
			fmt.Fprintf(&w, "   first later time inside:%s\n", line)
			// Is the set of later times inside a start an interval to the end?
			holes := 0
			for i := 0; i < m; i += 10 {
				j := after(i, 0)
				for k := j; j > 0 && k < m; k += 3 {
					if Nest(cs[i], cs[k], 0).Relation != NestInside {
						holes++
					}
				}
			}
			// Greedy from the seed at treads of 1% of R0, and how far from round each is.
			chain := ""
			for i, n := 0, 0; i >= 0 && n < 6; n++ {
				chain += fmt.Sprintf(" %.2f(%.0f%%)", ts[i]/T, 100*ripple(cs[i]))
				i = after(i, 0.01*R)
			}
			fmt.Fprintf(&w, "   times that leave again: %d; chain from the seed, with ripple:%s\n", holes, chain)
		})
	}
}
