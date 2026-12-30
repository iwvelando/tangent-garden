package physical

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// TestVisitsReport prints what the docs and issue #789 quote. VISITS_REPORT=1 runs it,
// and VISITS_OUT=<dir> saves the packages it slices.
func TestVisitsReport(t *testing.T) {
	if os.Getenv("VISITS_REPORT") == "" {
		t.Skip("set VISITS_REPORT=1")
	}
	study := func(v engine.Attractor) engine.Attractor { v.Iterates = 800_000; return v }
	open := Visits{High: 6, Blur: 1, Contrast: 5, Iterates: 20_000_000}
	cut := open
	cut.Terraces = 5
	inks := &StepColors{Floor: 1, Bands: []ColorBand{{1, 2}, {3, 3}, {5, 4}}}
	for _, c := range []struct {
		name   string
		map_   engine.Attractor
		d      Visits
		size   float64
		colors *StepColors
	}{
		{"clifford", study(cliffordMap()), open, 120, nil},
		{"dejong", study(dejongMap()), open, 120, nil},
		{"henon", study(henonMap()), open, 120, nil},
		{"clifford-terraces", study(cliffordMap()), cut, 120, inks},
		{"dejong-terraces", study(dejongMap()), cut, 120, inks},
		{"dejong-300", study(dejongMap()), open, 300, nil},
	} {
		q := visitsRequest(t, c.map_, c.d)
		q.Source.Name, q.Diameter, q.Colors = c.name, c.size, c.colors
		s := builtVisits(t, q)
		r := s.VisitReport
		fmt.Printf("%-18s valid %v  %d triangles  %.1f MB  full %.4g  one visit %.3g mm  bare %.3f  specks %d+%d (%.3g)  %.0f ms %v\n", c.name, s.Validated, s.Stats.Triangles,
			float64(len(s.Package))/1e6, r.Full, r.Single, r.Empty, r.Removed, r.Filled, r.Changed, total(s.Stats.Millis), s.Stats.Millis)
		if dir := os.Getenv("VISITS_OUT"); dir != "" {
			for ext, b := range map[string][]byte{".3mf": s.Package, "-filaments.3mf": s.Project} {
				if b == nil {
					continue
				}
				if err := os.WriteFile(filepath.Join(dir, c.name+ext), b, 0o644); err != nil {
					t.Fatal(err)
				}
			}
			// The section across x = 0, for scripts/density-slices.mjs.
			n := len(r.Sections) / visitTurns / 3
			tall := make([]float64, n)
			for i := range tall {
				tall[i] = r.Sections[3*(90*n+i)+2]
			}
			b, _ := json.Marshal(map[string]any{"radius": s.Radius, "heights": tall})
			if err := os.WriteFile(filepath.Join(dir, c.name+".section.json"), b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func total(ms map[string]float64) (sum float64) {
	for _, v := range ms {
		sum += v
	}
	return sum
}

// TestVisitsSweep builds reliefs of maps and settings nobody chose, and counts those
// whose mesh fails. VISITS_SWEEP=<seed> runs it.
func TestVisitsSweep(t *testing.T) {
	var seed uint64
	if _, err := fmt.Sscan(os.Getenv("VISITS_SWEEP"), &seed); err != nil {
		t.Skip("set VISITS_SWEEP to a seed")
	}
	rng := rand.New(rand.NewPCG(seed, 789))
	in := func(lo, hi float64) float64 { return lo + (hi-lo)*rng.Float64() }
	type one struct {
		q    PlanarSolidRequest
		says string
	}
	var all []one
	for range 240 {
		v := engine.Attractor{Map: []string{"clifford", "dejong", "henon"}[rng.IntN(5)%3], A: in(-3, 3), B: in(-3, 3), C: in(-2.5, 2.5), D: in(-2.5, 2.5),
			Start: engine.Vec{X: in(-1, 1), Y: in(-1, 1)}, Discard: rng.IntN(500), Iterates: 1 + rng.IntN(300_000), Fit: true, Window: engine.Window{XMin: -1, XMax: 1, YMin: -1, YMax: 1}, Cells: 4 + rng.IntN(1000)}
		if v.Map == "henon" {
			v.A, v.B = in(1, 1.4), in(.1, .3)
		}
		d := Visits{High: in(.5, 25), Blur: math.Exp(in(math.Log(.6), math.Log(12))), Contrast: math.Exp(in(-5, 7)), Iterates: 1 + rng.IntN(2_000_000)}
		if rng.IntN(2) == 0 {
			d.Terraces = 1 + rng.IntN(min(12, int(d.High/.2)))
		}
		if rng.IntN(4) == 0 {
			d.Full = math.Exp(in(-3, 5))
		}
		q := visitsRequest(t, v, d)
		q.Diameter = in(30, 160)
		if rng.IntN(3) == 0 {
			q.Disk = &PlanarDisk{X: in(-1, 1), Y: in(-1, 1), Radius: math.Exp(in(-3, .5))}
		}
		if d.Terraces > 1 && rng.IntN(2) == 0 {
			q.Colors = &StepColors{Filaments: 3, Base: true}
		}
		all = append(all, one{q: q})
	}
	for i := range all {
		s, err := BuildPlanarSolid(all[i].q, PlanarLimits(all[i].q))
		if err != nil {
			all[i].says = "refused: " + err.Error()
			continue
		}
		for _, c := range s.Checks {
			if c.Required && c.Status != StatusPass {
				all[i].says += c.ID + ": " + c.Detail + "; "
			}
		}
	}
	kinds := map[string]int{}
	for _, o := range all {
		if o.says == "" {
			kinds["validated"]++
			continue
		}
		key, _, _ := strings.Cut(o.says, ":")
		kinds[key]++
		if !strings.Contains(o.says, "No visit") {
			fmt.Printf("%s\n   %+v %+v disk %+v across %.4g\n", o.says, string(o.q.Source.Studies[0])[60:330], *o.q.Visits, o.q.Disk, o.q.Diameter)
		}
	}
	fmt.Println(kinds)
}
