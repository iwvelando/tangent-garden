package physical

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"tangentgarden/engine/shorten"
)

// The evidence for loops' histories (#783), not part of the suite:
//
//	HISTORY_REPORT=1 HISTORY_OUT=<dir> go test ./physical -run TestHistoryReport -v
//
// It prints each form's cost, how closely it follows the flow and what fails,
// over loops, sizes and counts, or, with HISTORY_OUT, writes one package of each
// form with its filaments assigned for scripts/climb-slices.mjs.
func TestHistoryReport(t *testing.T) {
	if os.Getenv("HISTORY_REPORT") == "" {
		t.Skip("set HISTORY_REPORT=1")
	}
	out := os.Getenv("HISTORY_OUT")
	bands := &StepColors{Floor: 1, Frame: FrameLayer, Bands: []ColorBand{{1, 2}, {4, 3}, {6, 4}}}
	type form struct {
		name    string
		written bool
		change  func(o *History)
	}
	inside := func(o *History) { o.Form, o.Start = HistoryFilled, HistoryFromInside }
	forms := []form{
		{"ridges", true, func(*History) {}},
		{"ridges-time", true, func(o *History) { o.Heights = HistoryTime }},
		{"ridges-foot", true, func(o *History) { o.Riser, o.Chamfer = RiserFoot, 2 }},
		{"terraces", true, inside},
		{"bowl", true, func(o *History) { inside(o); o.Order = OrderDown }},
		{"inward", false, func(o *History) { o.Form, o.Start = HistoryFilled, HistoryFromInward }},
		{"inward-bowl", false, func(o *History) { o.Form, o.Start, o.Order = HistoryFilled, HistoryFromInward, OrderDown }},
		{"twelve", false, func(o *History) { o.Count = 12 }},
		{"twenty-four", false, func(o *History) { o.Count, o.High = 24, 20 }},
	}
	for _, loop := range []struct {
		name string
		loop *shorten.FrameRequest
	}{{"flower", flowerLoop(5, 0.3)}, {"trefoil", flowerLoop(3, 0.5)}, {"leaf", drawnLoop(drawnLeaf)}, {"cleft", drawnLoop(cleftLeaf)}, {"c", drawnLoop(thickC())}} {
		for _, f := range forms {
			for _, size := range []float64{120, 200, 300} {
				if out != "" && !(size == 120 && f.written && (loop.name == "flower" || loop.name == "leaf")) {
					continue
				}
				q := with(historyRequest(loop.loop, HistoryRidges), f.change)
				q.Diameter, q.Grid = size, 0
				q.Design.Simplify = q.History.Form == HistoryRidges
				if q.History.Count == 6 {
					q.Colors = bands
				}
				name := fmt.Sprintf("%s-%s-%g", loop.name, f.name, size)
				start := time.Now()
				s, err := BuildPlanarSolid(q, PlanarLimits(q))
				if err != nil {
					fmt.Printf("%-28s refused: %v\n", name, err)
					continue
				}
				failed := ""
				for _, c := range s.Checks {
					if c.Required && c.Status != StatusPass {
						failed += fmt.Sprintf(" %s (%.3g of %.3g)", c.ID, c.Value, c.Limit)
					}
				}
				fmt.Printf("%-28s %5.2f s, within %.3f mm, %6d triangles, validated %v%s\n", name, time.Since(start).Seconds(), s.Approximation.Bound, len(s.Solid.T)/3, s.Validated, failed)
				if out != "" {
					if err := os.WriteFile(filepath.Join(out, name+".3mf"), s.Project, 0o644); err != nil {
						t.Fatal(err)
					}
				}
			}
		}
	}
}
