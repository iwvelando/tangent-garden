package physical

import (
	"bytes"
	"fmt"
	"math"
	"os"
	"testing"
)

// TestSeparateReport prints, for the three studies #639 starts from, what
// printing separately makes: the checks, feet, route and pieces. With
// SEPARATE_FILES set to a directory it also writes each study's joined
// package, the joined print with each body a part of its own (for a
// slicer to give each its own filament), the file of every piece and each
// piece's own file, for slicing. SEPARATE_REPORT=1 runs it.
func TestSeparateReport(t *testing.T) {
	if os.Getenv("SEPARATE_REPORT") == "" {
		t.Skip("SEPARATE_REPORT=1 prints the separate-print report")
	}
	dir := os.Getenv("SEPARATE_FILES")
	for _, name := range []string{"lagrange-routh", "broken-triangle", "hierarchical"} {
		sep := defaultSeparate
		if name == "hierarchical" {
			sep.Together = [][]string{{"body/1", "body/2"}}
		}
		s := separateSolid(t, name, sep)
		sp := s.Separate
		fmt.Printf("\n%s: validated %v, %d pieces, every piece on the bed at once %v\n", name, s.Validated, len(sp.Pieces), sp.Together)
		for _, c := range s.Checks {
			fmt.Printf("  %s %s: %s\n", c.Status, c.ID, c.Detail)
		}
		for _, f := range sp.Feet {
			fmt.Printf("  foot of %s: radius %.2f, flat %.2f, facing %.0f°, footprint %.2f, bound %.2f\n", sp.Pieces[f.Piece].Name, f.Radius, f.Flat, f.Facing*180/math.Pi, f.Footprint, f.Bound)
		}
		for _, st := range sp.Assembly.Steps {
			fmt.Printf("  %s: axis (%.2f, %.2f), pitch %.2f, hand %+d, %.2f turns, lift %.2f, gap %.2f\n", sp.Pieces[st.Piece].Name, st.Screw.Axis[0], st.Screw.Axis[1], st.Screw.Pitch, st.Screw.Hand, st.Turns, st.Lift, st.Gap)
		}
		fmt.Printf("  pockets %.2f deep, floor %.2f, shoulder %.2f, web %.2f; disk radius %.2f (grown %.2f); %d distance tests\n", sp.Depth, sp.Floor, sp.Shoulder, sp.Web, sp.Radius, sp.Grown, sp.Assembly.Tests)
		if dir == "" {
			continue
		}
		joined := build(t, separateRequest(t, name, nil))
		write := func(file string, b []byte) {
			if err := os.WriteFile(dir+"/"+file, b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		write(name+"-joined.3mf", joined.Package)
		var parts []*Mesh
		for k := range len(joined.Components) {
			parts = append(parts, submesh(joined.Solid, joined.Parts, int32(k)))
		}
		var pkg bytes.Buffer
		env := joined.Settings.Profile.Envelope
		if err := Write3MFParts(&pkg, parts, PackageInfo{Title: name + ", joined, a part per body", Translate: [2]float64{env[0] / 2, env[1] / 2}}, Limits{Package: DefaultPathLimits.Package}); err != nil {
			t.Fatal(err)
		}
		write(name+"-joined-parts.3mf", pkg.Bytes())
		if len(s.Package) > 0 {
			write(name+"-pieces.3mf", s.Package)
		}
		for k, p := range s.PiecePackages {
			write(fmt.Sprintf("%s-piece-%d.3mf", name, k+1), p)
		}
	}
}
