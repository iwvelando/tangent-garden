package physical

import (
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

// TestZoetropePrintReport prints the zoetrope's print table with
// ZOETROPE_PRINT_REPORT=1 and, with ZOETROPE_OUT=<dir>, writes the packages
// scripts/zoetrope-slices.mjs slices and the views traced through them.
func TestZoetropePrintReport(t *testing.T) {
	if os.Getenv("ZOETROPE_PRINT_REPORT") == "" {
		t.Skip("ZOETROPE_PRINT_REPORT=1 prints the zoetrope's print table")
	}
	out := os.Getenv("ZOETROPE_OUT")
	for _, c := range []struct {
		name   string
		change func(*ZoetropeSolidRequest)
	}{
		{"eight-16", func(*ZoetropeSolidRequest) {}},
		{"eight-24", func(q *ZoetropeSolidRequest) {
			d := &q.Source.Drum
			d.Count, d.Radius, d.TileHeight, d.Distance, d.Height = 24, 118, 44, 450, 135
			d.Body, d.Margin = 6, 1.5
		}},
		{"lagrange-16", func(q *ZoetropeSolidRequest) {
			d := q.Source.Drum
			q.Source = zoetropeSource(t, "lagrange-equal")
			q.Source.Drum = d
		}},
	} {
		q := zoetropeRequest(t)
		c.change(&q)
		s := buildZoetrope(t, q)
		fmt.Printf("%-12s valid %v, %.0f ms, %d triangles, %d pair tests, %d bytes\n  tile %+v\n  drum %+v\n  axle %+v\n  stand %+v, look %d × %d\n", c.name, s.Validated, s.Stats.Milliseconds, s.Stats.Triangles, s.Stats.PairTests, s.Stats.PackageBytes, s.Tile, s.Drum, s.Axle, s.Stand, s.Look.Width, s.Look.Height)
		for _, f := range s.Files {
			fmt.Printf("  %s: %.1f mm, %d triangles, %d bytes\n", f.ID, f.Size, f.Triangles, f.Bytes)
		}
		for _, c := range s.Checks {
			fmt.Printf("  %s %s: %s\n", c.Status, c.ID, c.Detail)
		}
		if out == "" {
			continue
		}
		for k, f := range s.Files {
			if err := os.WriteFile(filepath.Join(out, c.name+"-"+f.ID+".3mf"), s.Packages[k], 0o644); err != nil {
				t.Fatal(err)
			}
		}
		inks := []color.Gray{{128}, {20}, {60}, {235}, {20}}
		im := image.NewGray(image.Rect(0, 0, s.Look.Width, s.Look.Height))
		for i, p := range s.Look.Pixels {
			im.Pix[i] = inks[p].Y
		}
		w, err := os.Create(filepath.Join(out, c.name+"-look.png"))
		if err != nil {
			t.Fatal(err)
		}
		if err := png.Encode(w, im); err != nil {
			t.Fatal(err)
		}
		w.Close()
	}
}
