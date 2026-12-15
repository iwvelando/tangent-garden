package physical

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// TestOloidReport prints the oloid's print table with OLOID_REPORT=1 and,
// with OLOID_OUT=<dir>, writes the packages scripts/oloid-slices.mjs slices.
func TestOloidReport(t *testing.T) {
	if os.Getenv("OLOID_REPORT") == "" {
		t.Skip("OLOID_REPORT=1 prints the oloid's print table")
	}
	out := os.Getenv("OLOID_OUT")
	for _, r := range []float64{15, 30, 50, 80} {
		for _, c := range []struct{ strategy, rest string }{{OloidHalves, ""}, {OloidWhole, OloidRestSeam}, {OloidWhole, OloidRestMiddle}} {
			q := oloidSolidRequest(c.strategy, r)
			name := fmt.Sprintf("oloid-r%.0f-halves", r)
			if c.strategy == OloidWhole {
				q.Rest = c.rest
				name = fmt.Sprintf("oloid-r%.0f-whole-%s", r, c.rest)
			}
			s := buildOloidSolid(t, q)
			fmt.Printf("%-24s valid %v tris %d gap %.4f size %.1f pkg %d strip %.2f mm %.0f mm² supported %.3f\n",
				name, s.Validated, s.Stats.Triangles, s.Surface.Gap, s.Dimensions, len(s.Package), s.Track.Strip, s.Track.StripArea, s.Track.Supported)
			if j := s.Joint; j != nil {
				fmt.Printf("%-24s pins %v × %v in %v deep, holes %.2f, wall %.2f, step %.3f, along C1 %.3f, cut %.0f mm², copies %d\n",
					"", j.Pin, j.Length, j.Depth, j.Holes, j.Wall, j.Step, j.Edge, j.CutArea, j.Copies)
			}
			if out != "" {
				if err := os.WriteFile(filepath.Join(out, name+".3mf"), s.Package, 0o644); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}
