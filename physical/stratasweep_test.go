package physical

import (
	"fmt"
	"os"
	"strings"
	"testing"

	"tangentgarden/engine/shorten"
)

// STRATA_SWEEP=1 prints which counts and spacings of 2 mm ridges stay legible.
func TestStrataSweep(t *testing.T) {
	if os.Getenv("STRATA_SWEEP") == "" {
		t.Skip("set STRATA_SWEEP=1")
	}
	for _, src := range []struct {
		name string
		q    shorten.FrameRequest
	}{{"flower", bloomSource(5, 0.3)}, {"trefoil", bloomSource(3, 0.5)}, {"leaf", outlineSource(strataLeaf)}, {"cleft", outlineSource(strataCleft)}} {
		for _, n := range []int{4, 5, 6, 8, 10, 12} {
			for _, spacing := range []string{"radius", "time", "early"} {
				t.Run(fmt.Sprintf("%s/%d/%s", src.name, n, spacing), func(t *testing.T) {
					t.Parallel()
					var ts []float64
					switch spacing {
					case "radius":
						ts = between(0, 0.96, n)
					case "early":
						ts = early(0.9975, n)
					default:
						for i := range n {
							ts = append(ts, 0.96*float64(i)/float64(n-1))
						}
					}
					q := strataRequest(src.q, StrataRidges, 2, ts)
					q.Design.Simplify = true
					var w strings.Builder
					defer func() { fmt.Println(w.String()) }()
					fmt.Fprintf(&w, "%-8s %2d %-6s", src.name, n, spacing)
					s, err := BuildStrata(q, DefaultLimits)
					if err != nil {
						fmt.Fprint(&w, " refused: ", err)
						return
					}
					least, crossings := 1.0, 0
					for k, v := range s.Strata.Strata {
						least = min(least, v.Shown)
						if k > 0 && s.Strata.Steps[k-1].Relation == shorten.NestCross {
							crossings++
						}
					}
					fmt.Fprintf(&w, " validated %-5v least shown %3.0f%%, crossing pairs %d, filled %.0f mm² removed %.0f mm²; fails:", s.Validated, 100*least, crossings, s.Simplified.FilledArea, s.Simplified.RemovedArea)
					for _, c := range s.Checks {
						if c.Required && c.Status != StatusPass {
							fmt.Fprintf(&w, " [%s: %.90s]", c.ID, c.Detail)
						}
					}
				})
			}
		}
	}
}
