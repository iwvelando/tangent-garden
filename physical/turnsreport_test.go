package physical

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
)

// turnPresets are the notebook's examples whose curve a relief admits, by title.
func turnPresets(t testing.TB) (names []string, studies []engine.Request) {
	t.Helper()
	b, err := os.ReadFile("../engine/testdata/presets.json")
	if err != nil {
		t.Fatal(err)
	}
	var all []struct {
		Title  string         `json:"title"`
		Config engine.Request `json:"config"`
	}
	if err := json.Unmarshal(b, &all); err != nil {
		t.Fatal(err)
	}
	for _, p := range all {
		if planarFormats[p.Config.Curve.Format] {
			names, studies = append(names, p.Title), append(studies, p.Config)
		}
	}
	return names, studies
}

// TestTurnReport prints what docs and issue #776 quote: every example that
// offers a relief, in both readings. TURN_REPORT=1 runs it, TURN_ONLY=<titles>
// keeps to some of them, and TURN_OUT=<dir> saves the packages.
func TestTurnReport(t *testing.T) {
	if os.Getenv("TURN_REPORT") == "" {
		t.Skip("set TURN_REPORT=1")
	}
	names, studies := turnPresets(t)
	if only := os.Getenv("TURN_ONLY"); only != "" {
		for i := len(names) - 1; i >= 0; i-- {
			if !strings.Contains(only, names[i]) {
				names, studies = slices.Delete(names, i, i+1), slices.Delete(studies, i, i+1)
			}
		}
	}
	for i, name := range names {
		for _, reading := range []string{TurnsMagnitude, TurnsSigned} {
			q := planarRequest(t, PlanarCurve, studies[i])
			q.Roles, q.Diameter = []string{RoleCurve}, 120
			q.Design.Simplify = true
			q.Climb = &Climb{High: 9.2, Turns: reading}
			start := time.Now()
			s, err := BuildPlanarSolid(q, PlanarLimits(q))
			if err != nil {
				fmt.Printf("%-46s %s\n", name, err)
				continue
			}
			r := s.ClimbReport.Turns
			var fails []string
			for _, c := range s.Checks {
				if c.Required && c.Status != StatusPass {
					fails = append(fails, c.ID+": "+c.Detail)
				}
			}
			kinds := map[string]int{}
			for _, p := range r.Places {
				kinds[p.Kind]++
			}
			fmt.Printf("%-46s %-9s full %.4g even %.4g left %.4g right %.4g cut %.3f straight %.3f places %d %v regions %d triangles %d %d ms %s\n", name, reading, r.Full, r.Even, r.Left, r.Right, r.Cut, r.Straight, r.Count, kinds,
				s.ClimbReport.Regions, s.Stats.Triangles, time.Since(start).Milliseconds(), strings.Join(fails, "; "))
			if dir := os.Getenv("TURN_OUT"); dir != "" {
				if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("%02d-%s.3mf", i, reading)), s.Package, 0o644); err != nil {
					t.Error(err)
				}
			}
		}
	}
}
