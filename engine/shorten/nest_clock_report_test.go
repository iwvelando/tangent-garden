package shorten

import (
	"fmt"
	"math"
	"os"
	"strings"
	"testing"
)

// NEST_CLOCK=1 prints the polygon solver's error when an outline is chosen by
// the film's own time, and when it is chosen by the area it encloses, which
// falls at exactly 2π per unit of time.
func TestNestClockReport(t *testing.T) {
	if os.Getenv("NEST_CLOCK") == "" {
		t.Skip("set NEST_CLOCK=1")
	}
	wideLimits(t)
	for _, c := range []corpusCase{{"leaf outline", Loop{Points: exampleLeaf}}, {"cleft outline", Loop{Points: ginkgo}},
		{"horseshoe", Loop{Points: cShape(0.05, 0.3, 0.02)}}, {"stroke 600", Loop{Points: drawnOutline(600, 0.01, 0)}}, {"circle", Loop{Points: ellipseOutline(1, 1, 1024)}}} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			var w strings.Builder
			defer func() { fmt.Print(w.String()) }()
			f, err := SolveLoop(LoopRequest{Loop: c.loop, Horizon: 0.999})
			if err != nil {
				t.Fatal(err)
			}
			ref, err := SolveLoop(LoopRequest{Loop: c.loop, Tau: 0.0025 / 16, Horizon: 0.999})
			if err != nil {
				t.Fatal(err)
			}
			r, _ := f.Frames(nil)
			T, R := r.Extinction, math.Sqrt(r.Area0/math.Pi)
			byArea := func(x sampler, t float64) (Contour, bool) {
				lo, hi := 0.0, x.(*LoopFilm).End()
				want := r.Area0 - 2*math.Pi*t
				for range 40 {
					m := (lo + hi) / 2
					k, err := x.Sample(m)
					if err != nil {
						return Contour{}, false
					}
					if k.Area > want {
						lo = m
					} else {
						hi = m
					}
				}
				k, _ := x.Sample(hi)
				return k, math.Abs(k.Area-want) < 1e-6*r.Area0
			}
			fmt.Fprintf(&w, "%-14s", c.name)
			for _, s := range []float64{0.01, 0.1, 0.35, 0.7, 0.9, 0.96, 0.99} {
				a, _ := f.Sample(s * T)
				b, ok := byArea(f, s*T)
				k, _ := byArea(ref, s*T)
				p, _ := ref.Sample(s * T)
				fmt.Fprintf(&w, "  %.2f: %.1e → %.1e (ref clock %.1e) %v", s, apart(a, k)/R, apart(b, k)/R, apart(p, k)/R, ok)
			}
			fmt.Fprintln(&w)
		})
	}
}
