package physical

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"tangentgarden/engine"
)

// FIELD_REPORT=1 FIELD_OUT=<dir> go test ./physical -run TestFieldReport
//
// It writes a field's levels in each form, with their filaments assigned, for
// scripts/climb-slices.mjs (#785).
func TestFieldReport(t *testing.T) {
	out := os.Getenv("FIELD_OUT")
	if os.Getenv("FIELD_REPORT") == "" || out == "" {
		t.Skip("set FIELD_REPORT=1 and FIELD_OUT")
	}
	pools := engine.Implicit{F: "x^4-4*x^2+y^4-4*y^2", Window: engine.Window{XMin: -2.7, XMax: 2.7, YMin: -2.7, YMax: 2.7}, Cells: 120}
	bands := &StepColors{Floor: 1, Frame: FrameLayer, Bands: []ColorBand{{1, 2}, {4, 3}, {7, 4}}}
	islands := fieldRequest(t, cassiniField, 1, HistoryFilled, saddleLevels...)
	islands.Field.High = 13.2
	for _, f := range []struct {
		name string
		q    PlanarSolidRequest
	}{
		{"islands", islands},
		{"hollows", fielded(islands, func(o *FieldLevels) { o.Order = OrderUp })},
		{"lines", fielded(islands, func(o *FieldLevels) { o.Form = HistoryRidges })},
		{"pole-lines", fieldRequest(t, "y/(x^2+y^2-a^2)", 1, HistoryRidges, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2)},
		{"four-pools", implicitRequest(t, pools, 0, HistoryFilled, -7, -5.5, -4, -2.5, -1, 0.5, 2)},
	} {
		q := f.q
		q.Grid, q.Colors = 0, bands
		q.Design.Simplify = q.Field.Form == HistoryRidges
		s, err := BuildPlanarSolid(q, PlanarLimits(q))
		if err != nil {
			t.Fatalf("%s: %v", f.name, err)
		}
		fmt.Printf("%-12s validated %v, %d triangles, changes before", f.name, s.Validated, len(s.Solid.T)/3)
		for _, c := range s.Colors.At {
			fmt.Printf(" %d", c.Layer)
		}
		fmt.Println()
		if err := os.WriteFile(filepath.Join(out, f.name+".3mf"), s.Package, 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(out, f.name+"-bands.3mf"), s.Project, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
