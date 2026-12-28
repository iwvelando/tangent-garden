package physical

import (
	"fmt"
	"os"
	"testing"
	"time"
)

// STRATA_LIMIT=1 prints what happens past each of the prototype's limits.
func TestStrataLimits(t *testing.T) {
	if os.Getenv("STRATA_LIMIT") == "" {
		t.Skip("set STRATA_LIMIT=1")
	}
	run := func(name string, q StrataRequest) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			start := time.Now()
			s, err := BuildStrata(q, DefaultLimits)
			if err != nil {
				fmt.Printf("%-26s refused: %v\n", name, err)
				return
			}
			// Each section against the area law, and how many strata stand.
			below, worst, lost := s.Levels.Rest, 0.0, 0
			whole := s.Strata.Strata[0].Area / (1 - q.Times[0])
			for k, v := range s.Strata.Strata {
				a := stratumArea(s.Solid, v.Top-0.05) / whole
				if e := a - (1 - q.Times[k]); q.Form == StrataFilled && k > 0 {
					if e < 0 {
						e = -e
					}
					worst = max(worst, e)
				}
				if stratumArea(s.Solid, (below+v.Top)/2) == 0 {
					lost++
				}
				below = v.Top
			}
			fmt.Printf("%-26s mesh valid %v, validated %v, worst area error %.3f%%, strata lost %d, %d triangles, %.1fs\n",
				name, s.Mesh.Valid(), s.Validated, 100*worst, lost, s.Stats.Triangles, time.Since(start).Seconds())
			for _, c := range s.Checks {
				if c.Required && c.Status != StatusPass {
					fmt.Printf("    %s: %s\n", c.ID, c.Detail)
				}
			}
		})
	}
	// Treads under the least, on a circle whose radius loses a set amount.
	for _, gap := range []float64{0.8, 0.4, 0.2, 0.1, 0.05} {
		var ts []float64
		for k := range 5 {
			r := 1 - float64(k)*gap/93.5
			ts = append(ts, 1-r*r)
		}
		q := strataRequest(circleSource(), StrataFilled, 2, ts)
		q.Overlap, q.Rim = true, RimOpen
		run(fmt.Sprintf("tread %.2f mm", gap), q)
	}
	for _, last := range []float64{0.96, 0.98, 0.99, 0.997} {
		q := strataRequest(bloomSource(5, 0.3), StrataFilled, 2, []float64{0.3, 0.8, last})
		q.Rim = RimOpen
		run(fmt.Sprintf("last at %.3f", last), q)
	}
	for _, n := range []int{24, 48, 64} {
		q := strataRequest(circleSource(), StrataFilled, 2, between(0, 0.96, n))
		q.High, q.Rim = 20, RimOpen
		run(fmt.Sprintf("%d filled", n), q)
	}
}
