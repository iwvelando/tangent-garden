package physical

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// STRATA_COLORS=1 STRATA_OUT=<dir> saves #782's forms with filaments assigned,
// for scripts/climb-slices.mjs: three bands over a floor of its own, or a
// filament for each outline. A probe made after the research was reviewed.
func TestStrataColors(t *testing.T) {
	if os.Getenv("STRATA_COLORS") == "" {
		t.Skip("set STRATA_COLORS=1")
	}
	flower, leaf := bloomSource(5, 0.3), outlineSource(strataLeaf)
	inner := append([]float64{0}, between(0.56, 0.96, 5)...)
	bands := func() *StepColors {
		return &StepColors{Bands: []ColorBand{{1, 2}, {3, 3}, {5, 4}}, Floor: 1}
	}
	for _, c := range []struct {
		name string
		q    StrataRequest
		down bool
		each bool
	}{
		{"flower-ridges", strataRequest(flower, StrataRidges, 2, between(0, 0.96, 6)), false, false},
		{"flower-ridges-each", strataRequest(flower, StrataRidges, 2, between(0, 0.96, 6)), false, true},
		{"flower-filled", strataRequest(flower, StrataFilled, 2, inner), false, false},
		{"flower-bowl", strataRequest(flower, StrataFilled, 2, inner), true, false},
		{"leaf-ridges", strataRequest(leaf, StrataRidges, 2, between(0, 0.96, 6)), false, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			c.q.Colors = bands()
			if c.each {
				c.q.Colors = &StepColors{Filaments: 6, Base: true}
			}
			c.q.Design.Simplify = c.q.Form == StrataRidges
			if c.down {
				c.q.Order = OrderDown
			}
			s, err := BuildStrata(c.q, DefaultLimits)
			if err != nil {
				t.Fatal(c.name, err)
			}
			r := s.Colors
			fmt.Printf("%s: validated %v, project %d bytes, changes at %+v, layers holding two %d\n", c.name, s.Validated, len(s.Project), r.At, r.Within)
			if out := os.Getenv("STRATA_OUT"); out != "" {
				if err := os.WriteFile(filepath.Join(out, c.name+".3mf"), s.Project, 0o644); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}
