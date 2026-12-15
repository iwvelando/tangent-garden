package oloid

import (
	"fmt"
	"math"
	"os"
	"testing"
)

// TestReport prints the research numbers with OLOID_REPORT=1.
func TestReport(t *testing.T) {
	if os.Getenv("OLOID_REPORT") == "" {
		t.Skip("OLOID_REPORT=1 prints the research numbers")
	}
	ref := NewRoll(32)
	for _, p := range []int{1, 2, 4, 8, 16, 32} {
		r := NewRoll(p)
		fmt.Printf("panels %2d: travel %.16f (Δ %.2e) closure %.2e strip %.2e\n", p, r.Travel, r.Travel-ref.Travel, r.Closure, r.Strip().Area-4*math.Pi)
	}
	m := Measures(8)
	fmt.Printf("area-4π %.2e volume %.16f\n", m.Area-4*math.Pi, m.Volume)
	r := NewRoll(DefaultPanels)
	for _, phi := range []float64{0, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4} {
		p := r.PoseAt(phi)
		rl := RulingAt(phi)
		fmt.Printf("φ %.2f centroid (%.6f, %.6f, %.6f) P1 (%.6f, %.6f) P2 (%.6f, %.6f) regression %.4f\n", phi, p.T[0], p.T[1], p.T[2],
			p.Apply(rl.P1)[0], p.Apply(rl.P1)[1], p.Apply(rl.P2)[0], p.Apply(rl.P2)[1], r.Regression(phi))
	}
	for _, n := range []int{32, 64, 128, 256, 512} {
		h, _ := CircleHull(n)
		gap := 0.0
		for _, f := range h.Faces {
			gap = math.Max(gap, Support(f.Normal)-f.Offset)
		}
		fmt.Printf("hull n=%d faces %d gap %.3e area-4π %.3e volume err %.3e\n", n, len(h.Faces), gap, h.Area-4*math.Pi, h.Volume-m.Volume)
	}
}
