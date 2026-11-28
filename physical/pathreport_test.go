package physical

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestPathReport prints the #546 corpus under both constructions and, with
// PATH_REPORT_DIR, writes each package there for independent readback. Run
// it with PATH_REPORT=1 go test ./physical -run PathReport -v.
func TestPathReport(t *testing.T) {
	if os.Getenv("PATH_REPORT") == "" {
		t.Skip("set PATH_REPORT=1 to print the path corpus")
	}
	dir := os.Getenv("PATH_REPORT_DIR")
	fmt.Println("| Case | Policy | Validated | Members | Pieces | Triangles | Step or sides | Path error | Least bend | Self | Clearance | Gap | Volume vs formula | ms (build, validate) | Package |")
	fmt.Println("|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
	for _, c := range PathCorpus() {
		for _, policy := range []string{PolicyUnion, PolicySweep} {
			q := c.Request
			q.Policy = policy
			s, err := BuildPathSolid(q, DefaultPathLimits)
			if err != nil {
				fmt.Printf("| %s | %s | refused: %v | | | | | | | | | | | | |\n", c.Name, policy, err)
				continue
			}
			item := func(id string) string {
				for _, ci := range s.Checks {
					if ci.ID == id {
						mark := map[Status]string{StatusPass: "", StatusFail: " ✗", StatusWarn: " !", StatusUnresolved: " ?"}[ci.Status]
						if id == "volume" {
							return fmt.Sprintf("%+.2f%%%s", 100*(ci.Value/ci.Limit-1), mark)
						}
						return mm(ci.Value) + mark
					}
				}
				return "–"
			}
			step := fmt.Sprintf("h %s", mm(s.Grid))
			if policy == PolicySweep {
				step = fmt.Sprintf("%d sides", s.Sides)
			}
			emax, bend := 0., 1e300
			for _, m := range s.Members {
				emax = max(emax, m.Error)
				bend = min(bend, m.MinRadius)
			}
			var failed []string
			for _, ci := range s.Checks {
				if ci.Required && ci.Status != StatusPass {
					failed = append(failed, ci.ID)
				}
			}
			v := "yes"
			if !s.Validated {
				v = "no (" + strings.Join(failed, ", ") + ")"
			}
			fmt.Printf("| %s | %s | %s | %d | %d | %s | %s | %s | %s | %s | %s | %s | %s | %.0f, %.0f | %s KiB |\n", c.Name, policy, v, len(s.Members), len(s.Components),
				grouped(float64(s.Stats.Triangles)), step, mm(emax), mm(bend), item("self"), item("clearance"), item("gap"), item("volume"),
				s.Stats.Phases.Build, s.Stats.Phases.Validate, grouped(float64(s.Stats.PackageBytes/1024)))
			if dir != "" {
				if err := os.WriteFile(filepath.Join(dir, c.Name+"-"+policy+".3mf"), s.Package, 0o644); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}
