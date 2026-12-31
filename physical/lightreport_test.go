package physical

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"tangentgarden/engine3"
)

// TestLightReport prints what the docs and issue #791 quote. LIGHT_REPORT=1 runs it, and
// LIGHT_OUT=<dir> saves the packages it slices.
func TestLightReport(t *testing.T) {
	if os.Getenv("LIGHT_REPORT") == "" {
		t.Skip("set LIGHT_REPORT=1")
	}
	open := Light{High: 6, Blur: 1, Transfer: LightLinear, Levels: 8}
	log, cut := open, open
	log.Transfer = LightLog
	cut.Terraces = 5
	inks := &StepColors{Floor: 1, Bands: []ColorBand{{1, 2}, {3, 3}}}
	for _, c := range []struct {
		name   string
		src    *ReceiverSource
		l      Light
		size   float64
		colors *StepColors
	}{
		{"deltoid", monkeyGlass(), open, 120, nil},
		{"ring", domeGlass(), open, 120, nil},
		{"deltoid-log", monkeyGlass(), log, 120, nil},
		{"deltoid-terraces", monkeyGlass(), cut, 120, inks},
		{"ring-terraces", domeGlass(), cut, 120, inks},
		{"deltoid-300", monkeyGlass(), open, 300, nil},
	} {
		q := lightRequest(c.src, c.l)
		q.Source.Name, q.Diameter, q.Colors = c.name, c.size, c.colors
		s := builtLight(t, q)
		r := s.LightReport
		fmt.Printf("%-18s valid %v  %d triangles  %.1f MB  full %.4g peak %.4g  dark %.3f  unresolved %.3g  on %.4f  %d cells to level %d  specks %d+%d (%.3g)  %.0f ms %v\n", c.name, s.Validated, s.Stats.Triangles,
			float64(len(s.Package))/1e6, r.Full, r.Peak, r.Dark, r.Unresolved, r.On/r.Emitted, r.Cells, r.Deepest, r.Removed, r.Filled, r.Changed, total(s.Stats.Millis), s.Stats.Millis)
		if dir := os.Getenv("LIGHT_OUT"); dir != "" {
			for ext, b := range map[string][]byte{".3mf": s.Package, "-filaments.3mf": s.Project} {
				if b == nil {
					continue
				}
				if err := os.WriteFile(filepath.Join(dir, c.name+ext), b, 0o644); err != nil {
					t.Fatal(err)
				}
			}
			// The section across x = 0, for scripts/density-slices.mjs.
			n := len(r.Sections) / visitTurns / lightValues
			tall := make([]float64, n)
			for i := range tall {
				tall[i] = r.Sections[lightValues*(90*n+i)+1]
			}
			b, _ := json.Marshal(map[string]any{"radius": s.Radius, "heights": tall})
			if err := os.WriteFile(filepath.Join(dir, c.name+".section.json"), b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// TestLightSweep builds reliefs of studies and settings nobody chose, and counts those
// whose mesh fails or whose light is not all accounted for. LIGHT_SWEEP=<seed> runs it.
func TestLightSweep(t *testing.T) {
	var seed uint64
	if _, err := fmt.Sscan(os.Getenv("LIGHT_SWEEP"), &seed); err != nil {
		t.Skip("set LIGHT_SWEEP=<seed>")
	}
	r := rand.New(rand.NewPCG(seed, 791))
	in := func(lo, hi float64) float64 { return lo + (hi-lo)*r.Float64() }
	built, refused := 0, map[string]int{}
	for k := range 60 {
		s := flatGlass(-1, 1, -1, 1)
		q := &s.Surface
		q.Kind = []string{"paraboloid", "monkey", "ellipsoid", "torus", "cylinder"}[r.IntN(5)]
		q.A, q.B, q.C, q.USamples, q.VSamples, q.Reverse = in(.3, 2), in(.3, 2), in(.3, 2), 12+r.IntN(100), 12+r.IntN(100), r.IntN(2) == 0
		if q.Kind == "torus" {
			q.A, q.B = 2, in(.3, .9)
		}
		if q.Kind != "paraboloid" && q.Kind != "monkey" {
			q.UMin, q.UMax = 0, in(1, 6)
		}
		s.Rays.Interaction = []string{"refract", "reflect"}[r.IntN(2)]
		s.Rays.N1, s.Rays.N2 = in(1, 2), in(1, 2)
		s.Rays.Azimuth, s.Rays.Elevation = in(-180, 180), in(-90, -20)
		if r.IntN(3) == 0 {
			s.Rays.Light, s.Rays.Source = "point", engine3.Vec3{X: in(-1, 1), Y: in(-1, 1), Z: in(1, 4)}
		}
		s.Rays.Receiver = engine3.ReceiverRequest{Plane: []string{"x", "y", "z"}[r.IntN(3)], At: in(-3, 3), C1: in(-1, 1), C2: in(-1, 1), Size: in(.5, 6), Bins: 32, Tilt: in(-60, 60)}
		l := Light{High: in(1, 8), Blur: in(.6, 4), Transfer: []string{LightLinear, LightLog}[r.IntN(2)], Levels: r.IntN(8), Back: r.IntN(2) == 0}
		if r.IntN(2) == 0 {
			l.Terraces = 1 + r.IntN(5)
		}
		req := lightRequest(s, l)
		req.Diameter = in(60, 160)
		b, err := BuildPlanarSolid(req, PlanarLimits(req))
		if err != nil {
			refused[strings.SplitN(err.Error(), ".", 2)[0]]++
			continue
		}
		built++
		g := b.LightReport
		if got := g.On + g.Past + g.Away + g.Total + g.Edge; got < g.Emitted*(1-1e-6) || got > g.Emitted*(1+1e-6) || g.Past < -1e-6*g.Emitted {
			t.Errorf("%d: %v of %v accounted for: %s", k, got, g.Emitted, say(g))
		}
		for _, c := range b.Checks {
			if c.Required && c.Status != StatusPass {
				fmt.Printf("%d %s blur %.2f: %s %s\n", k, q.Kind, l.Blur, c.ID, c.Detail)
				if c.ID != "ridge" && c.ID != "relief" {
					t.Errorf("%d: %s fails (%v)", k, c.ID, c.Detail)
				}
			}
		}
	}
	fmt.Printf("%d built; refused %v\n", built, refused)
}
