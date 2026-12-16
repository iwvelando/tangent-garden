package physical

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Every corpus case builds (or is refused) as it declares.
func TestSurfaceCorpusAsDeclared(t *testing.T) {
	nativeOnly(t)
	if testing.Short() {
		t.Skip("the corpus takes a while")
	}
	for _, c := range SurfaceCorpus() {
		s, err := BuildSurfaceSolid(c.Request, DefaultSurfaceLimits)
		if c.Refused {
			if err == nil {
				t.Errorf("%s: built, want a refusal", c.Name)
			}
			continue
		}
		if err != nil {
			if c.Validated {
				t.Errorf("%s: %v", c.Name, err)
			}
			continue
		}
		if s.Validated != c.Validated {
			var failed []string
			for _, ci := range s.Checks {
				if ci.Required && ci.Status != StatusPass {
					failed = append(failed, ci.ID+": "+ci.Detail)
				}
			}
			t.Errorf("%s: validated %v, want %v (%s)", c.Name, s.Validated, c.Validated, strings.Join(failed, "; "))
		}
	}
}

// TestSurfaceReport prints the #548 corpus and, with SURFACE_REPORT_DIR,
// writes each package there for independent readback. Run it with
// SURFACE_REPORT=1 go test ./physical -run SurfaceReport -v.
func TestSurfaceReport(t *testing.T) {
	if os.Getenv("SURFACE_REPORT") == "" {
		t.Skip("set SURFACE_REPORT=1 to print the surface corpus")
	}
	dir := os.Getenv("SURFACE_REPORT_DIR")
	fmt.Println("| Case | Validated | Pieces / voids | Grid or cells | Triangles | Accuracy | Wall | Gap | Volume vs formula | Dimensions | ms (build, check, rays) | Package |")
	fmt.Println("|---|---|---|---|---:|---:|---:|---:|---:|---|---:|---:|")
	for _, c := range SurfaceCorpus() {
		s, err := BuildSurfaceSolid(c.Request, DefaultSurfaceLimits)
		if err != nil {
			fmt.Printf("| %s | refused: %v | | | | | | | | | | |\n", c.Name, err)
			continue
		}
		item := func(id string) string {
			for _, ci := range s.Checks {
				if ci.ID == id {
					mark := map[Status]string{StatusPass: "", StatusFail: " ✗", StatusWarn: " !", StatusUnresolved: " ?"}[ci.Status]
					if id == "volume" {
						return fmt.Sprintf("%+.3f%% (%s)%s", 100*(ci.Value/ci.Limit-1), s.Volume.Formula, mark)
					}
					if (id == "wall" || id == "gap") && ci.Status == StatusPass && ((id == "wall" && !s.Wall.Found) || (id == "gap" && !s.Gap.Found)) {
						return "> " + mm(ci.Value)
					}
					return mm(ci.Value) + mark
				}
			}
			return "–"
		}
		var failed []string
		for _, ci := range s.Checks {
			if ci.Required && ci.Status != StatusPass {
				failed = append(failed, ci.ID+map[Status]string{StatusFail: " ✗", StatusUnresolved: " ?"}[ci.Status])
			}
		}
		v := "yes"
		if !s.Validated {
			v = "no (" + strings.Join(failed, ", ") + ")"
		}
		grid := fmt.Sprintf("%d × %d", s.Source.Grid[0], s.Source.Grid[1])
		if s.Source.Kind == "implicit" {
			grid = fmt.Sprintf("%d cells", c.Request.Source.Implicit.Cells)
		}
		d := s.Dimensions
		fmt.Printf("| %s | %s | %d / %d | %s | %s | %s | %s | %s | %s | %s × %s × %s | %.0f, %.0f, %.0f | %s KiB |\n", c.Name, v, s.Mesh.Components-s.Voids, s.Voids, grid,
			grouped(float64(s.Stats.Triangles)), item("accuracy"), item("wall"), item("gap"), item("volume"), mm(d[0]), mm(d[1]), mm(d[2]),
			s.Stats.Phases.Source+s.Stats.Phases.Build, s.Stats.Phases.Validate, s.Stats.Phases.Measure, grouped(float64(s.Stats.PackageBytes/1024)))
		if dir != "" {
			if err := os.WriteFile(filepath.Join(dir, c.Name+".3mf"), s.Package, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}
