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

	"tangentgarden/engine/newton"
)

// TestBasinsReport prints what the docs and issue #790 quote. BASINS_REPORT=1 runs it,
// and BASINS_OUT=<dir> saves the packages it slices.
func TestBasinsReport(t *testing.T) {
	if os.Getenv("BASINS_REPORT") == "" {
		t.Skip("set BASINS_REPORT=1")
	}
	ridge, steps := Basins{Reading: ReadBorders, High: 5, Width: 2}, Basins{Reading: ReadSteps, High: 5, Blur: 1}
	cut := func(b Basins, n int) Basins { b.Terraces = n; return b }
	for _, c := range []struct {
		name   string
		roots  []complex128
		view   PlaneView
		b      Basins
		size   float64
		colors *StepColors
	}{
		{"borders", unityRoots(3), PlaneView{Span: 4.33}, ridge, 120, nil},
		{"steps", unityRoots(3), PlaneView{Span: 4.33}, steps, 120, nil},
		{"borders-terraces", unityRoots(3), PlaneView{Span: 4.33}, cut(ridge, 2), 120, &StepColors{Floor: 1, Bands: []ColorBand{{1, 2}}}},
		{"steps-terraces", unityRoots(3), PlaneView{Span: 4.33}, cut(steps, 8), 120, &StepColors{Floor: 1, Bands: []ColorBand{{1, 2}, {4, 3}}}},
		{"cycle", stolenRoots, PlaneView{X: .3, Span: 2}, steps, 120, nil},
		{"eight-300", unityRoots(8), PlaneView{Span: 4}, steps, 300, nil},
	} {
		q := basinsRequest(rootsAt(c.roots...), c.b)
		q.Source.Name, q.Source.Newton.View, q.Diameter, q.Colors = c.name, c.view, c.size, c.colors
		s := builtBasins(t, q)
		r := s.BasinReport
		fmt.Printf("%-18s valid %v  %d triangles  %.1f MB  steps %.3g to %.3g of %.3g  borders %d  unsettled %.3g  specks %d+%d (%.3g)  %.0f ms %v\n", c.name, s.Validated, s.Stats.Triangles,
			float64(len(s.Package))/1e6, r.From, r.Full, r.Peak, r.Borders, r.Unsettled, r.Removed, r.Filled, r.Changed, total(s.Stats.Millis), s.Stats.Millis)
		dir := os.Getenv("BASINS_OUT")
		if dir == "" {
			continue
		}
		for ext, b := range map[string][]byte{".3mf": s.Package, "-filaments.3mf": s.Project} {
			if b == nil {
				continue
			}
			if err := os.WriteFile(filepath.Join(dir, c.name+ext), b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		// The section across x = 0, for scripts/density-slices.mjs.
		n := len(r.Sections) / visitTurns / basinValues
		tall := make([]float64, n)
		for i := range tall {
			tall[i] = r.Sections[basinValues*(90*n+i)+3]
		}
		b, _ := json.Marshal(map[string]any{"radius": s.Radius, "heights": tall})
		if err := os.WriteFile(filepath.Join(dir, c.name+".section.json"), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// TestBasinsSweep builds reliefs of polynomials and settings nobody chose, and counts
// those whose mesh fails. BASINS_SWEEP=<seed> runs 80.
func TestBasinsSweep(t *testing.T) {
	var seed uint64
	if _, err := fmt.Sscan(os.Getenv("BASINS_SWEEP"), &seed); err != nil {
		t.Skip("set BASINS_SWEEP to a seed")
	}
	rng := rand.New(rand.NewPCG(seed, 790))
	in := func(lo, hi float64) float64 { return lo + (hi-lo)*rng.Float64() }
	all := make([]PlanarSolidRequest, 80)
	for i := range all {
		zs := make([]complex128, 2+rng.IntN(newton.MaxRoots-1))
		for k := range zs {
			zs[k] = complex(in(-1.5, 1.5), in(-1.5, 1.5))
			if k > 0 && rng.IntN(6) == 0 {
				zs[k] = zs[k-1] + complex(rng.Float64()*math.Pow(10, -float64(rng.IntN(9))), 0)
			}
			if k > 0 && rng.IntN(12) == 0 {
				zs[k] = zs[0]
			}
		}
		b := Basins{High: in(.5, 20), From: 0}
		if rng.IntN(2) == 0 {
			b.Reading, b.Width = ReadBorders, math.Exp(in(math.Log(.5), math.Log(12)))
		} else {
			b.Reading, b.Blur = ReadSteps, math.Exp(in(math.Log(.5), math.Log(12)))
			if rng.IntN(3) == 0 {
				b.From, b.Full = in(0, 4), in(5, 30)
			}
			b.Unsettled = []string{"", UnsettledFull, UnsettledFloor}[rng.IntN(3)]
		}
		if rng.IntN(2) == 0 {
			b.Terraces = 1 + rng.IntN(min(12, int(b.High/.2)))
		}
		q := basinsRequest(rootsAt(zs...), b)
		q.Diameter = in(20, 130)
		q.Source.Newton.Iterations = []int{8, 64, 256}[rng.IntN(3)]
		q.Source.Newton.View = PlaneView{X: in(-1, 1), Y: in(-1, 1), Span: math.Exp(in(-7, 2.7))}
		if b.Terraces > 1 && rng.IntN(2) == 0 {
			q.Colors = &StepColors{Filaments: 3, Base: true}
		}
		all[i] = q
	}
	says := make([]string, len(all))
	for i, q := range all {
		s, err := BuildPlanarSolid(q, PlanarLimits(q))
		if err != nil {
			says[i] = "refused: " + err.Error()
			continue
		}
		for _, c := range s.Checks {
			if c.Required && c.Status != StatusPass {
				says[i] += c.ID + ": " + c.Detail + "; "
			}
		}
	}
	kinds := map[string]int{}
	for i, o := range says {
		if o == "" {
			kinds["validated"]++
			continue
		}
		key, _, _ := strings.Cut(o, ":")
		kinds[key]++
		if !strings.Contains(o, "No border") {
			fmt.Printf("%s\n   %+v %+v across %.4g\n", o, *all[i].Source.Newton, *all[i].Basins, all[i].Diameter)
		}
	}
	fmt.Println(kinds)
}
