package shorten

import (
	"fmt"
	"math"
	"os"
	"strings"
	"testing"
)

// NEST_LAW=1 prints how far each film's outlines, read at the film's own time
// and never corrected, stray from A = A₀ − 2πt, at several resolutions: the
// most over 24 even times, as a share of A₀, and what of it is there at t = 0.
func TestNestLawReport(t *testing.T) {
	if os.Getenv("NEST_LAW") == "" {
		t.Skip("set NEST_LAW=1")
	}
	wideLimits(t)
	for _, c := range append(shippedStudies(t), loopCase("thick C", Loop{Points: thickC()}), loopCase("cleft leaf", Loop{Points: ginkgo})) {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			var w strings.Builder
			defer func() { fmt.Print(w.String()) }()
			row := func(name string, q FrameRequest) {
				e, err := q.Evolve()
				if err != nil {
					fmt.Fprintf(&w, "%-14s %-24s refused: %v\n", c.name, name, err)
					return
				}
				r, _ := e.Frames(nil)
				worst, first := 0.0, 0.0
				for i, k := range sampleAll(t, e, studyTimes(r.End, 24, "time")) {
					d := math.Abs(k.Area-(r.Area0-2*math.Pi*k.T)) / r.Area0
					if i == 0 {
						first = d
					}
					worst = max(worst, d)
				}
				fmt.Fprintf(&w, "%-14s %-24s %.1e of A0 (%.1e at the start), End %.5f T\n", c.name, name, worst, first, r.End/r.Extinction)
			}
			switch {
			case c.q.Bloom != nil:
				for _, v := range [][2]float64{{1, 1}, {1, 2}, {1, 0.5}, {2, 1}} {
					b := *c.q.Bloom
					b.Nodes, b.Tau = int(float64(b.Nodes)*v[0]), b.Tau*v[1]
					row(fmt.Sprintf("radial N=%d tau=%g", b.Nodes, b.Tau), FrameRequest{Bloom: &b})
				}
			case c.q.Convex != nil:
				for _, v := range [][2]float64{{1, 1}, {1, 2}, {1, 0.5}, {2, 1}} {
					b := *c.q.Convex
					b.Nodes, b.Tau = int(float64(b.Nodes)*v[0]), b.Tau*v[1]
					row(fmt.Sprintf("support N=%d tau=%g", b.Nodes, b.Tau), FrameRequest{Convex: &b})
				}
			case len(c.q.Loop.Loop.Terms) > 0:
				row("arclength", c.q)
			default:
				for _, tau := range []float64{2 * bgnTau, bgnTau, bgnTau / 2} {
					l := *c.q.Loop
					l.Tau = tau
					row(fmt.Sprintf("polygon tau=%g", tau), FrameRequest{Loop: &l})
				}
			}
		})
	}
}
